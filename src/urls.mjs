// Scans every URL-carrying attribute of the built HTML (href, src, srcset, action, ...) and reports schemes that
// Regex-based, without an HTML parser (the package has no dependencies): it covers the markup Astro emits and the
// hostile forms in test/check.test.mjs, not every way a browser can recover from malformed HTML.
// can run code or leak the page, such as `javascript:`, `vbscript:` or `data:text/html`. The value is normalized
// the way a browser does it first (entities decoded, tabs and newlines removed, leading control characters and
// spaces trimmed), so `java&#x09;script:` and ` JavaScript:` are caught as well.

const namedEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', tab: '\t', newline: '\n', sol: '/', lpar: '(', rpar: ')', semi: ';', comma: ',', period: '.', num: '#' }

export function decodeEntities(value) {
  return value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));?/gi, (whole, hex, dec, name) => {
    if (hex || dec) {
      const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec, 10)
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return namedEntities[name.toLowerCase()] ?? whole
  })
}

export function normalizeUrl(raw) {
  // eslint-disable-next-line no-control-regex
  return decodeEntities(raw).replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+|[\u0000- ]+$/g, '')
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

// Tags and attributes, honouring quotes so a ">" inside a value does not end the tag early.
const tagPattern = /<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g
const attrPattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g

export function checkUrls(html) {
  const problems = []
  // Script and style bodies are code, not markup; keep their tags so `<script src>` is still checked.
  const markup = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script\s*>)/gi, '$1$2')
    .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style\s*>)/gi, '$1$2')

  for (const [, rawTag, attrs] of markup.matchAll(tagPattern)) {
    const tag = rawTag.toLowerCase()
    const list = [...attrs.matchAll(attrPattern)].map(([, name, dq, sq, bare]) => [name.toLowerCase(), dq ?? sq ?? bare ?? ''])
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
      } else if (name in rules && (!rules[name].only || rules[name].only === tag)) {
        const reason = judge(name, tag, value)
        if (reason) add(name, value, reason)
      } else if (handlers.has(name)) {
        problems.push({ rule: 'inline-handler', message: `<${tag} ${name}>: inline event handlers are not allowed` })
      }
    }

    if (tag === 'meta' && list.some(([name, value]) => name === 'http-equiv' && decodeEntities(value).trim().toLowerCase() === 'refresh')) {
      // "<seconds>; url=<target>" (the `url=` and the quotes are optional).
      const content = decodeEntities(list.find(([name]) => name === 'content')?.[1] ?? '')
      const target = content.replace(/^[\s\u0000-\u0020]*[\d.]*[\s\u0000-\u0020]*[;,]?[\s\u0000-\u0020]*/, '').replace(/^url[\s\u0000-\u0020]*=[\s\u0000-\u0020]*/i, '').replace(/^["']|["']$/g, '')
      const reason = target && judge('href', 'a', target)
      if (reason) add('refresh', target, reason)
    }
  }
  return problems
}
