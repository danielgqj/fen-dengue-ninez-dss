from __future__ import annotations

from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd
import xarray as xr

BASE_DIR = Path(__file__).resolve().parent.parent
GRIB_FP = BASE_DIR / "data" / "raw" / "ecmwf_open" / "ecmwf_piura_tp_7d.grib2"
GEO_FP = BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson"
OUT_CSV = BASE_DIR / "outputs" / "piura_ecmwf_tp_7d_distritos.csv"
OUT_CASTILLA = BASE_DIR / "outputs" / "castilla_ecmwf_tp_7d.csv"

CASTILLA_UBIGEO = "200104"


def main() -> None:
    if not GRIB_FP.exists():
        raise FileNotFoundError(f"No existe {GRIB_FP}")

    ds = xr.open_dataset(
        GRIB_FP,
        engine="cfgrib",
        backend_kwargs={"filter_by_keys": {"shortName": "tp"}},
    )
    try:
        var_name = "tp" if "tp" in ds.data_vars else next(iter(ds.data_vars))
        da = ds[var_name]

        lat_name = "latitude" if "latitude" in da.coords else "lat"
        lon_name = "longitude" if "longitude" in da.coords else "lon"

        # Normalizar longitud a [-180, 180] si viene en [0, 360]
        lons = np.asarray(da[lon_name].values, dtype=float)
        if np.nanmax(lons) > 180:
            da = da.assign_coords({lon_name: ((da[lon_name] + 180) % 360) - 180}).sortby(lon_name)

        lats = np.asarray(da[lat_name].values, dtype=float)
        lat_slice = slice(-3.8, -7.0) if lats[0] > lats[-1] else slice(-7.0, -3.8)
        da_piura = da.sel({lat_name: lat_slice, lon_name: slice(-81.6, -79.2)})

        # Metros -> mm (si es acumulado monotónico por step, tomar el último paso para total 7d)
        vals_mm = np.asarray(da_piura.values, dtype=float) * 1000.0
        units = str(da.attrs.get("units", "m"))
        if "m" not in units.lower():
            vals_mm = np.asarray(da_piura.values, dtype=float)

        step_dim = next((d for d in da_piura.dims if d not in (lat_name, lon_name)), None)
        if step_dim and vals_mm.ndim >= 3:
            axis_s = da_piura.dims.index(step_dim)
            total_7d_mm = np.take(vals_mm, -1, axis=axis_s)
        else:
            total_7d_mm = vals_mm

        lat_p = np.asarray(da_piura[lat_name].values, dtype=float)
        lon_p = np.asarray(da_piura[lon_name].values, dtype=float)
        lon_g, lat_g = np.meshgrid(lon_p, lat_p)

        pts = gpd.GeoDataFrame(
            {"tp_7d_mm": total_7d_mm.ravel()},
            geometry=gpd.points_from_xy(lon_g.ravel(), lat_g.ravel()),
            crs="EPSG:4326",
        )
        pts = pts[np.isfinite(pts["tp_7d_mm"])]

        gdf = gpd.read_file(GEO_FP).to_crs("EPSG:4326")
        ub_col = next((c for c in ["UBIGEO", "ubigeo", "IDDIST", "cod_ubigeo"] if c in gdf.columns), None)
        if not ub_col:
            raise ValueError("No se encontró columna UBIGEO en el GeoJSON.")

        gdf["ubigeo"] = gdf[ub_col].astype(str).str.strip().str.zfill(6)
        piura = gdf[gdf["ubigeo"].str.startswith("20")].copy()

        joined = gpd.sjoin(pts, piura[["ubigeo", "geometry"]], how="inner", predicate="intersects")
        resumen = (
            joined.groupby("ubigeo", as_index=False)
            .agg(
                n_puntos=("tp_7d_mm", "count"),
                tp_7d_media_mm=("tp_7d_mm", "mean"),
                tp_7d_max_mm=("tp_7d_mm", "max"),
            )
            .assign(fuente="ecmwf_ifs_0p25_tp_7d")
        )

        OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
        resumen.to_csv(OUT_CSV, index=False, encoding="utf-8-sig")
        print(f"[OK] Resumen Piura -> {OUT_CSV} ({len(resumen)} distritos)")

        castilla = resumen[resumen["ubigeo"] == CASTILLA_UBIGEO]
        castilla.to_csv(OUT_CASTILLA, index=False, encoding="utf-8-sig")
        print(f"[OK] Resumen Castilla -> {OUT_CASTILLA}")
        if not castilla.empty:
            print(castilla.to_string(index=False))
    finally:
        ds.close()


if __name__ == "__main__":
    main()