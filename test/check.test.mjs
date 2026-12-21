import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'

const bin = new URL('../bin/siteveloz-check.mjs', import.meta.url).pathname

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

const run = (dir, ...args) => spawnSync('node', [bin, ...args], { cwd: dir, encoding: 'utf8' })

test('a clean site passes', () => {
  const result = run(site({ 'dist/index.html': page() }))
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /1 pages checked, no problems/)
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
