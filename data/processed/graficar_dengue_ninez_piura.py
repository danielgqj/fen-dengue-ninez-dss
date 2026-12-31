from __future__ import annotations

from pathlib import Path
import matplotlib.pyplot as plt
import pandas as pd

IN_CSV = Path("data/processed/cdc_piura_ninez/evolucion_distrito_sexo_edad.csv")
OUT_DIR = Path("data/processed/cdc_piura_ninez/graficos")
OUT_DIR.mkdir(parents=True, exist_ok=True)

df = pd.read_csv(IN_CSV)

# 1. Evolución semanal comparada por año (total niños Piura)
fig, ax = plt.subplots(figsize=(11, 5))
sem = df.groupby(["ano", "semana"], as_index=False)["casos"].sum()
for ano, sub in sem.groupby("ano"):
    sub = sub.sort_values("semana")
    ax.plot(sub["semana"], sub["casos"], marker="o", markersize=3, linewidth=2, label=str(ano))
ax.set_title("Evolución semanal de dengue en niños (Piura) - Años seleccionados")
ax.set_xlabel("Semana epidemiológica")
ax.set_ylabel("Casos")
ax.set_xlim(1, 53)
ax.grid(True, alpha=0.3)
ax.legend(title="Año")
fig.tight_layout()
fig.savefig(OUT_DIR / "01_evolucion_semanal_anios.png", dpi=150)
plt.close(fig)

# 2. Casos por grupo etario y sexo (total acumulado de los años filtrados)
fig, ax = plt.subplots(figsize=(8, 5))
gs = df.groupby(["grupo_ninez", "sexo"], as_index=False)["casos"].sum()
piv_gs = gs.pivot(index="grupo_ninez", columns="sexo", values="casos").fillna(0)
orden = [g for g in ["<1a", "1-5a", "6-11a", "12-17a"] if g in piv_gs.index]
piv_gs = piv_gs.loc[orden]
piv_gs.plot(kind="bar", ax=ax, width=0.7)
ax.set_title("Casos de dengue en niños (Piura) por grupo de edad y sexo")
ax.set_xlabel("Grupo de edad")
ax.set_ylabel("Casos")
ax.tick_params(axis="x", rotation=0)
ax.grid(True, axis="y", alpha=0.3)
fig.tight_layout()
fig.savefig(OUT_DIR / "02_edad_sexo.png", dpi=150)
plt.close(fig)

# 3. Top 12 distritos (comparando 2017 vs 2023 Yaku)
fig, ax = plt.subplots(figsize=(11, 6))
sub_dist = df[df["ano"].isin([2017, 2023])]
top_names = (
    sub_dist.groupby("distrito")["casos"].sum()
    .sort_values(ascending=False)
    .head(12)
    .index
)
piv_d = (
    sub_dist[sub_dist["distrito"].isin(top_names)]
    .groupby(["distrito", "ano"], as_index=False)["casos"].sum()
    .pivot(index="distrito", columns="ano", values="casos")
    .fillna(0)
)
piv_d["total"] = piv_d.sum(axis=1)
piv_d = piv_d.sort_values("total", ascending=True).drop(columns=["total"])
piv_d.plot(kind="barh", ax=ax, width=0.8)
ax.set_title("Top 12 distritos de Piura - Dengue en niños (2017 vs 2023 Yaku)")
ax.set_xlabel("Casos")
ax.set_ylabel("")
ax.grid(True, axis="x", alpha=0.3)
fig.tight_layout()
fig.savefig(OUT_DIR / "03_top_distritos_2017_2023.png", dpi=150)
plt.close(fig)

print(f"Gráficos guardados en: {OUT_DIR}")