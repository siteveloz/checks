import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noRawHtml } from '../src/remark-no-raw-html.mjs'

const at = (line) => ({ start: { line } })
const run = (children) => noRawHtml()({ type: 'root', children }, { path: 'src/content/posts/a.md' })

test('plain Markdown and HTML comments pass', () => {
  run([
    { type: 'paragraph', children: [{ type: 'text', value: 'hi' }, { type: 'link', url: '/about/', children: [] }, { type: 'link', url: 'https://example.org', children: [] }] },
    { type: 'html', value: '<!-- note to editors -->' },
    { type: 'image', url: '/a.png', alt: 'x' },
  ])
})

test('raw HTML fails with the file, the line and the tag', () => {
  for (const value of ['<script>alert(1)</script>', '<iframe src="https://evil.example/"></iframe>', '<img src=x onerror=alert(1)>', '<form action="https://evil.example"></form>', '<div style="position:fixed">x</div>', '</div>']) {
    assert.throws(() => run([{ type: 'html', value, position: at(7) }]), /src\/content\/posts\/a\.md:7: raw HTML .* \[markdown-raw-html\]/)
  }
})

test('unsafe link and image URLs fail', () => {
  for (const node of [
    { type: 'link', url: 'javascript:alert(1)' },
    { type: 'link', url: ' JavaScript:alert(1)' },
    { type: 'definition', url: 'data:text/html,x' },
    { type: 'image', url: 'javascript:alert(1)' },
    { type: 'link', url: '//evil.example/x' },
  ]) {
    assert.throws(() => run([{ ...node, position: at(3), children: [] }]), /a\.md:3: .* \[markdown-url-unsafe\]/)
  }
})
