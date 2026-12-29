from __future__ import annotations

from pathlib import Path
from ecmwf.opendata import Client

OUT_DIR = Path("data/raw/ecmwf_open")
OUT_DIR.mkdir(parents=True, exist_ok=True)
OUT_GRIB = OUT_DIR / "ecmwf_piura_tp_7d.grib2"

client = Client(source="ecmwf", model="ifs", resol="0p25")

# Pasos horarios hasta 168 h (7 días) para precipitación total acumulada (tp)
client.retrieve(
    type="fc",
    param="tp",
    step=list(range(0, 169, 6)),
    target=str(OUT_GRIB),
)
print(f"[OK] Descargado: {OUT_GRIB}")