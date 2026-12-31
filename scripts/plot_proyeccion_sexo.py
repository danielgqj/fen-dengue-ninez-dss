import json
from pathlib import Path
import matplotlib.pyplot as plt
import pandas as pd

IN_JSON = Path("web/data/proyeccion_ninez_6s_hibrida.json")
OUT_PNG = Path("reports/proyeccion_ninez_6s_top5_distritos_sexo.png")

raw = json.loads(IN_JSON.read_text(encoding="utf-8"))
rows = []
for ubigeo, item in raw.items():
    f_val = int(round(item.get("proy_F_6s", 0)))
    m_val = int(round(item.get("proy_M_6s", 0)))
    rows.append({
        "ubigeo": str(ubigeo).zfill(6),
        "departamento": item.get("departamento", "SIN_DEP"),
        "provincia": item.get("provincia", ""),
        "distrito": item.get("distrito", ubigeo),
        "proy_F_6s": f_val,
        "proy_M_6s": m_val,
        "total_sexo": f_val + m_val,
    })

df = pd.DataFrame(rows)

# Top 5 distritos por proyección total (F + M)
top5 = (
    df.sort_values("total_sexo", ascending=False)
    .head(5)
    .sort_values("total_sexo", ascending=True)
    .reset_index(drop=True)
)

OUT_PNG.parent.mkdir(parents=True, exist_ok=True)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 6.2), gridspec_kw={"width_ratios": [1.65, 1]})
fig.patch.set_facecolor("white")

# Panel 1: Top 5 distritos apilados por sexo
y_pos = range(len(top5))
ax1.barh(y_pos, top5["proy_F_6s"], color="#e11d48", height=0.58, label="Femenino (F)")
ax1.barh(
    y_pos,
    top5["proy_M_6s"],
    left=top5["proy_F_6s"],
    color="#0284c7",
    height=0.58,
    label="Masculino (M)",
)

max_top5 = max(1, int(top5["total_sexo"].max())) if len(top5) else 1
ax1.set_xlim(0, max_top5 * 1.18)

for i, r in top5.iterrows():
    tot = int(r["total_sexo"])
    ax1.text(tot + max_top5 * 0.015, i, f"{tot:,}", va="center", fontsize=9, fontweight="bold", color="#0f172a")

labels_top5 = [f"{r['distrito']} ({r['provincia']})" for _, r in top5.iterrows()]
ax1.set_yticks(list(y_pos))
ax1.set_yticklabels(labels_top5, fontsize=9.5)
ax1.set_xlabel("Casos proyectados a 6 semanas (0–11a, enteros)")
ax1.set_title("Top 5 distritos con mayor proyección 6s por sexo", fontsize=11, fontweight="bold")
ax1.grid(axis="x", linestyle="--", alpha=0.35)
ax1.legend(loc="lower right", frameon=True)

# Panel 2: Balance por sexo del Top 5 (con margen superior para evitar choque con el título)
tot_f_top5 = int(top5["proy_F_6s"].sum())
tot_m_top5 = int(top5["proy_M_6s"].sum())
tot_all_top5 = max(1, tot_f_top5 + tot_m_top5)
max_bar = max(tot_f_top5, tot_m_top5, 1)

ax2.bar(["Femenino (F)", "Masculino (M)"], [tot_f_top5, tot_m_top5], color=["#e11d48", "#0284c7"], width=0.52)
ax2.set_ylim(0, max_bar * 1.25)
ax2.set_title("Balance en Top 5 distritos (0–11a)", fontsize=11, fontweight="bold", pad=12)
ax2.set_ylabel("Casos acumulados 6s")
ax2.grid(axis="y", linestyle="--", alpha=0.35)

for idx, val in enumerate([tot_f_top5, tot_m_top5]):
    pct = (val / tot_all_top5) * 100
    ax2.text(idx, val + max_bar * 0.03, f"{val:,}\n({pct:.1f}%)", ha="center", va="bottom", fontsize=9.5, fontweight="bold")

fig.suptitle("Modelo híbrido SE 25–51 × Histórico FEN suavizado · Top 5 distritos", fontsize=12, y=0.98)
plt.tight_layout(rect=[0, 0, 1, 0.94])
plt.savefig(OUT_PNG, dpi=180)
print(f"Gráfico guardado en {OUT_PNG}")
print(top5[["ubigeo", "distrito", "provincia", "proy_F_6s", "proy_M_6s", "total_sexo"]].to_string(index=False))