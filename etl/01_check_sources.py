from datetime import datetime
from pathlib import Path
import requests

OUT_DIR = Path("data/raw") / datetime.now().strftime("%Y-%m-%d")
OUT_DIR.mkdir(parents=True, exist_ok=True)

SOURCES = {
    "dge_heatmap": "https://app7.dge.gob.pe/maps2/shiny_dengue_heatmap_web/",
    "geoedu": "https://geoedu.odenaged.pe/",
}

HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; DengueNinezDSS/0.1)"}

for name, url in SOURCES.items():
    try:
        r = requests.get(url, headers=HEADERS, timeout=20)
        print(f"[{name}] HTTP {r.status_code} | {len(r.content)} bytes")
        if r.ok:
            (OUT_DIR / f"{name}.html").write_bytes(r.content)
    except Exception as e:
        print(f"[{name}] ERROR: {e}")