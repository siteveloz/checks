#!/usr/bin/env node
// Usage (from the site root, after `astro build`): siteveloz-check [--dist=dist] [--config=check.config.json] [--report=path.json]
// Exits 1 on any problem. Messages are `<page>: <message> [<rule>]`; --report writes the same list as JSON.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkOutput } from '../src/check-output.mjs'
import { checkMarkdownFiles } from '../src/markdown.mjs'
import { loadConfig } from '../src/config.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const match = arg.match(/^--([a-z-]+)=(.*)$/)
    if (!match) {
      console.error(`Unknown argument ${JSON.stringify(arg)}; expected --dist=, --config= or --report=`)
      process.exit(2)
    }
    return [match[1], match[2]]
  }),
)
for (const key of Object.keys(args)) {
  if (!['dist', 'config', 'report'].includes(key)) {
    console.error(`Unknown option --${key}; expected --dist=, --config= or --report=`)
    process.exit(2)
  }
}

const root = resolve(args.dist ?? 'dist')
const siteFile = resolve('src/content/site.json')
const configFile = resolve(args.config ?? 'check.config.json')
const report = (problems, pages) => {
  if (args.report) writeFileSync(resolve(args.report), `${JSON.stringify({ pages, problems }, null, 2)}\n`)
}

const configErrors = []
if (!existsSync(root)) configErrors.push({ page: args.dist ?? 'dist', rule: 'dist-missing', message: 'build output not found; run `astro build` first' })
if (!existsSync(siteFile)) configErrors.push({ page: 'src/content/site.json', rule: 'site-missing', message: 'file not found' })

const { config, errors } = loadConfig(configFile)
for (const error of errors) {
  configErrors.push({ page: error.file.replace(`${process.cwd()}/`, ''), rule: 'config-invalid', message: `${error.field ? `${error.field}: ` : ''}${error.message}` })
}

let siteUrl
if (!configErrors.some((error) => error.rule === 'site-missing')) {
  try {
    siteUrl = new URL(JSON.parse(readFileSync(siteFile, 'utf8')).url)
  } catch {
    configErrors.push({ page: 'src/content/site.json', rule: 'site-url-invalid', message: '"url" must be an absolute URL such as "https://example.com"' })
  }
}

let result = { pages: 0, problems: configErrors }
if (!configErrors.length) {
  result = checkOutput({ root, siteUrl, config })
  result.problems.push(...checkMarkdownFiles(resolve('src/content'), process.cwd()).problems)
}

report(result.problems, result.pages)
if (result.problems.length) {
  console.error(result.problems.map((p) => `${p.page}: ${p.message} [${p.rule}]`).join('\n'))
  console.error(`\n${result.problems.length} problem(s) in ${result.pages} page(s)`)
  process.exit(1)
}
console.log(`${result.pages} pages checked, no problems`)
