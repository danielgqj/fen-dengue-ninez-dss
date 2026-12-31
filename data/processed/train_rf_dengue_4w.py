from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, root_mean_squared_error


SE_DIR_RE = re.compile(r"^se_(\d{1,2})_(\d{4})$")


def _parse_point_tuples(items: list, year: int, se: int, source_tag: str) -> list[dict]:
    rows: list[dict] = []
    for item in items:
        if not (isinstance(item, (list, tuple)) and len(item) >= 4):
            continue
        lat, lon, val, dep = item[0], item[1], item[2], str(item[3]).strip().upper()
        if not dep or "SIN-PERIODO" in dep:
            continue
        try:
            lat_f, lon_f, val_f = float(lat), float(lon), float(val)
        except (TypeError, ValueError):
            continue

        is_ref = "ref" in source_tag.lower()
        rows.append(
            {
                "ubigeo": f"DEP_{dep[:18]}",
                "departamento": dep,
                "provincia": "",
                "distrito": dep,
                "anio": int(year),
                "se": int(se),
                "lat": lat_f,
                "lon": lon_f,
                "casos_raw": max(0.0, val_f),
                "casos_domicilio": 0.0 if is_ref else max(0.0, val_f),
                "casos_ref": max(0.0, val_f) if is_ref else 0.0,
                "n_pts": 1.0,
            }
        )
    return rows


def _extract_records_from_payload(
    payload: object, year: int, se: int, source_tag: str = ""
) -> list[dict]:
    rows: list[dict] = []

    if isinstance(payload, list):
        if payload and isinstance(payload[0], (list, tuple)):
            return _parse_point_tuples(payload, year, se, source_tag)
        for item in payload:
            rows.extend(_extract_records_from_payload(item, year, se, source_tag))
        return rows

    if isinstance(payload, dict):
        for key in ("geo_pts", "ref_pts", "points"):
            if isinstance(payload.get(key), list):
                rows.extend(
                    _parse_point_tuples(payload[key], year, se, f"{source_tag}_{key}")
                )

        for key in ("distritos", "records", "data", "items", "departamentos"):
            if isinstance(payload.get(key), list):
                rows.extend(
                    _extract_records_from_payload(payload[key], year, se, f"{source_tag}_{key}")
                )

        if rows:
            return rows

        se_raw = str(payload.get("se", "")).upper()
        if "SIN-PERIODO" in se_raw:
            return rows

        dep = str(payload.get("departamento") or "").strip().upper()
        ubigeo_raw = payload.get("ubigeo") or payload.get("cod_ubigeo")
        if ubigeo_raw:
            ubigeo = str(ubigeo_raw).zfill(6)
            if not re.fullmatch(r"\d{6}", ubigeo):
                return rows
        elif dep and dep != "RESUMEN_DEPTOS":
            ubigeo = f"DEP_{dep[:18]}"
        else:
            return rows

        dom = float(payload.get("casos_domicilio") or payload.get("geo_cases_sum") or 0.0)
        ref = float(payload.get("casos_ref") or payload.get("ref_cases_sum") or 0.0)
        notif = payload.get("casos_notificados")
        total = float(notif) if notif is not None else (dom + ref)

        rows.append(
            {
                "ubigeo": ubigeo,
                "departamento": dep,
                "provincia": str(payload.get("provincia", "")).upper(),
                "distrito": str(payload.get("distrito") or dep).upper(),
                "anio": int(payload.get("anio") or year),
                "se": int(se),
                "lat": np.nan,
                "lon": np.nan,
                "casos_raw": max(0.0, total),
                "casos_domicilio": max(0.0, dom),
                "casos_ref": max(0.0, ref),
                "n_pts": 1.0,
            }
        )

    return rows


def _detect_cumulative(df: pd.DataFrame) -> bool:
    diffs = df.groupby(["ubigeo", "anio"])["casos_raw"].diff().dropna()
    if len(diffs) == 0:
        return False
    min_obs = 20 if len(diffs) >= 20 else 5
    return bool(len(diffs) >= min_obs and (diffs >= 0).mean() > 0.92)


def load_history_panel(
    history_dir: Path,
    force_mode: str = "auto",
    include_ref_pts: bool = False,
) -> pd.DataFrame:
    all_rows: list[dict] = []

    for sub in sorted(history_dir.iterdir()):
        if not sub.is_dir():
            continue
        m = SE_DIR_RE.match(sub.name)
        if not m:
            continue
        se, year = int(m.group(1)), int(m.group(2))

        raw_cache = sub / "_raw_cache"
        scan_root = raw_cache if raw_cache.exists() else sub

        for fp in sorted(scan_root.rglob("*.json")):
            fname = fp.name.lower()
            if fname in {"manifest_history.json", "resumen_deptos.json"}:
                continue
            if "ref_pts" in fname and not include_ref_pts:
                continue
            try:
                data = json.loads(fp.read_text(encoding="utf-8"))
            except Exception:
                continue
            all_rows.extend(_extract_records_from_payload(data, year, se, fp.stem))

    if not all_rows:
        raise RuntimeError(f"No se encontraron registros válidos en {history_dir}")

    df = pd.DataFrame(all_rows)
    df["is_point"] = df["lat"].notna() & df["lon"].notna()

    # Si hay puntos [lat, lon, peso, dep], sumar por (ubigeo, anio, se) para evitar doble conteo
    pts_df = df[df["is_point"]]
    tab_df = df[~df["is_point"]]

    parts: list[pd.DataFrame] = []
    if not pts_df.empty:
        agg_pts = (
            pts_df.groupby(["ubigeo", "anio", "se"], as_index=False)
            .agg(
                departamento=("departamento", "first"),
                provincia=("provincia", "first"),
                distrito=("distrito", "first"),
                casos_raw=("casos_raw", "sum"),
                casos_domicilio=("casos_domicilio", "sum"),
                casos_ref=("casos_ref", "sum"),
                n_pts=("n_pts", "sum"),
            )
        )
        parts.append(agg_pts)

    if not tab_df.empty:
        agg_tab = (
            tab_df.groupby(["ubigeo", "anio", "se"], as_index=False)
            .agg(
                departamento=("departamento", "first"),
                provincia=("provincia", "first"),
                distrito=("distrito", "first"),
                casos_raw=("casos_raw", "max"),
                casos_domicilio=("casos_domicilio", "max"),
                casos_ref=("casos_ref", "max"),
                n_pts=("n_pts", "max"),
            )
        )
        parts.append(agg_tab)

    panel = pd.concat(parts, ignore_index=True)
    panel = (
        panel.groupby(["ubigeo", "anio", "se"], as_index=False)
        .agg(
            departamento=("departamento", "first"),
            provincia=("provincia", "first"),
            distrito=("distrito", "first"),
            casos_raw=("casos_raw", "max"),
            casos_domicilio=("casos_domicilio", "max"),
            casos_ref=("casos_ref", "max"),
            n_pts=("n_pts", "max"),
        )
        .sort_values(["ubigeo", "anio", "se"])
        .reset_index(drop=True)
    )

    denom = panel["casos_domicilio"] + panel["casos_ref"]
    panel["pct_geo_domicilio"] = np.where(denom > 0, panel["casos_domicilio"] / denom, 0.0)

    if force_mode == "acumulado":
        is_cumulative = True
    elif force_mode == "semanal":
        is_cumulative = False
    else:
        is_cumulative = _detect_cumulative(panel)

    if is_cumulative:
        delta = panel.groupby(["ubigeo", "anio"])["casos_raw"].diff()
        panel["casos_se"] = delta.fillna(panel["casos_raw"]).clip(lower=0.0)
        panel["serie_modo"] = "delta_desde_acumulado"
    else:
        panel["casos_se"] = panel["casos_raw"].clip(lower=0.0)
        panel["serie_modo"] = "incidencia_semanal"

    return panel


def build_features(df: pd.DataFrame, horizon: int = 4) -> pd.DataFrame:
    g = df.groupby(["ubigeo", "anio"], group_keys=False)

    df["y_log"] = np.log1p(df["casos_se"])
    for lag in (1, 2, 4):
        df[f"lag_{lag}"] = g["casos_se"].shift(lag).fillna(0.0)
        df[f"lag_log_{lag}"] = g["y_log"].shift(lag).fillna(0.0)

    df["vel_1_2"] = df["lag_1"] - df["lag_2"]
    df["roll_mean_4"] = (
        g["casos_se"]
        .transform(lambda s: s.shift(1).rolling(4, min_periods=1).mean())
        .fillna(0.0)
    )
    df["se_sin"] = np.sin(2 * np.pi * df["se"] / 52.0)
    df["se_cos"] = np.cos(2 * np.pi * df["se"] / 52.0)

    df["target_casos_h"] = g["casos_se"].shift(-horizon)
    df["target_log_h"] = np.log1p(df["target_casos_h"])
    return df


def rf_quantiles(
    model: RandomForestRegressor, X: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    preds = np.stack([est.predict(X) for est in model.estimators_], axis=0)
    return (
        np.percentile(preds, 10, axis=0),
        np.percentile(preds, 50, axis=0),
        np.percentile(preds, 90, axis=0),
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--history-dir", type=Path, default=Path("data/history"))
    parser.add_argument(
        "--out-json", type=Path, default=Path("data/processed/proyeccion_4s_distritos.json")
    )
    parser.add_argument("--horizon", type=int, default=4)
    parser.add_argument("--mode", choices=["auto", "semanal", "acumulado"], default="auto")
    parser.add_argument("--include-ref-pts", action="store_true")
    parser.add_argument("--allow-short-val", action="store_true")
    args = parser.parse_args()

    df = load_history_panel(
        args.history_dir,
        force_mode=args.mode,
        include_ref_pts=args.include_ref_pts,
    )
    df = build_features(df, horizon=args.horizon)

    feature_cols = [
        "se",
        "se_sin",
        "se_cos",
        "lag_1",
        "lag_2",
        "lag_4",
        "lag_log_1",
        "lag_log_2",
        "lag_log_4",
        "vel_1_2",
        "roll_mean_4",
        "n_pts",
        "pct_geo_domicilio",
    ]

    train_df = df.dropna(subset=["target_log_h"]).copy()
    weeks = sorted(train_df["se"].unique())
    if len(weeks) < 2:
        raise RuntimeError("No hay suficientes semanas con target para entrenar.")

    if len(weeks) >= 6:
        val_weeks = set(weeks[-2:])
        tr = train_df[~train_df["se"].isin(val_weeks)]
        va = train_df[train_df["se"].isin(val_weeks)]
    elif args.allow_short_val:
        val_weeks = {weeks[-1]}
        tr = train_df[~train_df["se"].isin(val_weeks)]
        va = train_df[train_df["se"].isin(val_weeks)]
        print(f"AVISO: Validación corta en SE {sorted(val_weeks)} (borrador para reunión).")
    else:
        tr = train_df
        va = train_df.iloc[0:0]
        print("AVISO: Sin split de validación por ventana corta.")

    if len(tr) == 0:
        tr = train_df

    model = RandomForestRegressor(
        n_estimators=200,
        min_samples_leaf=2,
        random_state=42,
        n_jobs=-1,
    )
    model.fit(tr[feature_cols].to_numpy(), tr["target_log_h"].to_numpy())

    mode_label = str(df["serie_modo"].iloc[0])
    metrics_payload: dict[str, object] = {
        "modo_serie": mode_label,
        "unidades": sorted(df["ubigeo"].unique().tolist()),
        "weeks_train_target": [int(w) for w in weeks],
    }

    if len(va) > 0:
        _, va_p50, _ = rf_quantiles(model, va[feature_cols].to_numpy())
        va_pred = np.expm1(np.clip(va_p50, 0, None))
        va_true = va["target_casos_h"].to_numpy()
        va_base = va["lag_1"].to_numpy()
        mae = float(mean_absolute_error(va_true, va_pred))
        rmse = float(root_mean_squared_error(va_true, va_pred))
        base_mae = float(mean_absolute_error(va_true, va_base))
        metrics_payload.update(
            {
                "val_mae": round(mae, 2),
                "val_rmse": round(rmse, 2),
                "baseline_lag1_mae": round(base_mae, 2),
            }
        )
        print(
            f"Unidades: {df['ubigeo'].nunique()} | Filas train: {len(tr)} | val: {len(va)} | modo: {mode_label}"
        )
        print(f"RF MAE: {mae:.2f} | RMSE: {rmse:.2f} | Baseline lag_1 MAE: {base_mae:.2f}")

    model.fit(train_df[feature_cols].to_numpy(), train_df["target_log_h"].to_numpy())
    last_se = int(df["se"].max())
    last_year = int(df[df["se"] == last_se]["anio"].max())
    latest = df[(df["anio"] == last_year) & (df["se"] == last_se)].copy()

    p10, p50, p90 = rf_quantiles(model, latest[feature_cols].to_numpy())
    latest["proy_p10"] = np.round(np.expm1(np.clip(p10, 0, None)), 1)
    latest["proy_p50"] = np.round(np.expm1(np.clip(p50, 0, None)), 1)
    latest["proy_p90"] = np.round(np.expm1(np.clip(p90, 0, None)), 1)

    denom = np.maximum(latest["casos_se"].to_numpy(), 1.0)
    ratio = latest["proy_p50"].to_numpy() / denom
    latest["prob_repunte_4s"] = np.round(1.0 / (1.0 + math.e ** (-(ratio - 1.15) * 3.0)), 3)

    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    out_records = latest[
        [
            "ubigeo",
            "departamento",
            "provincia",
            "distrito",
            "anio",
            "se",
            "casos_se",
            "n_pts",
            "pct_geo_domicilio",
            "proy_p10",
            "proy_p50",
            "proy_p90",
            "prob_repunte_4s",
        ]
    ].to_dict(orient="records")

    payload = {
        "estado": "borrador_poc_se_40_50",
        "nivel_agregacion": "departamental_desde_puntos_o_ubigeo",
        "horizonte_semanas": args.horizon,
        "base_se": last_se,
        "metricas": metrics_payload,
        "distritos": out_records,
    }
    args.out_json.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Exportado: {args.out_json} ({len(out_records)} unidades)")


if __name__ == "__main__":
    main()