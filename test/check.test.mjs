import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { checkOutput } from '../src/check-output.mjs'
import { loadConfig } from '../src/config.mjs'
import { checkMarkdownFiles } from '../src/markdown.mjs'

const page = (over = {}) => {
  const p = { title: 'Home', description: 'A page', h1: '<h1>Hi</h1>', extra: '', ...over }
  return `<!doctype html><html lang="en"><head><title>${p.title}</title><meta name="description" content="${p.description}"><link rel="canonical" href="https://example.com/"><meta property="og:title" content="t"><meta property="og:description" content="d"></head><body>${p.h1}${p.extra}</body></html>`
}

function site(files, config) {
  const dir = mkdtempSync(join(tmpdir(), 'checks-'))
  const all = { 'src/content/site.json': JSON.stringify({ url: 'https://example.com' }), ...files }
  if (config !== undefined) all['check.config.json'] = typeof config === 'string' ? config : JSON.stringify(config)
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}

const run = (dir) => {
  const configPath = join(dir, 'check.config.json')
  const { config, errors } = loadConfig(configPath)
  const problems = errors.map((error) => ({ page: error.file, rule: 'config-invalid', message: `${error.field ? `${error.field}: ` : ''}${error.message}` }))
  const dist = join(dir, 'dist')
  if (!problems.length) {
    try {
      const siteUrl = new URL(JSON.parse(readFileSync(join(dir, 'src/content/site.json'), 'utf8')).url)
      Object.assign(problems, checkOutput({ root: dist, siteUrl, config }).problems)
      problems.push(...checkMarkdownFiles(join(dir, 'src/content'), dir).problems)
    } catch (error) {
      if (error.code === 'ENOENT' && !existsSync(dist)) problems.push({ page: 'dist', rule: 'dist-missing', message: 'build output not found; run `astro build` first' })
      else throw error
    }
  }
  return { status: problems.length ? 1 : 0, stdout: problems.length ? '' : 'site checked, no problems', stderr: problems.map((problem) => `${problem.page}: ${problem.message} [${problem.rule}]`).join('\n') }
}

test('a clean site passes', () => {
  const result = run(site({ 'dist/index.html': page() }))
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /site checked, no problems/)
})

test('reports rule ids for broken pages', () => {
  const dir = site({
    'dist/index.html': page({ title: '', h1: '', extra: '<a href="/missing/">x</a><img src="/a.png">' }),
  })
  const result = run(dir, '--report=report.json')
  assert.equal(result.status, 1)
  for (const rule of ['title-missing', 'h1-count', 'link-broken', 'img-alt', 'img-size']) assert.match(result.stderr, new RegExp(`\\[${rule}\\]`))
})

test('unexpected noindex fails unless the page is allowed in the config', () => {
  const html = page().replace('</head>', '<meta name="robots" content="noindex"></head>')
  assert.equal(run(site({ 'dist/index.html': html })).status, 1)
  assert.equal(run(site({ 'dist/index.html': html }, { noindex: ['index.html'] })).status, 0)
})

test('an unknown or mistyped config option is an error, not ignored', () => {
  const result = run(site({ 'dist/index.html': page() }, { noindx: [] }))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /noindx: unknown option/)
  assert.match(result.stderr, /\[config-invalid\]/)
})

test('a config that is not JSON is an error', () => {
  const result = run(site({ 'dist/index.html': page() }, '{ nope'))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /not valid JSON/)
})

test('a missing build output explains what to do', () => {
  const result = run(site({}))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /run `astro build` first/)
})

test('repeated titles are reported', () => {
  const result = run(site({ 'dist/index.html': page(), 'dist/b/index.html': page() }))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /\[title-duplicate\]/)
})

const urlProblems = (extra) => run(site({ 'dist/index.html': page({ extra }) }, { thirdPartyHosts: ['www.youtube.com'] }))

test('dangerous URL schemes fail, however they are written', () => {
  const hostile = [
    '<a href="javascript:alert(1)">x</a>',
    '<a href=" JavaScript:alert(1)">x</a>',
    '<a href="java&#x09;script:alert(1)">x</a>',
    '<a href="java&#115;cript:alert(1)">x</a>',
    '<a href="&#106;avascript&colon;alert(1)">x</a>',
    '<a href="jav\tascript:alert(1)">x</a>',
    '<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>',
    '<a href="vbscript:msgbox(1)">x</a>',
    '<a href="//evil.example/x">x</a>',
    '<a href=javascript:alert(1)>x</a>',
    "<a href='javascript:alert(1)'>x</a>",
    '<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="" width="1" height="1">',
    '<img src="/a.png" srcset="/a.png 1x, javascript:alert(1) 2x" alt="" width="1" height="1">',
    '<form action="javascript:alert(1)"></form>',
    '<iframe src="javascript:alert(1)"></iframe>',
    '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
    '<a href="/ok/" onclick="alert(1)">x</a>',
  ]
  for (const html of hostile) {
    const result = urlProblems(html)
    assert.equal(result.status, 1, `should fail: ${html}`)
    assert.match(result.stderr, /\[(url-unsafe|inline-handler)\]/, html)
  }
})

test('normal URLs pass, including data images and srcset with commas', () => {
  const ok = [
    '<a href="/">x</a><a href="#top">x</a><a href="https://example.org/a?b=1&amp;c=2">x</a>',
    '<a href="mailto:hi@example.com">x</a><a href="tel:+5511999999999">x</a>',
    '<img src="/a.png" srcset="/a.png 1x, /b.png 2x" alt="" width="1" height="1">',
    '<img src="data:image/png;base64,iVBORw0KGgo=" srcset="data:image/png;base64,iVBORw0KGgo= 1x, /b.png 2x" alt="" width="1" height="1">',
    '<script>var s = "javascript:void(0)"</script><style>a{background:url(javascript:x)}</style>',
    '<!-- <a href="javascript:alert(1)"> -->',
  ]
  for (const html of ok) {
    const result = urlProblems(html)
    assert.equal(result.status, 0, `should pass: ${html}\n${result.stderr}`)
  }
})

test('empty alt passes in every serialization, a missing alt fails', () => {
  for (const img of ['<img src="/a.png" alt="" width="1" height="1">', '<img src="/a.png" alt width=1 height=1>', '<img src="/a.png" alt width="1" height="1" class="x">']) {
    const result = urlProblems(`<a href="/">x</a>${img}`)
    assert.equal(result.status, 0, `should pass: ${img}\n${result.stderr}`)
  }
  assert.notEqual(urlProblems('<img src="/a.png" width="1" height="1">').status, 0)
  assert.notEqual(urlProblems('<img src="/a.png" data-alt="x" width="1" height="1">').status, 0)
})

test('bypasses found in review: unquoted meta refresh, object data, ping, imagesrcset', () => {
  const hostile = [
    '<meta http-equiv=refresh content=0;url=javascript:alert(1)>',
    '<meta content="0; javascript:alert(1)" http-equiv="Refresh">',
    '<meta http-equiv="refresh" content="0;URL=\'javascript:alert(1)\'">',
    '<object data="javascript:alert(1)"></object>',
    '<a href="/" ping="https://ok.example/ javascript:alert(1)">x</a>',
    '<img src="/a.png" imagesrcset="javascript:alert(1) 1x" alt="" width="1" height="1">',
    '<link rel="preload" as="image" href="/a.png" imagesrcset="/a.png 1x, javascript:x 2x">',
    '<a/href=javascript:alert(1)>x</a>',
    '<body background="javascript:alert(1)">',
  ]
  for (const html of hostile) {
    const result = urlProblems(html)
    assert.equal(result.status, 1, `should fail: ${html}`)
  }
})

test('inert lookalikes are not rejected', () => {
  const ok = [
    '<div once="1" only="2" data-url="javascript:void(0)">x</div>',
    '<object data="/file.pdf"></object><a href="/" ping="https://ok.example/">x</a>',
    '<meta http-equiv="refresh" content="5; url=/">',
    '<meta http-equiv=refresh content=0>',
  ]
  for (const html of ok) {
    const result = urlProblems(html)
    assert.equal(result.status, 0, `should pass: ${html}\n${result.stderr}`)
  }
})

test('nested documents and CSS: iframe srcdoc and style url() are scanned', () => {
  const hostile = [
    '<iframe srcdoc="<a href=\'javascript:alert(1)\'>x</a>"></iframe>',
    '<iframe srcdoc="<script>alert(1)</script><img src=x onerror=alert(1)>"></iframe>',
    '<div style="background:url(javascript:alert(1))">x</div>',
    '<div style="background:url(&quot;javascript:alert(1)&quot;)">x</div>',
    '<div style="background:url(\\6a avascript:alert(1))">x</div>',
    '<div style="@import \'data:text/css,x\'">x</div>',
    '<template><a href="javascript:alert(1)">x</a></template>',
  ]
  for (const html of hostile) {
    const result = urlProblems(html)
    assert.equal(result.status, 1, `should fail: ${html}`)
    assert.match(result.stderr, /\[(url-unsafe|inline-handler)\]/)
  }
  const ok = ['<div style="background:url(/a.png);color:red">x</div>', '<iframe src="https://www.youtube.com/embed/x" title="v"></iframe>', '<a href="/?a=&amp;#106;avascript:">x</a>']
  for (const html of ok) assert.equal(urlProblems(html).status, 0, `should pass: ${html}`)
})

const withPost = (body) => run(site({ 'dist/index.html': page(), 'src/content/posts/a.md': `---\ntitle: T\n---\n\n${body}\n` }))

test('markdown: raw HTML and unsafe links fail with file and line', () => {
  const hostile = [
    ['<script>alert(1)</script>', /a\.md:5: raw HTML \(<script>\)/],
    ['text <img src=x onerror=alert(1)> more', /raw HTML \(<img>\)/],
    ['<iframe src="https://evil.example/"></iframe>', /raw HTML \(<iframe>\)/],
    ['<form action="https://evil.example"></form>', /raw HTML \(<form>\)/],
    ['[x](javascript:alert(1))', /link URL "javascript:alert\(1\)"/],
    ['[x](java&#x09;script:alert(1))', /markdown-url-unsafe/],
    ['![x](data:text/html,hi)', /image URL/],
    ['[x]: //evil.example/y\n\n[x]', /definition URL/],
  ]
  for (const [body, pattern] of hostile) {
    const result = withPost(body)
    assert.equal(result.status, 1, `should fail: ${body}`)
    assert.match(result.stderr, pattern, body)
  }
})

test('markdown: GFM autolinks and tables are parsed like Astro does', () => {
  const result = withPost('| a |\n|---|\n| <script>x</script> |\n\nwww.example.com and https://example.com/ok')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /raw HTML/)
  assert.equal(withPost('| a | b |\n|---|---|\n| 1 | https://example.com |\n\n~~old~~ www.example.com').status, 0)
})

test('markdown: normal content, code and comments pass', () => {
  const body = ['## Heading', '', 'A [link](/a/), an [https link](https://example.org), <https://example.org/auto>.', '', '<!-- note for editors -->', '', '```html', '<script>alert(1)</script>', '```', '', 'Inline `<b>code</b>` too.', '', '![ok](/a.png)'].join('\n')
  const result = withPost(body)
  assert.equal(result.status, 0, result.stderr)
})

const ruleResult = (html, config) => run(site({ 'dist/index.html': html }, config))

test('heading order reports skipped levels and ignores hidden heading trees', () => {
  const bad = page({ extra: '<h3>Skipped</h3>' })
  assert.match(ruleResult(bad).stderr, /\[heading-order\]/)
  const good = page({ extra: '<template><h4>ignored</h4></template><div hidden><h5>ignored</h5></div><h2>Next</h2><h3>Child</h3><h2>Back</h2>' })
  assert.equal(ruleResult(good).status, 0, ruleResult(good).stderr)
  assert.match(ruleResult(page({ h1: '<h2>First</h2>' })).stderr, /\[heading-order\]/)
})

test('canonical origin and page path are enforced and og:url must match', () => {
  const badOrigin = page().replace('https://example.com/', 'https://other.example/')
  assert.match(ruleResult(badOrigin).stderr, /\[canonical-origin\]/)
  const badOg = page().replace('</head>', '<meta property="og:url" content="https://example.com/nope/"></head>')
  assert.match(ruleResult(badOg).stderr, /\[canonical-origin\]/)
  const nested = page().replace('href="https://example.com/"', 'href="https://example.com/about/"')
  assert.match(ruleResult(nested).stderr, /\[canonical-origin\]/)
  assert.equal(run(site({ 'dist/about/index.html': nested })).status, 0)
  assert.equal(ruleResult(page()).status, 0)
  const notFound = page().replace('href="https://example.com/"', 'href="https://example.com/not-found/"')
  assert.equal(run(site({ 'dist/404.html': notFound })).status, 0, run(site({ 'dist/404.html': notFound })).stderr)
})

test('JSON-LD shapes are checked while valid arrays and graphs pass', () => {
  const bad = page({ extra: '<script type="application/ld+json">{"@type":"Article","headline":"A"}</script>' })
  assert.match(ruleResult(bad).stderr, /\[jsonld-shape\]/)
  const duplicate = page({ extra: '<script type="application/ld+json">[{"@id":"#x","@type":"WebSite","name":"A","url":"https://example.com"},{"@id":"#x","@type":"WebSite","name":"B","url":"https://example.com"}]</script>' })
  assert.match(ruleResult(duplicate).stderr, /\[jsonld-shape\]/)
  const valid = page({ extra: '<script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"A","url":"https://example.com"},{"@type":"BreadcrumbList","itemListElement":[{"position":1,"name":"Home","item":"https://example.com/"}]},{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Q?","acceptedAnswer":{"text":"A"}}]},{"@type":"Article","headline":"Story","datePublished":"2026-01-01"},{"@type":"Unknown"}]}</script>' })
  assert.equal(ruleResult(valid).status, 0, ruleResult(valid).stderr)
})

test('HTML size budget uses configured KiB limit', () => {
  const html = page({ extra: 'x'.repeat(1200) })
  assert.match(ruleResult(html, { htmlMaxKb: 1 }).stderr, /\[html-size\]/)
  assert.equal(ruleResult(html, { htmlMaxKb: 2 }).status, 0, ruleResult(html, { htmlMaxKb: 2 }).stderr)
})

test('third party resources require an exact allowed hostname', () => {
  const html = page({ extra: '<script src="https://cdn.example.com/a.js"></script><a href="https://links.example.net/">link</a>' })
  assert.match(ruleResult(html).stderr, /cdn\.example\.com.*\[third-party-host\]/)
  assert.equal(ruleResult(html, { thirdPartyHosts: ['cdn.example.com'] }).status, 0, ruleResult(html, { thirdPartyHosts: ['cdn.example.com'] }).stderr)
  const subdomain = page({ extra: '<img src="https://sub.cdn.example.com/a.png" alt="" width="1" height="1">' })
  assert.match(ruleResult(subdomain, { thirdPartyHosts: ['cdn.example.com'] }).stderr, /\[third-party-host\]/)
})

test('new config options reject invalid values', () => {
  for (const config of [{ htmlMaxKb: 0 }, { thirdPartyHosts: ['https://cdn.example.com'] }]) {
    const result = ruleResult(page(), config)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /\[config-invalid\]/)
  }
})

test('a video poster from an unapproved host fails third-party-host', () => {
  const html = page({ extra: '<video poster="https://cdn.example.com/p.jpg" src="/v.mp4"></video>' })
  assert.match(ruleResult(html, {}).stderr, /\[third-party-host\]/)
})
