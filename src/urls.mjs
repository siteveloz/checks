// Scans every URL-carrying attribute of the built HTML (href, src, srcset, action, ...) and reports schemes that can
// run code or leak the page, such as `javascript:`, `vbscript:` or `data:text/html`. The page is parsed with parse5
// (the HTML5 algorithm browsers use), so entities, quoting and malformed markup are resolved the way a browser does.
// Nested documents (`<iframe srcdoc>`) are parsed and scanned too, and `style` attributes are checked for `url()`.
// Each value is then normalized as a browser does (tabs and newlines removed, leading control characters and spaces
// trimmed), so `java&#x09;script:` and ` JavaScript:` are caught as well.
import { parse } from 'parse5'

export function normalizeUrl(raw) {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+|[\u0000- ]+$/g, '')
}

const web = ['http', 'https']
const rasterData = /^data:image\/(png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=]*$/i

const rules = {
  href: { schemes: [...web, 'mailto', 'tel'], data: false },
  src: { schemes: web, data: true },
  srcset: { schemes: web, data: true },
  action: { schemes: web, data: false },
  formaction: { schemes: web, data: false },
  poster: { schemes: web, data: true },
  cite: { schemes: web, data: false },
  'xlink:href': { schemes: web, data: false },
  imagesrcset: { schemes: web, data: true },
  background: { schemes: web, data: false },
  longdesc: { schemes: web, data: false },
  manifest: { schemes: web, data: false },
  ping: { schemes: web, data: false },
  // <object data>; the bare name `data` is only a URL on this tag (data-* attributes never are).
  data: { schemes: web, data: false, only: 'object' },
}

// Standard event handler attributes. A fixed list avoids rejecting inert attributes that merely start with "on".
const handlers = new Set(('abort afterprint animationcancel animationend animationiteration animationstart auxclick beforeinput beforematch beforeprint beforetoggle beforeunload blur cancel canplay canplaythrough change click close command contextlost contextmenu contextrestored copy cuechange cut dblclick drag dragend dragenter dragleave dragover dragstart drop durationchange emptied ended error focus focusin focusout formdata gotpointercapture hashchange input invalid keydown keypress keyup languagechange load loadeddata loadedmetadata loadstart lostpointercapture message messageerror mousedown mouseenter mouseleave mousemove mouseout mouseover mouseup offline online pagehide pagereveal pageshow pageswap paste pause play playing pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerrawupdate pointerup popstate progress ratechange rejectionhandled reset resize scroll scrollend securitypolicyviolation seeked seeking select selectionchange selectstart slotchange stalled storage submit suspend timeupdate toggle touchcancel touchend touchmove touchstart transitioncancel transitionend transitionrun transitionstart unhandledrejection unload volumechange waiting wheel').split(' ').map((name) => `on${name}`))

export function judge(attribute, tag, value) {
  const rule = rules[attribute] ?? rules.href
  const url = normalizeUrl(value)
  if (url === '') return null
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(url)) return 'contains a control character'
  if (url.startsWith('//')) return 'protocol-relative URL; write the full https:// address'
  const scheme = url.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase()
  if (scheme === undefined) return null
  if (scheme === 'data' && rule.data && (tag === 'img' || tag === 'source' || tag === 'video') && rasterData.test(url)) return null
  if (!rule.schemes.includes(scheme)) return `scheme "${scheme}:" is not allowed (allowed: ${rule.schemes.map((s) => `${s}:`).join(' ')}relative paths)`
  return null
}

// Candidate URLs of a srcset, following the HTML parsing rules: a URL is a run of non-space characters
// (so a data: URI with commas stays whole); a trailing comma ends the candidate, otherwise a descriptor follows.
export function srcsetUrls(value) {
  const urls = []
  let i = 0
  while (i < value.length) {
    while (i < value.length && /[\s,]/.test(value[i])) i++
    const start = i
    while (i < value.length && !/\s/.test(value[i])) i++
    let url = value.slice(start, i)
    if (!url) break
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '')
    } else {
      let depth = 0
      while (i < value.length && !(value[i] === ',' && depth === 0)) {
        if (value[i] === '(') depth++
        if (value[i] === ')') depth--
        i++
      }
    }
    urls.push(url)
  }
  return urls
}

// CSS url(...) and @import targets in a style attribute. CSS escapes (`\6a avascript:`) are decoded first.
function cssUrls(value) {
  const css = value.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff))).replace(/\\(.)/g, '$1')
  const urls = []
  for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) urls.push(m[1] ?? m[2] ?? m[3])
  for (const m of css.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) urls.push(m[1] ?? m[2])
  return urls
}

function* elements(node) {
  for (const child of node.childNodes ?? []) {
    if (child.tagName) yield child
    yield* elements(child)
  }
  if (node.content) yield* elements(node.content)
}

export function checkUrls(html, depth = 0) {
  const problems = []
  for (const element of elements(parse(html))) {
    const tag = element.tagName
    const list = element.attrs.map(({ name, value }) => [name.toLowerCase(), value])
    const add = (attribute, value, reason) => problems.push({ rule: 'url-unsafe', message: `<${tag} ${attribute}> ${JSON.stringify(value.slice(0, 80))}: ${reason}` })

    for (const [name, value] of list) {
      if (name === 'srcset' || name === 'imagesrcset') {
        for (const url of srcsetUrls(value)) {
          const reason = judge(name, tag, url)
          if (reason) add(name, url, reason)
        }
      } else if (name === 'ping') {
        for (const url of value.split(/\s+/).filter(Boolean)) {
          const reason = judge(name, tag, url)
          if (reason) add(name, url, reason)
        }
      } else if (name === 'style') {
        for (const url of cssUrls(value)) {
          const reason = judge('src', 'style', url)
          if (reason) add('style', url, reason)
        }
      } else if (name === 'srcdoc' && tag === 'iframe') {
        if (depth >= 3) add('srcdoc', value, 'nested too deeply')
        else problems.push(...checkUrls(value, depth + 1).map((p) => ({ ...p, message: `inside <iframe srcdoc>: ${p.message}` })))
      } else if (name in rules && (!rules[name].only || rules[name].only === tag)) {
        const reason = judge(name, tag, value)
        if (reason) add(name, value, reason)
      } else if (handlers.has(name)) {
        problems.push({ rule: 'inline-handler', message: `<${tag} ${name}>: inline event handlers are not allowed` })
      }
    }

    if (tag === 'meta' && list.some(([name, value]) => name === 'http-equiv' && value.trim().toLowerCase() === 'refresh')) {
      // "<seconds>; url=<target>" (the `url=` and the quotes are optional).
      const content = list.find(([name]) => name === 'content')?.[1] ?? ''
      const target = content.replace(/^[\s\u0000-\u0020]*[\d.]*[\s\u0000-\u0020]*[;,]?[\s\u0000-\u0020]*/, '').replace(/^url[\s\u0000-\u0020]*=[\s\u0000-\u0020]*/i, '').replace(/^["']|["']$/g, '')
      const reason = target && judge('href', 'a', target)
      if (reason) add('refresh', target, reason)
    }
  }
  return problems
}
