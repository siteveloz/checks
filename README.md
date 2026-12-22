# @siteveloz/checks

Checks run after `astro build` on static Astro sites. They fail the build when a page has a problem (title, description, canonical, h1, alt text, Open Graph, JSON-LD, broken internal links, unsafe URL schemes such as `javascript:`). `@siteveloz/checks/remark` is a Remark plugin that rejects raw HTML and unsafe URLs in Markdown.

Install, pinning a commit:

    npm install --save-dev --save-exact "git+https://github.com/siteveloz/checks.git#<commit>"

Use in `package.json`:

    "check": "astro check && astro build && siteveloz-check"

Options: `--dist=dist`, `--config=check.config.json`, `--report=report.json`. Each problem prints as `<page>: <message> [<rule>]`.

MIT
