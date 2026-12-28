from datetime import datetime, timezone
import json
from pathlib import Path
import geopandas as gpd
import numpy as np
import xarray as xr
from ecmwf.opendata import Client

BASE_DIR = Path(__file__).resolve().parent.parent
GEO_FILE = BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson"
OUT_FILE = BASE_DIR / "data" / "processed" / "ecmwf_distritos.json"
TMP_GRIB = BASE_DIR / "data" / "processed" / "_tmp_ecmwf.grib2"


def descargar_ecmwf() -> tuple[Path, dict]:
    # Usar source="aws" o "google" reduce errores de conexiones simultáneas
    client = Client(source="aws")
    request = {
        "type": "fc",
        "step": [0, 24, 48, 72, 96, 120, 144, 168],
        "param": ["tp", "2t"],
    }
    target = str(TMP_GRIB)
    res = client.retrieve(request, target)
    meta = {
        "run_date": str(getattr(res, "datetime", datetime.now(timezone.utc).date())),
        "updated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "ECMWF Open Data (AWS)",
        "horizonte_horas": 168,
    }
    return TMP_GRIB, meta


def agregar_por_distrito(grib_path: Path, meta: dict) -> None:
    ds_tp = xr.open_dataset(
        grib_path,
        engine="cfgrib",
        backend_kwargs={"filter_by_keys": {"shortName": "tp"}},
    )
    ds_t2 = xr.open_dataset(
        grib_path,
        engine="cfgrib",
        backend_kwargs={"filter_by_keys": {"shortName": "2t"}},
    )

    # Normalizar longitudes 0..360 a -180..180 si aplica
    if float(ds_tp.longitude.max()) > 180:
        ds_tp = ds_tp.assign_coords(longitude=(((ds_tp.longitude + 180) % 360) - 180)).sortby("longitude")
        ds_t2 = ds_t2.assign_coords(longitude=(((ds_t2.longitude + 180) % 360) - 180)).sortby("longitude")

    # Recorte Perú (aprox. -82..-68 lon, -19..0 lat)
    tp_pe = ds_tp["tp"].sel(latitude=slice(0, -19), longitude=slice(-82, -68))
    t2_pe = ds_t2["t2m"].sel(latitude=slice(0, -19), longitude=slice(-82, -68))

    # tp en ECMWF Open Data es acumulado desde step 0 (m -> mm en step 168)
    lluvia_7d = (tp_pe.isel(step=-1) * 1000.0).compute()
    temp_7d = (t2_pe.mean(dim="step") - 273.15).compute()

    gdf = gpd.read_file(GEO_FILE)
    gdf["ubigeo"] = gdf["ubigeo"].astype(str).str.strip().str.zfill(6)
    centroides = gdf.to_crs(4326).geometry.centroid

    registros = {}
    for ubigeo, pt in zip(gdf["ubigeo"], centroides):
        try:
            ll_val = float(lluvia_7d.sel(latitude=pt.y, longitude=pt.x, method="nearest").values)
            t_val = float(temp_7d.sel(latitude=pt.y, longitude=pt.x, method="nearest").values)
            registros[ubigeo] = {
                "lluvia_7d_mm": round(0.0 if np.isnan(ll_val) else max(0.0, ll_val), 1),
                "temp_7d_c": round(0.0 if np.isnan(t_val) else t_val, 1),
            }
        except Exception:
            continue

    payload = {"meta": meta, "distritos": registros}
    OUT_FILE.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    # Limpieza de archivo temporal
    ds_tp.close()
    ds_t2.close()
    if grib_path.exists():
        grib_path.unlink()

    print(f"ECMWF actualizado en {OUT_FILE} ({len(registros)} distritos)")


if __name__ == "__main__":
    path, meta = descargar_ecmwf()
    agregar_por_distrito(path, meta)