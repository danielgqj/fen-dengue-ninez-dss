import json
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_FILE = BASE_DIR / "data" / "processed" / "distritos_dss.json"
GEO_FILE = BASE_DIR / "data" / "geo" / "distritos_peru_simp.geojson"
WEB_DIR = BASE_DIR / "web"

app = FastAPI(title="FEN Dengue Niñez DSS")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_GEO_CACHE: dict | None = None


def _clean_str(val) -> str:
    return str(val).strip() if val is not None else ""


def _load_geo_base() -> dict:
    global _GEO_CACHE
    if _GEO_CACHE is None and GEO_FILE.exists():
        _GEO_CACHE = json.loads(GEO_FILE.read_text(encoding="utf-8"))
    return _GEO_CACHE or {"type": "FeatureCollection", "features": []}


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/distritos")
def get_distritos():
    if not DATA_FILE.exists():
        return []
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


@app.get("/api/mapa")
def get_mapa():
    geo_base = _load_geo_base()
    if not geo_base.get("features"):
        return {"type": "FeatureCollection", "features": []}

    metrics: dict[str, dict] = {}
    if DATA_FILE.exists():
        rows = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        metrics = {str(r["ubigeo"]).strip().zfill(6): r for r in rows}

    features = []
    for feat in geo_base.get("features", []):
        props = dict(feat.get("properties") or {})

        raw_ubigeo = props.get("ubigeo") or props.get("UBIGEO") or ""
        ubigeo = _clean_str(raw_ubigeo).zfill(6)

        distrito = _clean_str(props.get("nombdist") or props.get("distrito") or ubigeo)
        provincia = _clean_str(props.get("nombprov") or props.get("provincia") or "")
        departamento = _clean_str(props.get("nombdep") or props.get("departamento") or "")

        props["ubigeo"] = ubigeo
        props["distrito"] = distrito
        props["provincia"] = provincia
        props["departamento"] = departamento

        m = metrics.get(ubigeo)
        if m:
            esc = m.get("escenarios", {})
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