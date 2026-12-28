from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
HISTORY_DIR = BASE_DIR / "data" / "history"
MANIFEST_FP = HISTORY_DIR / "manifest_history.json"
DSS_FP = BASE_DIR / "data" / "processed" / "distritos_dss.json"
OUT_FP = BASE_DIR / "data" / "processed" / "distritos_dss.json"


def _norm_depa(val: str | None) -> str:
    txt = str(val or "").strip().upper()
    for src, dst in [("Á", "A"), ("É", "E"), ("Í", "I"), ("Ó", "O"), ("Ú", "U"), ("Ü", "U"), ("Ñ", "N")]:
        txt = txt.replace(src, dst)
    return re.sub(r"\s+", "_", txt)


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def _geom_sum_6s(base: float, rate: float) -> int:
    if base <= 0:
        return 0
    if abs(rate - 1.0) < 1e-6:
        total = base * 6.0
    else:
        total = base * rate * (rate**6 - 1.0) / (rate - 1.0)
    return max(0, int(round(total)))


def _load_se_dept_totals() -> list[tuple[str, dict[str, float]]]:
    if not MANIFEST_FP.exists():
        return []
    manifest = json.loads(MANIFEST_FP.read_text(encoding="utf-8"))
    if not isinstance(manifest, list):
        return []

    cortes = sorted(
        [c for c in manifest if isinstance(c, dict) and c.get("slug")],
        key=lambda c: (str(c.get("end_date") or ""), str(c.get("se") or "")),
    )

    series: list[tuple[str, dict[str, float]]] = []
    for c in cortes:
        slug = str(c["slug"])
        fp = HISTORY_DIR / slug / "geo_pts.json"
        if not fp.exists():
            continue
        raw = json.loads(fp.read_text(encoding="utf-8"))
        pts = raw.get("geo_pts") if isinstance(raw, dict) else raw
        if not isinstance(pts, list):
            continue

        dep_sums: dict[str, float] = {}
        for item in pts:
            if isinstance(item, (list, tuple)) and len(item) >= 2:
                peso = float(item[2]) if len(item) >= 3 and item[2] is not None else 1.0
                dep = _norm_depa(item[3]) if len(item) >= 4 and item[3] else "SIN_DEP"
            elif isinstance(item, dict):
                peso = float(item.get("peso") or 1.0)
                dep = _norm_depa(item.get("departamento") or "SIN_DEP")
            else:
                continue
            dep_sums[dep] = dep_sums.get(dep, 0.0) + max(0.0, peso)
        series.append((str(c.get("se") or slug), dep_sums))
    return series


def _estimate_dep_rate(values: list[float]) -> float:
    valid = [v for v in values if v is not None]
    if len(valid) < 2:
        return 1.0
    ratios: list[float] = []
    weights: list[float] = []
    for i in range(1, len(valid)):
        prev, cur = valid[i - 1], valid[i]
        if prev > 0 and cur >= 0:
            r = _clamp((cur + 1.0) / (prev + 1.0), 0.55, 1.75)
            ratios.append(math.log(r))
            weights.append(float(i))  # más peso a las SE recientes
    if not ratios:
        return 1.0
    w_mean = sum(r * w for r, w in zip(ratios, weights)) / sum(weights)
    return _clamp(math.exp(w_mean), 0.80, 1.35)


def main() -> None:
    if not DSS_FP.exists():
        raise FileNotFoundError(f"No existe {DSS_FP}")

    rows: list[dict[str, Any]] = json.loads(DSS_FP.read_text(encoding="utf-8"))
    series = _load_se_dept_totals()
    if not series:
        print("[WARN] Sin historial en data/history; no se modificaron proyecciones.")
        return

    # Última SE como referencia nacional/departamental
    last_se, last_totals = series[-1]
    dep_rates: dict[str, float] = {}
    all_deps = {dep for _, dmap in series for dep in dmap.keys()}
    for dep in all_deps:
        vals = [dmap.get(dep, 0.0) for _, dmap in series]
        dep_rates[dep] = _estimate_dep_rate(vals)

    # Agrupar casos base de distritos_dss por departamento para repartir proporcionalmente
    dep_casos_sum: dict[str, float] = {}
    for r in rows:
        dep = _norm_depa(r.get("departamento"))
        dep_casos_sum[dep] = dep_casos_sum.get(dep, 0.0) + max(0.0, float(r.get("casos_domicilio") or 0.0))

    updated = 0
    for r in rows:
        dep = _norm_depa(r.get("departamento"))
        base_dist = max(0.0, float(r.get("casos_domicilio") or 0.0))
        dep_hist_last = last_totals.get(dep, 0.0)
        dep_dss_sum = dep_casos_sum.get(dep, 0.0)

        # Escala distrital calibrada contra la última SE del historial
        if dep_hist_last > 0 and dep_dss_sum > 0:
            base_6s = (base_dist / dep_dss_sum) * dep_hist_last * 6.0
        elif base_dist > 0:
            base_6s = base_dist * 6.0
        else:
            base_6s = 0.0

        rate = dep_rates.get(dep, 1.0)
        r_reg = _clamp(rate, 0.85, 1.25)
        r_bueno = _clamp(r_reg * 0.82, 0.65, 1.10)
        r_malo = _clamp(r_reg * 1.22, 1.00, 1.65)

        esc = dict(r.get("escenarios") or {})
        if base_6s > 0:
            esc["bueno_6s"] = _geom_sum_6s(base_6s / 6.0, r_bueno)
            esc["regular_6s"] = _geom_sum_6s(base_6s / 6.0, r_reg)
            esc["malo_6s"] = _geom_sum_6s(base_6s / 6.0, r_malo)
        r["escenarios"] = esc
        r["proyeccion_fuente"] = f"historial_{last_se.lower().replace(' ', '_')}_ponderado"
        updated += 1

    OUT_FP.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] Recalculados {updated} distritos usando {len(series)} cortes (base: {last_se}).")


if __name__ == "__main__":
    main()