#!/usr/bin/env python3
"""Builds the document pages (privacy, support, terms, server, 404) from _src/pages/*.html
with the shared head, header and footer, so every page matches the home page.

    python3 website/_src/build.py

Each source file starts with three lines: title, description, path (e.g. /privacy/), then the body HTML.
"""
import pathlib, html

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / '_src' / 'pages'

HEAD = '''<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title}</title>
  <meta name="description" content="{desc}">
  <link rel="canonical" href="https://vibems.uk{path}">
  <meta name="theme-color" content="#0c0c10">
  <meta name="color-scheme" content="dark">
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/assets/brand/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Vibe">
  <meta property="og:title" content="{title}">
  <meta property="og:description" content="{desc}">
  <meta property="og:url" content="https://vibems.uk{path}">
  <meta property="og:image" content="https://vibems.uk/assets/brand/og-image.png">
  <link rel="preload" href="/assets/fonts/outfit-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/figtree-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/assets/site.css">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>

  <header class="site-header">
    <div class="wrap">
      <a class="brand" href="/" aria-label="Vibe home"><img src="/assets/brand/wordmark-dark.svg" alt="Vibe" width="80" height="30"></a>
      <nav class="site-nav" aria-label="Main">
        <a class="nav-hide" href="/#how-it-works">How it works</a>
        <a class="nav-hide" href="/#devices">Devices</a>
        <a href="/support/"{support_current}>Support</a>
        <a class="nav-cta" href="/#get-the-app">Get the app</a>
      </nav>
    </div>
  </header>

  <main id="main" class="doc">
    <div class="wrap">
      <div class="doc-inner">
'''

FOOT = '''      </div>
    </div>
  </main>

  <footer class="site-footer">
    <div class="wrap">
      <div class="foot-brand">
        <img src="/assets/brand/mark.svg" alt="" width="28" height="28">
        <span>© 2026 Vibe</span>
      </div>
      <nav aria-label="Footer">
        <a href="/server/">Set up a server</a>
        <a href="/support/">Support</a>
        <a href="/privacy/">Privacy</a>
        <a href="/terms/">Terms</a>
        <a href="/credits/">Credits</a>
        <a href="mailto:support@vibems.uk">support@vibems.uk</a>
      </nav>
    </div>
  </footer>
</body>
</html>
'''

for src in sorted(SRC.glob('*.html')):
    title, desc, path, body = src.read_text().split('\n', 3)
    out = ROOT / ('404.html' if path == '/404' else path.strip('/') + '/index.html')
    out.parent.mkdir(parents=True, exist_ok=True)
    page = HEAD.format(title=html.escape(title), desc=html.escape(desc), path='/' if path == '/404' else path,
                       support_current=' aria-current="page"' if path == '/support/' else '')
    page += ''.join('        ' + l if l.strip() else l for l in body.rstrip().splitlines(True)) + '\n' + FOOT
    out.write_text(page)
    print('wrote', out.relative_to(ROOT))
