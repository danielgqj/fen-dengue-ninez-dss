from __future__ import annotations

import json
from pathlib import Path
import pandas as pd

BASE = Path(r"C:\Users\asus 2\Documents\GitHub\fen-dengue-ninez-dss")
IN_CSV = BASE / "data" / "processed" / "cdc_piura_ninez" / "evolucion_distrito_sexo_edad.csv"
OUT_JSON = BASE / "web" / "data" / "fen_ninez_historico.json"

OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
df = pd.read_csv(IN_CSV)

df["ubigeo"] = df["ubigeo"].astype(str).str.zfill(6)
df["sexo"] = df["sexo"].astype(str).str.strip().str.upper()
df = df[df["sexo"].isin(["F", "M"])]

# Derivar departamento desde los 2 primeros dígitos del ubigeo si no viene en el CSV
dep_map = {"20": "PIURA"}  # Amplía este diccionario si agregas otros departamentos
df["departamento"] = df["ubigeo"].str[:2].map(dep_map).fillna("OTRO")

arbol: dict = {}
for (dep, prov, dist, ubigeo), g_ub in df.groupby(["departamento", "provincia", "distrito", "ubigeo"]):
    series = {}
    for ano, g_ano in g_ub.groupby("ano"):
        semanas = sorted(g_ano["semana"].unique().tolist())
        tot = g_ano.groupby("semana")["casos"].sum().reindex(semanas, fill_value=0).tolist()
        f_vals = g_ano[g_ano["sexo"] == "F"].groupby("semana")["casos"].sum().reindex(semanas, fill_value=0).tolist()
        m_vals = g_ano[g_ano["sexo"] == "M"].groupby("semana")["casos"].sum().reindex(semanas, fill_value=0).tolist()
        series[str(int(ano))] = {
            "semanas": [int(s) for s in semanas],
            "total": [int(x) for x in tot],
            "F": [int(x) for x in f_vals],
            "M": [int(x) for x in m_vals],
        }

    arbol.setdefault(dep, {}).setdefault(prov, {})[dist] = {
        "ubigeo": ubigeo,
        "series": series,
    }

OUT_JSON.write_text(json.dumps(arbol, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"Exportado: {OUT_JSON} ({OUT_JSON.stat().st_size / 1024:.1f} KB)")