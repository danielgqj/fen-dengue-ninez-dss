from datetime import datetime, timezone
import json
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DSS_FILE = BASE_DIR / "data" / "processed" / "distritos_dss.json"
CACHE_DIRS = [
    BASE_DIR / "scripts" / "dge_cdp" / ".cache" / "dge_2026",
    BASE_DIR / "scripts" / ".cache" / "dge_2026",
]


def stamp_cache_extraction() -> str:
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    for cache_dir in CACHE_DIRS:
        if not cache_dir.exists():
            continue
        for fp in sorted(cache_dir.glob("*.json")):
            data = json.loads(fp.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                continue
            data["extracted_at_utc"] = now_iso
            fp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return now_iso


def validate_dss_rows() -> list[dict]:
    if not DSS_FILE.exists():
        raise FileNotFoundError(f"No existe {DSS_FILE}")
    rows = json.loads(DSS_FILE.read_text(encoding="utf-8"))
    if not isinstance(rows, list) or len(rows) == 0:
        raise ValueError("distritos_dss.json está vacío; se aborta actualización.")
    total_casos = sum(float(r.get("casos_domicilio") or 0) for r in rows)
    if total_casos <= 0:
        raise ValueError("Total de casos_domicilio es 0; posible fallo de extracción.")
    return rows


if __name__ == "__main__":
    ts = stamp_cache_extraction()
    rows = validate_dss_rows()
    print(f"OK: {len(rows)} distritos validados | extracted_at_utc={ts}")