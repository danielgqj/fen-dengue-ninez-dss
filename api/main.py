from datetime import date, datetime
from functools import lru_cache
import json
import math
import os
from pathlib import Path
import re
from typing import Any
import urllib.parse
import urllib.request

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_FILE = BASE_DIR / "data" / "processed" / "distritos_dss.json"
GEO_FILE = BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson"
SNAP_DIR = BASE_DIR / "data" / "snapshots"
MANIFEST_FILE = SNAP_DIR / "manifest.json"
WEB_DIR = BASE_DIR / "web"
HISTORY_DIR = BASE_DIR / "data" / "history"
HISTORY_MANIFEST = HISTORY_DIR / "manifest_history.json"
SENAMHI_STA_URL = os.getenv("SENAMHI_STA_URL", "").strip()
SENAMHI_API_KEY = os.getenv("SENAMHI_API_KEY", "").strip()
ENABLE_MAP_GEO = os.getenv("ENABLE_MAP_GEO", "false").strip().lower() in ("1", "true", "yes", "on")
PROYECCION_ECMWF_PATH = BASE_DIR / "outputs" / "proyeccion_ecmwf_dengue.json"

DGE_CACHE_DIRS = [
    BASE_DIR / "scripts" / "dge_cdp" / ".cache" / "dge_2026",
    BASE_DIR / "scripts" / ".cache" / "dge_2026",
]

ALL_DEPARTMENTS = [
    "AMAZONAS", "ANCASH", "APURIMAC", "AREQUIPA", "AYACUCHO",
    "CAJAMARCA", "CALLAO", "CUSCO", "HUANCAVELICA", "HUANUCO",
    "ICA", "JUNIN", "LA LIBERTAD", "LAMBAYEQUE", "LIMA",
    "LORETO", "MADRE DE DIOS", "MOQUEGUA", "PASCO", "PIURA",
    "PUNO", "SAN MARTIN", "TACNA", "TUMBES", "UCAYALI",
]

app = FastAPI(title="FEN Dengue Niñez DSS")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_GEO_CACHE: dict | None = None
_FILE_CACHE: dict[str, tuple[float, Any]] = {}


def _clean_str(val) -> str:
    return str(val).strip() if val is not None else ""


def _sanitize_json_value(val: Any) -> Any:
    if isinstance(val, float):
        return val if math.isfinite(val) else None
    if isinstance(val, dict):
        return {k: _sanitize_json_value(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_sanitize_json_value(x) for x in val]
    return val


def _norm_depa(val: str | None) -> str:
    txt = _clean_str(val).upper()
    for src, dst in [("Á", "A"), ("É", "E"), ("Í", "I"), ("Ó", "O"), ("Ú", "U"), ("Ü", "U"), ("Ñ", "N")]:
        txt = txt.replace(src, dst)
    return re.sub(r"\s+", "_", txt)


def _is_nacional(departamento: str | None) -> bool:
    dep = _clean_str(departamento).upper().replace(" ", "_")
    return dep in ("", "ALL", "TODOS", "PERU", "PERÚ", "NACIONAL")


def _calcular_se(fecha_str: str) -> tuple[str | None, int | None]:
    raw = _clean_str(fecha_str)[:10]
    if not raw:
        return None, None
    try:
        d = date.fromisoformat(raw)
        iso_year, iso_week, _ = d.isocalendar()
        return f"SE {iso_week:02d}-{iso_year}", iso_week
    except ValueError:
        return None, None


def _round_coords(coords: Any, precision: int = 5) -> Any:
    if isinstance(coords, (int, float)):
        return round(coords, precision)
    if isinstance(coords, list):
        return [_round_coords(c, precision) for c in coords]
    return coords


def _load_geo_base() -> dict:
    global _GEO_CACHE
    if not ENABLE_MAP_GEO:
        return {"type": "FeatureCollection", "features": []}
    if _GEO_CACHE is None and GEO_FILE.exists():
        raw = json.loads(GEO_FILE.read_text(encoding="utf-8"))
        for feat in raw.get("features", []):
            geom = feat.get("geometry")
            if isinstance(geom, dict) and "coordinates" in geom:
                geom["coordinates"] = _round_coords(geom["coordinates"], 5)
        _GEO_CACHE = raw
    return _GEO_CACHE or {"type": "FeatureCollection", "features": []}


def _load_json_cached(fp: Path) -> Any:
    key = str(fp.resolve())
    mtime = fp.stat().st_mtime
    cached = _FILE_CACHE.get(key)
    if cached and cached[0] == mtime:
        return cached[1]
    data = json.loads(fp.read_text(encoding="utf-8"))
    _FILE_CACHE[key] = (mtime, data)
    return data


def _load_dss_rows() -> list[dict]:
    if not DATA_FILE.exists():
        return []
    data = _load_json_cached(DATA_FILE)
    return data if isinstance(data, list) else []


def _iter_dge_cache_files(departamento: str | None = None) -> list[Path]:
    selected: dict[str, Path] = {}

    if _is_nacional(departamento):
        for cache_dir in reversed(DGE_CACHE_DIRS):
            if not cache_dir.exists():
                continue
            for fp in sorted(cache_dir.glob("*.json")):
                selected[fp.stem.upper()] = fp
        return [selected[k] for k in sorted(selected.keys())]

    depa_norm = _clean_str(departamento).upper().replace(" ", "_")
    candidates = [f"{depa_norm}.json", f"{_clean_str(departamento)}.json"]
    for cache_dir in DGE_CACHE_DIRS:
        for name in candidates:
            fp = cache_dir / name
            if fp.exists():
                return [fp]
    return []


def _se_to_slug(se_val: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", se_val.strip().lower()).strip("_")


def _load_history_manifest_map() -> dict[str, dict]:
    if not HISTORY_MANIFEST.exists():
        return {}
    items = _load_json_cached(HISTORY_MANIFEST)
    if not isinstance(items, list):
        return {}
    out: dict[str, dict] = {}
    for it in items:
        if isinstance(it, dict) and it.get("se"):
            out[_se_to_slug(str(it["se"]))] = it
    return out


def _fetch_senamhi_sta_window(start_date: str | None, end_date: str | None, departamento: str) -> dict:
    if not SENAMHI_STA_URL:
        return {"type": "FeatureCollection", "features": []}

    params: dict[str, str] = {}
    if start_date:
        params["start_date"] = start_date
    if end_date:
        params["end_date"] = end_date
    if departamento and not _is_nacional(departamento):
        params["departamento"] = departamento.upper().replace("_", " ")

    sep = "&" if "?" in SENAMHI_STA_URL else "?"
    url = f"{SENAMHI_STA_URL}{sep}{urllib.parse.urlencode(params)}" if params else SENAMHI_STA_URL

    headers = {"Accept": "application/json"}
    if SENAMHI_API_KEY:
        headers["apikey"] = SENAMHI_API_KEY

    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=12) as resp:
        raw = json.loads(resp.read().decode("utf-8"))

    if isinstance(raw, dict) and raw.get("type") == "FeatureCollection":
        return raw

    rows = raw.get("value") if isinstance(raw, dict) else raw
    if not isinstance(rows, list):
        rows = []

    features = []
    for idx, item in enumerate(rows, start=1):
        if not isinstance(item, dict):
            continue
        geom = item.get("geometry") or {}
        coords = geom.get("coordinates")
        lat = item.get("lat", item.get("latitud"))
        lon = item.get("lon", item.get("longitud"))

        if isinstance(coords, (list, tuple)) and len(coords) >= 2:
            lon, lat = coords[0], coords[1]
        if lat is None or lon is None:
            continue

        dep = _clean_str(item.get("departamento") or "").upper().replace(" ", "_")
        if departamento and not _is_nacional(departamento):
            target = departamento.upper().replace("_", " ")
            if dep and dep.replace("_", " ") != target:
                continue

        features.append({
            "type": "Feature",
            "id": idx,
            "geometry": {"type": "Point", "coordinates": [round(float(lon), 5), round(float(lat), 5)]},
            "properties": {
                "estacion": item.get("estacion") or item.get("name") or f"STA-{idx}",
                "variable": item.get("variable") or item.get("observedProperty") or "sta",
                "valor": item.get("valor", item.get("result")),
                "unidad": item.get("unidad") or item.get("unit") or "",
                "fecha": item.get("phenomenonTime") or item.get("fecha") or end_date or "",
                "departamento": dep,
            },
        })

    return {"type": "FeatureCollection", "features": features}


@app.get("/api/senamhi/sta")
def get_senamhi_sta(
    departamento: str = Query(default="ALL"),
    se: str | None = Query(default=None),
    refresh: bool = Query(default=False),
):
    manifest_map = _load_history_manifest_map()
    corte = manifest_map.get(_se_to_slug(se)) if se else None
    start_d = (corte or {}).get("start_date")
    end_d = (corte or {}).get("end_date")

    cache_fp = (HISTORY_DIR / _se_to_slug(se) / "senamhi_sta.json") if se else None
    if cache_fp and cache_fp.exists() and not refresh:
        cached = _load_json_cached(cache_fp)
        feats = cached.get("features") or []
        if not _is_nacional(departamento):
            target = departamento.upper().replace("_", " ")
            feats = [
                f for f in feats
                if _clean_str((f.get("properties") or {}).get("departamento")).upper().replace("_", " ") == target
            ]
        return {"type": "FeatureCollection", "features": feats}

    try:
        fc = _fetch_senamhi_sta_window(start_d, end_d, departamento)
    except Exception:
        return {"type": "FeatureCollection", "features": []}

    if cache_fp and _is_nacional(departamento) and (fc.get("features") or []):
        cache_fp.parent.mkdir(parents=True, exist_ok=True)
        cache_fp.write_text(json.dumps(fc, ensure_ascii=False), encoding="utf-8")

    return fc


@app.get("/api/historico/se")
def get_historico_se():
    if not HISTORY_MANIFEST.exists():
        return {"cortes": []}
    items = _load_json_cached(HISTORY_MANIFEST)
    if not isinstance(items, list):
        items = []
    ordered = sorted(items, key=lambda x: (x.get("end_date") or "", x.get("se") or ""))
    return {"cortes": ordered}


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/departamentos")
def get_departamentos():
    disponibles = [fp.stem.upper() for fp in _iter_dge_cache_files("ALL")]
    return {
        "todos": ALL_DEPARTMENTS,
        "cacheados": disponibles,
    }


@app.get("/api/meta")
def get_meta(departamento: str = Query(default="ALL")):
    files = _iter_dge_cache_files(departamento)
    por_depa: dict[str, dict] = {}
    starts: list[str] = []
    ends: list[str] = []
    ses_validas: list[str] = []
    extracted_times: list[str] = []
    max_mtime = 0.0

    for fp in files:
        payload = _load_json_cached(fp)
        dep = _clean_str(payload.get("departamento") or fp.stem).upper()
        start_d = _clean_str(payload.get("start_date") or payload.get("fecha_inicio") or "")
        end_d = _clean_str(
            payload.get("end_date")
            or payload.get("fecha_corte")
            or payload.get("fecha_actualizacion")
            or ""
        )
        se_raw = _clean_str(
            payload.get("se")
            or payload.get("semana_epidemiologica")
            or payload.get("semana_situacional")
            or ""
        )
        ext_utc = _clean_str(payload.get("extracted_at_utc") or "")

        se_label, se_num = _calcular_se(end_d)
        if se_raw:
            se_label = se_raw if se_raw.upper().startswith("SE") else f"SE {se_raw}"

        mtime = fp.stat().st_mtime
        if mtime > max_mtime:
            max_mtime = mtime

        if start_d:
            starts.append(start_d)
        if end_d:
            ends.append(end_d)
        if se_label:
            ses_validas.append(se_label)
        if ext_utc:
            extracted_times.append(ext_utc)

        por_depa[dep] = {
            "start_date": start_d or None,
            "end_date": end_d or None,
            "semana_situacional": se_label,
            "se": se_num,
            "extracted_at_utc": ext_utc or None,
            "archivo": fp.name,
        }

    fecha_corte = max(ends) if ends else None
    rango_inicio = min(starts) if starts else None
    unicos_corte = sorted(set(ends))

    se_principal, _ = _calcular_se(fecha_corte) if fecha_corte else (None, None)
    if not se_principal and ses_validas:
        se_principal = max(ses_validas)

    return {
        "ambito": "ALL" if _is_nacional(departamento) else _clean_str(departamento).upper(),
        "fecha_corte": fecha_corte,
        "rango_inicio": rango_inicio,
        "rango_fin": fecha_corte,
        "semana_situacional": se_principal,
        "cortes_disparos": len(unicos_corte) > 1,
        "se_disparos": len(set(ses_validas)) > 1,
        "departamentos_cacheados": len(por_depa),
        "por_departamento": por_depa,
        "ultima_extraccion_utc": max(extracted_times) if extracted_times else None,
        "ultima_extraccion_local": (
            datetime.fromtimestamp(max_mtime).isoformat(timespec="seconds")
            if max_mtime
            else None
        ),
    }


@app.get("/api/snapshots")
def get_snapshots():
    if not MANIFEST_FILE.exists():
        return {"vigente": None, "historicos": []}
    items = _load_json_cached(MANIFEST_FILE)
    if not isinstance(items, list) or not items:
        return {"vigente": None, "historicos": []}
    return {
        "vigente": items[0],
        "historicos": items,
    }


@app.get("/api/snapshots/{filename}")
def download_snapshot(filename: str):
    if not MANIFEST_FILE.exists():
        raise HTTPException(status_code=404, detail="No hay manifiesto de snapshots.")
    items = _load_json_cached(MANIFEST_FILE)
    allowed = {i.get("file") for i in items if isinstance(i, dict) and i.get("file")}
    if filename not in allowed:
        raise HTTPException(status_code=404, detail="Archivo no registrado en el manifiesto.")

    snap_root = SNAP_DIR.resolve()
    fp = (SNAP_DIR / filename).resolve()
    if fp.parent != snap_root or not fp.exists():
        raise HTTPException(status_code=404, detail="Archivo no encontrado.")

    return FileResponse(
        path=str(fp),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=filename,
    )


@app.get("/api/distritos")
def get_distritos(departamento: str | None = Query(default=None)):
    rows = _load_dss_rows()
    if departamento and not _is_nacional(departamento):
        target = _clean_str(departamento).upper().replace("_", " ")
        rows = [
            r for r in rows
            if _clean_str(r.get("departamento")).upper().replace("_", " ") == target
        ]
    return rows


@app.get("/api/dengue-puntos")
def get_dengue_puntos(
    departamento: str = Query(default="ALL"),
    se: str | None = Query(default=None),
):
    if se and se.strip():
        slug = _se_to_slug(se)
        pts_fp = HISTORY_DIR / slug / "geo_pts.json"
        if not pts_fp.exists():
            return {"type": "FeatureCollection", "features": []}

        raw_pts = _load_json_cached(pts_fp)
        if isinstance(raw_pts, dict):
            raw_pts = raw_pts.get("geo_pts") or []

        dep_filter = _clean_str(departamento).upper().replace(" ", "_")
        es_nacional = _is_nacional(departamento)
        features = []

        for item in raw_pts if isinstance(raw_pts, list) else []:
            depa_label = ""
            if isinstance(item, dict):
                lat = item.get("lat")
                lon = item.get("lon", item.get("lng"))
                peso = item.get("peso", item.get("w", 1))
                depa_label = _clean_str(item.get("departamento") or "").upper().replace(" ", "_")
            elif isinstance(item, (list, tuple)) and len(item) >= 2:
                lat, lon = item[0], item[1]
                peso = item[2] if len(item) >= 3 and item[2] is not None else 1
                if len(item) >= 4 and item[3]:
                    depa_label = _clean_str(item[3]).upper().replace(" ", "_")
            else:
                continue

            if lat is None or lon is None:
                continue
            if not es_nacional and depa_label and depa_label != dep_filter:
                continue

            features.append({
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [round(float(lon), 5), round(float(lat), 5)],
                },
                "properties": {
                    "tipo": "geo",
                    "peso": float(peso),
                    "departamento": depa_label,
                    "se": se.strip(),
                },
            })

        return {"type": "FeatureCollection", "features": features}

    files = _iter_dge_cache_files(departamento)
    if not files:
        if _is_nacional(departamento):
            return {"type": "FeatureCollection", "features": []}
        raise HTTPException(
            status_code=404,
            detail=f"No se encontró caché DGE para '{departamento}' en scripts/dge_cdp/.cache/dge_2026",
        )

    features = []
    for fp in files:
        payload = _load_json_cached(fp)
        geo_pts = payload.get("geo_pts") or []
        depa_label = _clean_str(payload.get("departamento") or fp.stem).upper()
        start_d = _clean_str(payload.get("start_date") or "")
        end_d = _clean_str(payload.get("end_date") or "")
        periodo = f"{start_d}..{end_d}".strip(".")

        for item in geo_pts:
            if isinstance(item, dict):
                lat = item.get("lat")
                lon = item.get("lon", item.get("lng"))
                peso = item.get("peso", item.get("w", 1))
            elif isinstance(item, (list, tuple)) and len(item) >= 2:
                lat, lon = item[0], item[1]
                peso = item[2] if len(item) >= 3 and item[2] is not None else 1
            else:
                continue

            if lat is None or lon is None:
                continue

            features.append({
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [round(float(lon), 5), round(float(lat), 5)],
                },
                "properties": {
                    "tipo": "geo",
                    "peso": float(peso),
                    "departamento": depa_label,
                    "periodo": periodo,
                },
            })

    return {
        "type": "FeatureCollection",
        "features": features,
    }


@app.get("/api/mapa")
def get_mapa(departamento: str | None = Query(default=None)):
    if not ENABLE_MAP_GEO:
        return {"type": "FeatureCollection", "features": []}
    geo_base = _load_geo_base()
    # ... resto igual
    metrics = {str(r["ubigeo"]).strip().zfill(6): r for r in rows if isinstance(r, dict) and r.get("ubigeo")}

    filter_dep = None
    if departamento and not _is_nacional(departamento):
        filter_dep = _clean_str(departamento).upper().replace("_", " ")

    features = []
    for feat in geo_base.get("features", []):
        props = dict(feat.get("properties") or {})

        raw_ubigeo = props.get("ubigeo") or props.get("UBIGEO") or ""
        ubigeo = _clean_str(raw_ubigeo).zfill(6)

        distrito = _clean_str(props.get("nombdist") or props.get("distrito") or ubigeo)
        provincia = _clean_str(props.get("nombprov") or props.get("provincia") or "")
        departamento_val = _clean_str(props.get("nombdep") or props.get("departamento") or "")

        if filter_dep and departamento_val.upper().replace("_", " ") != filter_dep:
            continue

        props["ubigeo"] = ubigeo
        props["distrito"] = distrito
        props["provincia"] = provincia
        props["departamento"] = departamento_val

        m = metrics.get(ubigeo)
        if m:
            esc = m.get("escenarios", {})
            dss_dist = _clean_str(m.get("distrito") or "")
            if dss_dist and dss_dist != ubigeo:
                props["distrito"] = dss_dist
            props["ipi"] = m.get("ipi", 0)
            props["casos_domicilio"] = m.get("casos_domicilio", 0)
            props["colegios_afectados"] = m.get("colegios_afectados", 0)
            props["uci_ocupacion_pct"] = m.get("uci_ocupacion_pct", 0)
            props["pct_geo_domicilio"] = m.get("pct_geo_domicilio", 0)
            props["proy_bueno_6s"] = esc.get("bueno_6s", 0)
            props["proy_regular_6s"] = esc.get("regular_6s", 0)
            props["proy_malo_6s"] = esc.get("malo_6s", 0)
        else:
            props.setdefault("ipi", 0)
            props.setdefault("casos_domicilio", 0)
            props.setdefault("colegios_afectados", 0)
            props.setdefault("uci_ocupacion_pct", 0)
            props.setdefault("pct_geo_domicilio", 0)
            props.setdefault("proy_bueno_6s", 0)
            props.setdefault("proy_regular_6s", 0)
            props.setdefault("proy_malo_6s", 0)

        features.append({
            "type": "Feature",
            "geometry": feat.get("geometry"),
            "properties": props,
        })

    return {"type": "FeatureCollection", "features": features}


@app.get("/api/historico/distrito")
def get_historico_distrito(ubigeo: str = Query(..., min_length=1)):
    ub = str(ubigeo).strip().zfill(6)
    if not HISTORY_MANIFEST.exists():
        return {"ubigeo": ub, "serie": []}

    cortes = _load_json_cached(HISTORY_MANIFEST)
    if not isinstance(cortes, list):
        return {"ubigeo": ub, "serie": []}

    dss_rows = _load_dss_rows()
    dss_by_ub = {
        str(r.get("ubigeo") or "").strip().zfill(6): r
        for r in dss_rows
        if isinstance(r, dict)
    }
    dep_dss_totals: dict[str, float] = {}
    for r in dss_rows:
        if not isinstance(r, dict):
            continue
        dep = _norm_depa(r.get("departamento"))
        dep_dss_totals[dep] = dep_dss_totals.get(dep, 0.0) + max(
            0.0, float(r.get("casos_domicilio") or 0.0)
        )

    dep_dist = _norm_depa(dss_by_ub.get(ub, {}).get("departamento"))
    base_dist = max(0.0, float(dss_by_ub.get(ub, {}).get("casos_domicilio") or 0.0))
    dep_dss_total = dep_dss_totals.get(dep_dist, 0.0)

    cortes_sorted = sorted(
        [c for c in cortes if isinstance(c, dict)],
        key=lambda c: (str(c.get("end_date") or ""), str(c.get("se") or "")),
    )

    serie = []
    for c in cortes_sorted:
        se_label = str(c.get("se") or "")
        slug = str(c.get("slug") or _se_to_slug(se_label))
        carpeta = HISTORY_DIR / slug
        if not carpeta.exists():
            continue

        casos = None
        aproximado = False

        # 1) Intento directo en _raw_cache/<DEP>.json (dict resumen por departamento)
        raw_fp = carpeta / "_raw_cache" / f"{dep_dist}.json" if dep_dist else None
        if raw_fp and raw_fp.exists():
            try:
                raw_data = _load_json_cached(raw_fp)
                if isinstance(raw_data, dict):
                    dep_total = raw_data.get("casos_notificados")
                    if dep_total is None:
                        dep_total = raw_data.get("geo_cases_sum")
                    if isinstance(dep_total, (int, float)) and dep_dss_total > 0:
                        casos = round((base_dist / dep_dss_total) * float(dep_total), 1)
                        aproximado = True
            except Exception:
                pass

        # 2) Fallback en resumen_deptos.json (lista de dicts por departamento)
        if casos is None and dep_dist and base_dist > 0 and dep_dss_total > 0:
            resumen_fp = carpeta / "resumen_deptos.json"
            if resumen_fp.exists():
                try:
                    res_data = _load_json_cached(resumen_fp)
                    if isinstance(res_data, list):
                        for item in res_data:
                            if not isinstance(item, dict):
                                continue
                            if _norm_depa(item.get("departamento")) == dep_dist:
                                dep_total = item.get("casos_notificados")
                                if dep_total is None:
                                    dep_total = item.get("geo_cases_sum")
                                if isinstance(dep_total, (int, float)):
                                    casos = round((base_dist / dep_dss_total) * float(dep_total), 1)
                                    aproximado = True
                                break
                except Exception:
                    pass

        serie.append({
            "se": se_label,
            "slug": slug,
            "end_date": c.get("end_date"),
            "casos": casos,
            "aproximado": aproximado,
        })

    return {"ubigeo": ub, "serie": serie}


@lru_cache(maxsize=2)
def _load_proyeccion_ecmwf_cached(path_str: str, mtime_ns: int) -> list[dict]:
    data = json.loads(Path(path_str).read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("proyeccion_ecmwf_dengue.json debe contener una lista")
    return _sanitize_json_value(data)


@app.get("/api/proyeccion/ecmwf-dengue")
def get_proyeccion_ecmwf_dengue(
    departamento: str | None = Query(default=None, description="Filtro opcional por departamento"),
    solo_baja_cobertura: bool = Query(default=False, description="Filtra registros atenuados por cobertura"),
):
    if not PROYECCION_ECMWF_PATH.exists():
        raise HTTPException(
            status_code=404,
            detail="No se encontró outputs/proyeccion_ecmwf_dengue.json; ejecuta scripts/recalc_proyeccion.py",
        )

    stat = PROYECCION_ECMWF_PATH.stat()
    rows = _load_proyeccion_ecmwf_cached(str(PROYECCION_ECMWF_PATH), stat.st_mtime_ns)

    if departamento:
        target = departamento.strip().upper()
        rows = [r for r in rows if str(r.get("departamento", "")).strip().upper() == target]

    if solo_baja_cobertura:
        rows = [r for r in rows if bool(r.get("baja_cobertura_geo"))]

    safe_rows = _sanitize_json_value(rows)
    return {
        "status": "ok",
        "tipo_analisis": "screening_exploratorio",
        "advertencia_metodologica": (
            "Pronóstico ECMWF IFS 0.25° (tp_7d) contrastado con histórico DGE SE 40-50 2026; "
            "no representa lluvia observada ni causalidad."
        ),
        "count": len(safe_rows),
        "data": safe_rows,
    }


# SIEMPRE al final, después de todas las rutas /api/...
if WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")