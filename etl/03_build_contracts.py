from pathlib import Path
import json

OUT = Path("data/processed")
OUT.mkdir(parents=True, exist_ok=True)

distritos = [
    {
        "ubigeo": "200101",
        "departamento": "Piura",
        "distrito": "Piura",
        "se": "2026-W51",
        "casos_domicilio": 140,
        "pct_geo_domicilio": 0.68,
        "colegios_afectados": 4,
        "uci_ocupacion_pct": 0.85,
        "lluvia_anomalia_mm": 42.0,
        "ipi": 0.84,
        "escenarios": {
            "bueno_6s": 165,
            "regular_6s": 240,
            "malo_6s": 365,
        },
    }
]

(OUT / "distritos_dss.json").write_text(
    json.dumps(distritos, ensure_ascii=False, indent=2),
    encoding="utf-8",
)
print("Escrito data/processed/distritos_dss.json")