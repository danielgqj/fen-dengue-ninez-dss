from __future__ import annotations

import argparse
from pathlib import Path
import pandas as pd

BASE_DIR = Path(r"C:\Users\asus 2\Documents\GitHub\fen-dengue-ninez-dss")
DEFAULT_CSV = BASE_DIR / "data" / "raw" / "datos_abiertos_vigilancia_dengue_2000_2025_0.csv"
DEFAULT_OUT = BASE_DIR / "data" / "processed" / "cdc_piura_ninez"


def resolver_csv(csv_path: Path) -> Path:
    if csv_path.exists():
        return csv_path
    raw_dir = csv_path.parent
    if raw_dir.exists():
        candidatos = sorted(raw_dir.glob("datos_abiertos_vigilancia_dengue_*.csv"))
        if candidatos:
            return candidatos[0]
    raise FileNotFoundError(f"No se encontró el CSV en: {csv_path}")


def edad_a_anios(df: pd.DataFrame) -> pd.Series:
    edad = pd.to_numeric(df["edad"], errors="coerce")
    tipo = df["tipo_edad"].astype(str).str.strip().str.upper()
    factores = {"A": 1.0, "M": 1.0 / 12.0, "D": 1.0 / 365.25}
    mult = tipo.map(factores)
    return edad * mult


def main() -> None:
    parser = argparse.ArgumentParser(description="Procesa CSV CDC dengue para niñez en Piura.")
    parser.add_argument("--csv-path", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--anios", nargs="+", type=int, default=[2017, 2023, 2024, 2025])
    parser.add_argument("--edad-max", type=float, default=11.0, help="Corte superior en años (ej. 11 o 14)")
    parser.add_argument("--chunksize", type=int, default=250_000)
    args = parser.parse_args()

    csv_file = resolver_csv(args.csv_path)
    out_dir = args.out_dir if args.out_dir.is_absolute() else BASE_DIR / args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    usecols = [
        "departamento", "provincia", "distrito", "ubigeo",
        "ano", "semana", "diagnostic", "tipo_dx",
        "edad", "tipo_edad", "sexo",
    ]

    chunks: list[pd.DataFrame] = []
    for chunk in pd.read_csv(csv_file, usecols=usecols, chunksize=args.chunksize, low_memory=False):
        dep = chunk["departamento"].astype(str).str.strip().str.upper()
        ano = pd.to_numeric(chunk["ano"], errors="coerce")
        sub = chunk[(dep == "PIURA") & (ano.isin(args.anios))].copy()
        if sub.empty:
            continue

        sub["ano"] = ano.loc[sub.index].astype(int)
        sub["semana"] = pd.to_numeric(sub["semana"], errors="coerce").fillna(0).astype(int)
        sub["ubigeo"] = sub["ubigeo"].astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(6)
        sub["tipo_dx"] = sub["tipo_dx"].astype(str).str.strip().str.upper()
        sub["sexo"] = (
            sub["sexo"]
            .astype(str)
            .str.strip()
            .str.upper()
            .replace({"": "SIN_DATO", "NAN": "SIN_DATO"})
        )
        sub["edad_anios"] = edad_a_anios(sub)

        # Excluir descartados si existe la marca
        sub = sub[sub["tipo_dx"] != "D"]
        # Filtrar niñez
        sub = sub[(sub["edad_anios"] >= 0) & (sub["edad_anios"] <= args.edad_max)]
        sub["grupo_ninez"] = pd.cut(
            sub["edad_anios"],
            bins=[-0.01, 0.99, 5.99, 11.99, 17.99, 200],
            labels=["<1a", "1-5a", "6-11a", "12-17a", "18+"],
        )
        chunks.append(sub)

    if not chunks:
        raise RuntimeError("No se encontraron filas de Piura para los años solicitados.")

    df = pd.concat(chunks, ignore_index=True)
    df.to_parquet(out_dir / "piura_ninez_filtrada.parquet", index=False)

    # 1. Evolución anual/semanal por distrito, sexo y grupo etario
    evol = (
        df.groupby(["ano", "semana", "ubigeo", "provincia", "distrito", "sexo", "grupo_ninez"], observed=False)
        .size()
        .reset_index(name="casos")
    )
    evol.to_csv(out_dir / "evolucion_distrito_sexo_edad.csv", index=False)

    # 2. Resumen por año, distrito y sexo (incluye 2017 FEN y 2023 Yaku)
    resumen = (
        df.groupby(["ano", "ubigeo", "distrito", "sexo"], observed=False)
        .size()
        .unstack(fill_value=0)
        .reset_index()
    )
    resumen.to_csv(out_dir / "resumen_anual_distrito_sexo.csv", index=False)

    print(f"Fuente: {csv_file}")
    print(f"Listo: {len(df)} registros infantiles en {out_dir}")


if __name__ == "__main__":
    main()