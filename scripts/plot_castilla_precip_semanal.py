from __future__ import annotations

import argparse
from pathlib import Path

import geopandas as gpd
import matplotlib.pyplot as plt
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

CASTILLA_UBIGEO = "200104"


def find_geo() -> Path:
    for p in GEO_CANDIDATES:
        if p.exists():
            return p
    raise FileNotFoundError("No se encontró el GeoJSON de distritos en data/geo/ ni data/processed/.")


def load_castilla_geom(geo_fp: Path) -> gpd.GeoDataFrame:
    gdf = gpd.read_file(geo_fp).to_crs("EPSG:4326")
    ub_col = next((c for c in ["UBIGEO", "ubigeo", "IDDIST", "cod_ubigeo"] if c in gdf.columns), None)
    if ub_col:
        gdf["_ub"] = gdf[ub_col].astype(str).str.strip().str.zfill(6)
        sub = gdf[gdf["_ub"] == CASTILLA_UBIGEO].copy()
        if not sub.empty:
            return sub[["_ub", "geometry"]].rename(columns={"_ub": "ubigeo"})

    dist_col = next((c for c in ["NOMBDIST", "DISTRITO", "distrito", "DIST", "name"] if c in gdf.columns), None)
    dep_col = next((c for c in ["NOMBDEP", "DEPARTAMEN", "departamento", "DEP"] if c in gdf.columns), None)
    if dist_col:
        mask = gdf[dist_col].astype(str).str.upper().str.contains("CASTILLA", na=False)
        if dep_col:
            mask &= gdf[dep_col].astype(str).str.upper().str.contains("PIURA", na=False)
        sub = gdf[mask].copy()
        if not sub.empty:
            sub["ubigeo"] = CASTILLA_UBIGEO
            return sub[["ubigeo", "geometry"]]

    raise ValueError("No se encontró el polígono de Castilla (UBIGEO 200104) en el GeoJSON.")


def pick_var(ds: xr.Dataset) -> xr.DataArray:
    for name in ("precip", "piscop", "pr", "rainfall", "pp"):
        if name in ds.data_vars:
            return ds[name]
    return ds[next(iter(ds.data_vars))]


def pick_coord(da: xr.DataArray, candidates: list[str]) -> str:
    for c in candidates:
        if c in da.coords or c in da.dims:
            return c
    raise ValueError(f"Falta coordenada entre {candidates}")


def extract_castilla_weekly(
    nc_fp: Path,
    castilla_gdf: gpd.GeoDataFrame,
    start_date: str = "2026-11-01",
    end_date: str = "2026-12-31",
) -> tuple[pd.DataFrame, str]:
    ds = xr.open_dataset(nc_fp)
    try:
        da = pick_var(ds)
        lat_name = pick_coord(da, ["latitude", "lat", "y"])
        lon_name = pick_coord(da, ["longitude", "lon", "x"])
        time_name = next((d for d in da.dims if d not in (lat_name, lon_name)), None)

        minx, miny, maxx, maxy = castilla_gdf.total_bounds
        lat_vals = da[lat_name].values
        lat_slice = (
            slice(miny - 0.15, maxy + 0.15)
            if float(lat_vals[0]) < float(lat_vals[-1])
            else slice(maxy + 0.15, miny - 0.15)
        )
        da_sub = da.sel({lat_name: lat_slice, lon_name: slice(minx - 0.15, maxx + 0.15)})

        lats = np.asarray(da_sub[lat_name].values, dtype=float)
        lons = np.asarray(da_sub[lon_name].values, dtype=float)
        lon_g, lat_g = np.meshgrid(lons, lats)
        pts = gpd.GeoDataFrame(
            {"iy": np.repeat(np.arange(len(lats)), len(lons)), "ix": np.tile(np.arange(len(lons)), len(lats))},
            geometry=gpd.points_from_xy(lon_g.ravel(), lat_g.ravel()),
            crs="EPSG:4326",
        )
        inside = gpd.sjoin(pts, castilla_gdf, how="inner", predicate="intersects")
        if inside.empty:
            inside = gpd.sjoin_nearest(pts, castilla_gdf, how="inner")

        iy = inside["iy"].values
        ix = inside["ix"].values

        # Serie diaria real si existe el rango 2026-11-01 a 2026-12-31
        if time_name:
            times = pd.to_datetime(da_sub[time_name].values, errors="coerce")
            mask = (times >= pd.Timestamp(start_date)) & (times <= pd.Timestamp(end_date))
            if int(np.sum(mask)) >= 7:
                da_win = da_sub.isel({time_name: np.where(mask)[0]})
                vals = np.asarray(da_win.values, dtype=float)
                # Reordenar a (time, lat, lon)
                if da_win.dims != (time_name, lat_name, lon_name):
                    vals = np.transpose(
                        vals,
                        [da_win.dims.index(time_name), da_win.dims.index(lat_name), da_win.dims.index(lon_name)],
                    )
                daily_mean = np.nanmean(vals[:, iy, ix], axis=1)
                daily_max = np.nanmax(vals[:, iy, ix], axis=1)
                df_d = pd.DataFrame(
                    {
                        "fecha": pd.to_datetime(da_win[time_name].values),
                        "precip_media_mm": daily_mean,
                        "precip_max_mm": daily_max,
                    }
                )
                iso = df_d["fecha"].dt.isocalendar()
                df_d["se_label"] = "SE " + iso["week"].astype(str).str.zfill(2) + "-" + iso["year"].astype(str)
                weekly = (
                    df_d.groupby("se_label", as_index=False)
                    .agg(
                        fecha_inicio=("fecha", "min"),
                        fecha_fin=("fecha", "max"),
                        dias=("fecha", "count"),
                        precip_media_mm=("precip_media_mm", "sum"),
                        precip_max_mm=("precip_max_mm", "sum"),
                    )
                    .sort_values("fecha_inicio")
                )
                return weekly, f"obs_diaria_{nc_fp.name}"

            # Fallback honesto a climatología mensual (nov=idx 10, dic=idx 11)
            if da_sub.sizes[time_name] >= 12:
                vals = np.asarray(da_sub.isel({time_name: [10, 11]}).values, dtype=float)
                if da_sub.dims != (time_name, lat_name, lon_name):
                    vals = np.transpose(
                        vals,
                        [da_sub.dims.index(time_name), da_sub.dims.index(lat_name), da_sub.dims.index(lon_name)],
                    )
                nov_mm = float(np.nanmean(vals[0, iy, ix]))
                dic_mm = float(np.nanmean(vals[1, iy, ix]))
                rows = []
                for se, f_ini, f_fin, mm in [
                    ("SE 44-2026", "2026-11-01", "2026-11-01", nov_mm / 4.33),
                    ("SE 45-2026", "2026-11-02", "2026-11-08", nov_mm / 4.33),
                    ("SE 46-2026", "2026-11-09", "2026-11-15", nov_mm / 4.33),
                    ("SE 47-2026", "2026-11-16", "2026-11-22", nov_mm / 4.33),
                    ("SE 48-2026", "2026-11-23", "2026-11-29", nov_mm / 4.33),
                    ("SE 49-2026", "2026-11-30", "2026-12-06", dic_mm / 4.33),
                    ("SE 50-2026", "2026-12-07", "2026-12-13", dic_mm / 4.33),
                    ("SE 51-2026", "2026-12-14", "2026-12-20", dic_mm / 4.33),
                    ("SE 52-2026", "2026-12-21", "2026-12-27", dic_mm / 4.33),
                    ("SE 53-2026", "2026-12-28", "2026-12-31", dic_mm / 4.33),
                ]:
                    rows.append(
                        {
                            "se_label": se,
                            "fecha_inicio": f_ini,
                            "fecha_fin": f_fin,
                            "dias": 7,
                            "precip_media_mm": round(mm, 2),
                            "precip_max_mm": round(mm, 2),
                        }
                    )
                return pd.DataFrame(rows), f"fallback_clim_mensual_div4.33_{nc_fp.name}"

        raise ValueError("El NetCDF no tiene dimensión temporal diaria ni climatología de 12 meses.")
    finally:
        ds.close()


def plot_weekly(df: pd.DataFrame, fuente: str, out_png: Path) -> None:
    plt.style.use("dark_background")
    fig, ax = plt.subplots(figsize=(12.5, 5.8))
    fig.patch.set_facecolor("#0d1117")
    ax.set_facecolor("#161b22")

    x = np.arange(len(df))
    bars = ax.bar(x, df["precip_media_mm"], color="#e63946", edgecolor="#ffccd5", linewidth=0.7, width=0.62, label="Media semanal (mm)")
    if "precip_max_mm" in df.columns and not fuente.startswith("fallback_clim"):
        ax.plot(x, df["precip_max_mm"], color="#ffd166", marker="o", linewidth=1.8, label="Máx. celda semanal (mm)")

    top = max(float(df["precip_media_mm"].max()), 1.0)
    for bar, v in zip(bars, df["precip_media_mm"]):
        ax.text(bar.get_x() + bar.get_width() / 2, v + top * 0.02, f"{v:.1f}", ha="center", va="bottom", fontsize=9, fontweight="bold")

    ax.set_xticks(x)
    ax.set_xticklabels(df["se_label"], rotation=20, ha="right", fontsize=9.5)
    ax.set_ylabel("Precipitación semanal acumulada (mm)")
    ax.set_ylim(0, top * 1.25)
    ax.grid(axis="y", linestyle="--", alpha=0.25)
    ax.legend(loc="upper left", fontsize=9, facecolor="#0d1117", edgecolor="#30363d")

    es_fallback = fuente.startswith("fallback_clim")
    nota = "FALLBACK CLIMATOLÓGICO (no es lluvia semanal observada)" if es_fallback else "SERIE DIARIA AGRUPADA POR SE"
    ax.set_title(f"Castilla (UBIGEO 200104) — Acumulado semanal nov–dic 2026\n{fuente} | {nota}", fontsize=12, fontweight="bold", pad=12)

    plt.tight_layout()
    out_png.parent.mkdir(parents=True, exist_ok=True)
    plt.savefig(out_png, dpi=180, facecolor=fig.get_facecolor())
    print(f"[OK] Gráfico guardado en {out_png}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--nc", type=Path, default=RAW_DIR / "PISCOp_d.nc")
    args = parser.parse_args()

    if not args.nc.exists():
        raise FileNotFoundError(f"No existe {args.nc}. Pasa --nc con la ruta a tu PISCOp_d.nc o PISCOp_clim2.nc.")

    castilla = load_castilla_geom(find_geo())
    df, fuente = extract_castilla_weekly(args.nc, castilla)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    csv_fp = OUT_DIR / "castilla_precip_semanal_nov_dic_2026.csv"
    png_fp = OUT_DIR / "castilla_precip_semanal_chart.png"
    df.to_csv(csv_fp, index=False, encoding="utf-8-sig")
    print(f"[OK] CSV semanal -> {csv_fp} (fuente: {fuente})")
    plot_weekly(df, fuente, png_fp)


if __name__ == "__main__":
    main()