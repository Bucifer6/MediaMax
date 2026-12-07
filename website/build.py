"""Assemble only public launch-site assets into a new or existing output directory."""
from html import escape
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

# The public HTML and repository notice share one text source.
parts = []
for block in (repo / "docs/PRIVACY.md").read_text(encoding="utf-8").strip().split("\n\n"):
    tag = "h1" if block.startswith("# ") else "h2" if block.startswith("## ") else "p"
    value = block.removeprefix("## ").removeprefix("# ")
    parts.append(f"<{tag}>{escape(value)}</{tag}>")
privacy = output / "privacy"
privacy.mkdir(exist_ok=True)
privacy.joinpath("index.html").write_text(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" '
    'content="width=device-width, initial-scale=1"><title>Vibe privacy policy</title>'
    '<link rel="stylesheet" href="../site.css"><main><a href="../">Vibe home</a><article>'
    + "\n".join(parts) + '</article><p><a href="../#help">Support and GitHub issues</a></p></main></html>',
    encoding="utf-8")
