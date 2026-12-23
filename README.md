# @siteveloz/checks

Checks run after `astro build` on static Astro sites. Markdown posts under `src/content` are checked too.

Install, pinning a commit:

    npm install --save-dev --save-exact "git+https://github.com/siteveloz/checks.git#<commit>"

Use in `package.json`:

    "check": "astro check && astro build && siteveloz-check"

Options: `--dist=dist`, `--config=check.config.json`, `--report=report.json`. Each problem prints as `<page>: <message> [<rule>]`.

## Rules

`title-missing`, `title-length`, `description-missing`, `description-length`, `canonical-missing`, `canonical-origin`, `lang-missing`, `h1-count`, `heading-order`, `noindex-unexpected`, `title-duplicate`, `description-duplicate`, `og-missing`, `jsonld-invalid`, `jsonld-shape`, `link-broken`, `html-size`, `third-party-host`, `url-unsafe`, `inline-handler`, `img-alt`, and `img-size` check built pages. `markdown-raw-html` and `markdown-url-unsafe` check source Markdown posts. `config-invalid`, `dist-missing`, `site-missing`, and `site-url-invalid` report invalid checker inputs.

Canonical URLs must use the origin in `src/content/site.json` and match the page path; `404.html` is exempt from the path match. `heading-order` requires an initial h1 and prevents skipped levels when descending. `jsonld-shape` checks known Schema.org types and duplicate `@id` values; unknown types pass. `third-party-host` checks external resources loaded by scripts, styles/preloads, images/sources, frames, video, and audio.

## Configuration

All options are optional and strictly validated. Unknown names or invalid values fail the check.

- `noindex`: page paths relative to `dist/` allowed to use noindex. Default: `['404.html', 'thank-you/index.html']`.
- `titleMax`: maximum title length in characters. Default: `70`.
- `descriptionMax`: maximum description length in characters. Default: `170`.
- `htmlMaxKb`: maximum HTML file size in KiB. Default: `200`.
- `thirdPartyHosts`: exact external hostnames allowed to load resources. Subdomains require their own entry. Default: `['www.googletagmanager.com', 'challenges.cloudflare.com', 'media.siteveloz.com']`.

MIT
