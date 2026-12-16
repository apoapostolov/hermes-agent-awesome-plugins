/* Regenerate demo/showcase.html from the real renderer, no app or bundler.
 *
 *   node demo/render.mjs
 *
 * The plugin imports a three-component SDK surface and React hooks. This writes
 * tiny stand-ins into a temp dir, copies desktop/plugin.js there as ESM, expands
 * the component trees, and serialises them to static HTML. The composer log is
 * captured from the stub so every frame shows what would be sent, not a mockup.
 */

import { writeFileSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPluginEnv } from '../tests/plugin-stub.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const { sdk, react, plugin, dir } = await createPluginEnv(resolve(root, 'desktop', 'plugin.js'))

const submissions = []
sdk.host.composer.submit = (sessionId, text) => {
  submissions.push({ sessionId, text })
  return true
}
sdk.host.notify = (message) => submissions.push({ sessionId: null, text: 'notify: ' + message.kind })

const store = new Map()
const contributions = {}
plugin.register({
  storage: {
    get: (key, fallback) => (store.has(key) ? structuredClone(store.get(key)) : fallback),
    set: (key, value) => store.set(key, structuredClone(value)),
  },
  onEvent: () => {},
  register: (contribution) => {
    contributions[contribution.id] = contribution
  },
})

function expand(node) {
  if (node == null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') {
    react.__reset()
    return expand(node.type(node.props))
  }
  const props = Object.assign({}, node.props)
  if (props.children != null) props.children = expand(props.children)
  return { type: node.type, props, key: node.key }
}

function escape(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ))
}

function style(styleObject) {
  if (!styleObject) return ''
  return Object.entries(styleObject)
    .filter(([, value]) => value != null && value !== false)
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:${value}`)
    .join(';')
}

const TAGS = { Checkbox: 'input', Input: 'input' }

function html(node) {
  if (node == null || typeof node !== 'object') return escape(node)
  if (Array.isArray(node)) return node.map(html).join('')
  const tag = TAGS[node.type] || (typeof node.type === 'string' ? node.type : 'div')
  const props = node.props || {}
  const attrs = []
  if (props.className) attrs.push(`class="${escape(props.className)}"`)
  if (props.title) attrs.push(`title="${escape(props.title)}"`)
  if (props['aria-label']) attrs.push(`aria-label="${escape(props['aria-label'])}"`)
  if (props.placeholder) attrs.push(`placeholder="${escape(props.placeholder)}"`)
  if (props.value) attrs.push(`value="${escape(props.value)}"`)
  if (props.type === 'text' && tag === 'input') attrs.push('type="text"')
  if (props.style) attrs.push(`style="${escape(style(props.style))}"`)
  const body = props.children != null ? html(props.children) : ''
  if (tag === 'input') return `<${tag} ${attrs.join(' ')} />`
  return `<${tag} ${attrs.join(' ')}>${body}</${tag}>`
}

const frames = [
  ['Plain chips — one click composes the next turn', { q1: 'Push the branch', q2: 'Open the PR', q3: 'Write the release note' }],
  ['Complete kit — title, tags, subtitles and a free-text row', {
    title: 'Release v1.4 — next step?',
    q1: 'Ship it: push and tag', q2: 'Watch the pipeline', q3: 'Bump the version first', q4: 'Force-push over history',
    tags: '1:best:recommended; 2:slow:~10 min; 4:risk:rewrites history',
    d1: 'CI publishes the GitHub release', other: '1', otherlabel: 'Type your own…',
  }],
  ['Multi-select — tick several, send as one turn', { kind: 'multi', title: 'Pick what to clean up', q1: 'Old branches', q2: 'Stale screenshots', q3: 'Scratch files' }],
  ['Answer fields — one reply per item', { kind: 'answer', title: 'Your call', q1: 'Deploy at 16:00?', q2: 'Tag v1.4.0?' }],
  ['Proceed — unfinished work waiting on a yes', { proceed: '1', q1: 'Ignored' }],
]

const rendered = frames.map(([label, attrs], index) => {
  const sessionId = 'demo-' + index
  return `<section><h2>${escape(label)}</h2>${html(expand(contributions.nextsteps.data.render({ attrs, sessionId, source: label })))}</section>`
})

writeFileSync(
  join(here, 'showcase.html'),
  [
    '<!doctype html><html lang="en"><meta charset="utf-8">',
    '<title>Next Steps showcase</title>',
    '<style>body{font:14px system-ui,sans-serif;background:#0d0d12;color:#eee;margin:0;padding:24px}',
    'section{margin:0 0 28px}h1{font-size:20px}h2{font-size:14px;color:#aaa;font-weight:500}',
    'button,input{font:inherit}pre{color:#8f8}</style>',
    '<h1>Next Steps showcase</h1>',
    ...rendered,
    '<h2>Composer received</h2><pre>' + escape(JSON.stringify(submissions, null, 2)) + '</pre>',
    '</html>',
  ].join('\n')
)

rmSync(dir, { recursive: true, force: true })
console.log(`wrote demo/showcase.html (${frames.length} frames, ${readFileSync(join(here, 'showcase.html'), 'utf8').length} bytes)`)
