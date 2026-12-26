#!/usr/bin/env python3
"""Retake Loaded Skills Indicator 1.0.0 screenshots from the shipped renderer.

The harness executes the real desktop/plugin.js under stubbed @hermes/plugin-sdk
and react modules, seeded with synthetic skill data (never a real library), and
captures three offscreen frames through Blood Native Kit:

  panel     -> personal/loaded-skills-indicator/docs/screenshot.png
                personal/loaded-skills-indicator/media/pane-loaded.png
  chip      -> personal/loaded-skills-indicator/docs/chip.png
                personal/loaded-skills-indicator/media/popover.png
  available -> personal/loaded-skills-indicator/media/pane-available.png

Both editions and the installed plugin receive identical copies.
Run: python3 scripts/retake_loaded_skills_screenshots.py
"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = 'loaded-skills-indicator'
PERSONAL = ROOT / 'personal' / PLUGIN
PUBLIC = ROOT / 'public' / PLUGIN
INSTALLED = Path('/Users/apoapostolov/.hermes/plugins') / PLUGIN
SHIPPED_JS = PERSONAL / 'desktop' / 'plugin.js'
BNK = '/Users/apoapostolov/.local/bin/bnk'

VERSION = '1.0.0'

JSX_RUNTIME = r"""
const SVG_NS = 'http://www.w3.org/2000/svg'
const SVG_TAGS = new Set(['svg', 'g', 'circle', 'line', 'path', 'rect', 'text', 'polyline', 'polygon'])
const UNITLESS = new Set(['opacity', 'flex', 'flexGrow', 'flexShrink', 'fontWeight', 'zIndex',
  'lineHeight', 'order', 'zoom', 'fillOpacity', 'strokeOpacity'])

function kebab(k) {
  return k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
}

function styleText(style) {
  if (!style || typeof style !== 'object') return ''
  return Object.entries(style).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => {
    let val = String(v)
    if (typeof v === 'number' && v !== 0 && !UNITLESS.has(k)) val += 'px'
    return kebab(k) + ':' + val
  }).join(';')
}

function setAttr(el, k, v) {
  if (k === 'key' || k === 'ref' || k === 'children' || k === 'style' || k.startsWith('on')) return
  if (v === null || v === undefined || v === false) return
  if (k === 'className') { el.setAttribute('class', String(v)); return }
  if (k === 'tabIndex') { el.setAttribute('tabindex', String(v)); return }
  if (k === 'value') {
    if (el.tagName === 'SELECT' || el.tagName === 'OPTION' || el.tagName === 'INPUT') el.value = String(v)
    el.setAttribute('value', String(v))
    return
  }
  const attr = el.namespaceURI === SVG_NS ? kebab(k) : k.toLowerCase()
  el.setAttribute(attr, v === true ? '' : String(v))
}

function appendChild(parent, child) {
  if (child === null || child === undefined || child === false || child === true) return
  if (Array.isArray(child)) { for (const c of child) appendChild(parent, c); return }
  if (child instanceof Node) { parent.appendChild(child); return }
  parent.appendChild(document.createTextNode(String(child)))
}

function build(type, props) {
  const p = props || {}
  if (typeof type === 'function') {
    const out = type(p)
    if (out instanceof Node) return out
    if (out === null || out === undefined || typeof out === 'boolean') return document.createTextNode('')
    return document.createTextNode(String(out))
  }
  if (typeof type !== 'string') return document.createTextNode('')
  const ns = SVG_TAGS.has(type) ? SVG_NS : null
  const el = ns ? document.createElementNS(ns, type) : document.createElement(type)
  for (const [k, v] of Object.entries(p)) setAttr(el, k, v)
  const s = styleText(p.style)
  if (s) el.setAttribute('style', s)
  appendChild(el, p.children)
  return el
}

export function jsx(type, props) { return build(type, props) }
export const jsxs = jsx
"""

REACT_STUB = r"""
export { jsx, jsxs } from './jsx-runtime.js'
export function useState(init) { return [typeof init === 'function' ? init() : init, () => {}] }
export function useEffect() {}
export function useMemo(fn) { return fn() }
export function useRef(init) { return { current: init === undefined ? null : init } }
"""

SDK_STUB = r"""
export const PALETTE_AREA = 'palette'
export const ROUTES_AREA = 'routes'
export const STATUSBAR_AREAS = { left: 'left', right: 'right' }

export function atom(initial) {
  let value = initial
  return { get: () => value, set: next => { value = next } }
}
export function useValue(a) {
  if (!a) return null
  return typeof a.get === 'function' ? a.get() : a
}
export const queryClient = { invalidateQueries() {} }
export const useQueryClient = () => queryClient

const LOADED = {
  session_id: 'demo-session',
  count: 6,
  skills: [
    { name: 'github', state: 'full', origin: 'skill_view', last_at: 1766750000 },
    { name: 'pdf', state: 'full', origin: 'skill_view', last_at: 1766750010 },
    { name: 'code-review', state: 'full', origin: 'skill_view', last_at: 1766750020 },
    { name: 'browser-use', state: 'full', origin: 'skill_view', last_at: 1766750030 },
    { name: 'memory', state: 'full', origin: 'skill_view', last_at: 1766750040 },
    { name: 'summarize', state: 'full', origin: 'skill_view', last_at: 1766750050 },
    { name: 'release-notes', state: 'pruned', origin: 'compaction', last_at: 1766749000 },
    { name: 'data-cleanup', state: 'pruned', origin: 'compaction', last_at: 1766749010 }
  ],
  loaded: ['github', 'pdf', 'code-review', 'browser-use', 'memory', 'summarize'],
  pruned: ['release-notes', 'data-cleanup'],
  generated_at: 1766750100,
  degraded: false,
  source: 'plugin-backend'
}

const AVAILABLE = {
  skills: [
    { name: 'browser-use', category: 'research', description: 'Drive an offscreen browser and capture evidence.' },
    { name: 'citation-check', category: 'research', description: 'Verify claims against the cited source.' },
    { name: 'code-review', category: 'development', description: 'Review diffs for correctness and edge cases.' },
    { name: 'data-cleanup', category: 'maintenance', description: 'Normalize tabular exports before analysis.' },
    { name: 'github', category: 'development', description: 'Work with issues, pull requests, and CI checks.' },
    { name: 'image-caption', category: 'creative', description: 'Describe visual assets with precise alt text.' },
    { name: 'memory', category: 'agent', description: 'Store and recall durable preferences.' },
    { name: 'pdf', category: 'documents', description: 'Read, split, merge, and fill PDF documents.' },
    { name: 'release-notes', category: 'maintenance', description: 'Draft human-readable release summaries.' },
    { name: 'summarize', category: 'documents', description: 'Condense long documents with citations.' }
  ],
  count: 10,
  enriched: true,
  generated_at: 1766750100
}

const FILES = {
  ok: true,
  files: [
    { path: 'SKILL.md', label: 'SKILL.md', section: 'core', bytes: 1420 },
    { path: 'references/api.md', label: 'api.md', section: 'references/', bytes: 860 },
    { path: 'templates/issue.md', label: 'issue.md', section: 'templates/', bytes: 410 }
  ]
}

const DOC = {
  ok: true,
  path: 'SKILL.md',
  bytes: 1420,
  truncated: false,
  content: `---
name: github
description: Work with GitHub issues, pull requests, and CI checks from the terminal.
category: development
---
# GitHub

Use \`gh\` for issues, pull requests, and CI checks. Read the current state before
writing anything public, and verify the exact target after every external write.

## Pull requests

- Read the diff before pushing
- Keep each change to one concern
  - Include before and after evidence
  - Redact private repository names
  - Say plainly what was not verified

## Review notes

| Command | Purpose |
| --- | --- |
| \`gh pr view\` | Read review state |
| \`gh pr checks\` | Read CI status |

See [references/api.md](references/api.md) for endpoint details.
`
}

function seeded(key) {
  const k = (key || []).join('|')
  if (k.startsWith('loaded-skills|available')) return AVAILABLE
  if (k.startsWith('loaded-skills|files|')) return FILES
  if (k.startsWith('loaded-skills|doc|')) return DOC
  return LOADED
}

export function useQuery({ queryKey }) {
  return { data: seeded(queryKey), isLoading: false, isError: false, isFetched: true, refetch() {} }
}

export const host = {
  state: {
    focusedSessionId: atom('demo-session'),
    focusedStoredSessionId: atom('demo-session'),
    profile: atom('default')
  },
  request: async () => ({ skills: {} }),
  openWorkspace(id, opts) { window.__LIS_WORKSPACE_RENDER = opts.render },
  navigate() {},
  notify() {},
  composer: { setText() {} }
}
"""

INDEX_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Loaded Skills Indicator 1.0.0</title>
<script>
window.__ERRS = []
addEventListener('error', e => {
  window.__ERRS.push(String(e.message || e.type) + ' @' + (e.filename || '') + ':' + e.lineno)
  document.body.dataset.err = window.__ERRS.join(' | ')
})
addEventListener('unhandledrejection', e => {
  window.__ERRS.push('rejection: ' + String(e.reason))
  document.body.dataset.err = window.__ERRS.join(' | ')
})
</script>
<style>
:root {
  --ui-base: #e9eaf2;
  --ui-accent: #6e9bff;
  --ui-bg-elevated: #1c1e26;
  --ui-bg-chrome: #101116;
  --ui-bg-sidebar: #14161d;
  --ui-stroke-secondary: rgba(233, 234, 242, 0.15);
  --ui-stroke-tertiary: rgba(233, 234, 242, 0.085);
  --ui-text-primary: #eef0f7;
  --ui-text-secondary: rgba(238, 240, 247, 0.74);
  --ui-text-quaternary: rgba(238, 240, 247, 0.44);
  --foreground: #eef0f7;
  --background: #101116;
}
* { box-sizing: border-box; }
html, body, #root { margin: 0; height: 100%; background: var(--background); color: var(--ui-text-primary);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; font-size: 12px; }
.window { display: flex; flex-direction: column; height: 100%; background: #111218; }
.titlebar { height: 34px; flex: 0 0 34px; display: flex; align-items: center; gap: 10px;
  padding: 0 14px; border-bottom: 1px solid var(--ui-stroke-secondary); background: var(--ui-bg-chrome);
  color: var(--ui-text-secondary); font-size: 11px; }
.dots { display: inline-flex; gap: 5px; }
.dots i { width: 8px; height: 8px; border-radius: 999px; background: rgba(255,255,255,0.16); }
.workbench { flex: 1 1 auto; min-height: 0; display: flex; }
.conversation { flex: 1 1 auto; min-width: 0; padding: 34px 42px; color: var(--ui-text-secondary);
  background: radial-gradient(ellipse at 30% 0%, rgba(110,155,255,0.06), transparent 55%), #111218; }
.conversation .eyebrow { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--ui-text-quaternary); margin-bottom: 18px; }
.conversation h1 { font-size: 19px; font-weight: 620; color: var(--ui-text-primary); margin: 0 0 10px; }
.conversation p { max-width: 54ch; line-height: 1.6; margin: 0 0 18px; }
.conversation .reply { max-width: 54ch; padding: 11px 14px; border: 1px solid var(--ui-stroke-secondary);
  border-radius: 9px; background: var(--ui-bg-elevated); line-height: 1.55; color: var(--ui-text-primary); }
.conversation .reply small { display: block; margin-top: 8px; color: var(--ui-text-quaternary); font-size: 10.5px; }
.dock { width: 392px; flex: 0 0 392px; display: flex; flex-direction: column; min-height: 0;
  border-left: 1px solid var(--ui-stroke-secondary); background: var(--ui-bg-sidebar); }
.dock-head { display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 10px 14px 8px; border-bottom: 1px solid var(--ui-stroke-secondary); }
.dock-title { font-size: 11.5px; font-weight: 640; letter-spacing: 0.02em; }
.version { font-size: 10px; color: var(--ui-text-quaternary); font-variant-numeric: tabular-nums; }
.pane { flex: 1 1 auto; min-height: 0; }
.statusbar { height: 30px; flex: 0 0 30px; display: flex; align-items: center; justify-content: space-between;
  padding: 0 12px; border-top: 1px solid var(--ui-stroke-secondary); background: var(--ui-bg-chrome);
  color: var(--ui-text-quaternary); font-size: 10.5px; }
.statusbar .left { display: inline-flex; align-items: center; gap: 14px; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px;
  border-radius: 6px; background: rgba(233,234,242,0.055); color: var(--ui-text-secondary);
  font-size: 11px; font-variant-numeric: tabular-nums; }
.caption { padding: 18px 22px 8px; color: var(--ui-text-quaternary); font-size: 10.5px;
  letter-spacing: 0.03em; text-transform: uppercase; }
.stage { position: relative; flex: 1 1 auto; background:
  radial-gradient(ellipse at 78% 70%, rgba(110,155,255,0.07), transparent 55%), #111218; }
.popover { position: absolute; right: 16px; bottom: 18px; border: 1px solid var(--ui-stroke-secondary);
  border-radius: 10px; background: var(--ui-bg-elevated); overflow: hidden;
  box-shadow: 0 18px 50px rgba(0,0,0,0.55); }
select { color-scheme: dark; }
</style>
</head>
<body>
<div id="root"></div>
<script type="module">
import plugin from '/plugin.js'

const VERSION = '__VERSION__'
const params = new URLSearchParams(location.search)
const scene = params.get('scene') || 'panel'
const contributions = []
const ctx = {
  rest: async () => ({}),
  os: { writeClipboard() {}, openExternal() {} },
  storage: {
    get: key => key === 'preview'
      ? { selected: 'github', files: { github: 'SKILL.md' }, split: 55 }
      : null,
    set() {}
  },
  onEvent() {},
  registerMany(items) { contributions.push(...items) }
}
plugin.register(ctx)
const byId = Object.fromEntries(contributions.map(c => [c.id, c]))

const root = document.getElementById('root')
if (scene === 'chip') {
  root.innerHTML = `<div class="window">
    <div class="caption">Loaded Skills Indicator · ${VERSION} — status-bar chip</div>
    <div class="stage"><div id="popover" class="popover"></div></div>
    <div class="statusbar">
      <span class="left"><span>Backend ready</span><span>profile: default</span></span>
      <span id="chip" class="chip"></span>
    </div>
  </div>`
} else {
  const label = scene === 'available' ? 'Skills · available' : 'Skills · loaded'
  root.innerHTML = `<div class="window">
    <div class="titlebar"><span class="dots"><i></i><i></i><i></i></span>
      <span>Hermes Agent — ${label}</span></div>
    <div class="workbench">
      <div class="conversation">
        <div class="eyebrow">Conversation</div>
        <h1>Which skills are in context?</h1>
        <p>A synthetic fixture used to render the shipped Loaded Skills Indicator pane.</p>
        <div class="reply">6 skills are in context. 2 were pruned by compression and need skill_view again.
          <small>Open the Skills pane to inspect any loaded skill's Markdown files.</small></div>
      </div>
      <aside class="dock">
        <div class="dock-head"><span class="dock-title">Skills</span>
          <span class="version">Loaded Skills Indicator · ${VERSION}</span></div>
        <div id="pane" class="pane"></div>
      </aside>
    </div>
    <div class="statusbar">
      <span class="left"><span>Backend ready</span><span>profile: default</span></span>
      <span id="chip" class="chip"></span>
    </div>
  </div>`
}

if (scene === 'available') byId['open-all'].data.run()
else byId['open'].data.run()

const paneRender = window.__LIS_WORKSPACE_RENDER || byId['page'].render
document.getElementById('pane')?.appendChild(paneRender())
document.getElementById('popover')?.appendChild(byId['chip'].data.menuContent(() => {}))

const chip = document.getElementById('chip')
chip.appendChild(byId['chip'].data.icon)
const chipLabel = document.createElement('span')
chipLabel.textContent = byId['chip'].data.label
chip.appendChild(chipLabel)
chip.appendChild(byId['chip'].data.detail)
document.title = `Loaded Skills Indicator ${VERSION} · ${scene}`
document.body.dataset.ready = '1'
</script>
</body>
</html>
"""


def frontmost() -> str:
    return subprocess.check_output(
        ['osascript', '-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
        text=True,
    ).strip()


def main() -> None:
    before = frontmost()
    dest = ROOT / 'scripts' / '.loaded-skills-harness'
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    shutil.copyfile(SHIPPED_JS, dest / 'plugin.js')
    shipped = SHIPPED_JS.read_text()
    rewired = (shipped
               .replace("from '@hermes/plugin-sdk'", "from '/sdk.js'")
               .replace("from 'react/jsx-runtime'", "from '/jsx-runtime.js'")
               .replace("from 'react'", "from '/react.js'"))
    (dest / 'plugin.js').write_text(rewired)
    (dest / 'jsx-runtime.js').write_text(JSX_RUNTIME)
    (dest / 'react.js').write_text(REACT_STUB)
    (dest / 'sdk.js').write_text(SDK_STUB)
    (dest / 'index.html').write_text(INDEX_HTML.replace('__VERSION__', VERSION))

    handler = partial(SimpleHTTPRequestHandler, directory=str(dest))
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    scenes = [
        ('panel', 1200, 760),
        ('chip', 760, 440),
        ('available', 1200, 760),
    ]
    captures: dict[str, Path] = {}
    with tempfile.TemporaryDirectory(prefix='lsi-shots-') as tmp:
        tmpdir = Path(tmp)
        requests = []
        for i, (scene, width, height) in enumerate(scenes):
            base = i * 10 + 1
            tab = 'lsi-' + scene
            out = tmpdir / (scene + '.png')
            captures[scene] = out
            requests += [
                {"v": 2, "id": base, "name": "preview_open", "arguments": {
                    "url": f"http://127.0.0.1:{port}/index.html?scene={scene}",
                    "tabId": tab, "offscreen": True, "width": width, "height": height}},
                {"v": 2, "id": base + 1, "name": "preview_wait_for", "arguments": {
                    "tabId": tab, "condition": "text", "value": "6 in context · 2 pruned", "timeoutMs": 10000}},
                {"v": 2, "id": base + 2, "name": "preview_evaluate", "arguments": {
                    "tabId": tab, "expression": "document.body.dataset.ready"}},
                {"v": 2, "id": base + 3, "name": "preview_capture", "arguments": {
                    "tabId": tab, "output": str(out)}},
                {"v": 2, "id": base + 4, "name": "preview_close", "arguments": {"tabId": tab}},
            ]
        payload = '\n'.join(json.dumps(r) for r in requests) + '\n'
        done = subprocess.run([BNK, 'session'], input=payload, text=True, capture_output=True)
        if done.returncode != 0:
            raise RuntimeError(f'bnk session failed ({done.returncode}): {done.stderr[-1200:]}')
        scene_by_base = {i * 10 + 1: scene for i, (scene, _w, _h) in enumerate(scenes)}
        for line in done.stdout.splitlines():
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            if row.get('error'):
                raise RuntimeError(f'bnk error: {row}')
            rid = row.get('id', 0)
            base = (rid // 10) * 10 + 1
            scene = scene_by_base.get(base)
            if rid == base + 2 and row.get('result', {}).get('value') != '1':
                raise RuntimeError(f'{scene} renderer did not reach ready state: {row}')
            if rid == base + 3 and f'Loaded Skills Indicator {VERSION} · {scene}' not in row.get('result', {}).get('text', ''):
                raise RuntimeError(f'{scene} capture text mismatch: {row}')

        for scene, _w, _h in scenes:
            if not captures[scene].exists():
                raise RuntimeError(f'missing capture for {scene}')

        targets = {
            'panel': [PERSONAL / 'docs' / 'screenshot.png', PERSONAL / 'media' / 'pane-loaded.png'],
            'chip': [PERSONAL / 'docs' / 'chip.png', PERSONAL / 'media' / 'popover.png'],
            'available': [PERSONAL / 'media' / 'pane-available.png'],
        }
        for scene, paths in targets.items():
            for p in paths:
                p.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(captures[scene], p)

    # Mirror every updated asset into the public edition and installed plugin.
    assets = [p for paths in targets.values() for p in paths]
    for src in assets:
        rel = src.relative_to(PERSONAL)
        for base in (PUBLIC, INSTALLED):
            dst = base / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)

    server.shutdown()
    shutil.rmtree(dest, ignore_errors=True)
    after = frontmost()
    if before != after:
        print(f'NOTE: frontmost changed during capture: {before} -> {after} (all BNK tabs closed)')
    for p in assets:
        print(f'{p.relative_to(ROOT)}: {p.stat().st_size} bytes')
    print(f'frontmost after: {after}')


if __name__ == '__main__':
    main()
