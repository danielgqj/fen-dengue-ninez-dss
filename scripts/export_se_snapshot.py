from datetime import date, datetime, timezone
import json
from pathlib import Path
import urllib.request
from openpyxl import Workbook

BASE_DIR = Path(__file__).resolve().parent.parent
DSS_FILE = BASE_DIR / "data" / "processed" / "distritos_dss.json"
SNAP_DIR = BASE_DIR / "data" / "snapshots"
MANIFEST_FILE = SNAP_DIR / "manifest.json"

CACHE_FILES = [
    BASE_DIR / "data" / "processed" / "_cache_5_deptos.json",
]

CACHE_DIRS = [
    BASE_DIR / "scripts" / "dge_cdp" / ".cache" / "dge_2026",
    BASE_DIR / "scripts" / ".cache" / "dge_2026",
]

POINT_CANDIDATES = [
    BASE_DIR / "data" / "processed" / "dengue_geo_pts.geojson",
    BASE_DIR / "data" / "processed" / "dengue_puntos.geojson",
    BASE_DIR / "data" / "geo" / "dengue_geo_pts.geojson",
]


def _se_from_fecha(fecha_str: str | None) -> str | None:
    raw = str(fecha_str or "").strip()[:10]
    if not raw:
        return None
    try:
        d = date.fromisoformat(raw)
        iso_year, iso_week, _ = d.isocalendar()
        return f"SE {iso_week:02d}-{iso_year}"
    except ValueError:
        return None


def _normalize_se(se_raw: str | None, fecha_corte: str | None) -> str | None:
    txt = str(se_raw or "").strip()
    if txt:
        upper = txt.upper()
        if upper.startswith("SE"):
            return txt
        if txt.isdigit():
            iso_year = (
                fecha_corte[:4]
                if fecha_corte and len(fecha_corte) >= 4
                else str(datetime.now(timezone.utc).year)
            )
            return f"SE {int(txt):02d}-{iso_year}"
        return txt
    return _se_from_fecha(fecha_corte)


def _detect_cdc_meta(rows: list[dict] | None = None) -> tuple[str, str | None, str | None]:
    ends: list[str] = []
    ses: list[str] = []
    extracted: list[str] = []

    sources = list(CACHE_FILES)
    for cache_dir in CACHE_DIRS:
        if cache_dir.exists():
            sources.extend(sorted(cache_dir.glob("*.json")))

    for fp in sources:
        if not fp.exists():
            continue
        payload = json.loads(fp.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            continue

        candidates = [payload]
        for v in payload.values():
            if isinstance(v, dict):
                candidates.append(v)

        for p in candidates:
            end_d = str(
                p.get("end_date")
                or p.get("fecha_corte")
                or p.get("fecha_actualizacion")
                or ""
            ).strip()
            se_raw = str(
                p.get("se")
                or p.get("semana_epidemiologica")
                or p.get("semana_situacional")
                or ""
            ).strip()
            ext = str(p.get("extracted_at_utc") or "").strip()

            if end_d:
                ends.append(end_d[:10])
            se_norm = _normalize_se(se_raw, end_d)
            if se_norm:
                ses.append(se_norm)
            if ext:
                extracted.append(ext)

    if not ses and rows:
        for r in rows:
            se_r = _normalize_se(r.get("se"), r.get("fecha_corte"))
            if se_r:
                ses.append(se_r)

    fecha_corte = max(ends) if ends else None
    se_label = max(ses) if ses else (_se_from_fecha(fecha_corte) or "SE-SIN-DATO")
    ext_utc = max(extracted) if extracted else datetime.now(timezone.utc).isoformat(timespec="seconds")
    return se_label, fecha_corte, ext_utc


def _append_geo_pts_from_payload(
    payload: dict,
    source_name: str,
    default_se: str,
    default_corte: str | None,
    records: list[list],
    fallback_dep: str = "",
) -> None:
    pts = payload.get("geo_pts") or payload.get("puntos") or payload.get("casos") or []
    if not isinstance(pts, list):
        return

    dep_base = payload.get("departamento") or fallback_dep or ""
    se_base = payload.get("se") or default_se
    corte_base = payload.get("end_date") or payload.get("fecha_corte") or default_corte or ""

    for item in pts:
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            lat = float(item[0])
            lon = float(item[1])
            peso = item[2] if len(item) >= 3 and item[2] is not None else 1
            records.append([
                len(records) + 1,
                "",
                dep_base,
                "",
                "",
                lon,
                lat,
                peso,
                se_base,
                corte_base,
                source_name,
                json.dumps({"lat": lat, "lon": lon, "peso": peso}, ensure_ascii=False),
            ])
            continue

        if not isinstance(item, dict):
            continue
        lon = item.get("lon") if item.get("lon") is not None else item.get("longitud")
        lat = item.get("lat") if item.get("lat") is not None else item.get("latitud")
        if lon is None or lat is None:
            continue
        ubigeo_raw = str(item.get("ubigeo") or "").strip()
        records.append([
            item.get("id") or item.get("codigo") or (len(records) + 1),
            ubigeo_raw.zfill(6) if ubigeo_raw else "",
            item.get("departamento") or dep_base,
            item.get("provincia") or "",
            item.get("distrito") or "",
            lon,
            lat,
            item.get("peso") if item.get("peso") is not None else 1,
            item.get("se") or se_base,
            item.get("fecha_corte") or corte_base,
            source_name,
            json.dumps(item, ensure_ascii=False),
        ])


def _extract_points(default_se: str, default_corte: str | None) -> list[list]:
    records: list[list] = []

    for fp in POINT_CANDIDATES:
        if not fp.exists():
            continue
        data = json.loads(fp.read_text(encoding="utf-8"))
        for feat in (data.get("features") or []):
            geom = (feat or {}).get("geometry") or {}
            if geom.get("type") != "Point":
                continue
            coords = geom.get("coordinates") or []
            if len(coords) < 2:
                continue
            props = (feat or {}).get("properties") or {}
            ubigeo_raw = str(props.get("ubigeo") or "").strip()
            records.append([
                props.get("id") or (len(records) + 1),
                ubigeo_raw.zfill(6) if ubigeo_raw else "",
                props.get("departamento") or props.get("nombdep") or "",
                props.get("provincia") or props.get("nombprov") or "",
                props.get("distrito") or props.get("nombdist") or "",
                coords[0],
                coords[1],
                props.get("peso") if props.get("peso") is not None else 1,
                props.get("se") or default_se,
                props.get("fecha_corte") or default_corte or "",
                fp.name,
                json.dumps(props, ensure_ascii=False),
            ])

    sources = list(CACHE_FILES)
    for cache_dir in CACHE_DIRS:
        if cache_dir.exists():
            sources.extend(sorted(cache_dir.glob("*.json")))

    for fp in sources:
        if not fp.exists():
            continue
        payload = json.loads(fp.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            continue
        if isinstance(payload.get("geo_pts"), list):
            _append_geo_pts_from_payload(payload, fp.name, default_se, default_corte, records)
        for k, v in payload.items():
            if isinstance(v, dict) and isinstance(v.get("geo_pts"), list):
                _append_geo_pts_from_payload(
                    v, fp.name, default_se, default_corte, records, fallback_dep=k
                )

    if not records:
        try:
            url = "http://127.0.0.1:8000/api/dengue-puntos?departamento=ALL"
            with urllib.request.urlopen(url, timeout=5) as resp:
                fc = json.loads(resp.read().decode("utf-8"))
            for feat in (fc.get("features") or []):
                geom = (feat or {}).get("geometry") or {}
                if geom.get("type") != "Point":
                    continue
                coords = geom.get("coordinates") or []
                if len(coords) < 2:
                    continue
                props = (feat or {}).get("properties") or {}
                ubigeo_raw = str(props.get("ubigeo") or "").strip()
                records.append([
                    props.get("id") or (len(records) + 1),
                    ubigeo_raw.zfill(6) if ubigeo_raw else "",
                    props.get("departamento") or "",
                    props.get("provincia") or "",
                    props.get("distrito") or "",
                    coords[0],
                    coords[1],
                    props.get("peso") if props.get("peso") is not None else 1,
                    props.get("se") or default_se,
                    props.get("fecha_corte") or default_corte or "",
                    "api/dengue-puntos",
                    json.dumps(props, ensure_ascii=False),
                ])
        except Exception:
            pass

    return records


def run_snapshot() -> None:
    if not DSS_FILE.exists():
        raise FileNotFoundError(f"Falta {DSS_FILE}")
    rows = json.loads(DSS_FILE.read_text(encoding="utf-8"))
    if not isinstance(rows, list) or len(rows) == 0:
        raise ValueError("distritos_dss.json está vacío.")

    se_label, fecha_corte, ext_utc = _detect_cdc_meta(rows)
    point_rows = _extract_points(se_label, fecha_corte)
    SNAP_DIR.mkdir(parents=True, exist_ok=True)

    safe_se = (
        se_label.lower()
        .replace(" ", "_")
        .replace("-", "_")
        .replace("/", "_")
    )
    xlsx_name = f"dss_{safe_se}.xlsx"
    xlsx_path = SNAP_DIR / xlsx_name

    wb = Workbook()
    ws_meta = wb.active
    ws_meta.title = "Metadata"
    ws_meta.append(["campo", "valor"])
    ws_meta.append(["semana_situacional", se_label])
    ws_meta.append(["fecha_corte_cdc", fecha_corte or ""])
    ws_meta.append(["ultima_extraccion_utc", ext_utc])
    ws_meta.append(["total_distritos", len(rows)])
    ws_meta.append(["total_puntos_dengue", len(point_rows)])

    ws = wb.create_sheet("Distritos")
    ws.append([
        "ubigeo", "departamento", "provincia", "distrito", "se",
        "ipi", "casos_domicilio", "colegios_afectados", "uci_ocupacion_pct",
        "pct_geo_domicilio", "bueno_6s", "regular_6s", "malo_6s",
    ])
    for r in rows:
        esc = r.get("escenarios") or {}
        ws.append([
            r.get("ubigeo"), r.get("departamento"), r.get("provincia"),
            r.get("distrito"), r.get("se") or se_label, r.get("ipi"),
            r.get("casos_domicilio"), r.get("colegios_afectados"),
            r.get("uci_ocupacion_pct"), r.get("pct_geo_domicilio"),
            esc.get("bueno_6s"), esc.get("regular_6s"), esc.get("malo_6s"),
        ])

    ws_pts = wb.create_sheet("Puntos_Dengue")
    ws_pts.append([
        "id_punto", "ubigeo", "departamento", "provincia", "distrito",
        "longitud", "latitud", "peso", "se", "fecha_corte", "fuente", "props_json",
    ])
    for row in point_rows:
        ws_pts.append(row)

    wb.save(xlsx_path)

    manifest = json.loads(MANIFEST_FILE.read_text(encoding="utf-8")) if MANIFEST_FILE.exists() else []
    entry = {
        "se": se_label,
        "fecha_corte": fecha_corte,
        "extracted_at_utc": ext_utc,
        "file": xlsx_name,
        "rows": len(rows),
        "points_rows": len(point_rows),
    }
    manifest = [m for m in manifest if m.get("file") != xlsx_name]
    manifest.insert(0, entry)
    manifest.sort(key=lambda x: x.get("se", ""), reverse=True)
    MANIFEST_FILE.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"Snapshot generado: {xlsx_name} ({len(rows)} distritos, {len(point_rows)} puntos) "
        f"| {se_label} | corte={fecha_corte}"
    )


if __name__ == "__main__":
    run_snapshot()