from datetime import date, datetime
import json
from pathlib import Path
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_FILE = BASE_DIR / "data" / "processed" / "distritos_dss.json"
GEO_FILE = BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson"
WEB_DIR = BASE_DIR / "web"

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
_DGE_FILE_CACHE: dict[str, tuple[float, dict]] = {}


def _clean_str(val) -> str:
    return str(val).strip() if val is not None else ""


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

def factor_climatico_ecmwf(lluvia_7d_mm: float, temp_7d_c: float) -> float:
    if temp_7d_c < 20.0:
        return 1.0  # frío relativo limita el impacto vectorial
    if lluvia_7d_mm >= 80.0:
        return 1.25
    if lluvia_7d_mm >= 40.0:
        return 1.15
    if lluvia_7d_mm >= 20.0:
        return 1.07
    return 1.0

def _load_geo_base() -> dict:
    global _GEO_CACHE
    if _GEO_CACHE is None and GEO_FILE.exists():
        _GEO_CACHE = json.loads(GEO_FILE.read_text(encoding="utf-8"))
    return _GEO_CACHE or {"type": "FeatureCollection", "features": []}


def _load_json_cached(fp: Path) -> dict:
    key = str(fp.resolve())
    mtime = fp.stat().st_mtime
    cached = _DGE_FILE_CACHE.get(key)
    if cached and cached[0] == mtime:
        return cached[1]
    data = json.loads(fp.read_text(encoding="utf-8"))
    _DGE_FILE_CACHE[key] = (mtime, data)
    return data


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

        por_depa[dep] = {
            "start_date": start_d or None,
            "end_date": end_d or None,
            "semana_situacional": se_label,
            "se": se_num,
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
        "ultima_extraccion_local": (
            datetime.fromtimestamp(max_mtime).isoformat(timespec="seconds")
            if max_mtime
            else None
        ),
    }


@app.get("/api/distritos")
def get_distritos(departamento: str | None = Query(default=None)):
    if not DATA_FILE.exists():
        return []
    rows = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    if departamento and not _is_nacional(departamento):
        target = _clean_str(departamento).upper().replace("_", " ")
        rows = [
            r for r in rows
            if _clean_str(r.get("departamento")).upper().replace("_", " ") == target
        ]
    return rows


@app.get("/api/dengue-puntos")
def get_dengue_puntos(departamento: str = Query(default="ALL")):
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
                    "coordinates": [float(lon), float(lat)],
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
    geo_base = _load_geo_base()
    if not geo_base.get("features"):
        return {"type": "FeatureCollection", "features": []}

    metrics: dict[str, dict] = {}
    if DATA_FILE.exists():
        rows = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        metrics = {str(r["ubigeo"]).strip().zfill(6): r for r in rows}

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


if WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")