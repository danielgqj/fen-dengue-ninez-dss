from datetime import datetime
from pathlib import Path
import re

DAY_DIR = Path("data/raw") / datetime.now().strftime("%Y-%m-%d")

for filename in ("dge_heatmap.html", "geoedu.html"):
    path = DAY_DIR / filename
    if not path.exists():
        print(f"[FALTA] {path}")
        continue
    text = path.read_text(encoding="utf-8", errors="ignore")
    urls = sorted(set(re.findall(r"https?://[^\s\"'<>)]+", text)))
    print(f"\n=== {filename} ({len(text)} chars) | {len(urls)} URLs ===")
    for u in urls[:20]:
        print("  ", u)