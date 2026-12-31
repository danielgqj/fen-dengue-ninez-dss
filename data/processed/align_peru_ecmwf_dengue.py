from __future__ import annotations

import argparse
import json
import re
import unicodedata
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import xarray as xr

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_GRIB = BASE_DIR / "data" / "raw" / "ecmwf_open" / "ecmwf_piura_tp_7d.grib2"
HISTORY_DIR = BASE_DIR / "data" / "history"
OUT_DIR = BASE_DIR / "outputs"

GEO_CANDIDATES = [
    BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson",
    BASE_DIR / "data" / "processed" / "distritos_peru_simp.geojson",
]

DEP_MAP_INEI = {
    "01": "AMAZONAS",
    "02": "ANCASH",
    "03": "APURIMAC",
    "04": "AREQUIPA",
    "05": "AYACUCHO",
    "06": "CAJAMARCA",
    "07": "CALLAO",
    "08": "CUSCO",
    "09": "HUANCAVELICA",
    "10": "HUANUCO",
    "11": "ICA",
    "12": "JUNIN",
    "13": "LA LIBERTAD",
    "14": "LAMBAYEQUE",
    "15": "LIMA",
    "16": "LORETO",
    "17": "MADRE DE DIOS",
    "18": "MOQUEGUA",
    "19": "PASCO",
    "20": "PIURA",
    "21": "PUNO",
    "22": "SAN MARTIN",
    "23": "TACNA",
    "24": "TUMBES",
    "25": "UCAYALI",
}


def find_first(paths: list[Path]) -> Path | None:
    for p in paths:
        if p.exists():
            return p
    return None


def norm_txt(val: object) -> str:
    txt = str(val or "").strip().upper()
    txt = "".join(
        ch for ch in unicodedata.normalize("NFD", txt) if unicodedata.category(ch) != "Mn"
    )
    return re.sub(r"\s+", " ", txt).strip()


def load_history_panel(history_dir: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    manifest_fp = history_dir / "manifest_history.json"
    if not manifest_fp.exists():
        raise FileNotFoundError(f"No se encontró {manifest_fp}")

    manifest = json.loads(manifest_fp.read_text(encoding="utf-8"))
    dept_rows: list[dict] = []
    geo_rows: list[dict] = []

    for entry in manifest:
        slug = entry["slug"]
        se = entry.get("se", slug)
        se_dir = history_dir / slug

        res_fp = se_dir / "resumen_deptos.json"
        if res_fp.exists():
            raw = json.loads(res_fp.read_text(encoding="utf-8"))
            items = raw["records"] if isinstance(raw, dict) and "records" in raw else raw
            for r in items:
                dept = (
                    r.get("departamento")
                    or r.get("depto")
                    or r.get("region")
                    or r.get("nombre")
                    or ""
                )
                if r.get("casos_notificados") is not None:
                    casos = r.get("casos_notificados")
                elif r.get("casos") is not None:
                    casos = r.get("casos")
                else:
                    casos = r.get("geo_cases_sum", 0)

                notif = float(casos or 0)
                geo_sum = float(r.get("geo_cases_sum") or 0)
                geo_ref = float(r.get("casos_georreferenciados") or 0)
                cobertura_geo = (geo_ref / notif) if notif > 0 else np.nan

                dept_rows.append(
                    {
                        "se": se,
                        "slug": slug,
                        "start_date": r.get("start_date") or entry.get("start_date"),
                        "end_date": r.get("end_date") or entry.get("end_date"),
                        "departamento": norm_txt(dept),
                        "casos_notificados": notif,
                        "casos_georreferenciados": geo_ref,
                        "geo_cases_sum": geo_sum,
                        "cobertura_geo": cobertura_geo,
                    }
                )

        geo_fp = se_dir / "geo_pts.json"
        if geo_fp.exists():
            raw_g = json.loads(geo_fp.read_text(encoding="utf-8"))
            pts = raw_g["features"] if isinstance(raw_g, dict) and "features" in raw_g else raw_g
            for p in pts:
                props = p.get("properties", p) if isinstance(p, dict) else {}
                ub = props.get("ubigeo") or props.get("UBIGEO") or props.get("cod_ubigeo")
                if ub:
                    geo_rows.append(
                        {
                            "se": se,
                            "ubigeo": str(ub).strip().zfill(6),
                            "departamento": norm_txt(
                                props.get("departamento") or props.get("depto") or ""
                            ),
                            "casos": float(props.get("casos") or props.get("valor") or 1.0),
                        }
                    )

    return pd.DataFrame(dept_rows), pd.DataFrame(geo_rows)


def extract_peru_tp_7d(grib_fp: Path, geo_fp: Path) -> pd.DataFrame:
    if not grib_fp.exists():
        raise FileNotFoundError(f"No existe {grib_fp}")

    ds = xr.open_dataset(
        grib_fp,
        engine="cfgrib",
        backend_kwargs={"filter_by_keys": {"shortName": "tp"}},
    )
    try:
        da = ds["tp"] if "tp" in ds.data_vars else ds[next(iter(ds.data_vars))]
        lat_name = "latitude" if "latitude" in da.coords else "lat"
        lon_name = "longitude" if "longitude" in da.coords else "lon"

        lons = np.asarray(da[lon_name].values, dtype=float)
        if np.nanmax(lons) > 180:
            da = da.assign_coords({lon_name: ((da[lon_name] + 180) % 360) - 180}).sortby(
                lon_name
            )

        lats = np.asarray(da[lat_name].values, dtype=float)
        lat_slice = slice(1.0, -19.0) if lats[0] > lats[-1] else slice(-19.0, 1.0)
        da_pe = da.sel({lat_name: lat_slice, lon_name: slice(-82.0, -68.0)})

        vals_mm = np.asarray(da_pe.values, dtype=float)
        if "m" in str(da.attrs.get("units", "m")).lower():
            vals_mm = vals_mm * 1000.0

        step_dim = next((d for d in da_pe.dims if d not in (lat_name, lon_name)), None)
        tp_7d = np.take(vals_mm, -1, axis=da_pe.dims.index(step_dim)) if step_dim else vals_mm

        valid_min = str(da["valid_time"].values.min()) if "valid_time" in da.coords else ""
        valid_max = str(da["valid_time"].values.max()) if "valid_time" in da.coords else ""

        lat_p = np.asarray(da_pe[lat_name].values, dtype=float)
        lon_p = np.asarray(da_pe[lon_name].values, dtype=float)
        lon_g, lat_g = np.meshgrid(lon_p, lat_p)

        pts = gpd.GeoDataFrame(
            {"tp_7d_mm": tp_7d.ravel()},
            geometry=gpd.points_from_xy(lon_g.ravel(), lat_g.ravel()),
            crs="EPSG:4326",
        )
        pts = pts[np.isfinite(pts["tp_7d_mm"])]

        gdf = gpd.read_file(geo_fp).to_crs("EPSG:4326")
        ub_col = next(
            (c for c in ["UBIGEO", "ubigeo", "IDDIST", "cod_ubigeo"] if c in gdf.columns),
            None,
        )
        if not ub_col:
            raise ValueError("No se encontró columna UBIGEO en el GeoJSON nacional.")
        gdf["ubigeo"] = gdf[ub_col].astype(str).str.strip().str.zfill(6)

        joined = gpd.sjoin(pts, gdf[["ubigeo", "geometry"]], how="inner", predicate="intersects")
        agg = joined.groupby("ubigeo", as_index=False).agg(
            n_puntos_025=("tp_7d_mm", "count"),
            tp_7d_media_mm=("tp_7d_mm", "mean"),
            tp_7d_max_mm=("tp_7d_mm", "max"),
        )

        missing = gdf[~gdf["ubigeo"].isin(agg["ubigeo"])][["ubigeo", "geometry"]].copy()
        if not missing.empty:
            pts_proj = pts.to_crs("EPSG:32718")
            missing_proj = missing.to_crs("EPSG:32718").copy()
            missing_proj["geometry"] = missing_proj.geometry.centroid
            near = gpd.sjoin_nearest(missing_proj, pts_proj, how="left")
            near_agg = near.groupby("ubigeo", as_index=False).agg(
                n_puntos_025=("tp_7d_mm", "count"),
                tp_7d_media_mm=("tp_7d_mm", "mean"),
                tp_7d_max_mm=("tp_7d_mm", "max"),
            )
            agg = pd.concat([agg, near_agg], ignore_index=True)

        agg["fuente_lluvia"] = "ecmwf_ifs_0p25_tp_7d_forecast"
        agg["valid_time_min"] = valid_min
        agg["valid_time_max"] = valid_max
        return agg
    finally:
        ds.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--grib", type=Path, default=DEFAULT_GRIB)
    parser.add_argument("--geo", type=Path, default=find_first(GEO_CANDIDATES))
    parser.add_argument("--history", type=Path, default=HISTORY_DIR)
    args = parser.parse_args()

    if not args.geo or not args.geo.exists():
        raise FileNotFoundError("Pasa --geo con tu GeoJSON nacional de distritos.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    rain_df = extract_peru_tp_7d(args.grib, args.geo)
    rain_csv = OUT_DIR / "peru_ecmwf_tp_7d_distritos.csv"
    rain_df.to_csv(rain_csv, index=False, encoding="utf-8-sig")
    print(f"[OK] Lluvia nacional -> {rain_csv} ({len(rain_df)} distritos)")

    dept_df, geo_df = load_history_panel(args.history)
    panel_fp = OUT_DIR / "dengue_history_se_deptos.csv"
    dept_df.to_csv(panel_fp, index=False, encoding="utf-8-sig")
    print(f"[OK] Panel departamental -> {panel_fp} ({len(dept_df)} filas)")

    if not geo_df.empty:
        geo_agg = geo_df.groupby(["se", "ubigeo"], as_index=False)["casos"].sum()
        geo_fp_out = OUT_DIR / "dengue_history_se_ubigeo_pts.csv"
        geo_agg.to_csv(geo_fp_out, index=False, encoding="utf-8-sig")
        print(f"[OK] Agregado geo_pts -> {geo_fp_out} ({len(geo_agg)} filas)")

    if not dept_df.empty:
        rain = rain_df.copy()
        rain["dep_cod"] = rain["ubigeo"].str[:2]
        rain["departamento"] = rain["dep_cod"].map(DEP_MAP_INEI)
        rain_dep = rain.groupby("departamento", as_index=False)["tp_7d_media_mm"].mean()

        piv = dept_df.pivot_table(
            index="se",
            columns="departamento",
            values="casos_notificados",
            aggfunc="sum",
        ).fillna(0)

        rows = []
        for lag in range(0, min(6, len(piv))):
            se_row = piv.iloc[-1 - lag]
            merged = rain_dep.merge(
                se_row.rename("casos_notificados"),
                left_on="departamento",
                right_index=True,
                how="inner",
            )
            if len(merged) >= 3:
                x = merged["tp_7d_media_mm"].to_numpy(dtype=float)
                y = merged["casos_notificados"].to_numpy(dtype=float)
                pearson = (
                    float(np.corrcoef(x, y)[0, 1])
                    if np.std(x) > 0 and np.std(y) > 0
                    else np.nan
                )
                rx = pd.Series(x).rank()
                ry = pd.Series(y).rank()
                spearman = (
                    float(rx.corr(ry, method="pearson"))
                    if rx.std(ddof=0) > 0 and ry.std(ddof=0) > 0
                    else np.nan
                )
                rows.append(
                    {
                        "lag_semanas": lag,
                        "se_evaluada": se_row.name,
                        "n_deptos": len(merged),
                        "pearson": pearson,
                        "spearman": spearman,
                    }
                )

        corr_df = pd.DataFrame(rows)
        corr_fp = OUT_DIR / "peru_corr_deptos_ecmwf_dengue.csv"
        corr_df.to_csv(corr_fp, index=False, encoding="utf-8-sig")
        print(f"[OK] Correlación departamental (screening) -> {corr_fp}")
        if not corr_df.empty:
            print(corr_df.to_string(index=False))

        ultima_se = dept_df["se"].dropna().sort_values().iloc[-1]
        ult_dept = dept_df[dept_df["se"] == ultima_se].merge(
            rain_dep, on="departamento", how="left"
        )
        compact_fp = OUT_DIR / "screening_ecmwf_dengue_compact.json"
        compact_fp.write_text(
            json.dumps(ult_dept.to_dict(orient="records"), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"[OK] Resumen compacto -> {compact_fp}")


if __name__ == "__main__":
    main()