// Per-site configuration (`check.config.json` at the site root). Strict on purpose: an unknown key or a wrong
// type is an error, so a typo can never silently turn a check off.
import { existsSync, readFileSync } from 'node:fs'

export const defaults = {
  // Pages (relative to dist/) that may carry `noindex`.
  noindex: ['404.html', 'thank-you/index.html'],
  titleMax: 70,
  descriptionMax: 170,
}

const types = {
  noindex: (v) => Array.isArray(v) && v.every((item) => typeof item === 'string' && item.length > 0 && !item.startsWith('/')),
  titleMax: (v) => Number.isInteger(v) && v > 0,
  descriptionMax: (v) => Number.isInteger(v) && v > 0,
}

const expected = {
  noindex: 'an array of page paths relative to dist/, without a leading slash (example: ["404.html"])',
  titleMax: 'a positive integer',
  descriptionMax: 'a positive integer',
}

export function loadConfig(path) {
  if (!path || !existsSync(path)) return { config: { ...defaults }, errors: [] }
  let raw
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    return { config: { ...defaults }, errors: [{ file: path, field: '', message: `not valid JSON (${error.message})` }] }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { config: { ...defaults }, errors: [{ file: path, field: '', message: 'must be a JSON object' }] }
  }
  const errors = []
  for (const [key, value] of Object.entries(raw)) {
    if (!(key in types)) {
      errors.push({ file: path, field: key, message: `unknown option; valid options: ${Object.keys(types).join(', ')}` })
    } else if (!types[key](value)) {
      errors.push({ file: path, field: key, message: `invalid value ${JSON.stringify(value)}; expected ${expected[key]}` })
    }
  }
  return { config: { ...defaults, ...raw }, errors }
}
