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

One-time setup:

1. GitHub → repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. At your domain registrar, add these DNS records for `vibems.uk`:

   | Type | Name | Value |
   |---|---|---|
   | A | `@` | `185.199.108.153` |
   | A | `@` | `185.199.109.153` |
   | A | `@` | `185.199.110.153` |
   | A | `@` | `185.199.111.153` |
   | AAAA | `@` | `2606:50c0:8000::153` |
   | AAAA | `@` | `2606:50c0:8001::153` |
   | AAAA | `@` | `2606:50c0:8002::153` |
   | AAAA | `@` | `2606:50c0:8003::153` |
   | CNAME | `www` | `bucifer6.github.io` |

3. Back in **Settings → Pages**, enter `vibems.uk` as the custom domain, wait for the DNS check, then tick
   **Enforce HTTPS**. (Optional but recommended: verify the domain under your GitHub profile → Settings → Pages, so
   nobody else can claim it.)

## Email

The site uses `support@vibems.uk`, `privacy@vibems.uk` and `legal@vibems.uk`. Set these up before submitting to the
stores: reviewers do check that the support contact works. The simplest route is free email forwarding from your
registrar (or Cloudflare Email Routing / ImprovMX) to your own inbox.
