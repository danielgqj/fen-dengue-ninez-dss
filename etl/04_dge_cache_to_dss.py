import argparse
import json
from pathlib import Path
import geopandas as gpd
import pandas as pd
from shapely.geometry import Point

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CACHE = BASE_DIR / "scripts" / "dge_cdp" / ".cache" / "dge_2026_weekly"
GEO_FILE = BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson"
OUT_FILE = BASE_DIR / "data" / "processed" / "distritos_dss.json"


def _pts_to_records(pts: list, tipo: str, periodo: str, depa: str, fuente: str) -> list[dict]:
    rows = []
    for item in pts or []:
        if isinstance(item, dict):
            lat = item.get("lat")
            lon = item.get("lon", item.get("lng"))
            peso = item.get("peso", item.get("w", 1.0))
        elif isinstance(item, (list, tuple)) and len(item) >= 2:
            lat, lon = item[0], item[1]
            peso = item[2] if len(item) >= 3 and item[2] is not None else 1.0
        else:
            continue

        if lat is None or lon is None:
            continue

        rows.append({
            "departamento": depa,
            "periodo": periodo,
            "fuente_dge": fuente,
            "tipo": tipo,
            "casos": float(peso),
            "geometry": Point(float(lon), float(lat)),
        })
    return rows


def _load_distritos_gdf(geo_path: Path) -> gpd.GeoDataFrame:
    if not geo_path.exists():
        raise FileNotFoundError(f"No se encontró {geo_path}")

    dist_gdf = gpd.read_file(geo_path)
    cols_map = {c.lower().strip(): c for c in dist_gdf.columns}

    def _pick(candidates: list[str], default_val: str = "") -> pd.Series:
        for cand in candidates:
            col = cols_map.get(cand.lower())
            if col:
                return dist_gdf[col].astype(str).str.strip()
        return pd.Series([default_val] * len(dist_gdf), index=dist_gdf.index)

    ubigeo_s = _pick(["ubigeo", "cod_ubigeo", "idubigeo"]).str.zfill(6)
    nomdist_s = _pick(["nombdist", "distrito", "nomb_dist", "nombdistrito"], default_val="")
    nombprov_s = _pick(["nombprov", "provincia", "nomb_prov", "nombprovincia"], default_val="")
    nombdep_s = _pick(["nombdep", "departamento", "nomb_dep", "nombdepartamento"], default_val="")

    dist_gdf = dist_gdf.assign(
        ubigeo=ubigeo_s,
        nomdist=nomdist_s.where(nomdist_s != "", ubigeo_s),
        nombprov=nombprov_s,
        nombdep=nombdep_s,
    )[["ubigeo", "nombdist", "nombprov", "nombdep", "geometry"]]

    if dist_gdf.crs is None:
        dist_gdf = dist_gdf.set_crs("EPSG:4326")
    else:
        dist_gdf = dist_gdf.to_crs("EPSG:4326")
    return dist_gdf


def _payload_periodo(payload: dict, fallback_se: int | None = None) -> str:
    se_val = payload.get("se", fallback_se)
    if se_val is not None:
        return f"2026-W{int(se_val):02d}"
    start_d = str(payload.get("start_date") or "").strip()
    end_d = str(payload.get("end_date") or "").strip()
    if start_d and end_d:
        return f"{start_d}..{end_d}"
    return start_d or end_d or "2026-SIN-PERIODO"


def main() -> None:
    parser = argparse.ArgumentParser(description="Convierte caché DGE a distritos_dss.json")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--se", type=int, default=None, help="Filtrar una SE específica (ej. 49)")
    parser.add_argument("--input-json", type=Path, default=None, help="JSON anual/rango de extract_dge_2026.py")
    parser.add_argument("--geo-file", type=Path, default=GEO_FILE)
    parser.add_argument("--out", type=Path, default=OUT_FILE)
    args = parser.parse_args()

    dist_gdf = _load_distritos_gdf(args.geo_file)
    records: list[dict] = []

    if args.input_json is not None:
        if not args.input_json.exists():
            raise FileNotFoundError(f"No se encontró {args.input_json}")
        payload = json.loads(args.input_json.read_text(encoding="utf-8"))
        depa = str(payload.get("departamento") or args.input_json.stem).upper()
        periodo = _payload_periodo(payload, fallback_se=args.se)
        records.extend(_pts_to_records(payload.get("geo_pts"), "geo", periodo, depa, "dge_cdp_range"))
        records.extend(_pts_to_records(payload.get("ref_pts"), "ref", periodo, depa, "dge_cdp_range"))
    else:
        pattern = f"SE_{args.se:02d}.json" if args.se is not None else "SE_*.json"
        files = sorted(args.cache_dir.glob(f"*/{pattern}"))
        for fp in files:
            payload = json.loads(fp.read_text(encoding="utf-8"))
            depa = str(payload.get("departamento") or fp.parent.name).upper()
            periodo = _payload_periodo(payload, fallback_se=args.se)
            records.extend(_pts_to_records(payload.get("geo_pts"), "geo", periodo, depa, "dge_cdp_weekly"))
            records.extend(_pts_to_records(payload.get("ref_pts"), "ref", periodo, depa, "dge_cdp_weekly"))

    if not records:
        print(f"Sin registros para convertir; no se sobrescribió {args.out}")
        return

    pts_gdf = gpd.GeoDataFrame(records, crs="EPSG:4326")
    joined = gpd.sjoin(pts_gdf, dist_gdf, how="inner", predicate="intersects")
    if joined.empty:
        print(f"Ningún punto cayó dentro de {args.geo_file}; no se sobrescribió {args.out}")
        return

    periodo_actual = str(joined["periodo"].iloc[-1])
    sub = joined[joined["periodo"] == periodo_actual]

    geo_agg = (
        sub[sub["tipo"] == "geo"]
        .groupby(["ubigeo", "nombdist", "nombprov", "nombdep"], as_index=False)["casos"]
        .sum()
        .rename(columns={"casos": "casos_domicilio"})
    )
    ref_agg = (
        sub[sub["tipo"] == "ref"]
        .groupby("ubigeo", as_index=False)["casos"]
        .sum()
        .rename(columns={"casos": "casos_ref"})
    )

    # Incluye distritos que solo tuvieran puntos referenciales (evita perderlos)
    base_dist = sub[["ubigeo", "nombdist", "nombprov", "nombdep"]].drop_duplicates(subset=["ubigeo"])
    df = base_dist.merge(geo_agg[["ubigeo", "casos_domicilio"]], on="ubigeo", how="left")
    df = df.merge(ref_agg, on="ubigeo", how="left")
    df["casos_domicilio"] = df["casos_domicilio"].fillna(0.0)
    df["casos_ref"] = df["casos_ref"].fillna(0.0)

    total = df["casos_domicilio"] + df["casos_ref"]
    df["pct_geo_domicilio"] = (df["casos_domicilio"] / total.replace(0, pd.NA)).fillna(0.0).round(3)

    out_rows = []
    for _, r in df.sort_values("casos_domicilio", ascending=False).iterrows():
        casos_geo = int(round(r["casos_domicilio"]))
        out_rows.append({
            "ubigeo": r["ubigeo"],
            "departamento": r["nombdep"],
            "provincia": r["nombprov"],
            "distrito": r["nombdist"],
            "se": periodo_actual,
            "fuente_dge": str(sub["fuente_dge"].iloc[0]),
            "casos_domicilio": casos_geo,
            "casos_ref": int(round(r["casos_ref"])),
            "pct_geo_domicilio": float(r["pct_geo_domicilio"]),
            "colegios_afectados": 0,
            "uci_ocupacion_pct": 0.0,
            "lluvia_anomalia_mm": 0.0,
            "ipi": 0.0,
            "escenarios": {
                "bueno_6s": int(round(casos_geo * 1.15)),
                "regular_6s": int(round(casos_geo * 1.50)),
                "malo_6s": int(round(casos_geo * 2.10)),
            },
        })

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(out_rows, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Generado {args.out} con {len(out_rows)} distritos ({periodo_actual})")


if __name__ == "__main__":
    main()