/**
 * Loaded Skills Indicator — desktop status-bar chip (right cluster).
 *
 * Shows how many skills are READ INTO the active conversation's context right
 * now, and which ones. Clicking the chip opens a dense popover:
 *
 *   • full   — the skill body is still in the transcript: accent dot, bold name
 *   • pruned — the body was compressed away to a [SKILL_PRUNED: …] marker:
 *              ghosted row with a "pruned" tag
 *   • anything never loaded in this conversation is not listed at all
 *
 * Data: this plugin's own backend namespace (`/api/plugins/loaded-skills-indicator/skills`),
 * because the gateway's `session.history` RPC strips tool-result bodies. If
 * that backend is unavailable (plugin not enabled in this profile), the plugin
 * degrades to the display transcript: skill_view invocations are still listed
 * and pruned markers are still read, but a body whose marker the summarizer
 * dropped cannot be told apart — the panel says so explicitly.
 *
 * The chip is a DATA contribution (`variant: 'menu'`), so it gets the app's
 * real status-bar chrome and popover shell. A ⌘K command opens the same list
 * as a full workspace panel (grep/filter, no popover width limit).
 */
import {
  PALETTE_AREA,
  ROUTES_AREA,
  STATUSBAR_AREAS,
  atom,
  host,
  queryClient,
  useQuery,
  useQueryClient,
  useValue
} from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'
import { useEffect, useMemo, useRef, useState } from 'react'

const QUERY_KEY = ['loaded-skills']
const PAGE_PATH = '/loaded-skills'
const REFRESH_MS = 5000
const EVENT_THROTTLE_MS = 1200

// ctx.rest / ctx.os.writeClipboard / ctx.storage, bound once in register() —
// the components below are module-level.
let rest = null
let writeClipboard = null
let openExternal = null
let storage = null

/* ---------- preview selection (persisted per install) ---------- */

const $selectedSkill = atom(null)      // skill name whose docs are open
const $fileBySkill = atom({})          // skill name -> last viewed relative .md path
const $splitPct = atom(75)             // preview share of the browser height

function persistPreview() {
  if (!storage || typeof storage.set !== 'function') return
  try {
    storage.set('preview', {
      selected: $selectedSkill.get(),
      files: $fileBySkill.get(),
      split: $splitPct.get()
    })
  } catch (e) {
    /* storage is best-effort */
  }
}

function selectSkill(name) {
  $selectedSkill.set(name || null)
  persistPreview()
}

function choosePreviewFile(name, path) {
  if (!name || !path) return
  $fileBySkill.set({ ...$fileBySkill.get(), [name]: path })
  persistPreview()
}

function setSplitPct(pct) {
  const clamped = Math.min(85, Math.max(25, Math.round(pct)))
  if (clamped !== $splitPct.get()) {
    $splitPct.set(clamped)
    persistPreview()
  }
}

/* ---------- data ---------- */

const PRUNE_RE = /\[SKILL_PRUNED:[^\]]*?skill_view\(name='([^']+)'\)/g

// SESSION_SCOPE_START
function unavailablePayload(storedId, reason) {
  return {
    session_id: storedId || '',
    count: null,
    skills: [],
    loaded: [],
    pruned: [],
    generated_at: Date.now() / 1000,
    degraded: false,
    unavailable: true,
    reason
  }
}

function unavailableText(data) {
  switch (data && data.reason) {
    case 'pending':
      return 'This conversation has not been saved yet. Loaded skills will appear once it is.'
    case 'scope':
      return 'This conversation belongs to a different connection or profile, so its loaded skills cannot be read here.'
    case 'response':
      return 'The backend returned an unexpected response for this conversation.'
    default:
      return 'Could not read loaded skills for this conversation.'
  }
}

function readAtom(name) {
  try {
    const a = host.state && host.state[name]
    return a && typeof a.get === 'function' ? a.get() : undefined
  } catch (e) {
    return undefined
  }
}

/** Pair the persisted id with the focused session's exact owner when the host exposes one. */
function makeScope(runtimeId, storedId, owner, connectionId, profile) {
  const rt = runtimeId || ''
  const st = storedId || ''
  const ambientConnection = connectionId || ''
  const ambientProfile = profile || ''
  const ownerConnectionId = owner && typeof owner.connectionId === 'string' ? owner.connectionId : ''
  const ownerProfile = owner && typeof owner.profile === 'string' ? owner.profile : ''
  const ownerKnown = !!(ownerConnectionId && ownerProfile)
  const ambientKnown = !!(ambientConnection && ambientProfile)
  const conflict = ownerKnown && ambientKnown &&
    (ownerConnectionId !== ambientConnection || ownerProfile !== ambientProfile)
  return {
    runtimeId: rt,
    storedId: st,
    connectionId: ambientConnection,
    profile: ambientProfile,
    ownerConnectionId,
    ownerProfile,
    conflict,
    exact: !conflict && (!ownerKnown || (ownerConnectionId === ambientConnection && ownerProfile === ambientProfile))
  }
}

function readScope() {
  return makeScope(
    readAtom('focusedSessionId'),
    readAtom('focusedStoredSessionId'),
    readAtom('focusedSessionOwner'),
    readAtom('connectionId'),
    readAtom('profile')
  )
}

function identityKey(scope) {
  return [...QUERY_KEY, scope.runtimeId, scope.storedId, scope.connectionId, scope.profile,
    scope.ownerConnectionId, scope.ownerProfile]
}

/**
 * state.db is keyed by the STORED session id; session.history resolves only the
 * in-memory RUNTIME id. Send the stored id to /skills and keep the runtime id
 * for the display-transcript fallback. Never report a successful zero when
 * the persisted identity is missing or belongs to another connection/profile.
 * Stored-session routing follows BrokeSkill (#1) and zivilyyyn (#4).
 */
async function fetchSkills(scope) {
  if (scope.conflict || !scope.exact) return unavailablePayload(scope.storedId, 'scope')
  if (!scope.storedId) return unavailablePayload('', 'pending')
  if (rest) {
    try {
      const data = await rest('/skills?session_id=' + encodeURIComponent(scope.storedId))
      if (!data || typeof data !== 'object' || typeof data.count !== 'number' || !Array.isArray(data.skills)) {
        return unavailablePayload(scope.storedId, 'response')
      }
      return { ...data, unavailable: false }
    } catch (e) {
      /* backend not enabled / older gateway — degrade to the display transcript */
    }
  }
  try {
    return await fromDisplayTranscript(scope.runtimeId || scope.storedId)
  } catch (e) {
    return unavailablePayload(scope.storedId, 'request')
  }
}
// SESSION_SCOPE_END

/** Renderer-only fallback: the display transcript (no tool bodies, markers intact). */
async function fromDisplayTranscript(sid) {
  const res = await host.request('session.history', { session_id: sid })
  const messages = (res && res.messages) || []
  const order = []
  const byName = new Map()
  const note = (name, state, ts) => {
    if (!name) return
    const row = byName.get(name)
    if (!row) {
      order.push(name)
      byName.set(name, { name, state, last_at: ts, origin: state === 'full' ? 'skill_view' : 'compaction' })
      return
    }
    row.state = state
    row.last_at = ts
    row.origin = state === 'full' ? 'skill_view' : 'compaction'
  }
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue
    if (m.role === 'tool' && m.name === 'skill_view' && m.args && m.args.name) {
      note(String(m.args.name), 'full', m.timestamp)
      continue
    }
    const text = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : ''
    if (!text || text.indexOf('[SKILL_PRUNED') < 0) continue
    PRUNE_RE.lastIndex = 0
    let hit
    while ((hit = PRUNE_RE.exec(text)) !== null) note(hit[1], 'pruned', m.timestamp)
  }
  const skills = order.map(n => byName.get(n))
  return {
    session_id: sid,
    count: skills.filter(s => s.state === 'full').length,
    skills,
    loaded: skills.filter(s => s.state === 'full').map(s => s.name),
    pruned: skills.filter(s => s.state === 'pruned').map(s => s.name),
    generated_at: Date.now() / 1000,
    degraded: true,
    source: 'display-transcript'
  }
}

function useFocusScope() {
  return makeScope(
    useValue(host.state.focusedSessionId),
    useValue(host.state.focusedStoredSessionId),
    useValue(host.state.focusedSessionOwner),
    useValue(host.state.connectionId),
    useValue(host.state.profile)
  )
}

function useSkills() {
  const scope = useFocusScope()
  return useQuery({
    queryKey: identityKey(scope),
    queryFn: () => fetchSkills(scope),
    enabled: !!(scope.runtimeId || scope.storedId),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
    staleTime: 1500,
    retry: 1
  })
}

/* ---------- available skills (the "All skills" view) ---------- */

/** Which view the pane shows. Module-level so a ⌘K command can switch an
 *  already-open pane instead of remounting it. */
const $paneView = atom('loaded') // 'loaded' | 'all'

async function fetchAvailable() {
  const rows = []
  const seen = new Set()
  const push = (name, category, description) => {
    const key = String(name || '').trim()
    if (!key || seen.has(key)) return
    seen.add(key)
    rows.push({ name: key, category: category || 'general', description: description || '' })
  }

  // 1. Authoritative: the gateway's own filtered view of what the agent can load.
  let authoritative = false
  try {
    const res = await host.request('skills.manage', { action: 'list' })
    const groups = (res && res.skills) || {}
    for (const category of Object.keys(groups)) {
      for (const name of groups[category] || []) push(name, category, '')
    }
    authoritative = rows.length > 0
  } catch (e) {
    /* older gateway: the disk scan below is the only source */
  }

  // 2. Best-effort descriptions from the skills tree (never required for the list).
  if (rest) {
    try {
      const extra = await rest('/available')
      const byName = new Map()
      for (const s of (extra && extra.skills) || []) byName.set(s.name, s)
      if (authoritative) {
        for (const row of rows) {
          const hit = byName.get(row.name)
          row.description = (hit && hit.description) || ''
        }
      } else {
        for (const s of (extra && extra.skills) || []) push(s.name, s.category, s.description)
      }
    } catch (e) {
      /* no descriptions — names still list */
    }
  }

  rows.sort((a, b) => a.name.localeCompare(b.name))
  return {
    skills: rows,
    count: rows.length,
    enriched: rows.some(r => r.description),
    generated_at: Date.now() / 1000
  }
}

function useAvailableSkills() {
  return useQuery({
    queryKey: [...QUERY_KEY, 'available'],
    queryFn: fetchAvailable,
    staleTime: 60000,
    refetchInterval: 120000,
    retry: 1
  })
}

/* ---------- skill Markdown preview data ---------- */

function useProfile() {
  try {
    return useValue(host.state.profile) || ''
  } catch (e) {
    return ''
  }
}

function useSkillFiles(name) {
  const profile = useProfile()
  return useQuery({
    queryKey: [...QUERY_KEY, 'files', profile, name || ''],
    queryFn: () => rest('/files?name=' + encodeURIComponent(name)),
    enabled: !!rest && !!name,
    staleTime: 30000,
    retry: 1
  })
}

function useSkillDoc(name, path) {
  const profile = useProfile()
  return useQuery({
    queryKey: [...QUERY_KEY, 'doc', profile, name || '', path || ''],
    queryFn: () => rest('/file?name=' + encodeURIComponent(name) + '&path=' + encodeURIComponent(path)),
    enabled: !!rest && !!name && !!path,
    staleTime: 30000,
    retry: 1
  })
}

/** Drop `/<skill>` into the composer — the user reviews and sends it. Never
 *  submits on its own: a click must not spend a turn. */
function insertSkillCommand(name) {
  const command = '/' + name + ' '
  const sid = host.state.focusedSessionId.get() || host.state.focusedStoredSessionId.get() || null
  const copy = () => {
    try {
      if (writeClipboard) writeClipboard(command.trim())
    } catch (e) {
      /* clipboard unavailable */
    }
  }
  const composer = host.composer
  if (!composer || typeof composer.insertText !== 'function') {
    copy()
    return
  }
  Promise.resolve(composer.insertText(sid, command))
    .then(ok => {
      if (!ok) {
        copy()
        return
      }
      try {
        composer.focus(sid)
      } catch (e) {
        /* focus is best-effort */
      }
      try {
        host.notify({ kind: 'info', message: command.trim() + ' added to the composer' })
      } catch (e) {
        /* no toast surface */
      }
    })
    .catch(copy)
}

/* ---------- simple, normalized Markdown renderer ---------- */

const MD = {
  root: {
    fontSize: 12.5,
    lineHeight: 1.58,
    color: 'var(--ui-text-secondary)',
    maxWidth: '84ch',
    padding: '12px 16px 32px',
    overflowWrap: 'anywhere'
  },
  p: { margin: '0 0 10px' },
  h: [
    null,
    { fontSize: '1.4em', fontWeight: 650, margin: '18px 0 8px', lineHeight: 1.3 },
    { fontSize: '1.25em', fontWeight: 640, margin: '16px 0 7px', lineHeight: 1.32 },
    { fontSize: '1.12em', fontWeight: 620, margin: '14px 0 6px', lineHeight: 1.35 },
    { fontSize: '1.04em', fontWeight: 620, margin: '12px 0 5px' },
    { fontSize: '0.98em', fontWeight: 600, margin: '10px 0 4px' },
    { fontSize: '0.94em', fontWeight: 600, margin: '10px 0 4px', color: 'var(--ui-text-tertiary)' }
  ],
  codeInline: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '0.91em',
    padding: '1px 4px',
    borderRadius: 4,
    background: 'var(--ui-stroke-tertiary)',
    color: 'inherit'
  },
  codeWrap: { border: '1px solid var(--ui-stroke-secondary)', borderRadius: 8, margin: '0 0 12px', overflow: 'hidden' },
  codeLang: { padding: '4px 10px', fontSize: 10, color: 'var(--ui-text-quaternary)', borderBottom: '1px solid var(--ui-stroke-secondary)' },
  pre: {
    margin: 0,
    padding: '10px 12px',
    overflowX: 'auto',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: 11.5,
    lineHeight: 1.5,
    whiteSpace: 'pre'
  },
  ul: { margin: '0 0 10px', paddingLeft: 22, listStyleType: 'disc' },
  ol: { margin: '0 0 10px', paddingLeft: 22, listStyleType: 'decimal' },
  /** Desktop resets list-style, so markers are set both inline and via a
   *  scoped ::marker rule that keeps them dim without dimming the text. */
  markerCss: '.lsi-md ul{list-style-type:disc}.lsi-md ul ul{list-style-type:circle}.lsi-md ul ul ul{list-style-type:square}.lsi-md ul::marker,.lsi-md ol::marker{color:var(--ui-text-quaternary)}',
  li: { margin: '3px 0' },
  quote: { margin: '0 0 10px', borderLeft: '2px solid var(--ui-stroke-secondary)', paddingLeft: 12, opacity: 0.92 },
  hr: { border: 'none', borderTop: '1px solid var(--ui-stroke-secondary)', margin: '14px 0' },
  table: { borderCollapse: 'collapse', width: '100%', fontSize: 11.5, margin: '0 0 12px' },
  th: { border: '1px solid var(--ui-stroke-secondary)', padding: '5px 8px', textAlign: 'left', fontWeight: 620, background: 'var(--ui-stroke-tertiary)' },
  td: { border: '1px solid var(--ui-stroke-secondary)', padding: '5px 8px', textAlign: 'left', verticalAlign: 'top' },
  link: { color: 'var(--ui-accent)', textDecoration: 'underline', cursor: 'pointer' }
}

const INLINE_RE = /(`+)([^`]*?)\1|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*|_([^_]+)_|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

function slugifyHeading(text) {
  return String(text || '').toLowerCase().replace(/[`*_~[\]()]/g, '').replace(/[^a-z0-9\-\s]/g, '').trim().replace(/\s+/g, '-') || 'section'
}

function renderInline(text, key, onLink) {
  const nodes = []
  const src = String(text == null ? '' : text)
  const re = new RegExp(INLINE_RE.source, 'g')
  let last = 0
  let m
  let i = 0
  while ((m = re.exec(src)) !== null) {
    const end = re.lastIndex
    if (m.index > last) nodes.push(src.slice(last, m.index))
    const k = key + '-i' + (i++)
    if (m[1]) nodes.push(jsx('code', { key: k, style: MD.codeInline, children: m[2] }))
    else if (m[3]) nodes.push(jsx('strong', { key: k, children: renderInline(m[3], k, onLink) }))
    else if (m[4]) nodes.push(jsx('del', { key: k, children: renderInline(m[4], k, onLink) }))
    else if (m[5]) nodes.push(jsx('em', { key: k, children: renderInline(m[5], k, onLink) }))
    else if (m[6]) nodes.push(jsx('em', { key: k, children: renderInline(m[6], k, onLink) }))
    else if (m[7]) {
      const label = m[7]
      const href = m[8]
      nodes.push(jsx('a', {
        key: k,
        href,
        style: MD.link,
        onClick: e => {
          e.preventDefault()
          e.stopPropagation()
          if (onLink) onLink(href)
        },
        children: renderInline(label, k + 'l', onLink)
      }))
    }
    last = end
  }
  if (last < src.length) nodes.push(src.slice(last))
  return nodes
}

function isBlockStart(line) {
  return /^\s*(?:`{3,}|~{3,}|>|#{1,6}\s|[-*+]\s|\d+[.)]\s|-{3,}|\*{3,}|_{3,})/.test(line)
}

function splitTableRow(line) {
  const s = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '')
  return s.split('|').map(c => c.trim())
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line || '')
}

function parseListBlock(lines, start) {
  const first = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[start])
  const root = { ordered: /^\d/.test(first[2]), items: [] }
  const stack = [{ indent: first[1].length, list: root }]
  let i = start
  while (i < lines.length) {
    const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i])
    if (m) {
      const indent = m[1].length
      const ordered = /^\d/.test(m[2])
      let top = stack[stack.length - 1]
      while (stack.length > 1 && indent < top.indent) {
        stack.pop()
        top = stack[stack.length - 1]
      }
      if (indent > top.indent && top.list.items.length) {
        const child = { ordered, items: [] }
        top.list.items[top.list.items.length - 1].children.push(child)
        stack.push({ indent, list: child })
        top = stack[stack.length - 1]
      } else if (top.list.ordered !== ordered) {
        break
      }
      top.list.items.push({ text: m[3], children: [] })
      i++
      continue
    }
    if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && stack.length) {
      const top = stack[stack.length - 1].list
      const last = top.items[top.items.length - 1]
      if (last) {
        last.text += ' ' + lines[i].trim()
        i++
        continue
      }
    }
    break
  }
  return { list: root, next: i }
}

function renderListNode(list, key, onLink) {
  const kids = list.items.map((item, idx) => {
    const children = [renderInline(item.text, key + '-' + idx, onLink)]
    for (let c = 0; c < item.children.length; c++) {
      children.push(renderListNode(item.children[c], key + '-' + idx + '-' + c, onLink))
    }
    return jsx('li', { key: 'li-' + idx, style: MD.li, children })
  })
  return jsx(list.ordered ? 'ol' : 'ul', { key, style: list.ordered ? MD.ol : MD.ul, children: kids })
}

/** Full document body, normalized simple Markdown, zero raw HTML. */
function renderMarkdown(text, onLink) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/^\ufeff/, '').replace(/\t/g, '  ').split('\n')
  const out = []
  const usedIds = new Map()
  let i = 0
  let n = 0

  const uniqueId = label => {
    const base = slugifyHeading(label)
    const seen = usedIds.get(base) || 0
    usedIds.set(base, seen + 1)
    return 'lsi-' + base + (seen ? '-' + seen : '')
  }

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const key = 'b' + (n++)

    // Fenced code block — full text preserved.
    let m = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/.exec(line)
    if (m) {
      const fence = m[1]
      const lang = m[2] || ''
      const code = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i++])
      if (i < lines.length) i++
      out.push(jsxs('div', {
        key,
        style: MD.codeWrap,
        children: [
          lang ? jsx('div', { key: 'l', style: MD.codeLang, children: lang }) : null,
          jsx('pre', { key: 'p', style: MD.pre, children: jsx('code', { children: code.join('\n') }) })
        ]
      }))
      continue
    }

    // Heading (normalized sizes, deterministic anchor id).
    m = /^\s*(#{1,6})\s+(.+?)\s*#*$/.exec(line)
    if (m) {
      const level = m[1].length
      const label = m[2]
      const id = uniqueId(label)
      out.push(jsx('h' + level, {
        key,
        id,
        style: MD.h[level],
        children: renderInline(label, key, onLink)
      }))
      i++
      continue
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(jsx('hr', { key, style: MD.hr }))
      i++
      continue
    }

    if (/^\s*>\s?/.test(line)) {
      const quote = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i++].replace(/^\s*>\s?/, ''))
      }
      out.push(jsx('blockquote', { key, style: MD.quote, children: renderMarkdown(quote.join('\n'), onLink) }))
      continue
    }

    // Simple pipe table.
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const head = splitTableRow(line)
      const body = []
      i += 2
      while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !isBlockStart(lines[i])) {
        body.push(splitTableRow(lines[i++]))
      }
      out.push(jsxs('table', {
        key,
        style: MD.table,
        children: [
          jsx('thead', { key: 'h', children: jsx('tr', { children: head.map((c, ci) => jsx('th', { key: ci, style: MD.th, children: renderInline(c, key + '-h' + ci, onLink) })) }) }),
          jsx('tbody', { key: 'b', children: body.map((row, ri) => jsx('tr', { key: ri, children: head.map((_, ci) => jsx('td', { key: ci, style: MD.td, children: renderInline(row[ci] || '', key + '-r' + ri + 'c' + ci, onLink) })) })) })
        ]
      }))
      continue
    }

    // Nested bullet / numbered lists.
    m = /^\s*(?:[-*+]|\d+[.)])\s+/.exec(line)
    if (m) {
      const parsed = parseListBlock(lines, i)
      out.push(renderListNode(parsed.list, key, onLink))
      i = parsed.next
      continue
    }

    // Paragraph — join wrapped lines, preserve every word (no truncation).
    const para = []
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      para.push(lines[i].trim())
      i++
    }
    out.push(jsx('p', { key, style: MD.p, children: renderInline(para.join(' '), key, onLink) }))
  }
  return out
}

function splitFrontmatter(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n').replace(/^\ufeff/, '')
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src)
  if (!m) return { meta: {}, raw: '', body: src }
  const meta = {}
  for (const line of m[1].split('\n')) {
    const fm = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line)
    if (fm) meta[fm[1].toLowerCase()] = fm[2].trim().replace(/^["']|["']$/g, '')
  }
  return { meta, raw: m[1], body: src.slice(m[0].length) }
}

function resolveDocLink(href, currentPath, paths) {
  if (!href) return null
  if (href.startsWith('#')) return { anchor: href.slice(1) }
  if (/^(https?:|mailto:)/i.test(href)) return { external: href }
  if (/^(javascript:|data:|vbscript:)/i.test(href)) return null
  const [rawPath, rawAnchor] = href.split('#')
  let clean = rawPath.split('?')[0]
  if (!clean) return rawAnchor ? { anchor: rawAnchor } : null
  try { clean = decodeURIComponent(clean) } catch (e) { /* keep literal */ }
  if (!/\.md$/i.test(clean)) return null
  const base = currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/') + 1) : ''
  const joined = clean.startsWith('/') ? clean.replace(/^\/+/, '') : base + clean
  const parts = []
  for (const part of joined.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  const rel = parts.join('/')
  return paths.includes(rel) ? { file: rel, anchor: rawAnchor || '' } : { missing: clean }
}

/* ---------- skill document preview panel ---------- */

function CopyGlyph() {
  return jsx('svg', {
    viewBox: '0 0 16 16',
    width: 13,
    height: 13,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    style: { display: 'block' },
    children: jsxs('g', {
      children: [
        jsx('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 }),
        jsx('path', { d: 'M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5' })
      ]
    })
  })
}

function InsertCommandGlyph() {
  return jsx('svg', {
    viewBox: '0 0 16 16',
    width: 13,
    height: 13,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    style: { display: 'block' },
    children: jsxs('g', {
      children: [
        jsx('path', { d: 'M6.5 3 3 13' }),
        jsx('path', { d: 'M8.5 5h4.5M8.5 8h4.5M8.5 11h3' })
      ]
    })
  })
}

function PreviewToolbar({ name, files, currentPath, onSelectFile, onClose, onInsert, doc }) {
  const groups = useMemo(() => {
    const map = new Map()
    for (const f of files) {
      if (!map.has(f.section)) map.set(f.section, [])
      map.get(f.section).push(f)
    }
    return [...map.entries()]
  }, [files])
  const sizeNote = doc ? (Math.max(1, Math.round(doc.bytes / 1024)) + ' KB' + (doc.truncated ? ' · truncated at 512 KB' : '')) : ''
  const fileNote = files.length ? files.length + ' md files · ' + sizeNote : ''
  return jsxs('div', {
    style: {
      position: 'sticky',
      top: 0,
      zIndex: 1,
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
      padding: '7px 12px',
      background: 'var(--ui-bg-elevated)',
      borderBottom: '1px solid var(--ui-stroke-secondary)'
    },
    children: [
      jsx('select', {
        'aria-label': 'Skill markdown file',
        value: currentPath,
        onChange: e => onSelectFile(e.target.value),
        style: {
          flex: '1 1 180px',
          minWidth: 0,
          height: 25,
          padding: '0 6px',
          fontSize: 11.5,
          color: 'var(--ui-text-primary)',
          background: 'var(--ui-bg-elevated)',
          colorScheme: 'dark light',
          border: '1px solid var(--ui-stroke-secondary)',
          borderRadius: 6,
          outline: 'none'
        },
        children: groups.map(([section, items]) => jsx('optgroup', {
          key: section,
          label: section,
          children: items.map(f => jsx('option', {
            key: f.path,
            value: f.path,
            style: { background: 'var(--ui-bg-elevated)', color: 'var(--ui-text-primary)' },
            children: f.label
          }))
        }))
      }),
      jsx('button', {
        type: 'button',
        onClick: () => {
          if (doc && doc.content && writeClipboard) {
            try { writeClipboard(doc.content) } catch (e) { /* clipboard unavailable */ }
          }
        },
        title: 'Copy raw markdown',
        'aria-label': 'Copy raw markdown',
        style: { width: 25, height: 25, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, border: '1px solid var(--ui-stroke-tertiary)', borderRadius: 6, background: 'transparent', color: 'var(--ui-text-secondary)', cursor: 'pointer' },
        children: jsx(CopyGlyph, {})
      }),
      jsx('button', {
        type: 'button',
        onClick: () => onInsert(name),
        title: 'Insert /' + name,
        'aria-label': 'Insert /' + name,
        style: { width: 25, height: 25, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, border: '1px solid var(--ui-stroke-tertiary)', borderRadius: 6, background: 'transparent', color: 'var(--ui-accent)', cursor: 'pointer' },
        children: jsx(InsertCommandGlyph, {})
      }),
      jsxs('span', {
        key: 'trailing',
        style: { marginLeft: 'auto', flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 8 },
        children: [
          jsx('span', {
            key: 'note',
            style: { fontSize: 10, color: 'var(--ui-text-quaternary)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
            children: fileNote
          }),
          jsx('button', {
            key: 'close',
            type: 'button',
            onClick: onClose,
            title: 'Close preview',
            'aria-label': 'Close skill preview',
            style: { width: 25, height: 25, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, border: 'none', borderRadius: 6, background: 'transparent', color: 'var(--ui-text-quaternary)', cursor: 'pointer', fontSize: 15, lineHeight: 1 },
            children: '×'
          })
        ]
      })
    ]
  })
}

function SkillPreview({ name, onClose, onInsert, onOpenAvailable }) {
  const qc = useQueryClient()
  const profile = useProfile()
  const filesQuery = useSkillFiles(name)
  const fileBySkill = useValue($fileBySkill)
  const files = filesQuery.data && filesQuery.data.ok && Array.isArray(filesQuery.data.files) ? filesQuery.data.files : []
  const remembered = fileBySkill[name]
  const currentPath = files.some(f => f.path === remembered)
    ? remembered
    : files.some(f => f.path.toUpperCase() === 'SKILL.MD') ? 'SKILL.md' : (files[0] ? files[0].path : '')
  const docQuery = useSkillDoc(name, currentPath)
  const [showFrontmatter, setShowFrontmatter] = useState(false)
  const [anchor, setAnchor] = useState('')
  const scrollRef = useRef(null)

  useEffect(() => {
    setShowFrontmatter(false)
    setAnchor('')
  }, [name, currentPath])

  useEffect(() => {
    if (!anchor || !scrollRef.current) return
    const target = scrollRef.current.querySelector('#' + CSS.escape('lsi-' + slugifyHeading(anchor)))
    if (target) target.scrollIntoView({ block: 'start' })
  }, [anchor, docQuery.data])

  const paths = useMemo(() => files.map(f => f.path), [files])

  const onLink = href => {
    const resolved = resolveDocLink(href, currentPath, paths)
    if (!resolved) return
    if (resolved.external) {
      if (openExternal) openExternal(resolved.external)
      return
    }
    if (resolved.anchor) {
      setAnchor(resolved.anchor)
      const target = scrollRef.current && scrollRef.current.querySelector('#' + CSS.escape('lsi-' + slugifyHeading(resolved.anchor)))
      if (target) target.scrollIntoView({ block: 'start' })
    }
    if (resolved.file) {
      choosePreviewFile(name, resolved.file)
    }
    if (resolved.missing) {
      try { host.notify({ kind: 'info', message: 'Linked file is outside this skill: ' + resolved.missing }) } catch (e) { /* no toast */ }
    }
  }

  const doc = docQuery.data && docQuery.data.ok ? docQuery.data : null
  const parsed = useMemo(() => doc ? splitFrontmatter(doc.content) : { meta: {}, raw: '', body: '' }, [doc])
  const isMain = currentPath.toUpperCase() === 'SKILL.MD'

  let body
  if (!rest) {
    body = jsxs('div', { style: { padding: '16px', fontSize: 11.5, color: 'var(--ui-text-quaternary)' }, children: [
      jsx('div', { key: 'h', style: { fontWeight: 600, marginBottom: 4, color: 'var(--ui-text-secondary)' }, children: 'Skill preview needs the plugin backend' }),
      jsx('div', { key: 'b', children: 'Enable Loaded Skills Indicator for the active profile in Capabilities → Plugins, then reload the pane.' })
    ] })
  } else if (filesQuery.isLoading && !filesQuery.data) {
    body = jsx('div', { style: { padding: '14px 16px', fontSize: 11.5, opacity: 0.7 }, children: 'Reading skill files…' })
  } else if (filesQuery.data && filesQuery.data.ok === false) {
    body = jsxs('div', { style: { padding: '14px 16px', fontSize: 11.5, color: 'var(--ui-text-quaternary)' }, children: [
      jsx('div', { key: 'm', children: 'No skill files found for ' + name + '. It may be pruned, disabled, or uninstalled.' }),
      onOpenAvailable ? jsx('button', {
        key: 'a',
        type: 'button',
        onClick: onOpenAvailable,
        style: { marginTop: 8, border: '1px solid var(--ui-stroke-tertiary)', borderRadius: 6, background: 'transparent', color: 'var(--ui-accent)', cursor: 'pointer', fontSize: 11, padding: '3px 8px' },
        children: 'Browse available skills'
      }) : null
    ] })
  } else if (docQuery.isLoading && !docQuery.data) {
    body = jsx('div', { style: { padding: '14px 16px', fontSize: 11.5, opacity: 0.7 }, children: 'Loading ' + currentPath + '…' })
  } else if (docQuery.data && docQuery.data.ok === false) {
    body = jsxs('div', { style: { padding: '14px 16px', fontSize: 11.5, color: 'var(--ui-text-quaternary)' }, children: [
      jsx('div', { key: 'm', children: docQuery.data.error || 'Could not read this file.' }),
      jsx('button', { key: 'r', type: 'button', onClick: () => qc.invalidateQueries({ queryKey: [...QUERY_KEY, 'doc', profile, name, currentPath] }), style: { marginTop: 8, border: '1px solid var(--ui-stroke-tertiary)', borderRadius: 6, background: 'transparent', color: 'var(--ui-accent)', cursor: 'pointer', fontSize: 11, padding: '3px 8px' }, children: 'Retry' })
    ] })
  } else if (!doc) {
    body = jsx('div', { style: { padding: '14px 16px', fontSize: 11.5, color: 'var(--ui-text-quaternary)' }, children: 'Select a Markdown file above.' })
  } else {
    const meta = parsed.meta
    const metaLine = isMain && (meta.description || meta.category || meta.name)
      ? jsxs('div', {
          key: 'meta',
          style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '6px 16px', borderBottom: '1px solid var(--ui-stroke-secondary)', fontSize: 10.5, color: 'var(--ui-text-quaternary)' },
          children: [
            meta.name ? jsx('span', { key: 'n', style: { fontWeight: 620, color: 'var(--ui-text-secondary)' }, children: meta.name }) : null,
            meta.category ? jsx('span', { key: 'c', children: meta.category }) : null,
            meta.description ? jsx('span', { key: 'd', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '48ch' }, children: meta.description }) : null,
            parsed.raw ? jsx('button', {
              key: 'fm',
              type: 'button',
              onClick: () => setShowFrontmatter(v => !v),
              style: { border: 'none', background: 'transparent', color: 'var(--ui-accent)', cursor: 'pointer', fontSize: 10.5, padding: 0, marginLeft: 'auto' },
              children: showFrontmatter ? 'hide frontmatter' : 'frontmatter'
            }) : null
          ].filter(Boolean)
        })
      : null
    body = jsxs('div', { key: 'doc', children: [
      metaLine,
      showFrontmatter && parsed.raw ? jsx('pre', { style: { ...MD.pre, padding: '10px 16px', borderBottom: '1px solid var(--ui-stroke-secondary)' }, children: parsed.raw }) : null,
      jsx('div', {
        key: 'md',
        className: 'lsi-md',
        style: MD.root,
        children: [
          jsx('style', { key: 'markers', children: MD.markerCss }),
          parsed.body.trim() ? renderMarkdown(parsed.body, onLink) : jsx('div', { style: { color: 'var(--ui-text-quaternary)' }, children: 'This file is empty.' })
        ]
      })
    ] })
  }

  return jsxs('div', {
    style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, border: '1px solid var(--ui-stroke-secondary)', borderRadius: 8, overflow: 'hidden' },
    children: [
      jsx(PreviewToolbar, {
        key: 'bar',
        name,
        files,
        currentPath,
        onSelectFile: path => choosePreviewFile(name, path),
        onClose,
        onInsert,
        doc
      }),
      jsx('div', {
        key: 'scroll',
        ref: scrollRef,
        style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto' },
        children: body
      })
    ]
  })
}

/* ---------- shared bits ---------- */


const DOT = full => ({
  width: 6,
  height: 6,
  borderRadius: 999,
  flex: '0 0 auto',
  background: full ? 'var(--ui-accent)' : 'transparent',
  border: full ? 'none' : '1px solid var(--ui-text-quaternary)',
  opacity: full ? 1 : 0.8
})

function SkillRow({ skill, selected, onActivate, onPreview }) {
  const full = skill.state === 'full'
  const clickable = !!(onActivate || onPreview)
  return jsxs('div', {
    role: clickable ? 'button' : undefined,
    tabIndex: clickable ? 0 : undefined,
    'aria-pressed': onActivate ? !!selected : undefined,
    'aria-label': onActivate ? 'Preview skill ' + skill.name : undefined,
    onClick: onActivate ? () => onActivate(skill.name) : undefined,
    onKeyDown: onActivate ? e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        onActivate(skill.name)
      }
    } : undefined,
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      minHeight: 26,
      padding: '4px 12px',
      cursor: onActivate ? 'pointer' : 'default',
      background: selected ? 'var(--ui-stroke-tertiary)' : 'transparent',
      boxShadow: selected ? 'inset 2px 0 0 var(--ui-accent)' : 'none'
    },
    children: [
      jsx('span', { key: 'dot', style: DOT(full) }),
      jsx('span', {
        key: 'name',
        style: {
          flex: '1 1 auto',
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontSize: 12,
          fontWeight: full ? 620 : 400,
          color: full ? 'inherit' : 'var(--ui-text-quaternary)'
        },
        children: skill.name
      }),
      full
        ? jsx('span', { key: 'tag', style: { fontSize: 10, color: 'var(--ui-text-quaternary)' }, children: 'in context' })
        : jsx('span', { key: 'tag', style: { fontSize: 10, color: 'var(--ui-text-quaternary)', letterSpacing: '0.02em' }, children: 'pruned' }),
      onPreview
        ? jsx('button', {
            key: 'pv',
            type: 'button',
            onClick: e => { e.stopPropagation(); onPreview(skill.name) },
            'aria-label': 'Preview skill ' + skill.name,
            style: { border: 'none', background: 'transparent', color: 'var(--ui-accent)', cursor: 'pointer', fontSize: 12, padding: '0 2px', flex: '0 0 auto' },
            children: '↗'
          })
        : null
    ]
  })
}

function RefreshButton({ onDone }) {
  const qc = useQueryClient()
  const [spinning, setSpinning] = useState(false)
  const click = () => {
    setSpinning(true)
    qc.invalidateQueries({ queryKey: QUERY_KEY })
    setTimeout(() => setSpinning(false), 700)
    if (onDone) onDone()
  }
  return jsx('button', {
    type: 'button',
    onClick: click,
    title: 'Refresh',
    'aria-label': 'Refresh loaded skills',
    style: {
      display: 'inline-flex',
      width: 20,
      height: 20,
      alignItems: 'center',
      justifyContent: 'center',
      border: '1px solid var(--ui-stroke-tertiary)',
      borderRadius: 6,
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer'
    },
    children: jsx('svg', {
      viewBox: '0 0 24 24',
      width: 11,
      height: 11,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 2,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      style: spinning ? { animation: 'lsi-spin .7s linear 1' } : undefined,
      children: [
        jsx('path', { key: 'a', d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }),
        jsx('path', { key: 'b', d: 'M21 3v5h-5' }),
        jsx('path', { key: 'c', d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }),
        jsx('path', { key: 'd', d: 'M8 16H3v5' })
      ]
    })
  })
}

/* ---------- status bar chip ---------- */

/** 10px dot pair — the same vocabulary the popover rows already use: filled
 *  while the body is in context, stuck through once compression pruned it
 *  (a struck ring, so a count beside it cannot read as a letter O). */
function Glyph({ kind }) {
  const full = kind === 'full'
  return jsx('svg', {
    viewBox: '0 0 10 10',
    width: 10,
    height: 10,
    'aria-hidden': 'true',
    focusable: 'false',
    style: { display: 'block', flex: '0 0 auto' },
    children: full
      ? jsx('circle', { cx: 5, cy: 5, r: 3.4, fill: 'var(--ui-accent)' })
      : jsxs('g', {
          children: [
            jsx('circle', { cx: 5, cy: 5, r: 3.1, fill: 'none', stroke: 'currentColor', strokeWidth: 1.1 }),
            jsx('line', { x1: 2.9, y1: 2.9, x2: 7.1, y2: 7.1, stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round' })
          ]
        })
  })
}

/** Visually hidden, still announced: the chip keeps its words for a screen
 *  reader even though the status bar only has room for the counts. */
const SR_ONLY = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0
}

/** `● 6 ⊘ 2` — the numbers stay, the labels become glyphs. Each group carries
 *  its words in a tooltip, and the pair carries them once for assistive tech. */
function ChipCounts({ count, pruned }) {
  const group = (kind, n, label) =>
    jsxs('span', {
      key: kind,
      title: label,
      style: { display: 'inline-flex', alignItems: 'center', gap: 5 },
      children: [
        jsx(Glyph, { key: 'g', kind }),
        jsx('span', { key: 'n', style: { fontVariantNumeric: 'tabular-nums' }, children: String(n) })
      ]
    })
  const kids = [group('full', count, count + (count === 1 ? ' skill loaded' : ' skills loaded'))]
  if (pruned > 0) {
    kids.push(group('pruned', pruned, pruned + (pruned === 1 ? ' skill pruned by compression' : ' skills pruned by compression')))
  }
  kids.push(jsx('span', { key: 'sr', style: SR_ONLY, children: count + ' loaded, ' + pruned + ' pruned' }))
  return jsx('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 7 }, children: kids })
}

function ChipDetail() {
  const { data, isError, isLoading } = useSkills()
  if (!data) {
    if (isLoading) return jsx('span', { style: { opacity: 0.6 }, children: '…' })
    if (isError) return jsx('span', { style: { opacity: 0.6 }, children: '?' })
    return jsx('span', { style: { opacity: 0.6 }, children: '—' })
  }
  if (data.unavailable) {
    return jsx('span', { title: unavailableText(data), style: { opacity: 0.6 }, children: '—' })
  }
  return jsx(ChipCounts, { count: data.count, pruned: Array.isArray(data.pruned) ? data.pruned.length : 0 })
}

function ChipIcon() {
  return jsx('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    style: { width: 12, height: 12, display: 'block' },
    children: [
      jsx('path', { key: 'a', d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' }),
      jsx('path', { key: 'b', d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' })
    ]
  })
}

/* ---------- popover ---------- */

/** Popover section header: the chip's glyph, then the label and count it
 *  explains, so `● In context · 6` reads without a hover. */
function GroupHeader({ kind, label, count, pad }) {
  return jsxs('div', {
    style: { display: 'flex', alignItems: 'center', gap: 5, padding: pad, fontSize: 10, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--ui-text-quaternary)' },
    children: [
      jsx(Glyph, { key: 'g', kind }),
      jsx('span', { key: 't', style: { fontVariantNumeric: 'tabular-nums' }, children: label + ' · ' + count })
    ]
  })
}

function UnavailableBody({ data }) {
  return jsxs('div', {
    style: { padding: '10px 12px 12px', fontSize: 11.5, lineHeight: 1.5, opacity: 0.85 },
    children: [
      jsx('div', { key: 'h', style: { fontWeight: 600, marginBottom: 2 }, children: 'Skills unavailable' }),
      jsx('div', { key: 'b', style: { opacity: 0.8 }, children: unavailableText(data) })
    ]
  })
}

function SkillsPanel({ onClose }) {
  const { data, isError, isLoading } = useSkills()
  const skills = data && Array.isArray(data.skills) ? data.skills : []
  const full = skills.filter(s => s.state === 'full')
  const pruned = skills.filter(s => s.state === 'pruned')

  const body = []
  if (isLoading && !data) {
    body.push(jsx('div', { key: 'load', style: { padding: '8px 12px', fontSize: 11, opacity: 0.7 }, children: 'Reading transcript…' }))
  } else if (isError) {
    body.push(jsx('div', { key: 'err', style: { padding: '8px 12px', fontSize: 11, opacity: 0.8 }, children: 'Could not read loaded skills.' }))
  } else if (data && data.unavailable) {
    body.push(jsx(UnavailableBody, { key: 'unavailable', data }))
  } else if (!skills.length) {
    body.push(
      jsxs('div', { key: 'empty', style: { padding: '10px 12px 12px', fontSize: 11.5, lineHeight: 1.5, opacity: 0.85 }, children: [
        jsx('div', { key: 'h', style: { fontWeight: 600, marginBottom: 2 }, children: 'No skills loaded' }),
        jsx('div', { key: 'b', style: { opacity: 0.8 }, children: 'Nothing has been read into this conversation yet.' })
      ] })
    )
  } else {
    if (full.length) {
      body.push(
        jsx(GroupHeader, { key: 'fh', kind: 'full', label: 'In context', count: full.length, pad: '6px 12px 2px' })
      )
      full.forEach(s => body.push(jsx(SkillRow, {
        skill: s,
        key: 'f-' + s.name,
        onPreview: () => {
          if (onClose) onClose()
          selectSkill(s.name)
          openSkillsPane('loaded')
        }
      })))
    }
    if (pruned.length) {
      body.push(
        jsx(GroupHeader, { key: 'ph', kind: 'pruned', label: 'Pruned', count: pruned.length, pad: '8px 12px 2px' })
      )
      pruned.forEach(s => body.push(jsx(SkillRow, {
        skill: s,
        key: 'p-' + s.name,
        onPreview: () => {
          if (onClose) onClose()
          selectSkill(s.name)
          openSkillsPane('loaded')
        }
      })))
    }
  }

  const footerNote = !data
    ? ''
    : data.unavailable
      ? 'not counted — ' + (data.reason === 'pending' ? 'not saved yet' : 'identity unresolved')
      : data.degraded
        ? 'Backend off — display transcript only'
        : 'from this conversation’s transcript'

  return jsxs('div', {
    style: { display: 'flex', width: 340, flexDirection: 'column', fontSize: 12 },
    children: [
      jsx('style', { key: 'kf', children: '@keyframes lsi-spin{to{transform:rotate(360deg)}}' }),
      jsxs('div', {
        key: 'head',
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 12px 6px' },
        children: [
          jsx('span', { key: 't', style: { fontSize: 12, fontWeight: 650 }, children: 'Loaded skills' }),
          jsxs('span', { key: 'r', style: { display: 'inline-flex', alignItems: 'center', gap: 7 }, children: [
            jsx('span', { key: 'c', style: { fontSize: 11, opacity: 0.75, fontVariantNumeric: 'tabular-nums' }, children: (data && !data.unavailable && typeof data.count === 'number' ? data.count : '—') + ' in context' }),
            jsx(RefreshButton, { key: 'b' })
          ] })
        ]
      }),
      jsx('div', {
        key: 'body',
        style: { maxHeight: 320, overflowY: 'auto', paddingBottom: 4 },
        children: body
      }),
      jsxs('div', {
        key: 'foot',
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          borderTop: '1px solid var(--ui-stroke-tertiary)',
          padding: '7px 12px',
          fontSize: 10.5,
          color: 'var(--ui-text-quaternary)'
        },
        children: [
          jsx('span', { key: 'n', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: footerNote }),
          jsx('button', {
            key: 'open',
            type: 'button',
            onClick: () => {
              if (onClose) onClose()
              openSkillsPane('loaded')
            },
            style: {
              border: 'none',
              background: 'transparent',
              color: 'var(--ui-accent)',
              cursor: 'pointer',
              fontSize: 10.5,
              padding: 0,
              flex: '0 0 auto'
            },
            children: 'Open panel →'
          })
        ]
      })
    ]
  })
}

/* ---------- dockable pane ---------- */

/** Open the pane beside the conversation (optionally on a given view).
 *  `openWorkspace` re-fronts the same id instead of stacking duplicates, so
 *  repeated ⌘K presses are harmless; older desktops without it get the
 *  full-page route instead. */
function openSkillsPane(view, skillName) {
  if (view === 'all' || view === 'loaded') $paneView.set(view)
  if (skillName) selectSkill(skillName)
  if (!host || typeof host.openWorkspace !== 'function') {
    host.navigate(PAGE_PATH)
    return
  }
  host.openWorkspace('loaded-skills', {
    title: 'Skills',
    dock: { pane: 'workspace', pos: 'right' },
    minWidth: '20rem',
    render: () => jsx(SkillsPane, {})
  })
}

const VIEWS = [
  { id: 'loaded', label: 'loaded', hint: 'Skills read into this conversation' },
  { id: 'all', label: 'available', hint: 'Every skill you can load' }
]

/** Segmented chip selector for the two views. */
function ViewSwitch({ view }) {
  return jsx('div', {
    role: 'group',
    'aria-label': 'Skills view',
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 2,
      padding: 2,
      border: '1px solid var(--ui-stroke-secondary)',
      borderRadius: 999,
      background: 'var(--ui-bg-elevated)',
      flex: '0 0 auto'
    },
    children: VIEWS.map(v => {
      const active = v.id === view
      return jsx('button', {
        key: v.id,
        type: 'button',
        onClick: () => $paneView.set(v.id),
        'aria-pressed': active,
        title: v.hint,
        style: {
          border: active ? '1px solid var(--ui-stroke-secondary)' : '1px solid transparent',
          background: active ? 'var(--ui-stroke-tertiary)' : 'transparent',
          borderRadius: 999,
          cursor: 'pointer',
          fontSize: 11,
          lineHeight: 1.4,
          padding: '3px 11px',
          color: active ? 'var(--ui-text-primary)' : 'var(--ui-text-quaternary)',
          fontWeight: active ? 620 : 400
        },
        children: v.label
      })
    })
  })
}

/** One row in "All skills": name, description, and whether it is already in
 *  context. Click selects it and opens the Markdown preview below; double-click
 *  or the `+` button puts `/name` in the composer without opening the preview. */
function AvailableRow({ skill, state, selected, onPreview, onInsert }) {
  const full = state === 'full'
  const pruned = state === 'pruned'
  return jsxs('div', {
    style: { display: 'flex', alignItems: 'center', width: '100%', gap: 2 },
    children: [
      jsxs('button', {
        key: 'preview',
        type: 'button',
        'aria-pressed': !!selected,
        'aria-label': 'Preview skill ' + skill.name,
        onClick: () => onPreview(skill.name),
        onDoubleClick: () => onInsert(skill.name),
        style: {
          display: 'flex',
          alignItems: 'baseline',
          gap: 8,
          flex: '1 1 auto',
          minWidth: 0,
          textAlign: 'left',
          border: 'none',
          background: selected ? 'var(--ui-stroke-tertiary)' : 'transparent',
          boxShadow: selected ? 'inset 2px 0 0 var(--ui-accent)' : 'none',
          color: 'inherit',
          cursor: 'pointer',
          padding: '4px 0 4px 12px',
          minHeight: 24
        },
        children: [
          jsx('span', {
            key: 'dot',
            style: {
              width: 5,
              height: 5,
              borderRadius: 999,
              flex: '0 0 auto',
              alignSelf: 'center',
              background: full ? 'var(--ui-accent)' : 'transparent',
              border: full ? 'none' : pruned ? '1px solid var(--ui-text-quaternary)' : '1px solid var(--ui-stroke-secondary)',
              opacity: pruned ? 0.8 : 1
            }
          }),
          jsxs('span', { key: 'body', style: { minWidth: 0, flex: '1 1 auto', display: 'flex', flexDirection: 'column' }, children: [
            jsx('span', {
              key: 'n',
              style: {
                fontSize: 12,
                fontWeight: full || selected ? 620 : 400,
                color: pruned ? 'var(--ui-text-quaternary)' : 'inherit',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              },
              children: skill.name
            }),
            skill.description
              ? jsx('span', {
                  key: 'd',
                  style: {
                    fontSize: 10.5,
                    lineHeight: 1.35,
                    color: 'var(--ui-text-quaternary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  },
                  children: skill.description
                })
              : null
          ] }),
          jsx('span', {
            key: 'tag',
            style: { flex: '0 0 auto', fontSize: 10, color: 'var(--ui-text-quaternary)', alignSelf: 'center' },
            children: full ? 'in context' : pruned ? 'pruned' : ''
          })
        ]
      }),
      jsx('button', {
        key: 'insert',
        type: 'button',
        'aria-label': 'Insert /' + skill.name + ' into the composer',
        onClick: () => onInsert(skill.name),
        style: { flex: '0 0 auto', border: 'none', background: 'transparent', fontSize: 12, color: 'var(--ui-accent)', alignSelf: 'center', padding: '4px 10px', minHeight: 24, cursor: 'pointer' },
        children: '+'
      })
    ]
  })
}

/** Shared browser used by both the docked pane and the full page.
 *  Clicking a skill opens the Markdown preview below; default split is 25%
 *  list / 75% preview, resizable by dragging the divider, closable with × or
 *  Escape. Both views (loaded and available) share the same selection. */
function SkillsBrowser({ compact }) {
  const view = useValue($paneView)
  const selected = useValue($selectedSkill)
  const split = useValue($splitPct)
  const profile = useProfile()
  const loadedQuery = useSkills()
  const availableQuery = useAvailableSkills()
  const [filter, setFilter] = useState('')
  const [dragging, setDragging] = useState(false)
  const containerRef = useRef(null)
  const lastProfile = useRef(profile)

  useEffect(() => {
    if (lastProfile.current && lastProfile.current !== profile) selectSkill(null)
    lastProfile.current = profile
  }, [profile])

  useEffect(() => {
    if (!selected) return
    const onKey = e => {
      if (e.key === 'Escape' && e.target && e.target.tagName !== 'SELECT') selectSkill(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  useEffect(() => {
    if (!dragging) return
    const onMove = e => {
      const box = containerRef.current && containerRef.current.getBoundingClientRect()
      if (!box || !box.height) return
      setSplitPct(((box.bottom - e.clientY) / box.height) * 100)
    }
    const onUp = () => setDragging(false)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging])

  const loaded = loadedQuery.data && Array.isArray(loadedQuery.data.skills) ? loadedQuery.data.skills : []
  const loadedState = useMemo(() => {
    const map = {}
    for (const s of loaded) map[s.name] = s.state
    return map
  }, [loaded])
  const full = loaded.filter(s => s.state === 'full').length
  const pruned = loaded.filter(s => s.state === 'pruned').length
  const loadedUnavailable = !!(loadedQuery.data && loadedQuery.data.unavailable)
  const loadedReady = !!loadedQuery.data && !loadedUnavailable

  const available = availableQuery.data && Array.isArray(availableQuery.data.skills) ? availableQuery.data.skills : []
  const q = filter.trim().toLowerCase()
  const matches = list =>
    q
      ? list.filter(s => s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q))
      : list

  const shownLoaded = matches(loaded)
  const shownAvailable = matches(available)
  const groups = useMemo(() => {
    const out = []
    const index = new Map()
    for (const s of shownAvailable) {
      const cat = s.category || 'general'
      if (!index.has(cat)) {
        index.set(cat, out.length)
        out.push({ category: cat, items: [] })
      }
      out[index.get(cat)].items.push(s)
    }
    return out
  }, [shownAvailable])

  const isLoading = view === 'loaded' ? loadedQuery.isLoading && !loadedQuery.data : availableQuery.isLoading && !availableQuery.data
  const isError = view === 'loaded' ? loadedQuery.isError : availableQuery.isError

  const body = []
  if (isLoading) {
    body.push(jsx('div', { key: 'load', style: { padding: '8px 12px', fontSize: 11.5, opacity: 0.7 }, children: view === 'loaded' ? 'Reading transcript…' : 'Reading skills…' }))
  } else if (isError) {
    body.push(jsx('div', { key: 'err', style: { padding: '8px 12px', fontSize: 11.5 }, children: view === 'loaded' ? 'Could not read loaded skills.' : 'Could not read the skills list.' }))
  } else if (view === 'loaded') {
    if (loadedUnavailable) {
      body.push(jsx(UnavailableBody, { key: 'unavailable', data: loadedQuery.data }))
    } else if (!shownLoaded.length) {
      body.push(jsx('div', { key: 'empty', style: { padding: '8px 12px', fontSize: 11.5, color: 'var(--ui-text-quaternary)' }, children: loaded.length ? 'No skill matches that filter.' : 'No skills have been read into this conversation.' }))
    } else {
      for (const s of shownLoaded) body.push(jsx(SkillRow, {
        skill: s,
        key: 'l-' + s.name,
        selected: selected === s.name,
        onActivate: togglePreview
      }))
    }
  } else if (!shownAvailable.length) {
    body.push(jsx('div', { key: 'empty', style: { padding: '8px 12px', fontSize: 11.5, color: 'var(--ui-text-quaternary)' }, children: available.length ? 'No skill matches that filter.' : 'No skills found on disk.' }))
  } else {
    for (const group of groups) {
      body.push(
        jsx('div', {
          key: 'h-' + group.category,
          style: { padding: '7px 12px 2px', fontSize: 10, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--ui-text-quaternary)' },
          children: group.category
        })
      )
      for (const s of group.items) body.push(jsx(AvailableRow, {
        skill: s,
        state: loadedState[s.name] || '',
        key: 'a-' + s.name,
        selected: selected === s.name,
        onPreview: togglePreview,
        onInsert: insertSkillCommand
      }))
    }
  }

  function togglePreview(name) {
    selectSkill(selected === name ? null : name)
  }

  const headCount =
    view === 'loaded'
      ? loadedReady ? full + ' in context · ' + pruned + ' pruned' : '— in context · — pruned'
      : available.length + ' available · ' + (loadedReady ? full + ' loaded' : '— loaded')

  const selectedHiddenByFilter = selected && q && !shownLoaded.some(s => s.name === selected) && !shownAvailable.some(s => s.name === selected)
  const footNoteBase =
    view === 'loaded'
      ? loadedUnavailable
        ? 'skills unavailable for this conversation'
        : loadedQuery.data && loadedQuery.data.degraded
          ? 'Backend off — display transcript'
          : 'click a skill to preview its SKILL.md'
      : 'click to preview · + or double-click to insert /name'
  const footNote = selectedHiddenByFilter ? footNoteBase + ' · preview hidden by filter' : footNoteBase

  return jsxs('div', {
    ref: containerRef,
    style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: 8, padding: compact ? '10px 12px' : '14px 18px' },
    children: [
      jsxs('div', { key: 'head', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 28 }, children: [
        jsx(ViewSwitch, { key: 's', view }),
        jsxs('div', {
          key: 'r',
          style: { display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto', fontSize: 10.5, color: 'var(--ui-text-quaternary)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
          children: [
            jsx('span', { key: 'c', children: headCount }),
            jsx(RefreshButton, { key: 'b' })
          ]
        })
      ] }),
      jsx('input', {
        key: 'filter',
        value: filter,
        onChange: e => setFilter(e.target.value),
        placeholder: view === 'loaded' ? 'Filter loaded skills…' : 'Filter available skills…',
        style: {
          width: '100%',
          boxSizing: 'border-box',
          height: 26,
          padding: '0 8px',
          fontSize: 11.5,
          color: 'inherit',
          background: 'transparent',
          border: '1px solid var(--ui-stroke-secondary)',
          borderRadius: 7,
          outline: 'none',
          flex: '0 0 auto'
        }
      }),
      jsxs('div', {
        key: 'splitter',
        style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 4 },
        children: [
          jsx('div', {
            key: 'list',
            'aria-label': 'Skill list',
            style: {
              flex: selected ? '0 0 calc((100% - 14px) * ' + ((100 - split) / 100).toFixed(4) + ')' : '1 1 auto',
              minHeight: selected ? 70 : 0,
              overflowY: 'auto',
              border: '1px solid var(--ui-stroke-secondary)',
              borderRadius: 8,
              padding: '4px 0'
            },
            children: body
          }),
          selected
            ? jsx('div', {
                key: 'divider',
                role: 'separator',
                'aria-orientation': 'horizontal',
                'aria-label': 'Resize skill preview',
                onPointerDown: e => { e.preventDefault(); setDragging(true) },
                style: { flex: '0 0 6px', cursor: 'row-resize', display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'none' },
                children: jsx('span', { style: { width: 36, height: 2, borderRadius: 2, background: dragging ? 'var(--ui-accent)' : 'var(--ui-stroke-secondary)' } })
              })
            : null,
          selected
            ? jsx('div', {
                key: 'preview',
                style: { flex: '1 1 0', minHeight: 0 },
                children: jsx(SkillPreview, {
                  name: selected,
                  onClose: () => selectSkill(null),
                  onInsert: insertSkillCommand,
                  onOpenAvailable: () => $paneView.set('all')
                })
              })
            : null
        ]
      }),
      jsxs('div', { key: 'foot', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 10.5, color: 'var(--ui-text-quaternary)' }, children: [
        jsx('span', { key: 'n', style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: footNote }),
        jsx('button', {
          key: 'page',
          type: 'button',
          onClick: () => host.navigate(PAGE_PATH),
          style: { border: 'none', background: 'transparent', color: 'var(--ui-accent)', cursor: 'pointer', fontSize: 10.5, padding: 0, flex: '0 0 auto' },
          children: 'Full page →'
        })
      ] })
    ]
  })
}

function SkillsPane() {
  return jsx(SkillsBrowser, { compact: true })
}

/* ---------- full page (deep link / roomy view) ---------- */

function SkillsPage() {
  return jsx(SkillsBrowser, { compact: false })
}

/* ---------- live refresh ---------- */

let pendingTimer = null

function scheduleRefresh() {
  if (pendingTimer) return
  pendingTimer = setTimeout(() => {
    pendingTimer = null
    const scope = readScope()
    if (scope.conflict || !scope.exact) return
    try {
      queryClient.invalidateQueries({ queryKey: identityKey(scope) })
    } catch (e) {
      /* query client unavailable — the 5s interval still runs */
    }
  }, EVENT_THROTTLE_MS)
}

function onGatewayEvent(event) {
  if (!event || typeof event.type !== 'string') return
  if (!/tool|message|session\.|context|skill|compact|turn|usage/i.test(event.type)) return
  const scope = readScope()
  if (scope.conflict || !scope.exact) return
  const payload = event.payload || {}
  const sid = event.session_id || payload.session_id
  if (sid && scope.storedId && sid !== scope.storedId && sid !== scope.runtimeId) return
  if (event.connectionId && scope.ownerConnectionId && event.connectionId !== scope.ownerConnectionId) return
  const eventProfile = event.profile || payload.profile
  if (eventProfile && scope.ownerProfile && eventProfile !== scope.ownerProfile) return
  scheduleRefresh()
}

/* ---------- registration ---------- */

export default {
  id: 'loaded-skills-indicator',
  name: 'Loaded Skills Indicator',
  description: 'Status-bar chip showing which skills are loaded into the active conversation, with a popover listing them.',
  register(ctx) {
    try {
      rest = ctx.rest || null
    } catch (e) {
      rest = null
    }
    try {
      writeClipboard = ctx.os && typeof ctx.os.writeClipboard === 'function' ? ctx.os.writeClipboard.bind(ctx.os) : null
      openExternal = ctx.os && typeof ctx.os.openExternal === 'function' ? ctx.os.openExternal.bind(ctx.os) : null
    } catch (e) {
      writeClipboard = null
      openExternal = null
    }
    try {
      storage = ctx.storage || null
      if (storage && typeof storage.get === 'function') {
        const prefs = storage.get('preview')
        if (prefs && typeof prefs === 'object') {
          if (typeof prefs.selected === 'string' || prefs.selected === null) $selectedSkill.set(prefs.selected)
          if (prefs.files && typeof prefs.files === 'object') $fileBySkill.set(prefs.files)
          if (typeof prefs.split === 'number') setSplitPct(prefs.split)
        }
      }
    } catch (e) {
      storage = null
    }
    try {
      ctx.onEvent('*', onGatewayEvent)
    } catch (e) {
      /* older host: interval refresh only */
    }

    ctx.registerMany([
      {
        id: 'chip',
        area: STATUSBAR_AREAS.right,
        order: 45,
        data: {
          id: 'loaded-skills',
          icon: jsx(ChipIcon, {}),
          label: 'Skills:',
          detail: jsx(ChipDetail, {}),
          variant: 'menu',
          menuAlign: 'end',
          menuClassName: 'w-auto border-(--ui-stroke-secondary) p-0',
          menuContent: close => jsx(SkillsPanel, { onClose: close }),
          title: 'Skills loaded into this conversation’s context',
          toggleLabel: 'Loaded skills'
        }
      },
      {
        id: 'page',
        area: ROUTES_AREA,
        data: { path: PAGE_PATH },
        render: () => jsx(SkillsPage, {})
      },
      {
        id: 'open',
        area: PALETTE_AREA,
        data: {
          id: 'loaded-skills.open',
          label: 'Skills: open pane',
          keywords: ['skills', 'loaded', 'context', 'pruned', 'compression', 'pane'],
          run: () => openSkillsPane('loaded')
        }
      },
      {
        id: 'open-all',
        area: PALETTE_AREA,
        data: {
          id: 'loaded-skills.openAll',
          label: 'Skills: open all skills',
          keywords: ['skills', 'all', 'available', 'library', 'load', 'pane'],
          run: () => openSkillsPane('all')
        }
      }
    ])
  }
}
