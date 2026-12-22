// Remark plugin for Astro (`markdown.remarkPlugins`): content written in Markdown stays Markdown. Raw HTML in a
// post (script, iframe, form, style, event handlers...) fails the build with the file and line, and so does a
// link or image URL with an unsafe scheme. HTML comments are allowed because they are inert.
import { judge } from './urls.mjs'

function walk(node, visit) {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

export function noRawHtml() {
  return (tree, file) => {
    const where = (node) => {
      const path = (file?.path ?? 'markdown').replace(`${process.cwd()}/`, '')
      return node.position ? `${path}:${node.position.start.line}` : path
    }
    const problems = []
    walk(tree, (node) => {
      if (node.type === 'html' && !/^\s*<!--[\s\S]*-->\s*$/.test(node.value)) {
        const tag = node.value.match(/^\s*<\/?([a-zA-Z][\w:-]*)/)?.[1]
        problems.push(`${where(node)}: raw HTML${tag ? ` (<${tag}>)` : ''} is not allowed; write it in Markdown (headings, lists, links, images) [markdown-raw-html]`)
      } else if (node.type === 'link' || node.type === 'definition' || node.type === 'image') {
        const reason = judge(node.type === 'image' ? 'src' : 'href', node.type === 'image' ? 'img' : 'a', node.url ?? '')
        if (reason) problems.push(`${where(node)}: ${node.type} URL ${JSON.stringify(String(node.url).slice(0, 80))}: ${reason} [markdown-url-unsafe]`)
      }
    })
    if (problems.length) throw new Error(problems.join('\n'))
  }
}
