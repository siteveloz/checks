// Checks the built pages: title, description, canonical, a single h1, html lang, alt and size on every image,
// Open Graph, JSON-LD syntax, unexpected noindex, repeated titles and descriptions, and broken internal links.
// Every problem is { page, rule, message } so a person or an agent can fix it without reading this file.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { checkUrls } from './urls.mjs'

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* walk(path)
    else if (name.endsWith('.html')) yield path
  }
}

export function checkOutput({ root, siteUrl, config }) {
  const noindexAllowed = new Set(config.noindex)

  // Sources in _redirects count as valid targets; "*" and ":name" match as they do on Cloudflare Pages.
  const redirectsFile = join(root, '_redirects')
  const redirects = (existsSync(redirectsFile) ? readFileSync(redirectsFile, 'utf8') : '')
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((from) => from?.startsWith('/'))
    .map((from) => new RegExp(`^${from.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/:\w+/g, '[^/]+')}$`))

  const isFile = (path) => existsSync(path) && statSync(path).isFile()
  const resolves = (pathname) => {
    const path = join(root, decodeURIComponent(pathname))
    // /api/ is served by Pages Functions, not by files in dist/.
    return pathname.startsWith('/api/') || isFile(path) || isFile(join(path, 'index.html')) || redirects.some((r) => r.test(pathname))
  }

  const seen = { title: new Map(), description: new Map() }
  const problems = []
  let pages = 0

  for (const file of walk(root)) {
    const page = relative(root, file)
    const html = readFileSync(file, 'utf8')
    pages++
    const fail = (rule, message) => problems.push({ page, rule, message })

    const title = html.match(/<title>([^<]*)<\/title>/)?.[1]?.trim()
    if (!title) fail('title-missing', 'missing <title>')
    else if (title.length > config.titleMax) fail('title-length', `title longer than ${config.titleMax} characters (${title.length})`)

    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1]
    if (!description) fail('description-missing', 'missing meta description')
    else if (description.length > config.descriptionMax) fail('description-length', `description longer than ${config.descriptionMax} characters (${description.length})`)

    if (!/<link rel="canonical" href="https?:\/\//.test(html)) fail('canonical-missing', 'missing canonical')
    if (!/<html[^>]*\slang="[^"]+"/.test(html)) fail('lang-missing', 'missing lang on <html>')

    const h1 = (html.match(/<h1[\s>]/g) ?? []).length
    if (h1 !== 1) fail('h1-count', `expected one <h1>, found ${h1}`)

    const noindex = /<meta name="robots" content="[^"]*noindex/.test(html)
    if (noindex && !noindexAllowed.has(page)) fail('noindex-unexpected', 'unexpected noindex; allow the page in check.config.json ("noindex") if it is intentional')
    if (!noindex) {
      for (const [kind, value] of [['title', title], ['description', description]]) {
        if (value) seen[kind].set(value, [...(seen[kind].get(value) ?? []), page])
      }
    }

    for (const property of ['og:title', 'og:description']) {
      if (!new RegExp(`<meta property="${property}" content="[^"]+"`).test(html)) fail('og-missing', `missing ${property}`)
    }

    for (const [, json] of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      try {
        JSON.parse(json)
      } catch {
        fail('jsonld-invalid', 'JSON-LD does not parse')
      }
    }

    const markup = html.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>/g, '')
    const base = new URL(page.replace(/index\.html$/, ''), siteUrl.origin)
    for (const [, href] of markup.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)) {
      const target = new URL(href.replaceAll('&amp;', '&').replaceAll('&#38;', '&'), base)
      if (target.host === siteUrl.host || target.host === base.host) {
        if (/^https?:$/.test(target.protocol) && !resolves(target.pathname)) fail('link-broken', `broken internal link: ${href}`)
      }
    }

    for (const problem of checkUrls(html)) fail(problem.rule, problem.message)

    for (const img of html.match(/<img\b[^>]*>/g) ?? []) {
      if (!/\salt(?=[\s=>/])/.test(img)) fail('img-alt', `image without alt: ${img.slice(0, 80)}`)
      if (!/\swidth=/.test(img) || !/\sheight=/.test(img)) fail('img-size', `image without width/height: ${img.slice(0, 80)}`)
    }
  }

  for (const [kind, values] of Object.entries(seen)) {
    for (const [value, list] of values) {
      if (list.length > 1) problems.push({ page: list.join(', '), rule: `${kind}-duplicate`, message: `same ${kind} "${value}"` })
    }
  }

  return { pages, problems }
}
