// Checks the Markdown sources (src/content/**/*.md) directly, not through Astro: Astro logs a Markdown error,
// publishes the post with an empty body and carries on (and not even that on a cached rebuild), so the gate must
// not depend on it. Raw HTML and unsafe link or image URLs fail with the file and line. HTML comments are
// allowed because they are inert; code blocks and inline code are not parsed as HTML.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { judge } from './urls.mjs'

const parser = unified().use(remarkParse).use(remarkGfm)

function* markdownFiles(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* markdownFiles(path)
    else if (/\.(md|markdown)$/i.test(name)) yield path
  }
}

function walk(node, visit) {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

export function checkMarkdown(text, file) {
  // Front matter is YAML, not Markdown; keep the line numbers of the body.
  const front = text.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/)
  const offset = front ? front[0].split('\n').length - 1 : 0
  const tree = parser.parse(front ? text.slice(front[0].length) : text)
  const problems = []
  const add = (node, rule, message) => problems.push({ page: `${file}:${(node.position?.start.line ?? 1) + offset}`, rule, message })

  walk(tree, (node) => {
    if (node.type === 'html' && !/^\s*<!--[\s\S]*-->\s*$/.test(node.value)) {
      const tag = node.value.match(/^\s*<\/?([a-zA-Z][\w:-]*)/)?.[1]
      add(node, 'markdown-raw-html', `raw HTML${tag ? ` (<${tag}>)` : ''} is not allowed; write it in Markdown (headings, lists, links, images)`)
    } else if (node.type === 'link' || node.type === 'definition' || node.type === 'image') {
      const image = node.type === 'image'
      const reason = judge(image ? 'src' : 'href', image ? 'img' : 'a', node.url ?? '')
      if (reason) add(node, 'markdown-url-unsafe', `${node.type} URL ${JSON.stringify(String(node.url).slice(0, 80))}: ${reason}`)
    }
  })
  return problems.filter((p, i) => problems.findIndex((q) => q.page === p.page && q.message === p.message) === i)
}

export function checkMarkdownFiles(contentDir, cwd) {
  const problems = []
  let files = 0
  try {
    for (const path of markdownFiles(contentDir)) {
      files++
      problems.push(...checkMarkdown(readFileSync(path, 'utf8'), relative(cwd, path)))
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return { files, problems }
}
