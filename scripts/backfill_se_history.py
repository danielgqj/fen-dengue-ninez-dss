from __future__ import annotations

import argparse
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import sys

BASE_DIR = Path(__file__).resolve().parent.parent
EXTRACTOR = BASE_DIR / "scripts" / "dge_cdp" / "extract_dge_2026.py"
HISTORY_DIR = BASE_DIR / "data" / "history"
MANIFEST_PATH = HISTORY_DIR / "manifest_history.json"


def se_label_from_date(d: date) -> str:
    iso_year, iso_week, _ = d.isocalendar()
    return f"SE {iso_week:02d}-{iso_year}"


def se_slug(label: str) -> str:
    return label.lower().replace(" ", "_").replace("-", "_")


def iter_weekly_cuts(start_date: date, end_date: date, window_days: int = 7):
    cur = end_date
    cuts = []
    while cur >= start_date:
        win_start = max(start_date, cur - timedelta(days=window_days - 1))
        cuts.append((win_start, cur))
        cur = win_start - timedelta(days=1)
    cuts.reverse()
    return cuts


def extract_pts_from_cache_dir(cache_dir: Path) -> tuple[list[list], list[list], list[dict]]:
    geo_pts: list[list] = []
    ref_pts: list[list] = []
    dept_summaries: list[dict] = []

    for fp in sorted(cache_dir.glob("*.json")):
        payload = json.loads(fp.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            continue
        dep = str(payload.get("departamento") or fp.stem).upper()
        for item in payload.get("geo_pts") or []:
            if isinstance(item, (list, tuple)) and len(item) >= 2:
                lat, lon = float(item[0]), float(item[1])
                peso = float(item[2]) if len(item) >= 3 and item[2] is not None else 1.0
                geo_pts.append([lat, lon, peso, dep])
        for item in payload.get("ref_pts") or []:
            if isinstance(item, (list, tuple)) and len(item) >= 2:
                lat, lon = float(item[0]), float(item[1])
                peso = float(item[2]) if len(item) >= 3 and item[2] is not None else 1.0
                ref_pts.append([lat, lon, peso, dep])
        dept_summaries.append({
            "departamento": dep,
            "start_date": payload.get("start_date"),
            "end_date": payload.get("end_date"),
            "casos_notificados": payload.get("casos_notificados"),
            "casos_georreferenciados": payload.get("casos_georreferenciados"),
            "geo_cases_sum": payload.get("geo_cases_sum"),
        })

    return geo_pts, ref_pts, dept_summaries


def main() -> None:
    parser = argparse.ArgumentParser(description="Backfill y archivo histórico por SE.")
    parser.add_argument("--start-date", default="2026-11-01", help="YYYY-MM-DD")
    parser.add_argument("--end-date", default="2026-12-12", help="YYYY-MM-DD")
    parser.add_argument("--window-days", type=int, default=7)
    parser.add_argument("--departments", default="", help="Ej: PIURA,TUMBES,LAMBAYEQUE,LORETO,AMAZONAS")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--seed-current-cache", action="store_true", help="Guarda _cache_5_deptos.json como SE 50-2026")
    args = parser.parse_args()

    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    manifest: list[dict] = json.loads(MANIFEST_PATH.read_text(encoding="utf-8")) if MANIFEST_PATH.exists() else []
    by_slug = {m["slug"]: m for m in manifest if "slug" in m}

    if args.seed_current_cache:
        seed_fp = BASE_DIR / "data" / "processed" / "_cache_5_deptos.json"
        if seed_fp.exists():
            data = json.loads(seed_fp.read_text(encoding="utf-8"))
            label = "SE 50-2026"
            slug = se_slug(label)
            out_sub = HISTORY_DIR / slug
            out_sub.mkdir(parents=True, exist_ok=True)
            geo_pts = data.get("geo_pts") or []
            ref_pts = data.get("ref_pts") or []
            (out_sub / "geo_pts.json").write_text(json.dumps(geo_pts, ensure_ascii=False), encoding="utf-8")
            (out_sub / "ref_pts.json").write_text(json.dumps(ref_pts, ensure_ascii=False), encoding="utf-8")
            meta = {
                "se": label,
                "slug": slug,
                "start_date": "2026-12-06",
                "end_date": "2026-12-12",
                "extracted_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "geo_pts_count": len(geo_pts),
                "ref_pts_count": len(ref_pts),
                "source": "_cache_5_deptos.json",
            }
            (out_sub / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
            by_slug[slug] = meta

    start_d = date.fromisoformat(args.start_date)
    end_d = date.fromisoformat(args.end_date)

    for win_start, win_end in iter_weekly_cuts(start_d, end_d, args.window_days):
        label = se_label_from_date(win_end)
        slug = se_slug(label)
        out_sub = HISTORY_DIR / slug
        meta_fp = out_sub / "meta.json"

        if meta_fp.exists() and not args.force:
            print(f"[SKIP] {label} ya existe en {out_sub}")
            continue

        raw_cache_dir = out_sub / "_raw_cache"
        raw_cache_dir.mkdir(parents=True, exist_ok=True)

        cmd = [
            sys.executable,
            str(EXTRACTOR),
            "--start-date",
            win_start.isoformat(),
            "--end-date",
            win_end.isoformat(),
            "--out-dir",
            str(raw_cache_dir),
        ]
        if args.departments.strip():
            cmd.extend(["--departments", args.departments.strip()])
        if args.force:
            cmd.append("--force")

        print(f"[RUN] {label} ({win_start}..{win_end})")
        proc = subprocess.run(cmd, check=False)
        if proc.returncode != 0:
            print(f"[WARN] {label} terminó con código {proc.returncode}; se revisa caché parcial.")

        geo_pts, ref_pts, summaries = extract_pts_from_cache_dir(raw_cache_dir)
        (out_sub / "geo_pts.json").write_text(json.dumps(geo_pts, ensure_ascii=False), encoding="utf-8")
        (out_sub / "ref_pts.json").write_text(json.dumps(ref_pts, ensure_ascii=False), encoding="utf-8")
        (out_sub / "resumen_deptos.json").write_text(json.dumps(summaries, ensure_ascii=False, indent=2), encoding="utf-8")

        meta = {
            "se": label,
            "slug": slug,
            "start_date": win_start.isoformat(),
            "end_date": win_end.isoformat(),
            "extracted_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "departments_count": len(summaries),
            "geo_pts_count": len(geo_pts),
            "ref_pts_count": len(ref_pts),
            "source": "extract_dge_2026.py",
        }
        meta_fp.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        by_slug[slug] = meta

    ordered = sorted(by_slug.values(), key=lambda x: (x.get("end_date") or "", x.get("se") or ""))
    MANIFEST_PATH.write_text(json.dumps(ordered, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] Manifest actualizado con {len(ordered)} cortes en {MANIFEST_PATH}")


if __name__ == "__main__":
    main()