# vibems.uk

The Vibe website: the page the App Store, Google Play and Amazon Appstore listings link to, with the
privacy policy, support page and terms the stores ask for. Plain static HTML and CSS, no build tools, no
cookies, no analytics, no third-party requests (fonts are self-hosted).

| Page | URL | Store field |
|---|---|---|
| Home | `https://vibems.uk/` | Marketing URL (Apple), Website (Google, Amazon) |
| Support | `https://vibems.uk/support/` | Support URL (Apple, required) |
| Privacy | `https://vibems.uk/privacy/` | Privacy Policy URL (required by every store) |
| Terms | `https://vibems.uk/terms/` | Terms of use / EULA link, if asked |
| Set up a server | `https://vibems.uk/server/` | Linked from the app listings' descriptions |

## Editing

- `index.html` and `assets/site.css` are edited directly.
- The other pages are generated from `_src/pages/*.html` with a shared header and footer. Edit the source, then run
  `python3 website/_src/build.py` and commit both. CI fails if the generated pages are out of date.
- Preview: `python3 -m http.server -d website 8000`, then open http://localhost:8000.
- Screenshots in `assets/img/` are WebP copies of `docs/screenshots/` (a fictional demo library, safe for stores).

## When an app goes live

In `index.html`, each store button has `aria-disabled="true"` and the text "coming soon". For each store that
launches:

1. Replace the button with the **official badge** linking to the listing (Apple requires its own badge artwork:
   download it from https://developer.apple.com/app-store/marketing/guidelines/; Google Play's is at
   https://play.google.com/intl/en_us/badges/). Put the badge files in `assets/brand/`.
2. Change that row's status in the **Where to get Vibe** table to `<span class="status status-live">Available</span>`
   and link the store name.

## Hosting (GitHub Pages)

`.github/workflows/website.yml` publishes this folder whenever `website/` changes on `main`.

DNS (Cloudflare, done): `vibems.uk` has the four GitHub Pages `A` and four `AAAA` records, and `www` is a `CNAME`
to `bucifer6.github.io`, all **DNS only** (grey cloud) so GitHub can issue the HTTPS certificate. Keep them unproxied.
`test.vibems.uk` is an `A` record to the VPS (185.217.124.37), DNS only, for the app-review server in `deploy/mobile-review/`.
`server.vibems.uk` is separate and untouched. (Before this, `vibems.uk` and `www` were proxied `A` records to
`185.217.124.37`.)

GitHub Pages is set up (source: GitHub Actions, custom domain `vibems.uk`, HTTPS enforced). Optional but
recommended: verify the domain under your GitHub profile → Settings → Pages, so nobody else can claim it.

## Developer name

The privacy policy ("Who we are") names the developer as **Ionut Nagi**. It must match the developer/seller name on the
App Store and Google Play listings: if that changes (for example, publishing as a company), update
`_src/pages/privacy.html` and run `python3 website/_src/build.py`.

## Email

Cloudflare Email Routing forwards `support@`, `privacy@` and `legal@vibems.uk` to the same inbox (rules in the
Cloudflare dashboard → Email → Email Routing). Reviewers do check that the support address works: send it a test
message before submitting.
