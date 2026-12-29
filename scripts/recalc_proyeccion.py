from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = BASE_DIR / "outputs" / "screening_ecmwf_dengue_compact.json"
DEFAULT_OUTPUT = BASE_DIR / "outputs" / "proyeccion_ecmwf_dengue.json"


def compute_clima_factor_ecmwf(
    tp_7d_mm: float | None,
    cobertura_geo: float | None = None,
    *,
    ref_mm: float = 100.0,
    scale_mm: float = 180.0,
    min_factor: float = 1.0,
    max_factor: float = 1.35,
    low_cov_threshold: float = 0.5,
    low_cov_weight: float = 0.5,
) -> dict[str, Any]:
    if tp_7d_mm is None or not math.isfinite(tp_7d_mm) or tp_7d_mm <= 0:
        baja_cov = bool(
            cobertura_geo is not None
            and math.isfinite(cobertura_geo)
            and cobertura_geo < low_cov_threshold
        )
        return {
            "clima_factor": min_factor,
            "clima_factor_raw": min_factor,
            "baja_cobertura_geo": baja_cov,
            "modo": "sin_senal_ecmwf",
        }

    exceso = max(0.0, float(tp_7d_mm) - ref_mm)
    ratio = 1.0 - math.exp(-exceso / max(scale_mm, 1.0))
    raw_factor = max(min_factor, min(max_factor, min_factor + (max_factor - min_factor) * ratio))

    baja_cov = bool(
        cobertura_geo is not None
        and math.isfinite(cobertura_geo)
        and cobertura_geo < low_cov_threshold
    )
    factor = (
        min_factor + (raw_factor - min_factor) * low_cov_weight
        if baja_cov
        else raw_factor
    )
    modo = "ecmwf_screening_atenuado_cov" if baja_cov else "ecmwf_screening_acotado"

    return {
        "clima_factor": round(factor, 4),
        "clima_factor_raw": round(raw_factor, 4),
        "baja_cobertura_geo": baja_cov,
        "modo": modo,
    }


def recalcular_proyecciones(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    salida: list[dict[str, Any]] = []
    for r in rows:
        casos_base = float(r.get("casos_notificados") or 0.0)
        tp_7d = r.get("tp_7d_media_mm")
        cov = r.get("cobertura_geo")

        factor_info = compute_clima_factor_ecmwf(
            float(tp_7d) if tp_7d is not None else None,
            float(cov) if cov is not None else None,
        )
        factor = factor_info["clima_factor"]

        salida.append(
            {
                "departamento": r.get("departamento"),
                "se": r.get("se"),
                "casos_notificados": casos_base,
                "cobertura_geo": cov,
                "tp_7d_media_mm": tp_7d,
                "proyeccion_base_1s": round(casos_base, 1),
                "proyeccion_ajustada_ecmwf": round(casos_base * factor, 1),
                "fuente_clima": "ecmwf_ifs_0p25_tp_7d_forecast_screening",
                **factor_info,
            }
        )
    return salida


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    if not args.input.exists():
        raise FileNotFoundError(f"No se encontró {args.input}")

    rows = json.loads(args.input.read_text(encoding="utf-8"))
    proy = recalcular_proyecciones(rows)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(proy, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"[OK] Proyección guardada -> {args.output} ({len(proy)} registros)")


if __name__ == "__main__":
    main()