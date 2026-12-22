// Scans every URL-carrying attribute of the built HTML (href, src, srcset, action, ...) and reports schemes that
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
}

function judge(attribute, tag, value) {
  const rule = rules[attribute]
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
const attrPattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

export function checkUrls(html) {
  const problems = []
  // Script and style bodies are code, not markup; keep their tags so `<script src>` is still checked.
  const markup = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script\s*>)/gi, '$1$2')
    .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style\s*>)/gi, '$1$2')

  for (const [, rawTag, attrs] of markup.matchAll(tagPattern)) {
    const tag = rawTag.toLowerCase()
    for (const [, rawName, dq, sq, bare] of attrs.matchAll(attrPattern)) {
      const name = rawName.toLowerCase()
      const value = dq ?? sq ?? bare ?? ''
      if (name === 'srcset') {
        for (const url of srcsetUrls(value)) {
          const reason = judge('srcset', tag, url)
          if (reason) problems.push({ rule: 'url-unsafe', message: `<${tag} srcset> ${JSON.stringify(url.slice(0, 80))}: ${reason}` })
        }
      } else if (name in rules) {
        const reason = judge(name, tag, value)
        if (reason) problems.push({ rule: 'url-unsafe', message: `<${tag} ${name}> ${JSON.stringify(value.slice(0, 80))}: ${reason}` })
      } else if (name.startsWith('on')) {
        problems.push({ rule: 'inline-handler', message: `<${tag} ${name}>: inline event handlers are not allowed` })
      }
    }
    if (tag === 'meta') {
      const refresh = attrs.match(/http-equiv\s*=\s*["']?refresh/i) && attrs.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
      const target = refresh && (refresh[1] ?? refresh[2]).match(/url\s*=\s*(.+)$/i)?.[1]
      const reason = target && judge('href', 'a', target.replace(/^['"\s]+|['"\s]+$/g, ''))
      if (reason) problems.push({ rule: 'url-unsafe', message: `<meta refresh> ${JSON.stringify(target.slice(0, 80))}: ${reason}` })
    }
  }
  return problems
}
