/**
 * Better Session Appearance for Hermes.
 *
 * Paints the whole session name with the Appearance color (lightness
 * flipped for the current mode). Bold is optional. Appearance submenu
 * gets a glyph gallery that replaces the idle bullet.
 *
 * Live door: desktop-plugins/better-session-appearance/plugin.js (auto-on).
 */

import { useState } from 'react'
import { jsx } from 'react/jsx-runtime'
import * as pluginSdk from '@hermes/plugin-sdk'

const ID = 'better-session-appearance'
const ROW = '[data-sessions-mode] .row-hover, .portal-session-row'
const TITLE = '.hover-marquee, [data-slot="session-title"]'
const IDLE_DOT = 'span.size-1.rounded-full, .portal-row-mark[data-state="idle"] > span > span'
const EXTRA_ATTR = 'data-better-session-appearance'
const STYLE_ID = 'better-session-appearance-style'

const GLYPH_NAMES = [
  "account", "activate-breakpoints", "add-small", "add", "agent", "archive",
  "arrow-both", "arrow-circle-down", "arrow-circle-left", "arrow-circle-right", "arrow-circle-up", "arrow-down",
  "arrow-left", "arrow-right", "arrow-small-down", "arrow-small-left", "arrow-small-right", "arrow-small-up",
  "arrow-swap", "arrow-up", "ask", "attach", "azure-devops", "azure",
  "beaker-stop", "beaker", "bell-dot", "bell-slash-dot", "bell-slash", "bell",
  "blank", "bold", "book", "bookmark", "bracket-dot", "bracket-error",
  "briefcase", "broadcast", "browser", "bug", "build", "calendar",
  "call-incoming", "call-outgoing", "case-sensitive", "chat-sparkle-error", "chat-sparkle-warning", "chat-sparkle",
  "check-all", "check", "checklist", "chevron-down", "chevron-left", "chevron-right",
  "chevron-up", "chip", "chrome-close", "chrome-maximize", "chrome-minimize", "chrome-restore",
  "circle-filled", "circle-large-filled", "circle-large", "circle-slash", "circle-small-filled", "circle-small",
  "circle", "circuit-board", "claude", "clear-all", "clippy", "clockface",
  "close-all", "close", "cloud-download", "cloud-small", "cloud-upload", "cloud",
  "code-oss", "code-review", "code", "coffee", "collapse-all", "collection-small",
  "collection", "color-mode", "combine", "comment-discussion-quote", "comment-discussion-sparkle", "comment-discussion",
  "comment-draft", "comment-unresolved", "comment", "compass-active", "compass-dot", "compass",
  "copilot-blocked", "copilot-error", "copilot-in-progress", "copilot-large", "copilot-not-connected", "copilot-snooze",
  "copilot-success", "copilot-unavailable", "copilot-warning-large", "copilot-warning", "copilot", "copy",
  "coverage", "credit-card", "cursor", "dash", "dashboard", "database",
  "debug-all", "debug-alt-small", "debug-alt", "debug-breakpoint-conditional-unverified", "debug-breakpoint-conditional", "debug-breakpoint-data-unverified",
  "debug-breakpoint-data", "debug-breakpoint-function-unverified", "debug-breakpoint-function", "debug-breakpoint-log-unverified", "debug-breakpoint-log", "debug-breakpoint-unsupported",
  "debug-connected", "debug-console", "debug-continue-small", "debug-continue", "debug-coverage", "debug-disconnect",
  "debug-line-by-line", "debug-pause", "debug-rerun", "debug-restart-frame", "debug-restart", "debug-reverse-continue",
  "debug-stackframe-active", "debug-stackframe", "debug-start", "debug-step-back", "debug-step-into", "debug-step-out",
  "debug-step-over", "debug-stop", "debug", "desktop-download", "device-camera-video", "device-camera",
  "device-mobile", "diff-added", "diff-ignored", "diff-modified", "diff-multiple", "diff-removed",
  "diff-renamed", "diff-single", "diff", "discard", "download", "edit-code",
  "edit-session", "edit-sparkle", "edit", "editor-layout", "ellipsis", "empty-window",
  "eraser", "error-small", "error", "exclude", "expand-all", "export",
  "extensions-large", "extensions", "eye-closed", "eye", "feedback", "file-binary",
  "file-code", "file-media", "file-pdf", "file-submodule", "file-symlink-directory", "file-symlink-file",
  "file-text", "file-zip", "file", "files", "filter-filled", "filter",
  "flag", "flame", "fold-down", "fold-up", "fold", "folder-active",
  "folder-library", "folder-opened", "folder", "forward", "game", "gear",
  "gift", "gist-secret", "gist", "git-branch-changes", "git-branch-conflicts", "git-branch-staged-changes",
  "git-branch", "git-commit", "git-compare", "git-fetch", "git-merge", "git-pull-request-closed",
  "git-pull-request-create", "git-pull-request-done", "git-pull-request-draft", "git-pull-request-go-to-changes", "git-pull-request-new-changes", "git-pull-request",
  "git-stash-apply", "git-stash-pop", "git-stash", "github-action", "github-alt", "github-inverted",
  "github-project", "github", "globe", "go-to-editing-session", "go-to-file", "go-to-search",
  "grabber", "graph-left", "graph-line", "graph-scatter", "graph", "gripper",
  "group-by-ref-type", "heart-filled", "heart", "history", "home", "horizontal-rule",
  "hubot", "inbox", "indent", "index-zero", "info", "insert",
  "inspect", "issue-draft", "issue-reopened", "issues", "italic", "jersey",
  "json", "kebab-vertical", "key", "keyboard-tab-above", "keyboard-tab-below", "keyboard-tab",
  "law", "layers-active", "layers-dot", "layers", "layout-activitybar-left", "layout-activitybar-right",
  "layout-centered", "layout-menubar", "layout-panel-center", "layout-panel-dock", "layout-panel-justify", "layout-panel-left",
  "layout-panel-off", "layout-panel-right", "layout-panel", "layout-sidebar-left-dock", "layout-sidebar-left-off", "layout-sidebar-left",
  "layout-sidebar-right-dock", "layout-sidebar-right-off", "layout-sidebar-right", "layout-statusbar", "layout", "library",
  "lightbulb-autofix", "lightbulb-empty", "lightbulb-sparkle", "lightbulb", "link-external", "link",
  "list-filter", "list-flat", "list-ordered", "list-selection", "list-tree", "list-unordered",
  "live-share", "loading", "location", "lock-small", "lock", "magnet",
  "mail-read", "mail", "map-filled", "map-vertical-filled", "map-vertical", "map",
  "markdown", "mcp", "megaphone", "mention", "menu", "merge-into",
  "merge", "mic-filled", "mic", "milestone", "mirror", "mortar-board",
  "move", "multiple-windows", "music", "mute", "new-collection", "new-file",
  "new-folder", "new-session", "newline", "no-newline", "note", "notebook-template",
  "notebook", "octoface", "open-in-product", "open-in-window", "open-preview", "openai",
  "organization", "output", "package", "paintcan", "pass-filled", "pass",
  "percentage", "person-add", "person", "piano", "pie-chart", "pin",
  "pinned-dirty", "pinned", "play-circle", "play", "plug", "preserve-case",
  "preview", "primitive-square", "project", "pulse", "python", "question",
  "quote", "quotes", "radio-tower", "reactions", "record-keys", "record-small",
  "record", "redo", "references", "refresh", "regex", "remote-explorer",
  "remote", "remove-small", "remove", "rename", "replace-all", "replace",
  "reply", "repo-clone", "repo-fetch", "repo-force-push", "repo-forked", "repo-pinned",
  "repo-pull", "repo-push", "repo-selected", "repo", "report", "robot",
  "rocket", "root-folder-opened", "root-folder", "rss", "ruby", "run-above",
  "run-all-coverage", "run-all", "run-below", "run-coverage", "run-errors", "run-with-deps",
  "save-all", "save-as", "save", "screen-cut", "screen-full", "screen-normal",
  "search-fuzzy", "search-large", "search-sparkle", "search-stop", "search", "send-to-remote-agent",
  "send", "server-environment", "server-process", "server", "session-in-progress", "settings-gear",
  "settings", "share", "shield", "sign-in", "sign-out", "skip",
  "smiley", "snake", "sort-precedence", "sparkle-filled", "sparkle", "split-horizontal",
  "split-vertical", "squirrel", "star-empty", "star-full", "star-half", "stop-circle",
  "strikethrough", "surround-with", "symbol-array", "symbol-boolean", "symbol-class", "symbol-color",
  "symbol-constant", "symbol-enum-member", "symbol-enum", "symbol-event", "symbol-field", "symbol-interface",
  "symbol-key", "symbol-keyword", "symbol-method-arrow", "symbol-method", "symbol-misc", "symbol-numeric",
  "symbol-operator", "symbol-parameter", "symbol-property", "symbol-ruler", "symbol-snippet", "symbol-structure",
  "symbol-variable", "sync-ignored", "sync", "table", "tag", "target",
  "tasklist", "telescope", "terminal-bash", "terminal-cmd", "terminal-debian", "terminal-git-bash",
  "terminal-linux", "terminal-powershell", "terminal-tmux", "terminal-ubuntu", "terminal", "text-size",
  "thinking", "three-bars", "thumbsdown-filled", "thumbsdown", "thumbsup-filled", "thumbsup",
  "tools", "trash", "triangle-down", "triangle-left", "triangle-right", "triangle-up",
  "twitter", "type-hierarchy-sub", "type-hierarchy-super", "type-hierarchy", "unarchive", "unfold",
  "ungroup-by-ref-type", "unlock", "unmute", "unverified", "variable-group", "verified-filled",
  "verified", "vm-active", "vm-connect", "vm-outline", "vm-pending", "vm-running",
  "vm-small", "vm", "vr", "vscode-insiders", "vscode", "wand",
  "warning", "watch", "whitespace", "whole-word", "window-active", "word-wrap",
  "workspace-trusted", "workspace-unknown", "workspace-untrusted", "worktree-small", "worktree", "zoom-in",
  "zoom-out"
]

const WORD_ALIASES = {
  account: 'user person profile',
  add: 'plus create new',
  archive: 'box store',
  bell: 'alert notify',
  bookmark: 'save mark',
  bug: 'issue insect',
  check: 'tick done ok',
  circle: 'dot bullet',
  close: 'x cancel',
  cloud: 'sync',
  comment: 'chat message',
  copy: 'clone',
  database: 'db data',
  debug: 'bug breakpoint',
  error: 'fail',
  eye: 'view preview',
  file: 'document',
  filter: 'funnel',
  flame: 'fire hot',
  folder: 'directory',
  gear: 'settings cog',
  git: 'vcs source',
  globe: 'world web',
  heart: 'love like',
  home: 'house',
  info: 'information',
  key: 'password',
  lightbulb: 'idea',
  link: 'url',
  location: 'pin map',
  lock: 'secure',
  mail: 'email',
  pass: 'success done',
  person: 'user people',
  pin: 'location',
  pinned: 'pin',
  play: 'run start',
  plus: 'add',
  record: 'dot rec',
  refresh: 'reload sync',
  rocket: 'launch',
  save: 'disk',
  search: 'find',
  settings: 'gear cog',
  sparkle: 'ai magic',
  star: 'favorite',
  stop: 'square halt',
  sync: 'refresh',
  tag: 'label',
  target: 'aim',
  terminal: 'cli shell',
  trash: 'delete',
  triangle: 'play caret',
  warning: 'alert warn',
  watch: 'clock time'
}

function wordsFor(name) {
  const parts = name.split('-')
  const extra = []
  for (const part of parts) {
    if (WORD_ALIASES[part]) extra.push(WORD_ALIASES[part])
  }
  if (WORD_ALIASES[name]) extra.push(WORD_ALIASES[name])
  return [name, parts.join(' '), ...parts, ...extra].join(' ').toLowerCase()
}


let store = {
  get(key, fallback) {
    return fallback
  },
  set() {}
}

function loadBolds() {
  const raw = store.get('bolds', {})
  return raw && typeof raw === 'object' ? raw : {}
}

function sessionBold(sessionId) {
  return !!(sessionId && loadBolds()[sessionId])
}

function saveBold(sessionId, on) {
  if (!sessionId) return
  const next = { ...loadBolds() }
  if (on) next[sessionId] = true
  else delete next[sessionId]
  store.set('bolds', next)
}

function loadGlyphs() {
  const raw = store.get('glyphs', {})
  return raw && typeof raw === 'object' ? raw : {}
}

function saveGlyph(sessionId, glyph) {
  const next = { ...loadGlyphs() }
  if (glyph) next[sessionId] = glyph
  else delete next[sessionId]
  store.set('glyphs', next)
}


// --- status-dot glyphs ------------------------------------------------------
// The six non-idle dots are one span painted by the app
// (apps/desktop/src/app/chat/session-status-dot.tsx). Their COLOR is the
// urgency signal — amber means "answer me" — so a glyph only ever rides on top:
// same tint, and the shape carries the state. The app's own classes are the
// only per-state marker in the DOM, so they are what we match on.
const STATUS_STATES = [
  { key: 'working', label: 'Working', test: cls => cls.includes('--ui-accent') && cls.includes('bg-') },
  { key: 'needs-input', label: 'Needs input', test: cls => cls.includes('amber-500') },
  { key: 'stalled', label: 'Stalled', test: cls => cls.includes('--ui-accent') },
  { key: 'background', label: 'Background', test: cls => cls.includes('--ui-text-tertiary') },
  { key: 'unread', label: 'Unread', test: cls => cls.includes('--ui-success') },
  { key: 'draft', label: 'Draft', test: cls => cls.includes('--ui-text-quaternary') }
]

const QUIET_STATUS_STATES = new Set(['background', 'draft'])

const STATUS_SUGGESTIONS = {
  working: 'sync',
  'needs-input': 'bell-dot',
  stalled: 'clockface',
  background: 'terminal',
  unread: 'pass-filled',
  draft: 'edit'
}

// Off by default. The state colors are the app's urgency signal (amber means
// "answer me"), so wearing the session's own color is a choice, not a default.
function inProgressUsesSessionColor() {
  return store.get('inProgressSessionColor', false) === true
}

function setInProgressUsesSessionColor(on) {
  store.set('inProgressSessionColor', !!on)
  // The tint is cached per state + color source; the source is what flips, but
  // drop the cache anyway so a repaint never depends on that ordering.
  document.querySelectorAll('span[data-bc-status-glyph]').forEach(resetStatusDot)
  paintSessionTitles()
}
function normalTitleFont() {
  return store.get('normalTitleFont', false) === true
}

function applyNormalTitleFont() {
  const root = document.documentElement
  if (normalTitleFont()) root.setAttribute('data-bc-normal-title', '1')
  else root.removeAttribute('data-bc-normal-title')
  paintSessionTitles()
}

function setNormalTitleFont(on) {
  store.set('normalTitleFont', !!on)
  applyNormalTitleFont()
}

const el = (type, props, ...kids) => {
  const merged = { ...(props || {}) }
  if (kids.length === 1) merged.children = kids[0]
  else if (kids.length > 1) merged.children = kids
  return jsx(type, merged)
}

// Settings ▸ Plugins renders this with the app's own ListRow/Switch, so the
// page matches core Settings. Both are read off the live SDK namespace: a build
// that predates them must not fail the whole module over a settings row.
function ToggleControl({ checked, description, id, label, onChange }) {
  const { Switch, ToggleRow } = pluginSdk
  if (ToggleRow) return el(ToggleRow, { checked, description, id, label, onChange })
  const copy = el(
    'div',
    { className: 'min-w-0' },
    el('div', { className: 'text-sm font-medium text-foreground' }, label),
    el('div', { className: 'mt-1 text-xs text-(--ui-text-tertiary)' }, description)
  )
  if (Switch) {
    return el(
      'div',
      { className: 'flex items-center justify-between gap-3' },
      copy,
      el(Switch, { 'aria-label': label, checked, onCheckedChange: onChange })
    )
  }
  return el(
    'label',
    { className: 'flex items-center gap-2 text-sm' },
    el('input', {
      checked,
      id,
      onChange: event => onChange(event.currentTarget.checked),
      type: 'checkbox'
    }),
    copy
  )
}

function AppearanceSettingsPage() {
  const [on, setOn] = useState(() => inProgressUsesSessionColor())
  const [normal, setNormal] = useState(() => normalTitleFont())
  return el(
    'div',
    { className: 'flex flex-col gap-4 p-4' },
    el(ToggleControl, {
      checked: on,
      description:
        'Working, needs input, stalled and unread dots take the color set for that session instead of the app\u2019s own blue, amber and green. The icon shape still carries the state. Background and draft dots follow the session color either way, and a session with no color always keeps the app\u2019s state colors.',
      id: 'in-progress-session-color',
      label: 'In-Progress Status Dots use Session Color',
      onChange: next => {
        setOn(next)
        setInProgressUsesSessionColor(next)
      }
    }),
    el(ToggleControl, {
      checked: normal,
      description: 'Session titles are bold by default in the redesigned sidebar, so Bold Session cannot show a change. Turn this on to use a normal font; the Bold Session option then returns in each session\u2019s Appearance menu.',
      id: 'normal-font-session-title',
      label: 'Use Normal Font for Sessions Title',
      onChange: next => {
        setNormal(next)
        setNormalTitleFont(next)
      }
    })
  )
}

function loadStateGlyphs() {
  const raw = store.get('stateGlyphs', {})
  return raw && typeof raw === 'object' ? raw : {}
}

function saveStateGlyph(state, glyph) {
  const next = { ...loadStateGlyphs() }
  if (glyph) next[state] = glyph
  else delete next[state]
  store.set('stateGlyphs', next)
}

function loadRules() {
  const raw = store.get('autoRules', [])
  return Array.isArray(raw) ? raw : []
}

function saveRules(rules) {
  store.set('autoRules', rules)
}

function loadAutoColors() {
  const raw = store.get('autoColors', {})
  return raw && typeof raw === 'object' ? raw : {}
}

function saveAutoColor(sessionId, color) {
  if (!sessionId) return
  const next = { ...loadAutoColors() }
  if (color) next[sessionId] = color
  else delete next[sessionId]
  store.set('autoColors', next)
}

function fold(text) {
  return String(text || '').toLocaleLowerCase()
}

function parseKeywords(text) {
  return fold(text)
    .split(/[,\s]+/)
    .map(part => part.trim())
    .filter(Boolean)
}

function newRuleId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function titleOf(row) {
  const el = row.querySelector(TITLE)
  return (el?.textContent || '').replace(/\s+/g, ' ').trim()
}

function matchRule(title, rules) {
  const hay = fold(title).trim()
  if (!hay) return null
  for (const rule of rules) {
    const kws = (Array.isArray(rule?.keywords) ? rule.keywords : [])
      .map(kw => fold(kw).trim())
      .filter(Boolean)
    if (!kws.length) continue
    if (kws.every(kw => hay.includes(kw))) return rule
  }
  return null
}

// Last rule applied per session. Keyed off the MATCHED rule id, not a title
// diff: a rule has to reach a session the moment its row exists, otherwise
// existing and freshly listed sessions silently keep the stock look.
const appliedRules = new Map()
let rulesUi = null
let statusUi = null

function holdMenu(el) {
  const stop = event => event.stopPropagation()
  el.addEventListener('pointerdown', stop)
  el.addEventListener('mousedown', stop)
  el.addEventListener('click', stop)
}

function appearanceShell(host) {
  return host?.closest('[data-slot="dropdown-menu-sub-content"], [data-slot="context-menu-sub-content"]') || host
}

function durableSessionKey(row) {
  const key = row?.closest('[data-session-key]')?.dataset.sessionKey
  if (!key) return null
  try {
    const parts = JSON.parse(key)
    if (Array.isArray(parts) && typeof parts[2] === 'string') return parts[2]
  } catch { /* not a portal key */ }
  return null
}

function rowByDurableId(id) {
  if (!id) return null
  return [...document.querySelectorAll(ROW)].find(row =>
    rowSessionId(row) === id || durableSessionKey(row) === id
  ) || null
}

// The Dec 2 shell opens session actions from a CONTEXT menu, not a dropdown.
// Find the row behind whichever menu is open, keyed by its durable id so a
// compaction that rotates the live id cannot detach the panel.
function openSessionRow() {
  const menu = document.querySelector(
    '[data-slot="context-menu-content"][data-state="open"], [data-slot="dropdown-menu-content"][data-state="open"]'
  )
  const trigger = [...document.querySelectorAll('[data-slot="context-menu-trigger"][data-state="open"]')]
    .find(el => menu && (el.contains(menu) || menu.contains(el)))
  const key = trigger?.querySelector('[data-session-key]')?.dataset.sessionKey
  const row = rowByDurableId(durableSessionKey({ closest: sel => trigger?.querySelector(sel) }))
  if (row) return row
  const open = menu?.querySelector('[data-state="open"]') || document.querySelector(`${ROW} [data-state="open"]`)
  return open?.closest('.row-hover, .portal-session-row') || null
}

function liftAppearanceMenu(host) {
  const shell = appearanceShell(host)
  if (!shell || shell.dataset.bcLifted === '1') return
  shell.dataset.bcLifted = '1'
  if (shell.getAttribute('data-slot') === 'context-menu-sub-content') {
    // A full icon grid makes this popup taller than the viewport. Keep the
    // popup's own scroll rather than forcing overflow:visible on it.
    shell.style.setProperty('max-height', 'min(32rem, calc(100vh - 24px))', 'important')
    shell.style.setProperty('overflow-y', 'auto', 'important')
    return
  }
  shell.style.setProperty('max-height', 'none', 'important')
  shell.style.setProperty('overflow', 'visible', 'important')
}

function durableIdFrom(row) {
  const keyed = durableSessionKey(row)
  if (keyed) return keyed
  const start = row?.querySelector('button') || row
  const props = findProps(
    start,
    p => p.session && (typeof p.session.id === 'string' || typeof p.session._lineage_root_id === 'string')
  )
  const session = props?.session
  if (session?._lineage_root_id) return session._lineage_root_id
  if (session?.id) return session.id
  return rowSessionId(row)
}

function writeSessionColorOverride(durableId, color) {
  if (!durableId) return
  const key = 'hermes.desktop.sessionColors'
  let map = {}
  try {
    map = JSON.parse(localStorage.getItem(key) || '{}')
  } catch {
    map = {}
  }
  if (!map || typeof map !== 'object' || Array.isArray(map)) map = {}
  if (color) map[durableId] = color
  else delete map[durableId]
  try {
    localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // storage is best-effort
  }
}

// The quiet status dots have no colour of their own in the app, so a session
// with a colour reads grey there. This is the session's color, in the order the
// plugin can trust it: what this pass sampled, the rule it applied, then the
// app's own map (which is what still knows the color after a reload).
let colorMapCache = { at: 0, map: {} }

function storedSessionColors() {
  const now = Date.now()
  if (now - colorMapCache.at < 400) return colorMapCache.map
  let map = {}
  try {
    map = JSON.parse(localStorage.getItem('hermes.desktop.sessionColors') || '{}')
  } catch {
    map = {}
  }
  if (!map || typeof map !== 'object' || Array.isArray(map)) map = {}
  colorMapCache = { at: now, map }
  return map
}

function sessionColorFor(row, sid) {
  if (row?._bcCached) return row._bcCached
  const auto = sid ? loadAutoColors()[sid] : null
  if (auto) return auto
  if (!row) return null
  if (!row.dataset.bcDurable) {
    const durable = durableIdFrom(row)
    if (durable) row.dataset.bcDurable = durable
  }
  const durable = row.dataset.bcDurable
  return durable ? storedSessionColors()[durable] || null : null
}

function currentAppearance(sid, host) {
  const stock = host?.querySelector('button.size-5.rounded-full')
  const props = stock ? colorSwatchProps(stock) : null
  const openRow = openSessionRow()
  const color = props?.value || openRow?._bcCached || loadAutoColors()[sid] || null
  return {
    color: color || null,
    bold: sessionBold(sid),
    glyph: loadGlyphs()[sid] || null
  }
}

function applyRuleToSession(sid, row, rule) {
  if (!sid || !rule) return
  saveBold(sid, !!rule.bold)
  saveGlyph(sid, rule.glyph || null)
  if (rule.color) {
    saveAutoColor(sid, rule.color)
    row._bcCached = rule.color
    const idle = row.querySelector(IDLE_DOT)
    if (idle && idle.style.backgroundColor !== rule.color) idle.style.backgroundColor = rule.color
    writeSessionColorOverride(durableIdFrom(row) || sid, rule.color)
  }
}

function applyAutoRules() {
  const rules = loadRules()
  document.querySelectorAll(ROW).forEach(row => {
    const sid = rowSessionId(row)
    if (!sid) return
    const rule = matchRule(titleOf(row), rules)
    const ruleId = rule?.id || null
    const prev = appliedRules.get(sid)
    // Already applied this exact rule: skip, so an idle observer does not
    // rewrite storage on every frame.
    if (prev && prev.ruleId === ruleId) return
    appliedRules.set(sid, { ruleId, title: titleOf(row) })
    if (rule) applyRuleToSession(sid, row, rule)
  })
}

function glyphBtn(name, label) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.setAttribute(EXTRA_ATTR, 'rules-btn')
  btn.setAttribute('aria-label', label)
  btn.title = label
  const icon = document.createElement('i')
  icon.className = `codicon codicon-${name}`
  btn.appendChild(icon)
  return btn
}

function closeRulesPanel() {
  rulesUi?.panel?.remove()
  rulesUi = null
  document.querySelectorAll(`[${EXTRA_ATTR}="auto-btn"]`).forEach(btn => {
    btn.dataset.on = '0'
  })
}

function placeSidePanel(host, panel) {
  if (!panel) return
  const shell = appearanceShell(host)
  const box = shell.getBoundingClientRect()
  const width = panel.offsetWidth || 248
  const flip = box.right + 8 + width > window.innerWidth - 8
  // Fixed to the viewport, not to the scrolling submenu. An absolutely
  // positioned child of an overflow:auto popup still contributes to its
  // scrollWidth, so the shell grows a horizontal scrollbar and the panel
  // reads as trapped inside the menu.
  panel.style.position = 'fixed'
  panel.style.top = `${Math.max(8, Math.min(box.top, window.innerHeight - 8 - 180))}px`
  panel.style.height = 'auto'
  panel.style.maxHeight = `${Math.max(160, window.innerHeight - box.top - 16)}px`
  panel.style.zIndex = '80'
  if (flip) {
    panel.style.left = 'auto'
    panel.style.right = `${Math.max(8, window.innerWidth - box.left + 8)}px`
  } else {
    panel.style.right = 'auto'
    panel.style.left = `${box.right + 8}px`
  }
  const intendedLeft = flip ? box.left - 8 - width : box.right + 8
  const maxLeft = Math.max(8, window.innerWidth - 8 - width)
  const shift = Math.round(Math.min(Math.max(intendedLeft, 8), maxLeft) - intendedLeft)
  const nextTransform = shift ? `translateX(${shift}px)` : ''
  if ((panel.style.transform || '') !== nextTransform) panel.style.transform = nextTransform
}

// The session behind an open menu, keyed the same way core keys session color.
// `sessionIdFrom(stockBtn)` walks React props and often lands on the focused
// session instead, so bold and icons land on the wrong chat.
function menuSessionId(stockBtn) {
  const row = openSessionRow()
  const sid = row ? (durableSessionKey(row) || rowSessionId(row)) : null
  return sid || (stockBtn ? sessionIdFrom(stockBtn) : null)
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function confirmDeletePreset(name, onYes) {
  document.querySelector(`[${EXTRA_ATTR}="confirm"]`)?.remove()
  const overlay = document.createElement('div')
  overlay.setAttribute(EXTRA_ATTR, 'confirm')
  overlay.innerHTML =
    `<div ${EXTRA_ATTR}="confirm-box" role="dialog" aria-modal="true">` +
    `<div ${EXTRA_ATTR}="confirm-title">Delete ${escapeHtml(name)}?</div>` +
    `<div ${EXTRA_ATTR}="confirm-body">Are you sure you want to delete this preset? This action cannot be undone and will permanently remove this preset from your collection.</div>` +
    `<div ${EXTRA_ATTR}="confirm-actions">` +
    `<button type="button" data-cancel="1">Cancel</button>` +
    `<button type="button" data-ok="1">Delete</button>` +
    `</div></div>`
  holdMenu(overlay)
  overlay.addEventListener('pointerdown', event => event.preventDefault())
  overlay.addEventListener('click', event => {
    if (event.target === overlay) overlay.remove()
  })
  overlay.querySelector('[data-cancel]').addEventListener('click', () => overlay.remove())
  overlay.querySelector('[data-ok]').addEventListener('click', () => {
    overlay.remove()
    onYes()
  })
  document.body.appendChild(overlay)
}

function startEditRule(rule) {
  if (!rulesUi || !rule) return
  rulesUi.input.value = (rule.keywords || []).join(' ')
  rulesUi.editingId = rule.id
  renderRulesList()
  rulesUi.input.focus()
}

function removeRule(rule) {
  if (!rule) return
  const name = (rule.keywords || []).join(' ') || 'preset'
  confirmDeletePreset(name, () => {
    saveRules(loadRules().filter(item => item.id !== rule.id))
    if (rulesUi) {
      if (rulesUi.editingId === rule.id) {
        rulesUi.editingId = null
        rulesUi.input.value = ''
      }
      renderRulesList()
      applyAutoRules()
    }
  })
}

function renderRulesList() {
  if (!rulesUi) return
  const { list, editingId } = rulesUi
  list.replaceChildren()
  const rules = loadRules()
  if (!rules.length) {
    const empty = document.createElement('div')
    empty.setAttribute(EXTRA_ATTR, 'rules-empty')
    empty.textContent = 'No rules yet'
    list.appendChild(empty)
    return
  }
  rules.forEach(rule => {
    const item = document.createElement('div')
    item.setAttribute(EXTRA_ATTR, 'rules-item')
    item.dataset.on = rule.id === editingId ? '1' : '0'
    const swatch = document.createElement('span')
    swatch.setAttribute(EXTRA_ATTR, 'rules-swatch')
    if (rule.color) swatch.style.background = rule.color
    item.appendChild(swatch)
    if (rule.glyph) {
      const icon = document.createElement('i')
      icon.className = `codicon codicon-${rule.glyph}`
      item.appendChild(icon)
    }
    const label = document.createElement('span')
    label.setAttribute(EXTRA_ATTR, 'rules-label')
    label.textContent = (rule.keywords || []).join(' ')
    item.appendChild(label)
    const editBtn = glyphBtn('edit', 'Edit')
    editBtn.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      startEditRule(rule)
    })
    const removeBtn = glyphBtn('trash', 'Remove')
    removeBtn.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      removeRule(rule)
    })
    item.appendChild(editBtn)
    item.appendChild(removeBtn)
    list.appendChild(item)
  })
}

function openRulesPanel(host, sid) {
  if (rulesUi?.host === host) {
    closeRulesPanel()
    return
  }
  closeRulesPanel()
  closeStatusPanel()
  const panel = document.createElement('div')
  panel.setAttribute(EXTRA_ATTR, 'rules')
  holdMenu(panel)
  panel.addEventListener('keydown', event => event.stopPropagation())

  const head = document.createElement('div')
  head.setAttribute(EXTRA_ATTR, 'rules-head')
  head.textContent = 'Auto Rules'
  panel.appendChild(head)

  const row = document.createElement('div')
  row.setAttribute(EXTRA_ATTR, 'rules-row')
  const input = document.createElement('input')
  input.type = 'text'
  input.setAttribute(EXTRA_ATTR, 'rules-input')
  input.placeholder = 'keyword keyword'
  input.autocomplete = 'off'
  row.appendChild(input)
  const saveBtn = glyphBtn('save', 'Save')
  row.appendChild(saveBtn)
  panel.appendChild(row)

  const list = document.createElement('div')
  list.setAttribute(EXTRA_ATTR, 'rules-list')
  panel.appendChild(list)
  // A transformed Radix popup makes a fixed child relative to the popup, not
  // the viewport. Mount the side panel on body so its fixed coordinates hold.
  document.body.appendChild(panel)

  rulesUi = {
    host,
    sid,
    panel,
    input,
    saveBtn,
    list,
    editingId: null
  }

  saveBtn.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    const keywords = parseKeywords(input.value)
    if (!keywords.length) return
    const look = currentAppearance(sid, host)
    const rules = loadRules()
    const id = rulesUi.editingId
    const next = {
      id: id || newRuleId(),
      keywords,
      color: look.color,
      bold: look.bold,
      glyph: look.glyph
    }
    const idx = id ? rules.findIndex(rule => rule.id === id) : -1
    if (idx >= 0) rules[idx] = next
    else rules.push(next)
    saveRules(rules)
    rulesUi.editingId = null
    input.value = ''
    renderRulesList()
    applyAutoRules()
  })

  renderRulesList()
  placeSidePanel(host, panel)
  const autoBtn = host.querySelector(`[${EXTRA_ATTR}="auto-btn"]`)
  if (autoBtn) autoBtn.dataset.on = '1'
}

function closeStatusPanel() {
  statusUi?.panel?.remove()
  statusUi = null
  document.querySelectorAll(`[${EXTRA_ATTR}="status-btn"]`).forEach(btn => {
    btn.dataset.on = '0'
  })
}

function selectedStateGlyph() {
  return statusUi ? loadStateGlyphs()[statusUi.selected] || '' : ''
}

// One state is selected at a time and reads as such: bold, on the active
// background. The icon grid below always edits the selected one.
function renderStatusPanel() {
  if (!statusUi) return
  const { list, panel, selected } = statusUi
  list.replaceChildren()
  STATUS_STATES.forEach(def => {
    const item = document.createElement('button')
    item.type = 'button'
    item.setAttribute(EXTRA_ATTR, 'status-item')
    item.dataset.state = def.key
    item.dataset.on = def.key === selected ? '1' : '0'
    item.setAttribute('aria-pressed', def.key === selected ? 'true' : 'false')
    const configured = loadStateGlyphs()[def.key]
    const icon = document.createElement('i')
    icon.className = `codicon codicon-${configured || 'circle-slash'}`
    item.appendChild(icon)
    const label = document.createElement('span')
    label.textContent = def.label
    item.appendChild(label)
    item.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      if (!statusUi) return
      statusUi.selected = def.key
      renderStatusPanel()
      syncGlyphButtons(panel, selectedStateGlyph())
    })
    list.appendChild(item)
  })
}

function openStatusPanel(host) {
  if (statusUi?.host === host) {
    closeStatusPanel()
    return
  }
  closeStatusPanel()
  closeRulesPanel()

  // The popup's own width, measured BEFORE this panel joins it: a static block
  // child would otherwise stretch the popup to fit the panel and the panel would
  // then size itself to that stretched width.
  const shell = appearanceShell(host)
  const popupWidth = shell !== host ? shell.getBoundingClientRect().width : 0

  const panel = document.createElement('div')
  panel.setAttribute(EXTRA_ATTR, 'status-panel')
  holdMenu(panel)
  panel.addEventListener('keydown', event => event.stopPropagation())

  const head = document.createElement('div')
  head.setAttribute(EXTRA_ATTR, 'status-panel-head')
  const title = document.createElement('span')
  title.setAttribute(EXTRA_ATTR, 'status-panel-title')
  title.textContent = 'Status Dots'
  head.appendChild(title)

  const suggestBtn = glyphBtn('lightbulb', 'Suggest glyphs')
  suggestBtn.setAttribute(EXTRA_ATTR, 'status-tool')
  suggestBtn.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    if (!statusUi) return
    const next = { ...loadStateGlyphs() }
    Object.entries(STATUS_SUGGESTIONS).forEach(([key, glyph]) => {
      if (!next[key]) next[key] = glyph
    })
    store.set('stateGlyphs', next)
    paintSessionTitles()
    renderStatusPanel()
    syncGlyphButtons(statusUi.panel, selectedStateGlyph())
  })
  head.appendChild(suggestBtn)

  const clearAllBtn = glyphBtn('circle-slash', 'Clear status glyphs')
  clearAllBtn.setAttribute(EXTRA_ATTR, 'status-tool')
  clearAllBtn.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    if (!statusUi) return
    store.set('stateGlyphs', {})
    paintSessionTitles()
    renderStatusPanel()
    syncGlyphButtons(statusUi.panel, selectedStateGlyph())
  })
  head.appendChild(clearAllBtn)
  panel.appendChild(head)

  const list = document.createElement('div')
  list.setAttribute(EXTRA_ATTR, 'status-list')
  panel.appendChild(list)

  const search = document.createElement('input')
  search.type = 'search'
  search.setAttribute(EXTRA_ATTR, 'search')
  search.placeholder = 'Search icons'
  search.autocomplete = 'off'
  search.addEventListener('keydown', event => event.stopPropagation())
  search.addEventListener('mousedown', event => event.stopPropagation())
  search.addEventListener('input', () => filterGlyphs(panel, search.value))
  panel.appendChild(search)

  const grid = document.createElement('div')
  grid.setAttribute(EXTRA_ATTR, 'glyphs')
  const clear = document.createElement('button')
  clear.type = 'button'
  clear.setAttribute(EXTRA_ATTR, 'glyph-clear')
  clear.setAttribute('aria-label', 'Default dot')
  clear.title = 'Default dot'
  clear.dataset.words = 'default none empty dot bullet'
  clear.innerHTML = '<i class="codicon codicon-circle-slash"></i>'
  clear.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    if (!statusUi) return
    saveStateGlyph(statusUi.selected, null)
    paintSessionTitles()
    renderStatusPanel()
    syncGlyphButtons(statusUi.panel, selectedStateGlyph())
  })
  grid.appendChild(clear)

  GLYPH_NAMES.forEach(name => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.setAttribute(EXTRA_ATTR, 'glyph-btn')
    btn.dataset.glyph = name
    btn.dataset.words = wordsFor(name)
    btn.setAttribute('aria-label', name)
    btn.title = name.replace(/-/g, ' ')
    const icon = document.createElement('i')
    icon.className = `codicon codicon-${name}`
    btn.appendChild(icon)
    btn.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      if (!statusUi) return
      saveStateGlyph(statusUi.selected, name)
      paintSessionTitles()
      renderStatusPanel()
      syncGlyphButtons(statusUi.panel, selectedStateGlyph())
    })
    grid.appendChild(btn)
  })
  panel.appendChild(grid)

  // Same viewport-mounted side panel shape as Auto Rules.
  document.body.appendChild(panel)

  const filled = STATUS_STATES.find(def => loadStateGlyphs()[def.key])
  statusUi = { host, panel, list, grid, search, selected: filled?.key || STATUS_STATES[0].key }

  renderStatusPanel()
  syncGlyphButtons(panel, selectedStateGlyph())
  // As wide as the popup it belongs to. That also matches the two grids: the
  // popup is the panel plus its padding, and a grid bleeds that same padding on
  // the right, so equal shells land on equal columns.
  const mainPanel = host.querySelector(`[${EXTRA_ATTR}="panel"]`)
  const target = popupWidth || (mainPanel ? mainPanel.getBoundingClientRect().width : 0)
  // Fractional on purpose: the popup's width is not a round number, and rounding
  // it here would put the two grids a fraction apart.
  if (target) panel.style.width = `${target.toFixed(2)}px`
  placeSidePanel(host, panel)
  const trigger = host.querySelector(`[${EXTRA_ATTR}="status-btn"]`)
  if (trigger) trigger.dataset.on = '1'
}

function isDark() {
  const scheme = getComputedStyle(document.documentElement).colorScheme || ''
  if (scheme.includes('dark')) return true
  if (scheme.includes('light')) return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function parseRgb(color) {
  if (!color) return null
  const box = document.createElement('span')
  box.style.color = color
  document.documentElement.appendChild(box)
  const out = getComputedStyle(box).color
  box.remove()
  const m = out.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/)
  if (!m) return null
  return { r: +m[1], g: +m[2], b: +m[3] }
}

function rgbToHsl(r, g, b) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l: l * 100 }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return { h: h * 60, s: s * 100, l: l * 100 }
}

// Memoized: appends + getComputedStyle per distinct color+mode, not per row per frame.
const adaptCache = new Map()
function adaptColor(color) {
  const key = `${isDark() ? 'd' : 'l'}|${color}`
  if (adaptCache.has(key)) return adaptCache.get(key)
  const rgb = parseRgb(color)
  let out = color
  if (rgb) {
    const { h, s, l } = rgbToHsl(rgb.r, rgb.g, rgb.b)
    if (s < 4) {
      out = isDark() ? 'hsl(0 0% 82%)' : 'hsl(0 0% 28%)'
    } else {
      const nextL = isDark() ? Math.max(62, Math.min(78, l + 12)) : Math.min(42, Math.max(28, l - 14))
      out = `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(nextL)}%)`
    }
  }
  adaptCache.set(key, out)
  return out
}

function fiberOf(el) {
  if (!el) return null
  for (const key of Object.keys(el)) {
    if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
      return el[key]
    }
  }
  return null
}

function findProps(el, test, cap = 90) {
  const root = fiberOf(el)
  if (!root) return null
  const seen = new Set()
  const queue = [root]
  let n = 0
  while (queue.length && n < cap) {
    const fiber = queue.pop()
    n += 1
    if (!fiber || seen.has(fiber)) continue
    seen.add(fiber)
    const props = fiber.memoizedProps || fiber.pendingProps
    if (props && test(props)) return props
    if (fiber.return) queue.push(fiber.return)
  }
  return null
}

function colorSwatchProps(el) {
  return findProps(el, p => typeof p.onChange === 'function' && Array.isArray(p.swatches))
}

function sessionIdFrom(el) {
  const props = findProps(el, p => typeof p.sessionId === 'string' || (p.session && typeof p.session.id === 'string'))
  if (!props) return null
  return typeof props.sessionId === 'string' ? props.sessionId : props.session.id
}

function rowSessionId(row) {
  if (row.dataset.bcSid) return row.dataset.bcSid
  const keyed = durableSessionKey(row)
  if (keyed) {
    row.dataset.bcSid = keyed
    return keyed
  }
  const start = row.querySelector('button') || row
  const id = sessionIdFrom(start)
  if (id) row.dataset.bcSid = id
  return id || null
}

function ensureStyle() {
  let style = document.getElementById(STYLE_ID)
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.appendChild(style)
  }
  style.textContent = `
    ${ROW}[data-bc-color] ${TITLE},
    ${ROW}[data-bc-color] ${TITLE} .hover-marquee-inner {
      color: var(--bc-color) !important;
    }
    ${ROW}[data-bc-bold="1"] ${TITLE},
    ${ROW}[data-bc-bold="1"] ${TITLE} .hover-marquee-inner {
      font-weight: 700 !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
      animation: none !important;
      transform: none !important;
    }
    ${ROW}[data-bc-bold="1"] ${TITLE} .hover-marquee-inner {
      display: block !important;
      max-width: 100% !important;
    }
    ${ROW}[data-bc-bold="1"] ${TITLE}[data-marquee='true'] {
      text-overflow: ellipsis !important;
    }
    html[data-bc-normal-title="1"] :is(${ROW}) :is(${TITLE}),
    html[data-bc-normal-title="1"] :is(${ROW}) :is(${TITLE}) .hover-marquee-inner {
      font-weight: 400 !important;
    }
    html[data-bc-normal-title="1"] :is(${ROW})[data-bc-bold="1"] :is(${TITLE}),
    html[data-bc-normal-title="1"] :is(${ROW})[data-bc-bold="1"] :is(${TITLE}) .hover-marquee-inner {
      font-weight: 700 !important;
    }
    /* The Dec 2 context-menu popup is narrower than the old dropdown. Let the
       icon gallery scroll inside the panel instead of pushing the popup past
       the bottom of the screen. */
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="glyphs"] {
      max-height: 9.5rem;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="panel"] {
      max-height: 18rem;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    /* The portal row mark is a 5px CSS-drawn dot with no utility classes. Give
       a glyph room without letting it sit on top of the session title. */
    .portal-row-mark:has([data-bc-glyph-hidden]) {
      width: 1rem !important;
      height: 1rem !important;
      line-height: 1.25rem !important;
    }
    /* Match core's menu-option typography and hit area for the injected rows. */
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="host"] > button,
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="host"] > label,
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="panel"] > label,
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="icon-label"] > button {
      align-items: center !important;
      justify-content: flex-start !important;
      min-height: 2rem;
      padding: 0.25rem 0.625rem !important;
      border-radius: 0.1875rem !important;
      color: inherit !important;
      font-size: 0.875rem !important;
      line-height: 1.25 !important;
      text-align: start !important;
    }
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="host"] > button:hover,
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="host"] > label:hover,
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="panel"] > label:hover,
    [data-slot="context-menu-sub-content"]:has([${EXTRA_ATTR}="host"]) [${EXTRA_ATTR}="icon-label"] > button:hover {
      background: var(--ui-control-active-background);
      color: var(--foreground, var(--ui-text-primary)) !important;
    }
    /* Core draws sub-trigger rows at 12px. The plugin's options live one level
       in at 14px, so the parent label has to be lifted to the same scale. */
    [data-slot="context-menu-sub-trigger"] {
      font-size: 0.875rem !important;
      padding: 0.25rem 0.625rem !important;
      min-height: 2rem;
      border-radius: 0.1875rem !important;
    }
    [${EXTRA_ATTR}="host"] {
      display: grid;
      grid-template-columns: 1fr 1fr;
      column-gap: 0.375rem;
      row-gap: 0;
    }
    [${EXTRA_ATTR}="host"] > .grid {
      grid-column: 1 / -1;
    }
    [${EXTRA_ATTR}="host"] > button:not([${EXTRA_ATTR}]) {
      margin-top: 0.5rem !important;
      width: auto !important;
    }
    [${EXTRA_ATTR}="custom"] {
      position: relative;
      overflow: hidden;
      margin-top: 0.5rem;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.375rem;
      width: 100%;
      border: 0;
      border-radius: 0.375rem;
      padding: 0.25rem 0;
      background: transparent;
      font-size: 0.75rem;
      color: var(--ui-text-tertiary);
      cursor: pointer;
    }
    [${EXTRA_ATTR}="custom"]:hover {
      background: var(--ui-control-hover-background);
      color: var(--foreground, var(--ui-text-primary));
    }
    [${EXTRA_ATTR}="picker"] {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      border: 0;
      opacity: 0;
      cursor: pointer;
    }
    [${EXTRA_ATTR}="panel"] {
      grid-column: 1 / -1;
      margin-top: 0.5rem;
      padding-top: 0.5rem;
      border-top: 1px solid var(--ui-stroke-secondary, var(--ui-border));
    }
    [${EXTRA_ATTR}="bold"] {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.75rem;
      color: var(--ui-text-secondary);
      cursor: pointer;
      user-select: none;
    }
    [${EXTRA_ATTR}="rule"] {
      height: 1px;
      margin: 0.5rem 0;
      background: var(--ui-stroke-tertiary, var(--ui-stroke-secondary, var(--ui-border)));
    }
    [${EXTRA_ATTR}="icon-label"] {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      margin: 0 0 0.35rem;
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--ui-text-secondary);
    }
    [${EXTRA_ATTR}="auto-btn"],
    [${EXTRA_ATTR}="status-btn"] {
      display: inline-flex;
      align-items: center;
      gap: 0.1rem;
      margin-left: auto;
      border: 0;
      padding: 0;
      background: transparent;
      font: inherit;
      font-size: 0.7rem;
      font-weight: 500;
      color: var(--ui-text-tertiary);
      cursor: pointer;
      white-space: nowrap;
    }
    [${EXTRA_ATTR}="auto-btn"]:hover,
    [${EXTRA_ATTR}="auto-btn"][data-on="1"],
    [${EXTRA_ATTR}="status-btn"]:hover,
    [${EXTRA_ATTR}="status-btn"][data-on="1"] {
      color: var(--foreground, var(--ui-text-primary));
    }
    [${EXTRA_ATTR}="auto-btn"] .codicon,
    [${EXTRA_ATTR}="status-btn"] .codicon {
      font-size: 0.7rem;
    }
    [${EXTRA_ATTR}="status-btn"] {
      margin-left: 0.6rem;
    }
    /* Radix disables pointer events on body while its menu is open. These
       panels mount on body, outside that portal, so restore their hits. */
    [${EXTRA_ATTR}="rules"],
    [${EXTRA_ATTR}="status-panel"],
    [${EXTRA_ATTR}="confirm"] {
      pointer-events: auto;
    }

    [${EXTRA_ATTR}="rules"],
    [${EXTRA_ATTR}="status-panel"] {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      box-sizing: border-box;
      width: 15.5rem;
      padding: 0.5rem;
      border: 1px solid var(--ui-stroke-secondary, var(--ui-border));
      border-radius: 0.5rem;
      background: color-mix(in srgb, var(--ui-bg-elevated) 96%, transparent);
      box-shadow: var(--shadow-md, 0 8px 24px rgb(0 0 0 / 0.24));
      color: var(--ui-text-primary);
      font-size: 0.75rem;
    }
    [${EXTRA_ATTR}="rules-head"] {
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--ui-text-secondary);
    }
    [${EXTRA_ATTR}="rules-row"] {
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }
    [${EXTRA_ATTR}="rules-input"] {
      flex: 1;
      min-width: 0;
      padding: 0.15rem 0 0.25rem;
      border: 0;
      border-bottom: 1px solid var(--ui-text-tertiary);
      border-radius: 0;
      outline: none;
      background: transparent;
      color: var(--ui-text-primary);
      font-size: 0.75rem;
    }
    [${EXTRA_ATTR}="rules-input"]:focus {
      border-bottom-color: var(--ui-accent, var(--foreground));
    }
    [${EXTRA_ATTR}="rules-btn"] {
      display: grid;
      place-items: center;
      flex: 0 0 1.35rem;
      width: 1.35rem;
      height: 1.35rem;
      border: 0;
      border-radius: 0.3rem;
      padding: 0;
      background: transparent;
      color: var(--ui-text-tertiary);
      cursor: pointer;
    }
    [${EXTRA_ATTR}="rules-btn"]:hover:not(:disabled) {
      background: var(--ui-control-hover-background);
      color: var(--foreground, var(--ui-text-primary));
    }
    [${EXTRA_ATTR}="rules-btn"]:disabled {
      opacity: 0.35;
      cursor: default;
    }
    [${EXTRA_ATTR}="rules-list"] {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }
    [${EXTRA_ATTR}="rules-item"] {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      width: 100%;
      border: 0;
      border-radius: 0.3rem;
      padding: 0.15rem 0.2rem 0.15rem 0.35rem;
      background: transparent;
      color: var(--ui-text-secondary);
      font-size: 0.7rem;
      text-align: left;
      cursor: default;
    }
    [${EXTRA_ATTR}="rules-label"] {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    [${EXTRA_ATTR}="rules-item"]:hover,
    [${EXTRA_ATTR}="rules-item"][data-on="1"] {
      background: var(--ui-control-hover-background);
      color: var(--foreground, var(--ui-text-primary));
    }
    [${EXTRA_ATTR}="rules-empty"] {
      padding: 0.35rem;
      color: var(--ui-text-quaternary, var(--ui-text-tertiary));
      font-size: 0.7rem;
    }
    [${EXTRA_ATTR}="rules-swatch"] {
      flex: 0 0 0.55rem;
      width: 0.55rem;
      height: 0.55rem;
      border-radius: 99px;
      background: var(--ui-text-quaternary, #888);
    }
    [${EXTRA_ATTR}="confirm"] {
      position: fixed;
      inset: 0;
      z-index: 120;
      display: grid;
      place-items: center;
      background: rgb(0 0 0 / 0.28);
    }
    [${EXTRA_ATTR}="confirm-box"] {
      width: min(22rem, calc(100vw - 2rem));
      padding: 0.85rem 0.9rem;
      border: 1px solid var(--ui-stroke-secondary, var(--ui-border));
      border-radius: 0.5rem;
      background: var(--ui-bg-elevated, var(--background));
      color: var(--ui-text-primary);
    }
    [${EXTRA_ATTR}="confirm-title"] {
      font-size: 0.9rem;
      font-weight: 600;
    }
    [${EXTRA_ATTR}="confirm-body"] {
      margin-top: 0.35rem;
      font-size: 0.75rem;
      color: var(--ui-text-tertiary);
    }
    [${EXTRA_ATTR}="confirm-actions"] {
      display: flex;
      gap: 0.5rem;
      justify-content: flex-end;
      margin-top: 0.75rem;
    }
    [${EXTRA_ATTR}="confirm-actions"] button {
      border: 1px solid var(--ui-stroke-secondary, var(--ui-border));
      border-radius: 0.3rem;
      padding: 0.2rem 0.55rem;
      background: transparent;
      color: var(--ui-text-primary);
      font-size: 0.75rem;
      cursor: pointer;
    }
    [${EXTRA_ATTR}="confirm-actions"] button[data-ok] {
      border-color: color-mix(in srgb, var(--ui-accent) 70%, transparent);
      background: color-mix(in srgb, var(--ui-accent) 55%, transparent);
    }
    [${EXTRA_ATTR}="search"] {
      display: block;
      width: 100%;
      margin: 0 0 0.45rem;
      padding: 0.15rem 0 0.25rem;
      border: 0;
      border-bottom: 1px solid var(--ui-text-tertiary);
      border-radius: 0;
      outline: none;
      box-shadow: none;
      background: transparent;
      color: var(--ui-text-primary);
      font-size: 0.75rem;
    }
    [${EXTRA_ATTR}="search"]:focus {
      border-bottom-color: var(--ui-accent, var(--foreground));
    }
    [${EXTRA_ATTR}="glyphs"] {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 0.375rem;
      max-height: 12.5rem;
      overflow-y: auto;
      margin-right: -0.5rem;
    }
    [${EXTRA_ATTR}="glyph-btn"],
    [${EXTRA_ATTR}="glyph-clear"] {
      display: grid;
      place-items: center;
      aspect-ratio: 1;
      border: 0;
      border-radius: 0.3rem;
      padding: 0;
      background: transparent;
      color: var(--ui-text-tertiary);
      cursor: pointer;
    }
    [${EXTRA_ATTR}="glyph-btn"]:hover,
    [${EXTRA_ATTR}="glyph-clear"]:hover {
      background: var(--ui-control-hover-background);
      color: var(--foreground, var(--ui-text-primary));
    }
    [${EXTRA_ATTR}="glyph-btn"][data-on="1"],
    [${EXTRA_ATTR}="glyph-clear"][data-on="1"] {
      background: var(--ui-control-active-background);
      color: var(--foreground, var(--ui-text-primary));
    }
    ${IDLE_DOT}[data-bc-glyph-hidden] {
      width: 0.875rem !important;
      height: 0.875rem !important;
      min-width: 0.875rem !important;
      min-height: 0.875rem !important;
      display: grid !important;
      place-items: center !important;
      overflow: hidden !important;
      border-radius: 0 !important;
      line-height: 0 !important;
      background: none !important;
      background-color: transparent !important;
      box-shadow: none !important;
    }
    ${IDLE_DOT}[data-bc-glyph-hidden] [${EXTRA_ATTR}="glyph"] {
      display: flex !important;
      align-items: center;
      justify-content: center;
      width: 13px;
      height: 13px;
      overflow: hidden;
      font: 13px/1 codicon !important;
      font-size: 13px !important;
      line-height: 1 !important;
    }
    span[data-bc-status-glyph="1"] {
      /* Core parks the active status dot 4.5px below the row title; the idle
         mark is centred. Lift the glyph dot so both icon shapes line up. */
      transform: translateY(-4.5px) !important;
      width: 0.875rem !important;
      height: 0.875rem !important;
      min-width: 0.875rem !important;
      min-height: 0.875rem !important;
      display: grid !important;
      place-items: center !important;
      overflow: hidden !important;
      border-radius: 0 !important;
      border-color: transparent !important;
      line-height: 0 !important;
      background: none !important;
      background-color: transparent !important;
      box-shadow: none !important;
    }
    .portal-session-row:not(:has([data-bc-glyph-hidden])):not(:has([data-bc-status-glyph])) .portal-row-mark {
      transform: translateX(-7px) !important;
    }
    .portal-session-row:has([data-bc-glyph-hidden]),
    .portal-session-row:has([data-bc-status-glyph]) {
      gap: 0.5px !important;
      padding-left: 0.5px !important;
    }
    .portal-session-row:has([data-bc-glyph-hidden]) [data-slot="session-title"] {
      padding-left: 0 !important;
    }
    .portal-session-row:has([data-bc-status-glyph]) [data-slot="session-title"] {
      padding-left: 11px !important;
    }
    span[data-bc-status-glyph="1"] [${EXTRA_ATTR}="sglyph"] {
      display: flex !important;
      align-items: center;
      justify-content: center;
      width: 13px;
      height: 13px;
      overflow: hidden;
      font: 13px/1 codicon !important;
      font-size: 13px !important;
      line-height: 1 !important;
    }
    [${EXTRA_ATTR}="status-panel-head"] {
      display: flex;
      align-items: center;
      gap: 0.2rem;
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--ui-text-secondary);
    }
    [${EXTRA_ATTR}="status-panel-title"] {
      flex: 1;
    }
    [${EXTRA_ATTR}="status-tool"] {
      display: grid;
      place-items: center;
      width: 1.1rem;
      height: 1.1rem;
      padding: 0;
      border: 0;
      border-radius: 0.25rem;
      background: transparent;
      color: var(--ui-text-tertiary);
      cursor: pointer;
    }
    [${EXTRA_ATTR}="status-tool"]:hover {
      background: var(--ui-control-hover-background);
      color: var(--foreground, var(--ui-text-primary));
    }
    [${EXTRA_ATTR}="status-list"] {
      display: grid;
      gap: 0.05rem;
    }
    [${EXTRA_ATTR}="status-item"] {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      width: 100%;
      padding: 0.15rem 0.3rem;
      border: 0;
      border-radius: 0.25rem;
      background: transparent;
      color: var(--ui-text-primary);
      font-size: 0.75rem;
      text-align: left;
      cursor: pointer;
    }
    [${EXTRA_ATTR}="status-item"]:hover {
      background: var(--ui-control-hover-background);
    }
    [${EXTRA_ATTR}="status-item"][data-on="1"] {
      background: var(--ui-control-active-background);
      font-weight: 700;
    }
    [${EXTRA_ATTR}="status-item"] i {
      width: 0.9rem;
      font-size: 0.75rem;
      text-align: center;
    }
    [${EXTRA_ATTR}="status-item"] .codicon-circle-slash {
      opacity: 0.45;
    }
  `
}

// Live-apply a color choice to the session entry the submenu is open on:
// set the row's dot inline so the observer paints title + glyph immediately,
// without waiting for the config save to re-render the row.
function liveApplyColor(hex, stockBtn) {
  if (!hex) return
  const openRow = openSessionRow()
  const sid = menuSessionId(stockBtn)
  const row = openRow || (sid ? rowByDurableId(sid) : null)
  if (!row) return
  if (sid) row.dataset.bcSid = sid
  row._bcCached = hex
  colorMapCache.at = 0
  const idle = row.querySelector(IDLE_DOT)
  if (idle) idle.style.backgroundColor = hex
  paintTitle(row, hex)
  paintGlyph(row, hex)
}

function liveClearColor(stockBtn) {
  const openRow = openSessionRow()
  const sid = menuSessionId(stockBtn)
  const row = openRow || (sid ? rowByDurableId(sid) : null)
  if (!row) return
  if (sid) row.dataset.bcSid = sid
  delete row._bcCached
  colorMapCache.at = 0
  saveAutoColor(sid, null)
  const idle = row.querySelector(IDLE_DOT)
  if (idle) {
    idle.style.removeProperty('background-color')
    idle.style.removeProperty('background')
  }
  clearTitle(row)
  paintGlyph(row, null)
}

function clearTitle(row) {
  delete row.dataset.bcColor
  row.style.removeProperty('--bc-color')
}

function paintTitle(row, color) {
  if (!color) {
    clearTitle(row)
    return
  }
  // Idempotent writes only: style/dataset writes re-trigger the body observer,
  // so unconditional writes here would create a paint-per-frame feedback loop.
  if (row.dataset.bcColor !== '1') row.dataset.bcColor = '1'
  const adapted = adaptColor(color)
  if (row.style.getPropertyValue('--bc-color') !== adapted) {
    row.style.setProperty('--bc-color', adapted)
  }
}

function clearGlyphNode(el) {
  el.querySelector(`[${EXTRA_ATTR}="glyph"]`)?.remove()
  if (el.dataset.bcGlyphHidden) {
    el.style.removeProperty('background')
    el.style.removeProperty('background-color')
    delete el.dataset.bcGlyphHidden
  }
}

function activeStatusDot(row) {
  for (const dot of row.querySelectorAll('span.rounded-full')) {
    if (dot.className.includes('size-1.5')) return dot
  }
  return row.querySelector('.portal-row-mark:not([data-state="idle"]) > span > span.rounded-full') || null
}

function statusDotState(dot) {
  const cls = dot.className
  const hit = STATUS_STATES.find(def => def.test(cls))
  return hit ? hit.key : ''
}

// A state is expressed as a fill (background) or as an outline (border), so the
// tint has to be sampled from whichever one that state actually uses.
function statusDotTint(dot) {
  const cs = getComputedStyle(dot)
  const bg = cs.backgroundColor
  if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return bg
  if (parseFloat(cs.borderTopWidth) > 0) {
    const border = cs.borderTopColor
    if (border && border !== 'rgba(0, 0, 0, 0)') return border
  }
  return cs.color || 'currentColor'
}

// Geometry and the blanked fill come from the stylesheet, keyed off this
// attribute, so dropping it restores the app's own dot exactly.
function resetStatusDot(dot) {
  delete dot.dataset.bcStatusGlyph
  delete dot.dataset.bcSgState
  delete dot.dataset.bcSgSrc
  delete dot.dataset.bcSgTint
}

function paintStatusGlyph(row) {
  const dot = activeStatusDot(row)
  if (!dot) return
  const state = statusDotState(dot)
  const glyph = state ? loadStateGlyphs()[state] || '' : ''
  const icon = dot.querySelector(`[${EXTRA_ATTR}="sglyph"]`)
  if (!glyph) {
    icon?.remove()
    resetStatusDot(dot)
    return
  }
  // Quiet states have no color of their own, so they always read the session's.
  // The in-progress ones keep the app's state colors unless the switch says the
  // session color wins: on a row already wearing that color, a dot in another
  // hue reads as a second, unrelated signal.
  const wantsSessionColor = QUIET_STATUS_STATES.has(state) || inProgressUsesSessionColor()
  const sessionTint = wantsSessionColor ? sessionColorFor(row, rowSessionId(row)) : null
  const src = sessionTint || ''
  if (dot.dataset.bcSgState !== state || (dot.dataset.bcSgSrc || '') !== src) {
    // New state (or a new session color) on a reused span: unblank first, so
    // the paint this state actually uses is readable, then blank it again.
    icon?.remove()
    resetStatusDot(dot)
    dot.dataset.bcSgState = state
    dot.dataset.bcSgSrc = src
    dot.dataset.bcSgTint = sessionTint ? adaptColor(sessionTint) : statusDotTint(dot)
    dot.dataset.bcStatusGlyph = '1'
  }
  const tint = dot.dataset.bcSgTint || 'currentColor'
  if (icon && icon.classList.contains(`codicon-${glyph}`)) {
    if (icon.style.color !== tint) icon.style.color = tint
    return
  }
  icon?.remove()
  const node = document.createElement('i')
  node.className = `codicon codicon-${glyph}`
  node.setAttribute(EXTRA_ATTR, 'sglyph')
  node.style.color = tint
  dot.appendChild(node)
}

function rowIsBusy(row) {
  if (row.getAttribute('data-working') === 'true') return true
  if (row.querySelector('[role="status"]')) return true
  if (row.querySelector('.portal-row-mark[data-state="working"], .portal-row-mark[data-state="needs-input"]')) return true
  for (const dot of row.querySelectorAll('span.rounded-full')) {
    if (dot.className.includes('size-1.5')) return true
  }
  return false
}

function paintGlyph(row, color) {
  if (rowIsBusy(row)) {
    row.querySelectorAll(`[${EXTRA_ATTR}="glyph"]`).forEach(node => node.remove())
    row.querySelectorAll('[data-bc-glyph-hidden]').forEach(clearGlyphNode)
    return
  }
  const idle = row.querySelector(IDLE_DOT)
  if (!idle) {
    row.querySelectorAll(`[${EXTRA_ATTR}="glyph"]`).forEach(node => node.remove())
    return
  }
  const sid = rowSessionId(row)
  const glyph = sid ? loadGlyphs()[sid] : null
  const tint = adaptColor(color || row._bcCached || 'var(--ui-text-quaternary)')
  const existing = idle.querySelector(`[${EXTRA_ATTR}="glyph"]`)
  if (!glyph) {
    clearGlyphNode(idle)
    return
  }
  const fill = idle.style.backgroundColor
  if (fill && fill !== 'transparent' && fill !== 'rgba(0, 0, 0, 0)') {
    row._bcCached = fill
  }
  // Guard every write: style writes on observed attributes re-fire the observer.
  // The browser normalises the shorthand to "none transparent" after the
  // background-color write below, so an exact "none" check never settles and
  // the style mutation observer keeps repainting this dot.
  if (!idle.style.getPropertyValue('background').includes('none')) {
    idle.style.setProperty('background', 'none', 'important')
  }
  if (idle.style.getPropertyValue('background-color') !== 'transparent') {
    idle.style.setProperty('background-color', 'transparent', 'important')
  }
  if (idle.dataset.bcGlyphHidden !== '1') idle.dataset.bcGlyphHidden = '1'
  if (existing && existing.classList.contains(`codicon-${glyph}`)) {
    if (existing.style.color !== tint) existing.style.color = tint
    return
  }
  existing?.remove()
  const icon = document.createElement('i')
  icon.className = `codicon codicon-${glyph}`
  icon.setAttribute(EXTRA_ATTR, 'glyph')
  icon.style.color = tint
  idle.appendChild(icon)
}

function paintSessionTitles() {
  document.querySelectorAll(ROW).forEach(row => {
    // Runs before the early return below: status glyphs do not depend on a
    // session having a color or bold set.
    paintStatusGlyph(row)
    const sid = rowSessionId(row)
    if (sessionBold(sid)) {
      if (row.dataset.bcBold !== '1') row.dataset.bcBold = '1'
      row.querySelectorAll(TITLE).forEach(el => {
        delete el.dataset.marquee
        el.style.removeProperty('--marquee-d')
        el.style.removeProperty('--marquee-t')
      })
    } else delete row.dataset.bcBold
    const idle = row.querySelector(IDLE_DOT)
    if (idle) {
      const fill = idle.style.backgroundColor
      const live = fill && fill !== 'transparent' && fill !== 'rgba(0, 0, 0, 0)'
      const autoColor = sid ? loadAutoColors()[sid] : null
      if (live) row._bcCached = fill
      else if (autoColor) {
        row._bcCached = autoColor
        if (row.dataset.bcAutoPaint !== autoColor) {
          row.dataset.bcAutoPaint = autoColor
          idle.style.backgroundColor = autoColor
        }
      } else if (!idle.dataset.bcGlyphHidden) {
        delete row._bcCached
        clearTitle(row)
        paintGlyph(row, null)
        return
      }
    }
    if (row._bcCached) paintTitle(row, row._bcCached)
    paintGlyph(row, row._bcCached)
  })
  alignSessionRows()
}

// The shell indents some rows by a few pixels. Shift those rows back to the
// common origin so the title column is straight and both icon shapes keep the
// same 1-2px gaps on either side. The style write is guarded because the
// observer watches style attributes.
function alignSessionRows() {
  const rows = [...document.querySelectorAll(ROW)].filter(row => row.getClientRects().length)
  if (!rows.length) return
  // Measure the shell position, not the position after our own margin. Without
  // this subtraction each pass would undo its last correction and the observer
  // would keep firing forever.
  const natural = row => row.getBoundingClientRect().left - (parseFloat(row.style.marginLeft) || 0)
  const target = Math.max(...rows.map(natural))
  // Icon rows put the title 16px after the row's own origin. Every other row
  // reaches that same x through its title margin, whatever dot the shell drew.
  const textX = row => {
    const title = row.querySelector('[data-slot="session-title"]')
    if (!title) return null
    const style = getComputedStyle(title)
    return title.getBoundingClientRect().left + parseFloat(style.paddingLeft)
      - (parseFloat(row.style.marginLeft) || 0)
      - (parseFloat(title.style.marginLeft) || 0)
  }
  const targetText = target + 16
  // One pass is not always enough: a row can change its own gap when a
  // marker is removed, so the title margin measured before that write is stale.
  for (let pass = 0; pass < 3; pass += 1) {
    rows.forEach(row => {
      const delta = target - natural(row)
      const next = delta > 0.01 ? `${Math.round(delta * 100) / 100}px` : ''
      if ((row.style.marginLeft || '') !== next) row.style.marginLeft = next
      const current = textX(row)
      if (current === null) return
      const shift = targetText - current - (parseFloat(row.style.marginLeft) || 0)
      const nextTitle = Math.abs(shift) > 0.01 ? `${Math.round(shift * 100) / 100}px` : ''
      const title = row.querySelector('[data-slot="session-title"]')
      if ((title.style.marginLeft || '') !== nextTitle) title.style.marginLeft = nextTitle
    })
  }
}

function tintStock(buttons) {
  const flag = isDark() ? '1' : '0'
  buttons.forEach(btn => {
    const orig = btn.dataset.bcOrig || btn.style.backgroundColor
    if (!orig) return
    if (btn.dataset.bcOrig && btn.dataset.bcDark === flag) return
    btn.dataset.bcOrig = orig
    const shown = adaptColor(orig)
    btn.style.backgroundColor = shown
    btn.style.color = shown
    btn.dataset.bcDark = flag
  })
}

function injectCustomButton(host, stockBtn) {
  if (host.querySelector(`[${EXTRA_ATTR}="custom"]`)) return
  const props = colorSwatchProps(stockBtn)
  if (!props) return
  const custom = document.createElement('label')
  custom.setAttribute(EXTRA_ATTR, 'custom')
  custom.setAttribute('aria-label', 'Custom color')
  const picker = document.createElement('input')
  picker.type = 'color'
  picker.setAttribute(EXTRA_ATTR, 'picker')
  picker.tabIndex = 0
  const current = props.value || ''
  if (/^#([0-9a-f]{6})$/i.test(current)) picker.value = current
  const apply = hex => {
    const live = colorSwatchProps(stockBtn)
    const onChange = live?.onChange || props.onChange
    onChange(hex)
    liveApplyColor(hex, stockBtn)
  }
  picker.addEventListener('input', () => apply(picker.value))
  picker.addEventListener('change', () => apply(picker.value))
  const holdOpen = event => event.stopPropagation()
  picker.addEventListener('pointerdown', holdOpen)
  picker.addEventListener('mousedown', holdOpen)
  picker.addEventListener('click', holdOpen)
  custom.addEventListener('pointerdown', holdOpen)
  custom.addEventListener('mousedown', holdOpen)
  const icon = document.createElement('i')
  icon.className = 'codicon codicon-symbol-color'
  custom.appendChild(picker)
  custom.appendChild(icon)
  custom.appendChild(document.createTextNode('Custom'))
  const clearBtn = [...host.querySelectorAll(':scope > button')].find(btn => !btn.hasAttribute(EXTRA_ATTR))
  if (clearBtn) clearBtn.after(custom)
  else host.appendChild(custom)
}

function injectPanel(host, stockBtn) {
  const props = colorSwatchProps(stockBtn)
  if (!props) return
  const sid = menuSessionId(stockBtn)
  if (!sid) return
  const openRow = openSessionRow()
  if (openRow) openRow.dataset.bcSid = sid

  const panel = document.createElement('div')
  panel.setAttribute(EXTRA_ATTR, 'panel')

  if (normalTitleFont()) {
    const bold = document.createElement('label')
    bold.setAttribute(EXTRA_ATTR, 'bold')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = sessionBold(sid)
    box.addEventListener('change', () => {
      saveBold(sid, box.checked)
      paintSessionTitles()
    })
    bold.appendChild(box)
    bold.appendChild(document.createTextNode('Bold Session'))
    panel.appendChild(bold)
    const rule = document.createElement('div')
    rule.setAttribute(EXTRA_ATTR, 'rule')
    panel.appendChild(rule)
  }
  const heading = document.createElement('div')
  heading.setAttribute(EXTRA_ATTR, 'icon-label')
  heading.appendChild(document.createTextNode('Icon'))
  const autoBtn = document.createElement('button')
  autoBtn.type = 'button'
  autoBtn.setAttribute(EXTRA_ATTR, 'auto-btn')
  autoBtn.appendChild(document.createTextNode('Auto Rules'))
  const autoArrow = document.createElement('i')
  autoArrow.className = 'codicon codicon-chevron-right'
  autoBtn.appendChild(autoArrow)
  autoBtn.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    openRulesPanel(host, sid)
  })
  heading.appendChild(autoBtn)
  panel.appendChild(heading)

  const statusBtn = document.createElement('button')
  statusBtn.type = 'button'
  statusBtn.setAttribute(EXTRA_ATTR, 'status-btn')
  statusBtn.appendChild(document.createTextNode('Status Dots'))
  const statusArrow = document.createElement('i')
  statusArrow.className = 'codicon codicon-chevron-right'
  statusBtn.appendChild(statusArrow)
  statusBtn.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    openStatusPanel(host)
  })
  autoBtn.before(statusBtn)

  const search = document.createElement('input')
  search.type = 'search'
  search.setAttribute(EXTRA_ATTR, 'search')
  search.placeholder = 'Search icons'
  search.autocomplete = 'off'
  search.addEventListener('keydown', event => event.stopPropagation())
  search.addEventListener('mousedown', event => event.stopPropagation())
  search.addEventListener('input', () => filterGlyphs(panel, search.value))
  panel.appendChild(search)

  const grid = document.createElement('div')
  grid.setAttribute(EXTRA_ATTR, 'glyphs')

  const clear = document.createElement('button')
  clear.type = 'button'
  clear.setAttribute(EXTRA_ATTR, 'glyph-clear')
  clear.setAttribute('aria-label', 'Default dot')
  clear.title = 'Default dot'
  clear.dataset.words = 'default none empty dot bullet'
  clear.innerHTML = '<i class="codicon codicon-circle-slash"></i>'
  clear.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    saveGlyph(sid, null)
    paintSessionTitles()
    syncGlyphButtons(panel, loadGlyphs()[sid] || '')
  })
  grid.appendChild(clear)

  GLYPH_NAMES.forEach(name => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.setAttribute(EXTRA_ATTR, 'glyph-btn')
    btn.dataset.glyph = name
    btn.dataset.words = wordsFor(name)
    btn.setAttribute('aria-label', name)
    btn.title = name.replace(/-/g, ' ')
    const icon = document.createElement('i')
    icon.className = `codicon codicon-${name}`
    btn.appendChild(icon)
    btn.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      saveGlyph(sid, name)
      paintSessionTitles()
      syncGlyphButtons(panel, loadGlyphs()[sid] || '')
    })
    grid.appendChild(btn)
  })
  panel.appendChild(grid)
  syncGlyphButtons(panel, loadGlyphs()[sid] || '')
  host.appendChild(panel)
}

function filterGlyphs(panel, query) {
  const needles = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  panel.querySelectorAll(`[${EXTRA_ATTR}="glyph-btn"]`).forEach(btn => {
    const hay = btn.dataset.words || ''
    const ok = !needles.length || needles.every(n => hay.includes(n))
    btn.style.display = ok ? '' : 'none'
  })
}

function syncGlyphButtons(panel, current) {
  panel.querySelectorAll(`[${EXTRA_ATTR}="glyph-btn"]`).forEach(btn => {
    btn.dataset.on = btn.dataset.glyph === current ? '1' : '0'
  })
  const clear = panel.querySelector(`[${EXTRA_ATTR}="glyph-clear"]`)
  if (clear) clear.dataset.on = current ? '0' : '1'
}

function enhancePickers() {
  document.querySelectorAll('.grid.grid-cols-6').forEach(grid => {
    const stock = [...grid.querySelectorAll('button.size-5.rounded-full')].filter(
      btn => !btn.hasAttribute(EXTRA_ATTR)
    )
    if (stock.length < 8) return
    tintStock(stock)
    stock.forEach(btn => {
      if (btn.dataset.bcLive) return
      btn.dataset.bcLive = '1'
      // React handles the config change; this mirrors the color onto the
      // session entry instantly (capture so it fires regardless of order).
      btn.addEventListener('click', () => {
        const hex = btn.dataset.bcOrig || btn.style.backgroundColor
        if (hex) liveApplyColor(hex, btn)
      }, true)
    })
    const host = grid.parentElement
    if (!host) return
    host.setAttribute(EXTRA_ATTR, 'host')
    // The app's "no color" control is a full-width button AFTER the grid
    // (onClick passes null). Wire it so clearing also live-clears the session
    // entry — same treatment the swatches get.
    const clearBtn = [...host.querySelectorAll('button')].find(b =>
      !b.hasAttribute(EXTRA_ATTR) && !b.classList.contains('size-5') && b.closest('div') === host
        && /mt-2/.test(b.className) && !b.dataset.bcLive)
    if (clearBtn) {
      clearBtn.dataset.bcLive = '1'
      clearBtn.addEventListener('click', () => liveClearColor(stock[0]), true)
    }
    injectCustomButton(host, stock[0])
    if (!host.querySelector(`[${EXTRA_ATTR}="panel"]`)) injectPanel(host, stock[0])
    liftAppearanceMenu(host)
    for (const trigger of document.querySelectorAll('[data-slot="context-menu-sub-trigger"]')) {
      if (/Appearance/.test(trigger.textContent || '')) trigger.setAttribute('data-bc-menu-anchor', '1')
    }
  })
  if (rulesUi) {
    if (!document.body.contains(rulesUi.host)) closeRulesPanel()
    else placeSidePanel(rulesUi.host, rulesUi.panel)
  }
  if (statusUi) {
    if (!document.body.contains(statusUi.host)) closeStatusPanel()
    else placeSidePanel(statusUi.host, statusUi.panel)
  }
}

function start() {
  ensureStyle()
  applyAutoRules()
  paintSessionTitles()
  enhancePickers()

  let scheduled = false
  const observer = new MutationObserver(() => {
    if (scheduled) return
    scheduled = true
    // setTimeout, not requestAnimationFrame: a backgrounded Desktop window
    // stops running frames, and the row label column must still settle.
    setTimeout(() => {
      scheduled = false
      applyAutoRules()
      paintSessionTitles()
      enhancePickers()
    }, 50)
  })
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'data-working']
  })
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class', 'data-theme']
  })

  // A flyout keeps its side until something moves it; the window moving is that
  // something, and a wider panel reaches the screen edge sooner than before.
  const onResize = () => {
    alignSessionRows()
    if (rulesUi) placeSidePanel(rulesUi.host, rulesUi.panel)
    if (statusUi) placeSidePanel(statusUi.host, statusUi.panel)
  }
  window.addEventListener('resize', onResize)

  return () => {
    observer.disconnect()
    window.removeEventListener('resize', onResize)
    closeRulesPanel()
    closeStatusPanel()
    document.querySelector(`[${EXTRA_ATTR}="confirm"]`)?.remove()
    document.getElementById(STYLE_ID)?.remove()
    document.querySelectorAll(`[${EXTRA_ATTR}]`).forEach(node => node.remove())
    document.querySelectorAll('[data-bc-status-glyph]').forEach(resetStatusDot)
    document.querySelectorAll(`${ROW}[data-bc-color]`).forEach(clearTitle)
    document.querySelectorAll(`${ROW}[data-bc-bold]`).forEach(row => delete row.dataset.bcBold)
    document.querySelectorAll(ROW).forEach(row => {
      row.style.marginLeft = ''
      row.querySelector('[data-slot="session-title"]')?.style.removeProperty('margin-left')
    })
  }
}

/** The plugin id changed and localStorage keys are namespaced by it; copy the old ones once. */
function migrateLegacyStorage() {
  try {
    const from = 'hermes.plugin.better-session-appearance.'
    const to = 'hermes.plugin.Better Session Appearance.'
    if (localStorage.getItem(to + '.__migrated')) return
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (!key || !key.startsWith(from)) continue
      const rest = key.slice(from.length)
      if (localStorage.getItem(to + rest) === null) {
        localStorage.setItem(to + rest, localStorage.getItem(key))
      }
    }
    localStorage.setItem(to + '.__migrated', '1')
  } catch {
    // Storage unavailable: the plugin runs on its defaults.
  }
}

export default {
  id: ID,
  name: 'Better Session Appearance',
  description: 'Session list appearance: color and bold titles, extra Appearance colors, idle-bullet glyphs.',
  defaultEnabled: true,
  register(ctx) {
    migrateLegacyStorage()
    store = ctx.storage
    applyNormalTitleFont()
    if (typeof ctx.registerSettingsPage === 'function') {
      ctx.registerSettingsPage({
        icon: 'paintcan',
        id: 'appearance',
        order: 60,
        render: () => el(AppearanceSettingsPage, null),
        title: 'Better Session Appearance'
      })
    }
    ctx.onDispose(start())
  }
}
