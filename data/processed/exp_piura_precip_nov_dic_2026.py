from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
import xarray as xr

BASE_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = BASE_DIR / "data" / "raw" / "piscop_v3"
OUT_DIR = BASE_DIR / "outputs"

GEO_CANDIDATES = [
    BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson",
    BASE_DIR / "data" / "processed" / "distritos_peru_simp.geojson",
    BASE_DIR / "data" / "geo" / "distritos.geojson",
]


def norm_txt(val: Any) -> str:
    txt = str(val or "").strip().upper()
    for a, b in [
        ("Á", "A"), ("É", "E"), ("Í", "I"), ("Ó", "O"),
        ("Ú", "U"), ("Ü", "U"), ("Ñ", "N"),
    ]:
        txt = txt.replace(a, b)
    return re.sub(r"\s+", " ", txt).strip()


def find_distritos_geo() -> Path:
    for p in GEO_CANDIDATES:
        if p.exists():
            return p
    raise FileNotFoundError("No se encontró GeoJSON/SHP de distritos en data/geo/ o data/processed/.")


def pick_var(ds: xr.Dataset) -> xr.DataArray:
    for name in ("precip", "piscop", "pr", "rainfall", "pp"):
        if name in ds.data_vars:
            return ds[name]
    return ds[next(iter(ds.data_vars))]


def pick_coord(da: xr.DataArray, candidates: list[str]) -> str:
    for c in candidates:
        if c in da.coords or c in da.dims:
            return c
    raise ValueError(f"Falta coordenada {candidates} en {list(da.coords)}")


def load_piura_distritos(geo_fp: Path) -> gpd.GeoDataFrame:
    gdf = gpd.read_file(geo_fp).to_crs("EPSG:4326")
    dep_col = next(
        (c for c in ["NOMBDEP", "DEPARTAMEN", "departamento", "DEP", "dep"] if c in gdf.columns),
        None,
    )
    dist_col = next(
        (c for c in ["NOMBDIST", "DISTRITO", "distrito", "DIST", "name"] if c in gdf.columns),
        None,
    )
    ubigeo_col = next((c for c in ["UBIGEO", "ubigeo", "IDDIST"] if c in gdf.columns), None)

    if dep_col:
        gdf = gdf[gdf[dep_col].map(norm_txt) == "PIURA"].copy()
    if gdf.empty:
        raise ValueError("No se encontraron distritos de PIURA en el archivo geográfico.")

    gdf["departamento"] = "PIURA"
    gdf["distrito"] = gdf[dist_col].map(norm_txt) if dist_col else gdf.index.astype(str)
    gdf["ubigeo"] = gdf[ubigeo_col].astype(str).str.strip() if ubigeo_col else ""
    return gdf[["ubigeo", "departamento", "distrito", "geometry"]].reset_index(drop=True)


def extract_window_or_clim(
    nc_fp: Path,
    clim_fp: Path | None,
    piura: gpd.GeoDataFrame,
    start_date: str = "2026-11-01",
    end_date: str = "2026-12-31",
) -> tuple[pd.DataFrame, str]:
    ds = xr.open_dataset(nc_fp)
    try:
        da = pick_var(ds)
        lat_name = pick_coord(da, ["latitude", "lat", "y"])
        lon_name = pick_coord(da, ["longitude", "lon", "x"])
        time_name = next((d for d in da.dims if d not in (lat_name, lon_name)), None)

        minx, miny, maxx, maxy = piura.total_bounds
        lat_vals = da[lat_name].values
        lat_slice = slice(miny - 0.2, maxy + 0.2) if float(lat_vals[0]) < float(lat_vals[-1]) else slice(maxy + 0.2, miny - 0.2)
        da_piura = da.sel({lat_name: lat_slice, lon_name: slice(minx - 0.2, maxx + 0.2)})

        used_source = f"obs_{nc_fp.name}"
        if time_name:
            times = pd.to_datetime(da_piura[time_name].values, errors="coerce")
            mask = (times >= pd.Timestamp(start_date)) & (times <= pd.Timestamp(end_date))
            if int(np.sum(mask)) > 0:
                da_win = da_piura.isel({time_name: np.where(mask)[0]})
                # Suma acumulada del periodo (si es serie diaria/mensual)
                grid_2d = da_win.sum(dim=time_name, skipna=True)
            else:
                used_source = f"fallback_clim_{clim_fp.name if clim_fp else nc_fp.name}"
                src_fp = clim_fp if (clim_fp and clim_fp.exists()) else nc_fp
                ds_c = ds if src_fp == nc_fp else xr.open_dataset(src_fp)
                da_c = pick_var(ds_c) if src_fp != nc_fp else da_piura
                t_c = next((d for d in da_c.dims if d not in (lat_name, lon_name)), None)
                if t_c and da_c.sizes[t_c] >= 12:
                    # Meses 11 y 12 (índices 10 y 11)
                    grid_2d = da_c.isel({t_c: [10, 11]}).sum(dim=t_c, skipna=True)
                else:
                    grid_2d = da_c.mean(dim=t_c, skipna=True) if t_c else da_c
                if src_fp != nc_fp:
                    ds_c.close()
        else:
            used_source = f"static_{nc_fp.name}"
            grid_2d = da_piura

        lats = np.asarray(grid_2d[lat_name].values, dtype=float)
        lons = np.asarray(grid_2d[lon_name].values, dtype=float)
        vals = np.asarray(grid_2d.values, dtype=float)
        if grid_2d.dims != (lat_name, lon_name):
            vals = np.transpose(vals, [grid_2d.dims.index(lat_name), grid_2d.dims.index(lon_name)])

        lon_g, lat_g = np.meshgrid(lons, lats)
        pts = gpd.GeoDataFrame(
            {
                "iy": np.repeat(np.arange(len(lats)), len(lons)),
                "ix": np.tile(np.arange(len(lons)), len(lats)),
            },
            geometry=gpd.points_from_xy(lon_g.ravel(), lat_g.ravel()),
            crs="EPSG:4326",
        )
        pts["precip_mm"] = vals[pts["iy"].values, pts["ix"].values]
        pts = pts[np.isfinite(pts["precip_mm"])].copy()

        joined = gpd.sjoin(piura, pts[["precip_mm", "geometry"]], how="left", predicate="contains")
        if joined["precip_mm"].isna().any():
            missing = piura[piura.index.isin(joined[joined["precip_mm"].isna()].index)]
            nearest = gpd.sjoin_nearest(missing, pts[["precip_mm", "geometry"]], how="left")
            joined = pd.concat([joined.dropna(subset=["precip_mm"]), nearest], ignore_index=True)

        res = (
            joined.groupby(["ubigeo", "departamento", "distrito"], as_index=False)["precip_mm"]
            .agg(precip_media_mm="mean", precip_max_mm="max", n_celdas="count")
        )
        res["precip_media_mm"] = res["precip_media_mm"].round(2)
        res["precip_max_mm"] = res["precip_max_mm"].round(2)
        res["periodo"] = f"{start_date}_a_{end_date}"
        res["fuente"] = used_source
        return res.sort_values("precip_media_mm", ascending=False), used_source
    finally:
        ds.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--nc", type=Path, default=RAW_DIR / "PISCOp_d.nc")
    parser.add_argument("--clim", type=Path, default=RAW_DIR / "PISCOp_clim2.nc")
    args = parser.parse_args()

    piura = load_piura_distritos(find_distritos_geo())
    df, src = extract_window_or_clim(args.nc, args.clim, piura)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    csv_fp = OUT_DIR / "piura_precip_nov_dic_2026.csv"
    json_fp = OUT_DIR / "piura_precip_nov_dic_2026.json"

    df.to_csv(csv_fp, index=False, encoding="utf-8-sig")
    json_fp.write_text(json.dumps(df.to_dict(orient="records"), ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] {len(df)} distritos de Piura -> {csv_fp} (fuente: {src})")


if __name__ == "__main__":
    main()