import json
import re
from pathlib import Path
import numpy as np
import pandas as pd

HIST_DIR = Path("data/history")
FEN_JSON = Path("web/data/fen_ninez_historico.json")
OUT_JSON = Path("web/data/proyeccion_ninez_6s_hibrida.json")

SE_MIN = 25
SE_MAX = 51
K_SEX = 30.0  # Suavizado empírico hacia la proporción departamental F/M


def norm_dep(val: str) -> str:
    return str(val or "").strip().upper().replace(" ", "_")


def se_num(folder_name: str) -> int:
    m = re.search(r"se_(\d+)_", folder_name)
    return int(m.group(1)) if m else -1


def round_largest_remainder(total: int, weights: dict[str, float]) -> dict[str, int]:
    """Redondea por restos mayores para que la suma sea exacta."""
    if total <= 0 or not weights:
        return {k: 0 for k in weights}
    w_sum = sum(max(0.0, float(v)) for v in weights.values())
    if w_sum <= 0:
        n = len(weights)
        base = total // n
        rem = total % n
        out = {k: base for k in weights}
        for k in list(weights.keys())[:rem]:
            out[k] += 1
        return out

    raw = {k: total * (max(0.0, float(v)) / w_sum) for k, v in weights.items()}
    floors = {k: int(np.floor(v)) for k, v in raw.items()}
    diff = total - sum(floors.values())
    order = sorted(weights.keys(), key=lambda k: raw[k] - floors[k], reverse=True)
    for k in order[:diff]:
        floors[k] += 1
    return floors


def main() -> None:
    if not HIST_DIR.exists():
        raise FileNotFoundError(f"No existe {HIST_DIR}")
    if not FEN_JSON.exists():
        raise FileNotFoundError(f"No existe {FEN_JSON}")

    cortes = sorted(
        [p for p in HIST_DIR.iterdir() if p.is_dir() and p.name.startswith("se_")],
        key=lambda p: se_num(p.name),
    )
    cortes = [p for p in cortes if SE_MIN <= se_num(p.name) <= SE_MAX]
    if not cortes:
        raise RuntimeError(f"No se encontraron cortes entre SE {SE_MIN} y SE {SE_MAX} en {HIST_DIR}")

    # 1. Series departamentales SE 25-51 desde resumen_deptos.json
    dep_series: dict[str, list[tuple[int, float]]] = {}
    for corte in cortes:
        res_path = corte / "resumen_deptos.json"
        if not res_path.exists():
            continue
        rows = json.loads(res_path.read_text(encoding="utf-8"))
        se_idx = se_num(corte.name)
        for r in rows:
            dep = norm_dep(r.get("departamento"))
            if not dep:
                continue
            val = r.get("casos_notificados")
            if val is None:
                val = r.get("geo_cases_sum", 0)
            dep_series.setdefault(dep, []).append((se_idx, float(val or 0)))

    # 2. Proyección total departamental a +6 semanas (tendencia acotada + bandas)
    dep_proy_6s: dict[str, dict] = {}
    for dep, pts in dep_series.items():
        pts.sort(key=lambda x: x[0])
        ys = np.array([v for _, v in pts], dtype=float)
        last_val = float(ys[-1]) if len(ys) else 0.0
        ventana = ys[-6:] if len(ys) >= 6 else ys
        if len(ventana) >= 2:
            pendiente = float(np.polyfit(np.arange(len(ventana)), ventana, 1)[0])
            pendiente = float(np.clip(pendiente, -last_val * 0.15, last_val * 0.25))
        else:
            pendiente = 0.0

        reg = max(0.0, last_val * 6.0 + pendiente * 21.0)
        bueno = max(0.0, reg * 0.75)
        malo = max(reg, reg * 1.35)
        dep_proy_6s[dep] = {
            "ultimo_se": pts[-1][0] if pts else SE_MAX,
            "ultimo_casos": int(round(last_val)),
            "bueno_6s": int(round(bueno)),
            "regular_6s": int(round(reg)),
            "malo_6s": int(round(malo)),
        }

    # 3. Histórico distrital FEN (0-11a)
    fen_data = json.loads(FEN_JSON.read_text(encoding="utf-8"))
    dist_records = []
    for dep, provs in fen_data.items():
        dep_k = norm_dep(dep)
        for prov, dists in (provs or {}).items():
            for dist, obj in (dists or {}).items():
                ub = str(obj.get("ubigeo", "")).strip().zfill(6)
                tot = f_sum = m_sum = 0
                for s in (obj.get("series") or {}).values():
                    tot += sum(s.get("total", []) or [])
                    f_sum += sum(s.get("F", []) or [])
                    m_sum += sum(s.get("M", []) or [])
                dist_records.append({
                    "ubigeo": ub,
                    "departamento": dep_k,
                    "provincia": prov,
                    "distrito": dist,
                    "hist_tot": float(tot),
                    "hist_F": float(f_sum),
                    "hist_M": float(m_sum),
                })

    if not dist_records:
        raise RuntimeError(f"No se encontraron registros distritales en {FEN_JSON}")

    df = pd.DataFrame(dist_records)
    dep_tot_hist = df.groupby("departamento")["hist_tot"].transform("sum").replace(0, 1.0)
    dep_f_hist = df.groupby("departamento")["hist_F"].transform("sum")
    dep_m_hist = df.groupby("departamento")["hist_M"].transform("sum")
    dep_p_f = (dep_f_hist / (dep_f_hist + dep_m_hist).replace(0, 1.0)).fillna(0.5)

    df["p_F"] = (df["hist_F"] + K_SEX * dep_p_f) / (df["hist_F"] + df["hist_M"] + K_SEX)
    df["p_M"] = 1.0 - df["p_F"]

    n_dist_dep = df.groupby("departamento")["ubigeo"].transform("count").replace(0, 1.0)
    df["peso_dist"] = np.where(
        df.groupby("departamento")["hist_tot"].transform("sum") > 0,
        (df["hist_tot"] + 1.0) / (dep_tot_hist + n_dist_dep),
        1.0 / n_dist_dep,
    )
    df["peso_dist"] = df["peso_dist"] / df.groupby("departamento")["peso_dist"].transform("sum")

    # 4. Exportar JSON híbrido con cuadre exacto por sexo
    out: dict[str, dict] = {}
    for _, r in df.iterrows():
        dep = r["departamento"]
        p_info = dep_proy_6s.get(
            dep,
            {"bueno_6s": 0, "regular_6s": 0, "malo_6s": 0, "ultimo_se": SE_MAX},
        )
        proy_reg = int(round(p_info["regular_6s"] * r["peso_dist"]))
        proy_bue = int(round(p_info["bueno_6s"] * r["peso_dist"]))
        proy_mal = int(round(p_info["malo_6s"] * r["peso_dist"]))

        sex_split = round_largest_remainder(
            proy_reg,
            {"F": float(r["p_F"]), "M": float(r["p_M"])},
        )

        out[r["ubigeo"]] = {
            "departamento": dep,
            "provincia": r["provincia"],
            "distrito": r["distrito"],
            "base_se": p_info["ultimo_se"],
            "proy_ninez_6s": {
                "bueno": proy_bue,
                "regular": proy_reg,
                "malo": proy_mal,
            },
            "proy_F_6s": sex_split["F"],
            "proy_M_6s": sex_split["M"],
            "peso_dist_dep": round(float(r["peso_dist"]), 6),
            "p_F_suavizado": round(float(r["p_F"]), 4),
            "p_M_suavizado": round(float(r["p_M"]), 4),
            "metodo": "hibrido_dep_se25_51_x_fen_ninez_suavizado",
        }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Generado {OUT_JSON} con {len(out)} distritos (cortes SE {SE_MIN}-{SE_MAX}).")


if __name__ == "__main__":
    main()