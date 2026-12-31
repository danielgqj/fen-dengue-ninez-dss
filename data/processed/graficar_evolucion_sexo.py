from __future__ import annotations

from pathlib import Path
import matplotlib.pyplot as plt
import pandas as pd

BASE_DIR = Path(r"C:\Users\asus 2\Documents\GitHub\fen-dengue-ninez-dss\data\processed\cdc_piura_ninez")
IN_CSV = BASE_DIR / "evolucion_distrito_sexo_edad.csv"
OUT_DIR = BASE_DIR / "graficos"
OUT_DIR.mkdir(parents=True, exist_ok=True)

df = pd.read_csv(IN_CSV)
df["sexo"] = df["sexo"].astype(str).str.strip().str.upper()
df = df[df["sexo"].isin(["F", "M"])]

# 1. Dos paneles lado a lado (recomendado para reunión/informe)
sexos = [("F", "Femenino"), ("M", "Masculino")]
anos = sorted(df["ano"].unique())
ymax = (
    df.groupby(["sexo", "ano", "semana"])["casos"]
    .sum()
    .max()
)

fig, axes = plt.subplots(1, 2, figsize=(16, 6), sharey=True)
for ax, (cod, etiqueta) in zip(axes, sexos):
    sub_sexo = df[df["sexo"] == cod]
    sem = sub_sexo.groupby(["ano", "semana"], as_index=False)["casos"].sum()
    for ano in anos:
        g = sem[sem["ano"] == ano].sort_values("semana")
        ax.plot(g["semana"], g["casos"], marker="o", markersize=3, linewidth=2, label=str(ano))
    ax.set_title(f"Niñez (Piura) — {etiqueta}")
    ax.set_xlabel("Semana epidemiológica")
    ax.set_xlim(1, 53)
    ax.set_ylim(0, ymax * 1.06 if pd.notna(ymax) else None)
    ax.grid(True, alpha=0.3)
    ax.legend(title="Año")

axes[0].set_ylabel("Casos")
fig.suptitle("Evolución semanal de dengue en niños (Piura) por sexo", fontsize=14)
fig.tight_layout()
fig.savefig(OUT_DIR / "01b_evolucion_semanal_por_sexo_panel.png", dpi=150)
plt.close(fig)

# 2. Una sola figura comparativa (sólida = Femenino, punteada = Masculino)
fig, ax = plt.subplots(figsize=(13, 6))
colores = {2017: "#1f77b4", 2023: "#ff7f0e", 2024: "#2ca02c", 2025: "#d62728"}
for ano in anos:
    c = colores.get(ano)
    for cod, ls, tag in [("F", "-", "F"), ("M", "--", "M")]:
        g = (
            df[(df["ano"] == ano) & (df["sexo"] == cod)]
            .groupby("semana", as_index=False)["casos"]
            .sum()
            .sort_values("semana")
        )
        ax.plot(g["semana"], g["casos"], linestyle=ls, marker="o", markersize=2.5, linewidth=1.8, color=c, label=f"{ano} ({tag})")

ax.set_title("Evolución semanal de dengue en niños (Piura) — Femenino (-) vs Masculino (--)")
ax.set_xlabel("Semana epidemiológica")
ax.set_ylabel("Casos")
ax.set_xlim(1, 53)
ax.grid(True, alpha=0.3)
ax.legend(ncol=2, title="Año / Sexo")
fig.tight_layout()
fig.savefig(OUT_DIR / "01c_evolucion_semanal_sexo_combinado.png", dpi=150)
plt.close(fig)

print(f"Listo en: {OUT_DIR}")