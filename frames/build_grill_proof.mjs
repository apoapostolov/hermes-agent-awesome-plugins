// Isolated proof builder: serialises the REAL Next Steps Grill renderer output
// into a static page. No Hermes app is launched or focused.
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = 'C:/git-public/hermes-agent-awesome-plugins/personal/hermes-next-steps/desktop/plugin.js'
const dir = mkdtempSync(join(tmpdir(), 'hns-proof-'))
const nm = join(dir, 'node_modules')

function pkg(name, files) {
  const root = join(nm, name)
  mkdirSync(root, { recursive: true })
  for (const [file, body] of Object.entries(files)) writeFileSync(join(root, file), body)
}
pkg('@hermes/plugin-sdk', {
  'package.json': JSON.stringify({ name: '@hermes/plugin-sdk', type: 'module', main: 'index.js' }),
  'index.js': [
    "export const TRANSCRIPT_DIRECTIVE_AREA = 'transcript.directives'",
    'export const host = { composer: { submit: () => false }, notify: () => {}, request: null, state: null }',
    "export const Checkbox = 'Checkbox'",
    "export const Input = 'Input'",
  ].join('\n'),
})
pkg('react', {
  'package.json': JSON.stringify({ name: 'react', type: 'module', main: 'index.js', exports: { '.': './index.js', './jsx-runtime': './jsx-runtime.js' } }),
  'index.js': [
    'const states = new Map()', 'const effectDeps = new Map()', 'const cleanups = []',
    'let cursor = 0', 'let effectCursor = 0',
    'export function __reset(){cursor=0;effectCursor=0;states.clear();effectDeps.clear();while(cleanups.length){const c=cleanups.pop();try{c()}catch(e){}}}',
    'export function useState(initial){const slot=cursor++;if(!states.has(slot))states.set(slot,typeof initial==="function"?initial():initial);const set=(next)=>{states.set(slot,typeof next==="function"?next(states.get(slot)):next)};return [states.get(slot),set]}',
    'export function useEffect(fn,deps){const slot=effectCursor++;const key=deps?JSON.stringify(deps):null;if(deps&&effectDeps.get(slot)===key)return;effectDeps.set(slot,key);const cleanup=fn();if(typeof cleanup==="function")cleanups.push(cleanup)}',
  ].join('\n'),
  'jsx-runtime.js': ['export function jsx(type,props,key){return {type,props:props||{},key}}', 'export const jsxs = jsx', 'export const Fragment = "Fragment"'].join('\n'),
})
writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
const entry = join(dir, 'plugin.mjs')
copyFileSync(source, entry)

const sdk = await import(pathToFileURL(join(nm, '@hermes/plugin-sdk', 'index.js')).href)
const plugin = (await import(pathToFileURL(entry).href)).default
const submits = []
sdk.host.composer.submit = (sid, text) => { submits.push([sid, text]); return true }
sdk.host.notify = () => {}
const store = new Map()
const directives = {}
plugin.register({
  storage: {
    get: (key, fallback) => (store.has(key) ? structuredClone(store.get(key)) : fallback),
    set: (key, value) => store.set(key, structuredClone(value)),
  },
  onEvent: () => {},
  register: (c) => { directives[c.id] = c },
})
const grillRegister = directives.grill.data.render

function render(node) {
  if (node == null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(render)
  if (typeof node.type === 'function') return render(node.type(node.props))
  const props = Object.assign({}, node.props)
  if (props.children != null) props.children = render(props.children)
  return { type: node.type, props, key: node.key }
}
function walkNodes(el, out) {
  if (el == null || typeof el !== 'object') return out
  if (Array.isArray(el)) { el.forEach((n) => walkNodes(n, out)); return out }
  out.push(el)
  if (el.props && el.props.children != null) walkNodes(el.props.children, out)
  return out
}
function byClass(el, cls) {
  return walkNodes(el, []).filter((n) => n.props && typeof n.props.className === 'string' && n.props.className.split(' ').includes(cls))
}
function control(el, name) {
  return byClass(el, 'fg-control').find((n) => n.props['aria-label'] === name)
}
function clickControl(el, name) { control(el, name).props.onClick() }

const EIGHT = Array.from({ length: 8 }, (_, i) =>
  ['Two to four', 'Up to six by default', 'Up to eight when the question needs it', 'Nine or more',
    'Ten', 'Twelve', 'Fifteen', 'No limit'][i])
const texts = [
  'Where should the interview state live so a reload does not lose answers?',
  'How many answers should a choice question allow?',
  'When you skip a question, what should the final post say?',
  'How should Back move through the interview?',
  'Which colour should a revisited question use?',
  'What must survive a window reload?',
  'What does the Recommended pill mean?',
  'How should a risky answer be marked?',
  'What should the final message contain?',
  'When should the rail close?',
]
const attrs = {}
for (let i = 0; i < 10; i += 1) {
  attrs['q' + (i + 1)] = texts[i]
  if (i === 1) {
    attrs.k2 = 'c'; attrs.o2 = EIGHT.join('|'); attrs.y2 = '1'; attrs.r2 = '8'
  } else if ([3, 4, 6, 7, 9].includes(i)) {
    attrs['k' + (i + 1)] = 'c'
    attrs['o' + (i + 1)] = ['First', 'Second', 'Third', 'Fourth'].join('|')
    attrs['y' + (i + 1)] = '1'
    attrs['r' + (i + 1)] = '4'
  } else {
    attrs['k' + (i + 1)] = 'o'
  }
}
const fresh = (id) => ({ attrs, sessionId: 'proof-' + id, source: 'proof-' + id })
const R = (opts) => render(grillRegister(opts))

function cssName(k) { return k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()) }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }
function styleText(style) {
  return Object.keys(style).filter((k) => style[k] !== undefined && style[k] !== null)
    .map((k) => cssName(k) + ':' + style[k]).join(';')
}
function serialize(node) {
  if (node == null || node === false || node === true) return ''
  if (Array.isArray(node)) return node.map(serialize).join('')
  if (typeof node !== 'object') return esc(node)
  const tag = node.type === 'Input' ? 'input' : String(node.type)
  const p = node.props || {}
  let a = ''
  if (p.className) a += ' class="' + esc(p.className) + '"'
  if (p.style) { const st = styleText(p.style); if (st) a += ' style="' + esc(st) + '"' }
  for (const k of ['aria-label', 'title', 'type', 'aria-pressed', 'value', 'placeholder']) {
    if (p[k] !== undefined && p[k] !== null) a += ' ' + k + '="' + esc(p[k]) + '"'
  }
  if (p.disabled) a += ' disabled="disabled"'
  if (tag === 'input') return '<input' + a + ' />'
  return '<' + tag + a + '>' + serialize(p.children) + '</' + tag + '>'
}

const sections = []
function add(title, note, html, post) {
  sections.push('<section><h2>' + esc(title) + '</h2><p class="note">' + esc(note) + '</p>' + html +
    (post ? '<h3>What Send posts</h3><pre>' + esc(post) + '</pre>' : '') + '</section>')
}

// Q1: freeform question with the right-aligned Done button.
add('Q1 / freeform', 'Open question, Done under the field, ten circles, arrows flanking the rail.', serialize(R(fresh('q1'))))

// Q2: eight options with Recommended and Risky pills.
{
  const o = fresh('q2')
  byClass(R(o), 'fg-segment')[1].props.onClick()
  add('Q2 / eight options', 'Eight full-width options, Recommended and Risky at the right.', serialize(R(o)))
}

// Freeform later in the interview.
{
  const o = fresh('q3')
  byClass(R(o), 'fg-segment')[2].props.onClick()
  add('Q3 / freeform', 'A later open question keeps the same card and Done geometry.', serialize(R(o)))
}

// Answered + revisited + skipped + unseen on one rail.
{
  const o = fresh('states')
  let el = R(o)
  walkNodes(el, []).find((n) => n.type === 'Input').props.onChange({ target: { value: 'Plugin storage keyed by chat' } })
  el = R(o); clickControl(el, 'Done')
  el = R(o); byClass(el, 'fg-choice')[0].props.onClick()
  el = R(o); clickControl(el, 'Skip')
  el = R(o); byClass(el, 'fg-segment')[1].props.onClick()
  add('Rail states', 'Q1 answered, Q2 revisited, Q3 skipped, Q4 unseen, rest still ahead.', serialize(R(o)))
}

// Final post: answer or skip all ten, then Send.
{
  const o = fresh('final')
  for (let i = 0; i < 10; i += 1) {
    let el = R(o)
    if (i % 4 === 2) { clickControl(el, 'Skip'); continue }
    if (byClass(el, 'fg-choice').length) byClass(el, 'fg-choice')[0].props.onClick()
    else {
      walkNodes(el, []).find((n) => n.type === 'Input').props.onChange({ target: { value: 'Answer ' + (i + 1) } })
      el = R(o); clickControl(el, 'Done')
    }
  }
  const el = R(o)
  const send = control(el, 'Send')
  if (!send || send.props.disabled) throw new Error('Send was not enabled after ten answers')
  submits.length = 0
  send.props.onClick()
  if (submits.length !== 1) throw new Error('Send posted ' + submits.length + ' turns, expected 1')
  add('Final post', 'All ten resolved; one turn carries every answer and skipped marker.', serialize(R(o)), submits[0][1])
}

const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Next Steps grill - isolated renderer proof</title><style>' + [
  ':root{color-scheme:dark;--theme-neutral-card:#121720;--ui-text-primary:#e6e9ef;--ui-text-secondary:#aab4c6;--ui-warning:#c58a3a;--ui-success:#5b9b78;--ui-stroke-secondary:#2a3342;--border:#2a3342;--foreground:#e6e9ef}',
  '*{box-sizing:border-box}body{margin:0;background:#0b0e13;color:#e6e9ef;font:14px/1.45 "Segoe UI",system-ui,sans-serif;padding:22px}',
  'header{max-width:1180px;margin:0 auto 18px}h1{font-size:18px;margin:0 0 4px}header p{margin:0;color:#aab4c6;font-size:12px}',
  '.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;max-width:1180px;margin:0 auto}',
  'section{border:1px solid #2a3342;border-radius:12px;background:#0f141c;padding:14px;overflow:hidden}',
  'h2{font-size:13px;margin:0 0 2px;color:#e6e9ef}.note{margin:0 0 10px;color:#8d99ac;font-size:11px}',
  'h3{font-size:11px;margin:12px 0 4px;color:#aab4c6;text-transform:uppercase;letter-spacing:.06em}',
  'pre{margin:0;white-space:pre-wrap;word-break:break-word;font:11px/1.5 ui-monospace,Consolas,monospace;color:#cfd6e2;background:#0b0e13;border:1px solid #202938;border-radius:8px;padding:8px 10px}',
  '@media(max-width:760px){.grid{grid-template-columns:1fr}body{padding:12px}}',
].join('') + '</style></head><body><header><h1>Next Steps grill - isolated renderer proof</h1><p>Static frames generated from the shipped desktop/plugin.js renderer. No app process was launched.</p></header><main class="grid">' + sections.join('') + '</main></body></html>'

const out = 'C:/Users/theap/AppData/Local/hermes/cache/scratch/hns-plugin-grill-proof.html'
writeFileSync(out, page)
console.log('wrote', out, page.length, 'bytes;', sections.length, 'sections; final post lines:', submits[0][1].split('\n').length)
