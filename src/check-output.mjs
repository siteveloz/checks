// Checks the built pages: title, description, canonical, a single h1, html lang, alt and size on every image,
// Open Graph, JSON-LD syntax, unexpected noindex, repeated titles and descriptions, and broken internal links.
// Every problem is { page, rule, message } so a person or an agent can fix it without reading this file.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from 'parse5'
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

    if (Buffer.byteLength(html, 'utf8') > config.htmlMaxKb * 1024) fail('html-size', `HTML is ${Math.ceil(Buffer.byteLength(html, 'utf8') / 1024)} KB; reduce it to ${config.htmlMaxKb} KB or less`)
    const document = parse(html)
    const attr = (node, name) => node.attrs?.find((item) => item.name === name)?.value
    const children = (node) => [...(node.childNodes ?? []), ...(node.content?.childNodes ?? [])]
    const walkNodes = function* (node) { yield node; for (const child of children(node)) yield* walkNodes(child) }
    const nodes = [...walkNodes(document)]

    const headings = []
    const headingWalk = (node, ignored = false) => {
      const hidden = ignored || ['script', 'template'].includes(node.tagName) || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden')?.toLowerCase() === 'true'
      if (!hidden && /^h[1-6]$/.test(node.tagName ?? '')) headings.push(Number(node.tagName[1]))
      for (const child of children(node)) headingWalk(child, hidden)
    }
    headingWalk(document)
    if (headings.length && headings[0] !== 1) fail('heading-order', `first heading is h${headings[0]}; start with h1`)
    for (let i = 1; i < headings.length; i++) if (headings[i] > headings[i - 1] + 1) fail('heading-order', `heading jumps from h${headings[i - 1]} to h${headings[i]}; add the missing level`)

    const canonical = nodes.find((node) => node.tagName === 'link' && attr(node, 'rel')?.toLowerCase().split(/\s+/).includes('canonical'))
    const canonicalValue = canonical && attr(canonical, 'href')
    let canonicalUrl
    try { if (canonicalValue) canonicalUrl = new URL(canonicalValue) } catch {}
    const pagePath = page === '404.html' ? null : page === 'index.html' ? '/' : page.endsWith('/index.html') ? `/${page.slice(0, -'index.html'.length)}` : `/${page}`
    if (!canonicalUrl || canonicalUrl.origin !== siteUrl.origin || (pagePath !== null && canonicalUrl.pathname !== (pagePath || '/'))) {
      fail('canonical-origin', `canonical must use ${siteUrl.origin}${pagePath === null ? '' : ` and match this page path (${pagePath || '/'})`}`)
    }
    const ogUrl = nodes.find((node) => node.tagName === 'meta' && attr(node, 'property')?.toLowerCase() === 'og:url')
    if (ogUrl && attr(ogUrl, 'content') !== canonicalValue) fail('canonical-origin', 'og:url must exactly match the canonical URL')

    const jsonNodes = []
    const addJsonNode = (value) => {
      if (Array.isArray(value)) { for (const item of value) addJsonNode(item); return }
      if (!value || typeof value !== 'object') return
      if (value['@graph']) addJsonNode(value['@graph'])
      if (value['@type']) jsonNodes.push(value)
      for (const [key, item] of Object.entries(value)) if (key !== '@graph' && key !== '@type' && item && typeof item === 'object') addJsonNode(item)
    }
    for (const node of nodes.filter((item) => item.tagName === 'script' && attr(item, 'type')?.toLowerCase() === 'application/ld+json')) {
      const json = node.childNodes?.map((child) => child.value ?? '').join('') ?? ''
      try { addJsonNode(JSON.parse(json)) } catch { fail('jsonld-invalid', 'JSON-LD does not parse') }
    }
    const ids = new Set()
    for (const item of jsonNodes) {
      const id = item['@id']
      if (id) { if (ids.has(id)) fail('jsonld-shape', `JSON-LD @id "${id}" appears more than once on this page`); ids.add(id) }
      const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']]
      for (const type of types) {
        const missing = (keys) => keys.filter((key) => item[key] === undefined || item[key] === null || item[key] === '')
        if ((type === 'Organization' || type === 'LocalBusiness' || (typeof type === 'string' && /Business$/.test(type))) && missing(['name', 'url']).length) fail('jsonld-shape', `${type} requires name and url`)
        if (type === 'WebSite' && missing(['name', 'url']).length) fail('jsonld-shape', 'WebSite requires name and url')
        if (type === 'BreadcrumbList' && (!Array.isArray(item.itemListElement) || !item.itemListElement.length || item.itemListElement.some((entry) => !entry || entry.position === undefined || !entry.name || !entry.item))) fail('jsonld-shape', 'BreadcrumbList requires non-empty itemListElement entries with position, name, and item')
        if (type === 'FAQPage' && (!Array.isArray(item.mainEntity) || !item.mainEntity.length || item.mainEntity.some((entry) => !entry || !(Array.isArray(entry['@type']) ? entry['@type'].includes('Question') : entry['@type'] === 'Question') || !entry.name || !entry.acceptedAnswer?.text))) fail('jsonld-shape', 'FAQPage requires non-empty mainEntity Questions with name and acceptedAnswer.text')
        if (type === 'Article' && missing(['headline', 'datePublished']).length) fail('jsonld-shape', 'Article requires headline and datePublished')
      }
    }

    const allowedHosts = new Set(config.thirdPartyHosts.map((host) => host.toLowerCase()))
    const resourceAttrs = (node) => {
      const tag = node.tagName
      const rel = attr(node, 'rel')?.toLowerCase().split(/\s+/) ?? []
      if (tag === 'script' && attr(node, 'src')) return [['src', attr(node, 'src')]]
      if (tag === 'link' && rel.some((value) => ['stylesheet', 'preload', 'modulepreload'].includes(value)) && attr(node, 'href')) return [['href', attr(node, 'href')]]
      if (['img', 'source'].includes(tag)) return [['src', attr(node, 'src')], ['srcset', attr(node, 'srcset')]]
      if (tag === 'iframe' && attr(node, 'src')) return [['src', attr(node, 'src')]]
      if (tag === 'video') return [['src', attr(node, 'src')], ['poster', attr(node, 'poster')]]
      if (tag === 'audio' && attr(node, 'src')) return [['src', attr(node, 'src')]]
      return []
    }
    for (const node of nodes) for (const [attribute, value] of resourceAttrs(node).filter(([, value]) => value !== undefined)) {
      const candidates = attribute === 'srcset' ? value.split(',').map((part) => part.trim().split(/\s+/)[0]) : [value]
      for (const candidate of candidates.filter(Boolean)) {
        try {
          const url = new URL(candidate, siteUrl)
          if (url.protocol === 'data:' || url.protocol === 'blob:') continue
          if (url.origin !== siteUrl.origin && !allowedHosts.has(url.hostname.toLowerCase())) fail('third-party-host', `${node.tagName} ${attribute} loads ${url.hostname}; add it to thirdPartyHosts if approved`)
        } catch {}
      }
    }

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
