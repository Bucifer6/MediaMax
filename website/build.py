"""Assemble only public launch-site assets into a new or existing output directory."""
from pathlib import Path
from shutil import copy2
import sys

source = Path(__file__).resolve().parent
repo = source.parent
output = Path(sys.argv[1])
assets = output / "assets"
assets.mkdir(parents=True, exist_ok=True)
for name in ("index.html", "site.css"):
    copy2(source / name, output / name)
for name in ("favicon.svg", "wordmark-dark.svg"):
    copy2(repo / "branding/vibe" / name, assets / name)
for name in ("mobile-home.jpg", "home.jpg", "music.jpg", "profiles.jpg"):
    copy2(repo / "docs/screenshots" / name, assets / name)
