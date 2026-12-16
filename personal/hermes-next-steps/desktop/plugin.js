// hermes-next-steps: clickable next-step question chips inside the transcript.
// The agent ends a reply with a paragraph alone on its own line:
//   ::nextsteps{q1="..." q2="..." q3="..."}
// Each qN renders as a chip; click sends it as the next user turn.
// Add multi="1" to let several chips be picked and sent as one turn:
//   ::nextsteps{multi="1" q1="..." q2="..." q3="..."}
// Add rec="1,3" (1-based q numbers) to mark the options a ranker put first:
// those chips carry a Recommended tag and start out picked.
import { TRANSCRIPT_DIRECTIVE_AREA, Checkbox, Input, host, useValue } from '@hermes/plugin-sdk'
import { useState, useEffect } from 'react'
import { jsx } from 'react/jsx-runtime'

function ensureArcStyle() {
  if (typeof document === 'undefined' || document.getElementById('next-steps-arc-style')) return
  const style = document.createElement('style')
  style.id = 'next-steps-arc-style'
  /* Mirrors the app's .arc-border pair: a masked ring wrapper (.fu-arc) plus a
     240% gradient ::before translated by keyframes. Two layers, never merged —
     merging puts inset and width:240% on one element and the ring pumps. */
  style.textContent = [
    '@keyframes fu-arc-border{0%{transform:translate(0,0)}100%{transform:translate(-50%,-50%)}}',
    '.fu-chip{position:relative}',
    '.fu-chip .fu-arc{pointer-events:none;position:absolute;overflow:hidden;',
    'border-radius:calc(12px + 0.125rem);inset:-0.125rem;padding:0.078125rem;',
    'opacity:0;transition:opacity 160ms ease;',
    '--arc-c0:color-mix(in srgb,var(--ui-accent,var(--dt-primary,var(--accent,var(--foreground)))) 0%,transparent);',
    '--arc-c1:var(--ui-accent,var(--dt-primary,var(--accent,var(--foreground))));',
    '--arc-c2:color-mix(in srgb,var(--ui-accent,var(--dt-primary,var(--accent,var(--foreground)))) 45%,transparent);',
    'mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);',
    '-webkit-mask-composite:xor;mask-composite:exclude;}',
    '.fu-chip:hover .fu-arc,.fu-chip.fu-running .fu-arc{opacity:1}',
    '.fu-chip.fu-chosen:not(.fu-running):not(:hover) .fu-arc{opacity:0}',
    '.fu-chip .fu-arc::before{content:"";position:absolute;top:0;left:0;width:240%;height:240%;',
    'background:repeating-linear-gradient(160deg,transparent 0%,transparent 18.75%,',
    'var(--arc-c1,var(--ui-accent,var(--dt-primary,var(--accent,var(--foreground))))) 25%,var(--arc-c2,transparent) 31.25%,',
    'transparent 43.75%,transparent 50%);',
    'will-change:transform;animation:fu-arc-border 2.23s linear infinite;}',
  ].join('')
  document.head.appendChild(style)
}

/* Per-session chip state: which chip was chosen, and whether the agent is still
   answering that session (arc keeps running until message.complete). Backed by
   ctx.storage so choices survive window reloads.
   `chosen` is the single-select index (null when nothing was sent); `picked` is
   the multi-select list of indexes; `sent` records that a block's picks were
   submitted as one turn. */
const groups = new Map()
const GROUP_PRUNE_THRESHOLD = 64
function pruneGroups() {
  if (groups.size <= GROUP_PRUNE_THRESHOLD) return
  groups.forEach(function (g, key) {
    if (!g.running && (!g.listeners || g.listeners.size === 0)) groups.delete(key)
  })
}

let storage = null /* bound in register */
/* Only the most recent choice may run its arc; every older block keeps its
   ✓ but rests. */
let activeKey = null

function setActive(key) {
  activeKey = key
  groups.forEach(function (g, k) {
    if (k !== key && g.running) g.running = false
  })
}

function persistChoice(key, g) {
  if (!storage) return
  try {
    const all = storage.get('choices', {}) || {}
    all[key] = { chosen: g.chosen, picked: g.picked, texts: g.texts, other: g.other, sent: g.sent, touched: g.touched }
    storage.set('choices', all)
  } catch (e) {
    /* persistence is best-effort */
  }
}

function hydrate() {
  if (!storage) return
  try {
    const all = storage.get('choices', null)
    if (all && typeof all === 'object') {
      Object.keys(all).forEach(function (key) {
        const v = all[key]
        if (v && typeof v === 'object') {
          const g = group(key)
          /* A stored entry means this block has been used (or was seeded), so the
             recommended defaults must never run over it again. */
          g.touched = true
          if (v.chosen != null) g.chosen = v.chosen
          if (Array.isArray(v.picked)) {
            g.picked = v.picked.filter(function (n) {
              return typeof n === 'number' && n >= 0
            })
          }
          /* Stored text is untrusted: cap both the array and each string. */
          if (Array.isArray(v.texts)) {
            g.texts = v.texts.slice(0, 64).map(function (t) {
              return typeof t === 'string' ? normalizeAnswer(t) : ''
            })
          }
          if (typeof v.other === 'string') g.other = normalizeAnswer(v.other)
          if (v.sent === true) g.sent = true
        }
      })
    }
  } catch (e) {
    /* start fresh on corrupt state */
  }
}

function group(key) {
  pruneGroups()
  let g = groups.get(key)
  if (!g) {
    g = { chosen: null, picked: [], texts: [], other: '', sent: false, touched: false, running: false, listeners: new Set() }
    groups.set(key, g)
  }
  return g
}

function emit(key) {
  const g = groups.get(key)
  if (g) g.listeners.forEach(function (fn) { fn() })
}

function subscribe(key, fn) {
  const g = group(key)
  g.listeners.add(fn)
  return function () {
    g.listeners.delete(fn)
  }
}

function snapshot(key) {
  const g = groups.get(key)
  return g ? g.chosen : null
}

/* Carried proposals: options an earlier reply offered and nobody answered.
   Per session in ctx.storage as
   { v: 2, next, blocks: { blockKey: n }, entries: [{ id, key, i, label, n, gone }] }
   `n` numbers the replies: every carry block takes the next number the first time
   it mounts, so "2 responses ago" is arithmetic rather than a guess, and it
   survives a reload because the numbers are stored.
   `gone` is a tombstone rather than a delete, because every block re-registers its
   own chips when it mounts and a reload would otherwise resurrect a chip the user
   dismissed. */
const CARRY_STORAGE = 'carried'
const CARRY_VERSION = 2
const CARRY_LIMIT = 12
/* A queue is a short reminder, not a second inbox. Only the newest five show
   without a click; older rows collapse behind one toggle. Age retirement uses
   the reply numbers already stored, so no extra field is needed. */
const CARRY_VISIBLE = 5
const CARRY_RETIRE_REPLIES = 8
const CARRY_RETIRE_RECOMMENDED = 20
const carryStates = new Map()
function pruneCarryStates() {
  if (carryStates.size <= 16) return
  carryStates.forEach(function (state, sid) {
    const ls = carryListeners.get(sid)
    if (!ls || ls.size === 0) {
      carryStates.delete(sid)
      carryListeners.delete(sid)
    }
  })
}
const carryListeners = new Map()
/* Expansion is view state, not choice state, but it still has to survive the
   re-render a click causes. Keep it beside the other per-block state. */
const olderShown = new Set()
function toggleOlder(key) {
  if (olderShown.has(key)) olderShown.delete(key)
  else olderShown.add(key)
}

function carryListenersFor(sessionId) {
  let set = carryListeners.get(sessionId)
  if (!set) {
    set = new Set()
    carryListeners.set(sessionId, set)
  }
  return set
}

function subscribeCarry(sessionId, fn) {
  const set = carryListenersFor(sessionId)
  set.add(fn)
  return function () {
    set.delete(fn)
  }
}

function emitCarry(sessionId) {
  carryListenersFor(sessionId).forEach(function (fn) {
    fn()
  })
}

function emptyCarryState() {
  return { v: CARRY_VERSION, next: 1, blocks: {}, entries: [] }
}

/* Cap the log so a long session cannot grow storage without bound.

   Order of sacrifice, and it is not first-in-first-out: tombstones go first, then the
   oldest proposal nobody recommended, and only when the queue is nothing but
   recommendations does an old recommendation go. What survives is therefore the newest
   work plus everything the classifier thought worth doing, because a suggestion about to
   be answered is worth more than one the user scrolled past four replies ago. The reply
   numbers stay in `blocks`, so a trimmed reply still counts in "responses ago". */
function trimCarry(state) {
  if (state.entries.length <= CARRY_LIMIT) return state
  const out = state.entries.slice()
  while (out.length > CARRY_LIMIT) {
    let idx = -1
    for (let i = 0; i < out.length; i += 1) {
      if (out[i].gone) {
        idx = i
        break
      }
    }
    if (idx === -1) {
      /* Entries are appended in time order, so the first one in the lowest tier is the
         oldest of that tier. A proposal stored before the flag existed is unknown, not
         unmarked: it is kept ahead of one the classifier cleared, because an upgrade must
         not retire something that may have been recommended. */
      idx = out.findIndex(function (e) {
        return e.rec === false
      })
      if (idx === -1) {
        idx = out.findIndex(function (e) {
          return e.rec == null
        })
      }
    }
    out.splice(idx === -1 ? 0 : idx, 1)
  }
  state.entries = out
  return state
}


/* 1.0.4 stored a bare array with no reply numbers. Give each block the number of
   the first entry that came from it, in log order, so an upgrade keeps its queue
   and starts counting from there. */
function migrateCarry(raw) {
  const state = emptyCarryState()
  if (Array.isArray(raw)) {
    raw.forEach(function (entry) {
      if (!entry || typeof entry.id !== 'string' || typeof entry.label !== 'string') return
      let n = state.blocks[entry.key]
      if (n == null) {
        n = state.next
        state.next += 1
        state.blocks[entry.key] = n
      }
      state.entries.push({
        id: entry.id,
        key: entry.key,
        i: entry.i,
        label: entry.label,
        n: n,
        gone: entry.gone === true,
      })
    })
    return trimCarry(state)
  }
  if (raw && typeof raw === 'object') {
    if (raw.blocks && typeof raw.blocks === 'object') state.blocks = Object.assign({}, raw.blocks)
    if (typeof raw.next === 'number' && raw.next > 0) state.next = raw.next
    if (Array.isArray(raw.entries)) {
      state.entries = raw.entries.filter(function (e) {
        return e && typeof e.id === 'string' && typeof e.label === 'string'
      })
    }
    return state
  }
  return state
}

/* 1.0.7 and earlier wrote every chat without a session id into one bucket named
   'current'. That name can no longer be produced, so drop it once rather than
   leave another chat's proposals waiting to be shown. */
function dropSharedBucket() {
  if (!storage) return
  try {
    const all = storage.get(CARRY_STORAGE, null)
    if (all && typeof all === 'object' && all.current) {
      delete all.current
      storage.set(CARRY_STORAGE, all)
    }
  } catch (e) {
    /* best-effort */
  }
}

function carryState(sessionId) {
  pruneCarryStates()
  if (carryStates.has(sessionId)) return carryStates.get(sessionId)
  let state = emptyCarryState()
  if (storage) {
    try {
      const all = storage.get(CARRY_STORAGE, null)
      const raw = all && typeof all === 'object' ? all[sessionId] : null
      state = migrateCarry(raw)
    } catch (e) {
      state = emptyCarryState()
    }
  }
  carryStates.set(sessionId, state)
  return state
}

function persistCarry(sessionId, state) {
  carryStates.set(sessionId, state)
  if (storage) {
    try {
      const all = storage.get(CARRY_STORAGE, {}) || {}
      all[sessionId] = state
      storage.set(CARRY_STORAGE, all)
    } catch (e) {
      /* persistence is best-effort */
    }
  }
  emitCarry(sessionId)
}

/* This block's reply number: assigned on first sight, kept on every later mount,
   so the same reply keeps the same number across reloads. */
function carrySequence(sessionId, blockKey) {
  const state = carryState(sessionId)
  let n = state.blocks[blockKey]
  if (n == null) {
    n = state.next
    state.next += 1
    state.blocks[blockKey] = n
    persistCarry(sessionId, state)
  }
  return n
}

function registerProposals(sessionId, blockKey, labels, n, recommended) {
  const state = carryState(sessionId)
  const entries = state.entries.slice()
  let changed = false
  const marked = Array.isArray(recommended) ? recommended : []
  /* A block that renders again brings its verdict with it, which is how an entry stored
     before 1.0.14 gets its flag back: the directive is still in the transcript, so the
     answer is recoverable rather than guessed. */
  entries.forEach(function (e) {
    if (e.key !== blockKey || e.rec === true) return
    if (marked.indexOf(e.i) !== -1) {
      e.rec = true
      changed = true
    } else if (e.rec == null) {
      e.rec = false
      changed = true
    }
  })
  labels.forEach(function (label, i) {
    const id = blockKey + '#' + i
    const seen = entries.some(function (e) {
      return e.id === id
    })
    if (!seen) {
      entries.push({
        id: id,
        key: blockKey,
        i: i,
        label: label,
        n: n,
        gone: false,
        rec: marked.indexOf(i) !== -1,
      })
      changed = true
    }
  })
  if (changed) {
    state.entries = entries
    persistCarry(sessionId, trimCarry(state))
  }
}

/* An answered block is not a proposal any more: the next reply must not list it. */
function retireBlock(sessionId, blockKey) {
  const state = carryState(sessionId)
  let changed = false
  state.entries = state.entries.map(function (e) {
    if (e.key === blockKey && !e.gone) {
      changed = true
      return Object.assign({}, e, { gone: true })
    }
    return e
  })
  if (changed) persistCarry(sessionId, state)
}

function retireEntry(sessionId, id) {
  const state = carryState(sessionId)
  let changed = false
  state.entries = state.entries.map(function (e) {
    if (e.id === id && !e.gone) {
      changed = true
      return Object.assign({}, e, { gone: true })
    }
    return e
  })
  if (changed) persistCarry(sessionId, state)
}

/* Clean Old Proposals: drop every proposal carried in from earlier replies, in
   one click. Entries are tombstoned rather than removed, the same way a single
   dismissal works, so a block still holding an older snapshot cannot bring them
   back. The block's own proposals keep their place in the queue: this clears what
   earlier replies left unanswered, not the options on screen. */
function clearCarried(sessionId, keepKey) {
  const state = carryState(sessionId)
  let changed = false
  state.entries = state.entries.map(function (e) {
    if (e.gone || e.key === keepKey) return e
    changed = true
    return Object.assign({}, e, { gone: true })
  })
  if (changed) persistCarry(sessionId, state)
  return changed
}

/* What this block draws as carried: everything still unanswered that it did not
   offer itself, oldest first, each with the number of the reply that offered it. */
function staleFor(sessionId, blockKey) {
  const state = carryState(sessionId)
  const currentN = state.blocks[blockKey] || state.next || 0
  /* The youngest reply's proposals sit on top and the oldest sink to the bottom, so the
     row reads as a queue that empties downward as you work. Chips from the same reply keep
     the order they were offered in. Unanswered work retires by reply age; a recommended
     step is given longer because the classifier said it was worth doing. */
  return state.entries
    .filter(function (e) {
      if (e.gone || e.key === blockKey) return false
      const age = currentN - (typeof e.n === 'number' ? e.n : currentN)
      const limit = e.rec === true ? CARRY_RETIRE_RECOMMENDED : CARRY_RETIRE_REPLIES
      return age < limit
    })
    .sort(function (a, b) {
      return (b.n || 0) - (a.n || 0) || (a.i || 0) - (b.i || 0)
    })
}

/* A block's DOM id, so a carried chip can scroll back to where it was offered.
   Session prefix plus reply number: stable across reloads, unique per block. */
function blockDomId(sessionId, n) {
  const text = String(sessionId || 'current')
  let h = 5381
  for (let i = 0; i < text.length; i += 1) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0
  }
  return 'fu-block-' + (h >>> 0).toString(36) + '-' + n
}

function scrollToBlock(id) {
  if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return false
  const el = document.getElementById(id)
  if (!el || typeof el.scrollIntoView !== 'function') return false
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  /* A smooth scroll can be dropped without animating (measured: inert in a
     headless browser, where the instant call moved 1326px and the smooth one
     moved nothing). If the page has not moved by the next frame, jump instead, so
     the click always lands somewhere rather than silently doing nothing. */
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const from = window.scrollY
    window.requestAnimationFrame(function () {
      if (Math.abs(window.scrollY - from) < 2) el.scrollIntoView({ block: 'center' })
    })
  }
  return true
}

function pickedOf(key) {
  const g = groups.get(key)
  return g ? g.picked : []
}

function answersOf(key) {
  const g = groups.get(key)
  return g ? g.texts : []
}

function sentOf(key) {
  const g = groups.get(key)
  return g ? g.sent : false
}

function running(key) {
  const g = groups.get(key)
  return g ? g.running : false
}

/* Tri-state: true = pick several, false = one click sends, null = the caller decides.
   `multi="0"` (or false/no/off) opts a block out of picking. */
function isMulti(value) {
  if (value === true) return true
  if (value === false) return false
  if (value == null) return null
  const text = String(value).trim()
  if (/^(0|false|no|off)$/i.test(text)) return false
  if (/^(1|true|yes|on)$/i.test(text)) return true
  return null
}

/* `carry="1"` (stamped by the agent half when Carry Over Old Proposals is on)
   makes the block also draw earlier replies' unanswered chips, marked Stale. */
/* Every boolean the agent half stamps: carry="1", steer="1", accent="0". */
function isOn(value) {
  if (value === true) return true
  if (value == null) return false
  return /^(1|true|yes|on)$/i.test(String(value).trim())
}

/* The app lowercases directive attribute keys. Read the lowercase spelling first
   and the authored spelling second, so `otherLabel` cannot be silently missed. */
function attr(attrs, name, authored) {
  if (!attrs) return ''
  for (const key of [name, name.toLowerCase(), authored]) {
    if (key && typeof attrs[key] === 'string') return attrs[key]
  }
  return ''
}

/* accent="0" drops the recommended tint. Absent means on: the agent half only
   stamps the attribute when the owner turned the setting off, because renderer
   code cannot read plugin settings. */
function accentOn(value) {
  if (value == null) return true
  if (value === false) return false
  return !/^(0|false|no|off)$/i.test(String(value).trim())
}

/* answer=true: the block is a small form, one row per question. The text is
   capped so a stored value or a pasted paragraph cannot turn a row into a page. */
const ANSWER_MAX_CHARS = 600

function normalizeAnswer(value) {
  const flat = String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
  return flat.length > ANSWER_MAX_CHARS ? flat.slice(0, ANSWER_MAX_CHARS) : flat
}

/* "1. <question>: <answer>", one line per checked row. A checked row with no text
   still sends its number and question, the way upstream's answer mode does. */
function composeAnswers(qs, picked, texts) {
  const lines = []
  for (let i = 0; i < qs.length; i += 1) {
    if (picked.indexOf(i) === -1) continue
    const answer = texts[i] || ''
    lines.push((i + 1) + '. ' + qs[i] + (answer ? ': ' + answer : ''))
  }
  return lines.join('\n')
}

/* rec="1,3" → [0, 2]. 1-based so it lines up with the qN an agent writes; junk,
   zero and out-of-range numbers are dropped instead of trusted. */
/* alt="1,3|2,4": groups of 1-based chip numbers that exclude each other. The model
   decides the pairs; the agent half adds the one rule a model often misses (an option
   meaning "leave it as is" is opposed to every action). Groups come back 0-based,
   matching the chip indexes the rest of this file uses. */
function parseAlt(value, count) {
  if (value == null) return []
  const raw = typeof value === 'string' ? value.split('|') : value
  if (!Array.isArray(raw)) return []
  const groups = []
  raw.forEach(function (item) {
    const members = typeof item === 'string' ? item.split(',') : item
    if (!Array.isArray(members)) return
    const kept = []
    members.forEach(function (member) {
      const n = parseInt(String(member).trim(), 10)
      if (!isNaN(n) && n >= 1 && n <= count && kept.indexOf(n - 1) === -1) kept.push(n - 1)
    })
    kept.sort(function (a, b) {
      return a - b
    })
    if (kept.length < 2) return
    const same = groups.some(function (g) {
      return g.length === kept.length && g.every(function (n, i) { return n === kept[i] })
    })
    if (!same) groups.push(kept)
  })
  return groups
}

/* The chips this one cannot be sent with: every other member of every group it is in. */
function alternatesOf(groups, idx) {
  const out = []
  groups.forEach(function (group) {
    if (group.indexOf(idx) === -1) return
    group.forEach(function (n) {
      if (n !== idx && out.indexOf(n) === -1) out.push(n)
    })
  })
  return out
}

function parseRec(value, count) {
  if (value == null) return []
  const raw = Array.isArray(value) ? value : String(value).split(/[\s,;]+/)
  const out = []
  raw.forEach(function (item) {
    if (!/^\d+$/.test(String(item).trim())) return
    const idx = parseInt(String(item).trim(), 10) - 1
    if (idx >= 0 && idx < count && out.indexOf(idx) === -1) out.push(idx)
  })
  return out.sort(function (a, b) {
    return a - b
  })
}

/* One accent chain for every accent-dependent surface. A theme that only sets
   --ui-accent must still move the arc, the send button and the authored tags;
   the older tokens stay as fallbacks for shells that do not define it. */
const ACCENT_CHAIN = 'var(--ui-accent, var(--dt-primary, var(--accent, var(--foreground))))'

/* Runtime resolution beats a guessed token chain when a theme writes its accent
   inline on the root. Only root-scoped tokens are probed: no app-owned selector. */
function probeVarChain(chain) {
  if (typeof document === 'undefined' || !document.documentElement) return ''
  try {
    const probe = document.createElement('span')
    probe.style.color = chain
    document.documentElement.appendChild(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value && value !== 'rgba(0, 0, 0, 0)' ? value : ''
  } catch (e) {
    return ''
  }
}

function resolveAccent() {
  const portal = probeVarChain('var(--portal-surface-brand, var(--portal-text-brand, rgba(0, 0, 0, 0)))')
  if (portal) return portal
  return probeVarChain(
    'var(--sidebar-accent, var(--ui-control-active-background, var(--ui-accent, var(--dt-accent, var(--accent, silver)))))'
  )
}

/* The risk pill reads as a caution, not a suggestion: amber, never the accent, so a
   step that could break something cannot be mistaken for a recommended one. */
const RISK_TONE = 'var(--ui-warning, #b45309)'

/* The second line: dimmer than the label, a shade smaller, and hard-clamped at two
   wrapped lines so a chatty subtitle cannot turn a chip into a paragraph. */
const SUB_MARK = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: '2',
  overflow: 'hidden',
  marginTop: '1px',
  fontSize: '0.82em',
  lineHeight: '1.3',
  color: 'var(--ui-text-secondary, var(--muted-foreground, #666))',
  opacity: 0.72,
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
}

const REC_MARK = {
  fontSize: '0.85em',
  fontWeight: 600,
  letterSpacing: '0.03em',
  textTransform: 'uppercase',
  padding: '1px 7px',
  borderRadius: '999px',
  whiteSpace: 'nowrap',
  lineHeight: 1.35,
}

/* Authored tags read as information, not as a second decision. A destructive tag
   is suppressed on a chip the classifier already marked RISKY: one warning is
   enough, and two pills read as a contradiction. */
const WARNING_TONES = new Set(['risk', 'risky', 'danger', 'destructive'])
const TAG_TONES = {
  risk: 'var(--dt-destructive, var(--ui-destructive, #b45309))',
  risky: 'var(--dt-destructive, var(--ui-destructive, #b45309))',
  danger: 'var(--dt-destructive, var(--ui-destructive, #b45309))',
  destructive: 'var(--dt-destructive, var(--ui-destructive, #b45309))',
  slow: 'var(--ui-warning, #b45309)',
  cost: 'var(--ui-warning, #b45309)',
  duration: 'var(--ui-warning, #b45309)',
  best: 'var(--ui-accent, var(--dt-primary, var(--accent, var(--foreground))))',
  recommended: 'var(--ui-accent, var(--dt-primary, var(--accent, var(--foreground))))',
  new: 'var(--dt-accent, var(--accent, var(--foreground)))',
  default: 'var(--ui-accent, var(--dt-primary, var(--accent, var(--foreground))))',
}

function parseTags(value, count) {
  const out = new Array(count).fill(null)
  if (typeof value !== 'string' || !value.trim()) return out
  value.split(';').forEach(function (entry) {
    const parts = entry.trim().split(':')
    if (parts.length < 2) return
    const n = parseInt(parts[0], 10)
    if (!(n >= 1 && n <= count) || out[n - 1]) return
    const tone = parts[1].trim().toLowerCase()
    const text = (parts.slice(2).join(':') || parts[1]).trim().slice(0, 32)
    if (!tone || !text) return
    out[n - 1] = { tone: tone, text: text }
  })
  return out
}

/* An unanswered option from an earlier reply. The pill sends it; the badge says
   how many replies back it was offered and scrolls to that reply; the X drops it
   without sending anything. Three jobs, three separate targets, so nothing sends
   by accident: the badge and the X stop propagation, and the X is a sibling of
   the pill rather than a child. */
function StaleChip(props) {
  const label = props.label
  const back = props.back == null ? 1 : props.back
  const onSend = props.onSend
  const onDismiss = props.onDismiss
  const onJump = props.onJump
  ensureArcStyle()
  const [hover, setHover] = useState(false)
  const primary = ACCENT_CHAIN
  const stroke = hover ? 45 : 0
  const age = back + (back === 1 ? ' response ago' : ' responses ago')
  return jsx(
    'div',
    {
      className: 'fu-stale-row',
      style: { position: 'relative', display: 'flex', minWidth: 0 },
      children: [
        jsx(
          'div',
          {
            key: 'send',
            className: 'fu-chip fu-stale',
            role: 'button',
            tabIndex: 0,
            title: label,
            'aria-label': 'Send carried proposal: ' + label,
            onClick: function () {
              onSend()
            },
            onKeyDown: function (event) {
              const key = event && (event.key || event.code)
              if (key === 'Enter' || key === ' ' || key === 'Space') {
                if (event.preventDefault) event.preventDefault()
                onSend()
              }
            },
            onMouseEnter: function () {
              setHover(true)
            },
            onMouseLeave: function () {
              setHover(false)
            },
            style: {
              cursor: 'pointer',
              flex: '1 1 auto',
              width: '100%',
              minWidth: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              boxSizing: 'border-box',
              border: stroke
                ? '1px dashed color-mix(in srgb, ' + primary + ' ' + stroke + '%, transparent)'
                : '1px dashed color-mix(in srgb, var(--ui-stroke-secondary, var(--border)) 85%, transparent)',
              borderRadius: '12px',
              background: 'transparent',
              color: 'var(--ui-text-secondary, var(--foreground))',
              /* Right padding holds the age badge and the X overlay, so neither
                 takes width from the pill and every pill stays one width. */
              padding: '5px 38px 5px 12px',
              fontSize: '0.9em',
              textAlign: 'left',
              maxWidth: '100%',
              lineHeight: 1.35,
              transition: 'border-color 160ms ease, color 160ms ease',
            },
            children: [
              jsx('span', {
                key: 'label',
                style: { display: 'inline-flex', alignItems: 'baseline', minWidth: 0 },
                children: [
                  /* Same reserved tick slot as a live pill, so a carried row lines
                     up with the fresh chips above it instead of starting further left. */
                  jsx('span', {
                    key: 'tick',
                    'aria-hidden': 'true',
                    style: { visibility: 'hidden' },
                    children: '✓ ',
                  }),
                  jsx('span', { key: 'q', children: label }),
                ],
              }),
              jsx(
                'button',
                {
                  key: 'age',
                  type: 'button',
                  className: 'fu-age',
                  title: 'Offered ' + age + '. Jump to that reply.',
                  'aria-label': 'Offered ' + age + '. Jump to that reply.',
                  onClick: function (event) {
                    if (event && event.stopPropagation) event.stopPropagation()
                    onJump()
                  },
                  onKeyDown: function (event) {
                    if (event && event.stopPropagation) event.stopPropagation()
                  },
                  style: {
                    marginLeft: 'auto',
                    flex: '0 0 auto',
                    cursor: 'pointer',
                    fontSize: '0.68em',
                    fontWeight: 600,
                    letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                    padding: '1px 5px',
                    borderRadius: '999px',
                    border: '1px solid color-mix(in srgb, var(--ui-stroke-secondary, var(--border)) 80%, transparent)',
                    background: 'transparent',
                    color: 'var(--ui-text-secondary, var(--foreground))',
                    whiteSpace: 'nowrap',
                    lineHeight: 1.35,
                    transition: 'color 160ms ease, border-color 160ms ease',
                  },
                  children: age,
                },
                'age'
              ),
              jsx('span', { key: 'arc', className: 'fu-arc', 'aria-hidden': 'true' }),
            ],
          },
          'send'
        ),
        jsx(
          'button',
          {
            key: 'dismiss',
            type: 'button',
            className: 'fu-chip-x',
            title: 'Drop this carried proposal',
            'aria-label': 'Drop carried proposal: ' + label,
            onClick: function () {
              onDismiss()
            },
            style: {
              position: 'absolute',
              right: '9px',
              top: '50%',
              transform: 'translateY(-50%)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '18px',
              height: '18px',
              cursor: 'pointer',
              border: 'none',
              borderRadius: '999px',
              background: 'transparent',
              color: 'var(--ui-text-secondary, var(--foreground))',
              fontSize: '0.85em',
              lineHeight: 1,
              padding: 0,
              transition: 'color 160ms ease, background 160ms ease',
            },
            children: '✕',
          },
          'dismiss'
        ),
      ],
    },
    'stale'
  )
}

/* The tick is always laid out, only hidden when unmarked: reserving it keeps the pill
   width still when a pick adds the glyph. The space between the glyph and the label is a
   gap on the container, not a trailing space in the glyph, so its width is the same in
   every chip and the columns of the subtitle grid stay honest. */
const TICK_GAP = '6px'

/* Circled digits make the 1-9 shortcuts visible on the chips themselves.
   Beyond nine a plain (n) still names the option without a missing glyph. */
const HOTKEY_GLYPHS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨']

function labelParts(q, marked, idx) {
  return [
    jsx('span', {
      key: 'hotkey',
      className: 'fu-hotkey',
      'aria-hidden': 'true',
      style: {
        color: 'var(--ui-text-tertiary, var(--muted-foreground, #666))',
        fontSize: '0.85em',
      },
      children: HOTKEY_GLYPHS[idx] || '(' + (idx + 1) + ')',
    }),
    jsx('span', {
      key: 'tick',
      'aria-hidden': 'true',
      style: { visibility: marked ? 'visible' : 'hidden' },
      children: '✓',
    }),
    jsx('span', { key: 'q', children: q }),
  ]
}

function Chip(props) {
  const q = props.q
  const idx = props.idx
  const sessionKey = props.sessionKey
  const multi = props.multi
  const active = props.active
  const onChoose = props.onChoose
  const onToggle = props.onToggle
  ensureArcStyle()
  const chosen = useGroupState(sessionKey)
  const picked = usePickedState(sessionKey)
  const isChosen = !multi && chosen === idx
  const isPicked = multi && picked.indexOf(idx) !== -1
  const isRunning = isChosen && runningState(sessionKey)
  const [hover, setHover] = useState(false)
  const primary = ACCENT_CHAIN
  const marked = isChosen || isPicked
  const tag = props.tag && !(props.risky && WARNING_TONES.has(props.tag.tone)) ? props.tag : null
  /* A recommended option keeps the accent even when it is not picked, so the
     suggested steps read as one group. accent="0" (from the plugin setting) drops
     that tint and leaves the Recommended tag alone. */
  const accented = props.accent !== false && props.recommended === true
  /* In multi-select nothing is sent on a chip, so an unanswered block keeps
     every chip at full strength; single-select dims the ones you passed over. */
  const dimmed = multi
    ? !active || props.excluded === true
    : chosen != null && !isChosen
  const className =
    'fu-chip' + (marked ? ' fu-chosen' : '') + (isRunning ? ' fu-running' : '') + (accented ? ' fu-recommended' : '')
  /* Three tints, strongest last: hover hints, a recommendation is accented, a
     pick is the loudest. One scale so the three states never fight. */
  const stroke = marked ? 75 : accented ? 70 : hover ? 55 : 0
  const tint = marked ? 14 : accented ? 11 : hover ? 7 : 0
  return jsx(
    'button',
    {
      type: 'button',
      className: className,
      'aria-pressed': multi ? isPicked : undefined,
      'aria-label': 'Option ' + (idx + 1) + ': ' + q,
      onClick: function () {
        if (multi) onToggle(idx)
        else onChoose(idx)
      },
      onMouseEnter: function () {
        setHover(true)
      },
      onMouseLeave: function () {
        setHover(false)
      },
      title: props.subtitle ? q + '\n' + props.subtitle : q,
      style: {
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: props.subtitle ? 'flex-start' : 'center',
        gap: '8px',
        boxSizing: 'border-box',
        border: stroke
          ? '1px solid color-mix(in srgb, ' + primary + ' ' + stroke + '%, transparent)'
          : '1px solid var(--ui-stroke-secondary, var(--border))',
        borderRadius: '12px',
        background: tint ? 'color-mix(in srgb, ' + primary + ' ' + tint + '%, transparent)' : 'transparent',
        color: stroke ? primary : 'var(--ui-text-secondary, var(--foreground))',
        opacity: dimmed ? 0.72 : 1,
        padding: '5px 12px',
        fontSize: '0.9em',
        textAlign: 'left',
        /* No width: the row is a one-column grid sized to its widest chip, so every
           chip stretches to that width instead of each sizing to its own text. */
        maxWidth: '100%',
        lineHeight: 1.35,
        transition: 'border-color 160ms ease, background 160ms ease, color 160ms ease, opacity 160ms ease',
      },
      children: [
        props.subtitle
          ? jsx('span', {
              key: 'label',
              /* Two columns, so the second line starts exactly where the label does: the
                 tick owns the first column and both the label and its clarification sit in
                 the second. Padding or a fixed tick width drifted, because the subtitle is
                 smaller and its em resolves against its own font size. */
              style: {
                display: 'grid',
                gridTemplateColumns: 'max-content minmax(0, 1fr)',
                alignItems: 'baseline',
                columnGap: TICK_GAP,
                minWidth: 0,
                flex: '1 1 auto',
              },
              children: labelParts(q, marked, idx).concat([
                jsx('span', {
                  key: 'sub',
                  className: 'fu-sub',
                  style: Object.assign({}, SUB_MARK, { gridColumn: '2' }),
                  children: props.subtitle,
                }),
              ]),
            })
          : jsx('span', {
              key: 'label',
              style: { display: 'inline-flex', alignItems: 'baseline', columnGap: TICK_GAP },
              children: labelParts(q, marked, idx),
            }),
        tag
          ? jsx('span', {
              key: 'tag',
              className: 'fu-tag',
              style: Object.assign({}, REC_MARK, {
                marginLeft: '6px',
                color: TAG_TONES[tag.tone] || TAG_TONES.default,
                background: 'color-mix(in srgb, ' + (TAG_TONES[tag.tone] || TAG_TONES.default) + ' 12%, transparent)',
                border: '1px solid color-mix(in srgb, currentColor 45%, transparent)',
              }),
              children: tag.text,
            })
          : null,
        props.risky
          ? jsx('span', {
              key: 'risk',
              className: 'fu-risky',
              title: 'This step can damage something, break something that works, or leave a mess to clean up',
              style: Object.assign({}, REC_MARK, {
                marginLeft: '6px',
                color: RISK_TONE,
                background: 'color-mix(in srgb, ' + RISK_TONE + ' 12%, transparent)',
                border: '1px solid color-mix(in srgb, ' + RISK_TONE + ' 35%, transparent)',
              }),
              children: 'Risky',
            })
          : null,
        props.recommended
          ? jsx('span', {
              key: 'rec',
              style: Object.assign({}, REC_MARK, {
                marginLeft: 'auto',
              }, accented
                ? {
                    /* Darkened against the foreground so the small uppercase text
                       clears 4.5:1 on its own 10% fill (the raw accent measured
                       4.35:1). */
                    color: 'color-mix(in srgb, ' + primary + ' 76%, var(--foreground, #111) 24%)',
                    background: 'color-mix(in srgb, ' + primary + ' 10%, transparent)',
                  }
                : {
                    /* accent="0" means no accent anywhere on a recommendation. The tag
                       goes neutral too, otherwise turning the setting off would be
                       invisible on a pre-picked chip, where the pick tint dominates. */
                    color: 'var(--ui-text-secondary, var(--foreground))',
                    background: 'color-mix(in srgb, var(--ui-stroke-secondary, var(--border)) 55%, transparent)',
                  }),
              children: 'Recommended',
            })
          : null,
        jsx('span', { key: 'arc', className: 'fu-arc', 'aria-hidden': 'true' }),
      ],
    },
    'chip' + idx
  )
}

/* The only submit path in multi-select. It carries the arc while the agent
   answers, so the block still shows which turn is in flight. */
function Send(props) {
  const sessionKey = props.sessionKey
  const count = props.count
  const sent = props.sent
  const onSend = props.onSend
  /* A caller-supplied word and tooltip: the single-select block closes with
     Confirm, every other block with Send. */
  const verb = props.label || ''
  const hint = props.title || ''
  ensureArcStyle()
  const isRunning = sent && runningState(sessionKey)
  const [hover, setHover] = useState(false)
  const primary = ACCENT_CHAIN
  const disabled = count === 0 || sent
  const live = hover && !disabled
  return jsx(
    'button',
    {
      type: 'button',
      className: 'fu-chip fu-send' + (isRunning ? ' fu-running' : ''),
      disabled: disabled,
      onClick: function () {
        if (!disabled) onSend()
      },
      onMouseEnter: function () {
        setHover(true)
      },
      onMouseLeave: function () {
        setHover(false)
      },
      title: sent ? 'Sent' : count === 0 ? 'Pick one or more' : hint || 'Send the picked steps as one message',
      style: {
        cursor: disabled ? 'default' : 'pointer',
        /* Its own width: the row's common width belongs to the pills. */
        justifySelf: 'start',
        border: '1px solid color-mix(in srgb, ' + primary + ' ' + (disabled ? '28%' : '55%') + ', transparent)',
        borderRadius: '12px',
        background: disabled
          ? 'transparent'
          : live
            ? 'color-mix(in srgb, ' + primary + ' 16%, transparent)'
            : 'color-mix(in srgb, ' + primary + ' 9%, transparent)',
        color: disabled ? 'var(--ui-text-secondary, var(--foreground))' : primary,
        opacity: disabled ? 0.55 : 1,
        padding: '5px 14px',
        marginTop: '2px',
        fontSize: '0.9em',
        fontWeight: 500,
        lineHeight: 1.35,
        transition: 'border-color 160ms ease, background 160ms ease, color 160ms ease, opacity 160ms ease',
      },
      children: [
        sent ? '✓ Sent' : verb || (count === 0 ? 'Send' : 'Send ' + count),
        jsx('span', { key: 'arc', className: 'fu-arc', 'aria-hidden': 'true' }),
      ],
    },
    'send'
  )
}

/* The second finalisation button. Send admits a turn; Steer insists the picked
   steps go into the turn already running, so a busy chat is never quietly turned
   into a queued follow-up. It is opt-in per click and needs no directive flag. */
function SteerButton(props) {
  /* Steer is for a turn already running. On an idle chat it used to read as a
     second Send, so the button appears only when this session is busy. The
     focused chat uses its own atom; a background tile reads busyBySession. */
  const state = host && host.state
  const busyBySession = useValue(state && state.busyBySession)
  const focusedBusy = useValue(state && state.busy)
  const focusedId = useValue(state && state.focusedStoredSessionId)
  const sessionId = props.sessionId || ''
  const busy = focusedId === sessionId
    ? Boolean(focusedBusy)
    : Boolean(busyBySession && busyBySession[sessionId])
  if (!busy) return null
  const count = props.count
  const sent = props.sent
  const onSteer = props.onSteer
  const disabled = count === 0 || sent
  const primary = ACCENT_CHAIN
  return jsx(
    'button',
    {
      type: 'button',
      className: 'fu-chip fu-send fu-steer',
      disabled: disabled,
      onClick: function () {
        if (!disabled) onSteer()
      },
      title: sent ? 'Sent' : count === 0 ? 'Pick one or more' : 'Send the picked steps into the running turn instead of queueing them',
      style: {
        cursor: disabled ? 'default' : 'pointer',
        justifySelf: 'start',
        border: '1px solid color-mix(in srgb, ' + primary + ' ' + (disabled ? '24%' : '42%') + ', transparent)',
        borderRadius: '12px',
        background: 'transparent',
        color: disabled ? 'var(--ui-text-secondary, var(--foreground))' : primary,
        opacity: disabled ? 0.5 : 0.9,
        padding: '5px 10px',
        marginTop: '2px',
        fontSize: '0.78em',
        fontWeight: 500,
        lineHeight: 1.35,
        transition: 'border-color 160ms ease, background 160ms ease, color 160ms ease, opacity 160ms ease',
      },
      children: 'Steer',
    },
    'steer'
  )
}

/* The second chip in a Proceed block. It asks for different options instead of
   committing to this one, so it is deliberately smaller and quieter than Proceed,
   the way Steer is smaller than Send. */
function QuietButton(props) {
  const sent = props.sent
  const onClick = props.onClick
  const disabled = Boolean(sent)
  const primary = ACCENT_CHAIN
  return jsx(
    'button',
    {
      type: 'button',
      className: 'fu-chip fu-quiet',
      disabled: disabled,
      onClick: function () {
        if (!disabled) onClick()
      },
      title: props.title || 'Ask for alternatives',
      'aria-label': props.label,
      style: {
        cursor: disabled ? 'default' : 'pointer',
        justifySelf: 'start',
        border: '1px solid color-mix(in srgb, ' + primary + ' 30%, transparent)',
        borderRadius: '12px',
        background: 'transparent',
        color: disabled ? 'var(--ui-text-secondary, var(--foreground))' : primary,
        opacity: disabled ? 0.5 : 0.82,
        padding: '4px 9px',
        marginTop: '2px',
        fontSize: '0.72em',
        fontWeight: 500,
        lineHeight: 1.35,
        transition: 'border-color 160ms ease, color 160ms ease, opacity 160ms ease',
      },
      children: props.label,
    },
    'quiet'
  )
}

/* Re-render hook: subscribes the component to its session's chip state. */
function useGroupState(key) {
  const [, force] = useState(0)
  useEffect(
    function () {
      return subscribe(key, function () {
        force(function (n) {
          return n + 1
        })
      })
    },
    [key]
  )
  return snapshot(key)
}

function usePickedState(key) {
  useGroupState(key)
  return pickedOf(key)
}

function runningState(key) {
  return running(key)
}

/* A reply field per question, using the app's own controls: the SDKCheckbox and
   Input carry the app's focus, theme and keyboard behaviour. The send button sits
   in the input column (`gridColumn: '2'`), not out at the window edge. */
function AnswerRows(props) {
  const qs = props.qs
  const picked = props.picked
  const texts = props.texts
  const sent = props.sent
  const children = []
  qs.forEach(function (q, i) {
    children.push(
      jsx(
        Checkbox,
        {
          key: 'box' + i,
          checked: picked.indexOf(i) !== -1,
          disabled: sent,
          onCheckedChange: function () { props.onToggle(i) },
          'aria-label': 'Answer ' + (i + 1) + ': ' + q,
        },
        'box' + i
      )
    )
    children.push(
      jsx(
        Input,
        {
          key: 'field' + i,
          value: texts[i] || '',
          disabled: sent,
          placeholder: q,
          onChange: function (event) {
            props.onChange(i, event && event.target ? event.target.value : '')
          },
          'aria-label': q,
        },
        'field' + i
      )
    )
  })
  children.push(
    jsx(
      'div',
      {
        key: 'send',
        style: { gridColumn: '2', display: 'flex', alignItems: 'center', gap: '8px' },
        children: [
          jsx(Send, {
            sessionKey: props.sessionKey,
            count: picked.length,
            sent: sent,
            onSend: props.onSend,
          }),
          jsx(SteerButton, {
            sessionId: props.sessionId,
            count: picked.length,
            sent: sent,
            onSteer: props.onSteer,
          }),
        ],
      },
      'send'
    )
  )
  return jsx(
    'div',
    {
      className: 'fu-answers',
      style: {
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        gap: '8px',
        maxWidth: '520px',
        margin: '6px 0 2px 0',
      },
      children: children,
    },
    'answers'
  )
}

/* One free-text row for a remark the chips do not cover. It uses the same
   delivery path as a chip, so the busy, queue and Steer rules cannot drift. */
function OtherRow(props) {
  const value = props.value || ''
  return jsx(Input, {
    type: 'text',
    value: value,
    placeholder: props.label || 'Type your own…',
    spellCheck: false,
    disabled: props.sent,
    'aria-label': 'Another next step',
    onChange: function (event) {
      props.onChange(event && event.target ? event.target.value : '')
    },
    onKeyDown: function (event) {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        const text = value.trim()
        if (text) props.onSend(text)
      }
    },
  })
}

/* Shared submission path for both directives. An idle chat starts a turn; a busy
   chat is admitted to the gateway FIFO, and the explicit Steer path asks the
   running turn first. Kept at module scope so the interview cannot drift from
   the chip rules. */
function deliverTurn(sessionId, steerOn, text, done, forceSteer) {

    var submit = host && host.composer && host.composer.submit
    function ordinary() {
      var ok = typeof submit === 'function' ? submit(sessionId != null ? sessionId : null, text) : false
      if (ok) done()
      else if (host && host.notify) host.notify({ kind: 'warning', message: 'Open that chat to continue' })
    }
    function warnSteer() {
      if (host && host.notify) {
        host.notify({ kind: 'warning', message: 'That turn would not take a steer; use Send to queue it' })
      }
    }
    var request = host && host.request
    var sid = sessionId != null && sessionId !== '' ? sessionId : null
    if (sid === null) {
      ordinary()
      return
    }
    var busy = false
    try {
      var busyAtom = host && host.state && host.state.busyBySession
      busy = Boolean(busyAtom && typeof busyAtom.get === 'function' && busyAtom.get()[sid])
    } catch (e) {
      busy = false
    }
    if (!busy) {
      ordinary()
      return
    }
    /* The Steer button is explicit: it never degrades into a queue admission.
       A refused steer leaves the block unsent so the click can be retried. */
    if (forceSteer) {
      if (typeof request !== 'function') {
        warnSteer()
        return
      }
      try {
        Promise.resolve(request('session.steer', { session_id: sid, text: text }))
          .then(function (res) {
            if (res && res.status === 'queued' && res.delivered !== false) done()
            else warnSteer()
          })
          .catch(function () {
            warnSteer()
          })
      } catch (e) {
        warnSteer()
      }
      return
    }
    var settled = false
    function finish(ok) {
      if (settled) return
      settled = true
      if (ok) done()
      else ordinary()
    }
    function queue() {
      if (typeof request !== 'function') {
        finish(false)
        return
      }
      var id = 'next-steps-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 8)
      try {
        Promise.resolve(request('prompt.submit', { session_id: sid, text: text, submission_id: id }))
          .then(function (res) {
            var failed = res && (res.ok === false || res.status === 'error' || res.status === 'rejected')
            finish(!failed)
          })
          .catch(function () {
            finish(false)
          })
      } catch (e) {
        finish(false)
      }
    }
    if (!steerOn) {
      queue()
      return
    }
    try {
      Promise.resolve(request('session.steer', { session_id: sid, text: text }))
        .then(function (res) {
          if (res && res.status === 'queued' && res.delivered !== false) finish(true)
          else queue()
        })
        .catch(function () {
          queue()
        })
    } catch (e) {
      queue()
    }
  }

function Chips(props) {
  const attrs = (props && props.attrs) || {}
  const sessionId = props && props.sessionId
  /* Unique per directive block: session + the raw directive source text. Each
     nextsteps block starts blank; a chosen state never leaks into the next one. */
  const source = (props && props.source) || ''
  const groupKey = (sessionId || 'current') + '::' + source
  /* Any count: q1..qN in numeric order, no hard limit. */
  const qs = Object.keys(attrs)
    .filter(function (k) {
      return /^q\d+$/.test(k)
    })
    .sort(function (a, b) {
      return parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10)
    })
    .map(function (k) {
      return attrs[k]
    })
    .filter(function (q) {
      return typeof q === 'string' && q.length > 0
    })
  /* answer="1" (also the upstream spelling kind="answer") draws a reply field
     per option. It replaces pickable chips: a form and a chip row sharing one
     footer would send two different shapes of turn from the same block. */
  const answerOn = isOn(attrs.answer) || attrs.kind === 'answer'
  const proceedOn = isOn(attrs.proceed)
  /* Two or more chips are pickable unless the directive says otherwise. A block
     that defaulted to one-click-sends made picking two next steps send two turns
     and queue them; multi="0" is the opt-out for genuinely exclusive options. */
  const multi = !answerOn && isMulti(attrs.multi) !== false && qs.length > 1
  /* carry="1", stamped by the agent half when Carry Over Old Proposals is on:
     the next reply buries the earlier chips, so this block also draws every
     proposal still unanswered from the replies above it. */
  /* The session this block belongs to, and never a shared one. `sid` is stamped
     into the directive by the agent half, which knows the chat id for certain;
     the render prop is the fallback. Without either, carrying is switched off for
     this block: a missing key used to mean one bucket called 'current', and every
     chat wrote its proposals into it, so a chip offered in one chat showed up in
     another. No queue is better than someone else's queue. */
  const carrySession =
    (typeof attrs.sid === 'string' && attrs.sid ? attrs.sid : '') ||
    (typeof sessionId === 'string' && sessionId ? sessionId : '')
  const carryOn = isOn(attrs.carry) && carrySession !== '' && !answerOn
  /* steer="1": the setting asks for a chip's text to reach the live turn instead
     of queueing behind it. */
  const steerOn = isOn(attrs.steer)
  /* This reply's number in the session, so a carried chip can say how many
     replies ago it was offered and scroll back to the one that offered it. */
  const ourN = carryOn ? carrySequence(carrySession, groupKey) : 0
  const [, bumpCarry] = useState(0)
  const showOlder = olderShown.has(groupKey)
  useEffect(
    function () {
      if (!carryOn) return undefined
      return subscribeCarry(carrySession, function () {
        bumpCarry(function (n) {
          return n + 1
        })
      })
    },
    [carryOn, carrySession]
  )
  const rec = parseRec(attrs.rec, qs.length)
  /* Alternate groups: picking one member clears the others, so a decision with
     two routes in it can never be sent as both. */
  const alt = parseAlt(attrs.alt, qs.length)
  /* d1="…", d3="…": a dim second line under a label whose verb hides what it touches.
     Absent for the options that need no explanation, which is most of them. */
function parseSubtitles(attrs, count) {
  const out = new Array(count)
  for (let i = 0; i < count; i += 1) {
    const raw = attrs['d' + (i + 1)]
    out[i] = typeof raw === 'string' ? normalizeSubtitle(raw) : ''
  }
  return out
}

/* One line of plain text: newlines and runs of spaces collapse, so a model that wraps
   its own prose cannot give the chip an accidental third line. */
function normalizeSubtitle(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  return flat.length > 160 ? flat.slice(0, 160).replace(/\s+\S*$/, '') + '…' : flat
}
  const risky = parseRec(attrs.risky, qs.length)
  const subs = parseSubtitles(attrs, qs.length)
  const tags = parseTags(attr(attrs, 'tags'), qs.length)
  const heading = attr(attrs, 'title')
  const otherOn = isOn(attr(attrs, 'other')) && !answerOn && !proceedOn && qs.length > 0
  const otherLabel = attr(attrs, 'otherlabel', 'otherLabel') || 'Type your own…'

  const qsKey = qs.join('\n')
  /* Register what this reply proposes, once, so later replies can carry it. */
  useEffect(
    function () {
      if (carryOn && qs.length > 0) registerProposals(carrySession, groupKey, qs, ourN, rec)
    },
    [carryOn, carrySession, groupKey, qsKey, ourN]
  )

  const accent = accentOn(attrs.accent)
  /* Recommended options start picked, exactly once. A stored entry or any later
     tick counts as touched, so a user who unticks them is never overruled by the
     defaults coming back on the next render. */
  const g = group(groupKey)
  if (multi && rec.length && !g.touched && !g.sent) {
    g.picked = rec.slice()
    g.touched = true
    persistChoice(groupKey, g)
  }

  const picked = usePickedState(groupKey)
  /* The single-select mark, read from the store the chips render from, so the
     Confirm button and the ticked chip can never disagree. */
  const chosen = multi ? null : snapshot(groupKey)
  const staleAll = carryOn ? staleFor(carrySession, groupKey) : []
  const stale = showOlder ? staleAll : staleAll.slice(0, CARRY_VISIBLE)
  const staleHidden = staleAll.length - stale.length
  /* A reply that proposes nothing still has a block when carry is on, because
     that is the only slot the stale chips can draw in. Nothing at all means no
     chips and nothing to carry, and then no block is drawn. */
  if (qs.length === 0 && stale.length === 0) return null
  const sent = sentOf(groupKey)
  const texts = answerOn ? answersOf(groupKey) : []
  const active = multi ? !sent : snapshot(groupKey) == null

  /* Send the text the way the moment calls for.

     On an idle chat, submit starts a turn. While the chat is working, submit is
     NOT the queue: it follows the composer's busy route, which steers or
     interrupts the running turn, and a chip that silently changes the answer in
     progress, or lands as a request with no turn behind it, is worse than a late
     one. So a busy chat gets a real admission into the durable gateway FIFO
     (`prompt.submit`, which always admits with mode `queue`): the click becomes
     the next turn and runs when the current one ends.

     With steer="1" the live turn is asked first (`session.steer`, the same call
     the composer's steer makes). Its wire contract reads `rejected` as "not
     corrected, queue it as the next prompt", and every other refusal or error
     means the same thing, so the queue admission is the floor: a click is never
     left as text that triggers nothing. */
  function deliver(text, done, forceSteer) {
    return deliverTurn(sessionId, steerOn, text, done, forceSteer)
  }

  /* A single-select chip only marks itself. Nothing leaves the chat until the
     Confirm button under the list is pressed, so a glance cannot become a turn. */
  function choose(idx) {
    const g = group(groupKey)
    if (g.sent) return
    g.chosen = idx
    persistChoice(groupKey, g)
    emit(groupKey)
  }

  function sendChosen() {
    const idx = snapshot(groupKey)
    if (idx == null || !qs[idx]) return
    deliver(qs[idx], function () {
      const g = group(groupKey)
      g.chosen = idx
      /* Sent, not merely marked: the button goes and the chips lock. */
      g.sent = true
      g.running = true
      setActive(groupKey)
      persistChoice(groupKey, g)
      /* Answered: this block's options stop being carried proposals. */
      retireBlock(carrySession, groupKey)
      emit(groupKey)
      groups.forEach(function (_, k) {
        if (k !== groupKey) emit(k)
      })
    })
  }

  /* One turn carries either the picked chips or the typed answers, in q order.
     Both shapes share the delivery path, so the busy/steer rules cannot drift. */
  function sendTurn(text, forceSteer, after) {
    if (!text) return
    deliver(text, function () {
      const g = group(groupKey)
      g.sent = true
      g.running = true
      setActive(groupKey)
      persistChoice(groupKey, g)
      retireBlock(carrySession, groupKey)
      emit(groupKey)
      groups.forEach(function (_, k) {
        if (k !== groupKey) emit(k)
      })
      if (typeof after === 'function') after()
    }, forceSteer)
  }

  function sendPicked(forceSteer) {
    sendTurn(
      qs
        .filter(function (q, i) {
          return picked.indexOf(i) !== -1
        })
        .join('\n')
    , forceSteer)
  }

  function sendAnswers(forceSteer) {
    sendTurn(composeAnswers(qs, picked, texts), forceSteer)
  }

  function pick(idx) {
    const g = group(groupKey)
    if (g.sent || g.picked.indexOf(idx) !== -1) return
    const conflict = alternatesOf(alt, idx)
    g.picked = g.picked
      .filter(function (n) { return conflict.indexOf(n) === -1 })
      .concat([idx])
      .sort(function (a, b) { return a - b })
    persistChoice(groupKey, g)
    emit(groupKey)
  }

  function setAnswer(idx, value) {
    const g = group(groupKey)
    if (g.sent) return
    g.texts[idx] = normalizeAnswer(value)
    persistChoice(groupKey, g)
    /* Typing is already an answer to that point, so select its row; otherwise the
       user has to tick a box they just filled in. */
    if (g.texts[idx]) pick(idx)
    emit(groupKey)
  }

  function toggle(idx) {
    const g = group(groupKey)
    if (g.sent) return
    if (g.picked.indexOf(idx) === -1) {
      /* Picking is exclusive inside a group: one route, one time, one way out. */
      const conflict = alternatesOf(alt, idx)
      const kept = g.picked.filter(function (n) {
        return conflict.indexOf(n) === -1
      })
      g.picked = kept.concat([idx]).sort(function (a, b) { return a - b })
    } else {
      g.picked = g.picked.filter(function (n) { return n !== idx })
    }
    persistChoice(groupKey, g)
    emit(groupKey)
  }

  /* A stale chip sends exactly itself: it belongs to an earlier reply, so it is
     never part of this block's multi-select count. */
  function sendStale(id, label) {
    deliver(label, function () {
      retireEntry(carrySession, id)
      setActive(groupKey)
    })
  }

  function dismissStale(id) {
    retireEntry(carrySession, id)
  }

  let rows
  if (proceedOn) {
    /* No choice to mark: one confirmation and one escape hatch, both in the same
       footer row. Each sends its own plain sentence, so the model hears the user
       agree or ask for alternatives without having to reconstruct a chip label. */
    rows = [
      jsx(
        'div',
        {
          key: 'proceed',
          className: 'fu-footer',
          style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: '0' },
          children: [
            jsx(Send, {
              sessionKey: groupKey,
              count: 1,
              sent: sent,
              label: 'Proceed',
              title: 'Continue with the action this reply left unfinished',
              onSend: function () { sendTurn('Yes, proceed.') },
            }),
            jsx(QuietButton, {
              key: 'alternative',
              label: 'Request Alternative',
              title: 'Ask for different options instead of proceeding',
              sent: sent,
              onClick: function () { sendTurn('Propose alternatives to your recommendation instead.') },
            }),
          ],
        },
        'proceed'
      ),
    ]
  } else if (answerOn) {
    rows = [
      jsx(AnswerRows, {
        qs: qs,
        picked: picked,
        texts: texts,
        sent: sent,
        sessionId: carrySession,
        sessionKey: groupKey,
        onToggle: toggle,
        onChange: setAnswer,
        onSend: sendAnswers,
        onSteer: function () { sendAnswers(true) },
      }),
    ]
  } else {
    rows = qs.map(function (q, i) {
    return jsx(Chip, {
      key: String(i) + ':' + q,
      q: q,
      idx: i,
      multi: multi,
      active: active,
      recommended: rec.indexOf(i) !== -1,
      risky: risky.indexOf(i) !== -1,
      tag: tags[i] || null,
      subtitle: subs[i] || '',
      /* Greyed because a chip it is opposed to is already picked. */
      excluded: multi && alternatesOf(alt, i).some(function (n) {
        return picked.indexOf(n) !== -1
      }),
      accent: accent,
      sessionKey: groupKey,
      onChoose: choose,
      onToggle: toggle,
    })
    })
  }

  if (otherOn && !sent) {
    rows.push(
      jsx(OtherRow, {
        key: 'other',
        label: otherLabel,
        value: g.other || '',
        sent: sent,
        onChange: function (text) {
          const state = group(groupKey)
          state.other = normalizeAnswer(text)
          persistChoice(groupKey, state)
          emit(groupKey)
        },
        onSend: function (text) {
          /* Clear the draft only after delivery succeeds. A refused steer or a
             busy chat that cannot queue must leave the text for a retry. */
          sendTurn(text, undefined, function () {
            const state = group(groupKey)
            state.other = ''
            persistChoice(groupKey, state)
          })
        },
      })
    )
  }

  /* Older replies first, in the order they were offered: the newest reply shows
     its own proposals, then everything still unanswered above it. Each carried
     chip knows how many replies back it came from, and which block to scroll to. */
  stale.forEach(function (entry) {
    const back = Math.max(1, ourN - (typeof entry.n === 'number' ? entry.n : ourN - 1))
    rows.push(
      jsx(StaleChip, {
        key: 'stale:' + entry.id,
        label: entry.label,
        back: back,
        originId: blockDomId(carrySession, entry.n),
        onSend: function () {
          sendStale(entry.id, entry.label)
        },
        onDismiss: function () {
          dismissStale(entry.id)
        },
        onJump: function () {
          if (!scrollToBlock(blockDomId(carrySession, entry.n)) && host && host.notify) {
            host.notify({ kind: 'warning', message: 'That reply is not on screen any more' })
          }
        },
      })
    )
  })

  if (staleHidden > 0) {
    rows.push(
      jsx('button', {
        key: 'older',
        type: 'button',
        className: 'fu-older',
        title: 'Show or hide the older unanswered proposals',
        'aria-label': showOlder
          ? 'Hide older proposals'
          : 'Show ' + staleHidden + ' older proposals',
        style: {
          justifySelf: 'start',
          background: 'transparent',
          border: 'none',
          padding: '2px 0',
          font: 'inherit',
          fontSize: '11px',
          lineHeight: '1.5',
          color: 'var(--ui-text-secondary, var(--muted-foreground, #666))',
          cursor: 'pointer',
          textDecoration: 'underline dotted',
        },
        onClick: function () { toggleOlder(groupKey); emit(groupKey) },
        children: showOlder ? 'Hide older proposals ↑' : '+' + staleHidden + ' older proposals',
      })
    )
  }

  /* Send and Steer close the block, after every row they would send: a carried
     chip sits between this reply's own options and the button that answers them,
     so the action never appears above entries it does not send.

     When something is carried, the same row also ends with the cleanup: it sits at
     the far right, past the send button, because it clears what earlier replies
     left behind rather than anything this block would send. */
  const footer = []
  if (multi) {
    footer.push(
      jsx(Send, {
        key: 'send',
        sessionKey: groupKey,
        count: picked.length,
        sent: sent,
        onSend: sendPicked,
      })
    )
    footer.push(
      jsx(SteerButton, {
        key: 'steer',
        sessionId: carrySession,
        sessionKey: groupKey,
        count: picked.length,
        sent: sent,
        onSteer: function () { sendPicked(true) },
      })
    )
  }
  /* Single select closes with one button, and only once a chip is marked: the
     click states the choice, the button commits it. Same component as Send, so
     both blocks look alike at the foot of a reply. */
  if (!multi && chosen != null && !sent) {
    footer.push(
      jsx(Send, {
        key: 'confirm',
        sessionKey: groupKey,
        count: 1,
        sent: sent,
        label: 'Confirm',
        title: 'Send the chosen step as the next message',
        onSend: sendChosen,
      })
    )
  }
  if (stale.length > 0) {
    footer.push(
      jsx('button', {
        key: 'clean',
        type: 'button',
        className: 'fu-clean',
        /* A quiet action, not a chip: it clears rows rather than proposing one. */
        style: {
          marginLeft: 'auto',
          flexShrink: 0,
          background: 'transparent',
          border: 'none',
          padding: '2px 2px 2px 8px',
          font: 'inherit',
          fontSize: '11px',
          lineHeight: '1.5',
          color: 'var(--ui-text-secondary, var(--muted-foreground, #666))',
          cursor: 'pointer',
          textDecoration: 'underline dotted',
        },
        title: 'Remove the proposals carried in from earlier replies',
        'aria-label': 'Clean old next-steps',
        onClick: function () {
          if (clearCarried(carrySession, groupKey)) emit(groupKey)
        },
        /* The arrow points at the chips it clears: they are the rows above this one. */
        children: 'Clean Old Proposals ↓',
      })
    )
  }
  if (footer.length > 0) {
    rows.push(
      jsx('div', {
        key: 'footer',
        className: 'fu-footer',
        style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: '0' },
        children: footer,
      })
    )
  }

  const resolved = resolveAccent()
  const accentVars = resolved
    ? {
        '--arc-c1': resolved,
        '--arc-c0': 'color-mix(in srgb, ' + resolved + ' 0%, transparent)',
        '--arc-c2': 'color-mix(in srgb, ' + resolved + ' 45%, transparent)',
      }
    : {}
  return jsx('div', {
    /* A carried chip scrolls back here, so the block has to be findable. */
    id: carryOn ? blockDomId(carrySession, ourN) : undefined,
    onKeyDown: function (event) {
      if (!multi || sent || !event) return
      const target = event.target
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const key = event.key
      if (/^[1-9]$/.test(key)) {
        const index = Number(key) - 1
        if (index >= qs.length) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        toggle(index)
        return
      }
      if (key === 'Enter' && picked.length > 0) {
        if (typeof event.preventDefault === 'function') event.preventDefault()
        sendPicked()
      }
    },
    style: Object.assign({
      /* One implicit column sized to the widest chip: every chip stretches to it,
         so all pills share a width and the narrowest option is not a stub. The
         single column also means a very long option is capped by the row, and its
         text wraps inside the pill rather than pushing the row wide. */
      display: 'grid',
      gridTemplateColumns: 'minmax(0, max-content)',
      gap: '6px',
      margin: '6px 0 2px 0',
    }, accentVars),
    /* A heading names the group without a prose line the agent would echo. It
       sits above every row, including a carried one, and costs no height when
       no title was authored. */
    children: heading
      ? [jsx('div', {
          key: 'heading',
          style: {
            fontSize: '0.78em',
            fontWeight: 600,
            color: 'var(--ui-text-tertiary, var(--muted-foreground, #666))',
          },
          children: heading,
        })].concat(rows)
      : rows,
  })
}

// Grilling interview renderer. Added to desktop/plugin.js by the build script.
/* A grilling interview is a second directive beside ::nextsteps. The agent emits
   ::grill{q1="..." k1="c" o1="A|B" y1="1" r1="2" ...} and this block draws a rail
   of up to ten segments. Each segment is one question; Back, Next and Skip walk
   them, Next rotating to the next unanswered question with wrap, and one final
   message carries every question with its answer or skipped marker.

   State is append-only and persisted in ctx.storage under `grills`, keyed by the
   chat fingerprint and the directive source. A reload re-registers the block, so
   answers have to come back from storage rather than being rebuilt from the
   directive. Colours are deliberately dim: every state is a low-percentage
   colour-mix, never a bright accent. */

const GRILL_STORAGE = 'grills'
const GRILL_LIMIT = 10
const grillStates = new Map()
const grillListeners = new Map()

function grillListenersFor(key) {
  let set = grillListeners.get(key)
  if (!set) {
    set = new Set()
    grillListeners.set(key, set)
  }
  return set
}

function subscribeGrill(key, fn) {
  grillListenersFor(key).add(fn)
  return function () {
    grillListenersFor(key).delete(fn)
  }
}

function emitGrill(key) {
  grillListenersFor(key).forEach(function (fn) { fn() })
}

function emptyGrillState() {
  return { v: 1, current: 0, answers: {}, visited: [0], sent: false }
}

/* Stored state is untrusted: a stale version, a wrong type or an out-of-range
   index must fall back to a clean interview rather than throw during render. */
function migrateGrill(raw) {
  const state = emptyGrillState()
  if (!raw || typeof raw !== 'object') return state
  if (typeof raw.current === 'number' && raw.current >= -1 && raw.current < GRILL_LIMIT) {
    state.current = raw.current
  }
  if (raw.answers && typeof raw.answers === 'object') {
    Object.keys(raw.answers).forEach(function (key) {
      if (!/^\d+$/.test(key)) return
      const n = parseInt(key, 10)
      if (n < 0 || n >= GRILL_LIMIT) return
      const entry = raw.answers[key]
      if (!entry || typeof entry !== 'object') return
      state.answers[key] = {
        kind: entry.kind === 'c' ? 'c' : 'o',
        value: normalizeAnswer(entry.value),
        skipped: entry.skipped === true,
      }
    })
  }
  if (Array.isArray(raw.visited)) {
    state.visited = raw.visited.filter(function (n) {
      return typeof n === 'number' && n >= 0 && n < GRILL_LIMIT
    }).slice(0, GRILL_LIMIT)
  }
  state.sent = raw.sent === true
  return state
}

function grillState(key) {
  if (grillStates.has(key)) return grillStates.get(key)
  let state = emptyGrillState()
  if (storage) {
    try {
      const all = storage.get(GRILL_STORAGE, null)
      state = migrateGrill(all && typeof all === 'object' ? all[key] : null)
    } catch (e) {
      state = emptyGrillState()
    }
  }
  grillStates.set(key, state)
  return state
}

function persistGrill(key, state) {
  grillStates.set(key, state)
  if (storage) {
    try {
      const all = storage.get(GRILL_STORAGE, {}) || {}
      all[key] = state
      storage.set(GRILL_STORAGE, all)
    } catch (e) {
      /* persistence is best-effort */
    }
  }
  emitGrill(key)
}

function useGrillState(key) {
  const [, force] = useState(0)
  useEffect(
    function () {
      return subscribeGrill(key, function () {
        force(function (n) { return n + 1 })
      })
    },
    [key]
  )
  return grillState(key)
}

function parseGrillQuestions(attrs, count) {
  const out = []
  for (let i = 1; i <= count; i += 1) {
    const text = attrs['q' + i]
    if (typeof text !== 'string' || !text) continue
    const kind = /^c$/i.test(String(attrs['k' + i] || '')) ? 'c' : 'o'
    const choices = kind === 'c'
      ? String(attrs['o' + i] || '').split('|').filter(function (c) { return c }).slice(0, 8)
      : []
    const slots = kind === 'c' ? choices.length : 1
    out.push({
      text: text,
      kind: kind,
      choices: choices,
      recommended: parseRec(attrs['y' + i], slots),
      risky: parseRec(attrs['r' + i], slots),
    })
  }
  return out
}

function grillAnswer(answers, idx) {
  const entry = answers[String(idx)]
  return entry && typeof entry === 'object' ? entry : null
}

/* Next unanswered, wrapping past the end. Returns -1 when every question is
   answered or skipped, which is the only path into the final message. */
function nextUnanswered(count, from, answers) {
  if (count <= 0) return -1
  for (let step = 1; step <= count; step += 1) {
    const idx = (from + step) % count
    if (!grillAnswer(answers, idx)) return idx
  }
  return -1
}

function grillSegmentState(current, idx, answers) {
  const answer = grillAnswer(answers, idx)
  if (current === idx) return answer ? 'revisited' : 'current'
  if (answer && answer.skipped) return 'skipped'
  if (answer) return 'answered'
  return 'unseen'
}

/* One dim scale for all five states. Every tint is mixed into an OPAQUE card
   base, so the connector line behind the circles never shows through a segment.
   Answered stays at 22% of the success tone: no bright green. State is carried
   by fill, stroke and decoration, never by a state-specific number colour. */
const GRILL_BASE = 'var(--theme-neutral-card, #161618)'
const GRILL_BRIGHT_INK = 'var(--ui-text-primary, #e6e9ef)'
const GRILL_DIM_INK = 'color-mix(in srgb, var(--ui-text-secondary, #94a3b8) 45%, ' + GRILL_BASE + ')'
const GRILL_TONES = {
  unseen: { fill: 14, stroke: 26, tint: 'var(--ui-text-secondary, #6d788c)', label: 'Unseen' },
  answered: { fill: 22, stroke: 38, tint: 'var(--ui-success, #5b9b78)', label: 'Answered' },
  skipped: { fill: 8, stroke: 18, tint: 'var(--ui-text-secondary, #9aa4b5)', label: 'Skipped' },
  current: { fill: 24, stroke: 42, tint: 'var(--ui-warning, #c58a3a)', label: 'Current' },
  revisited: { fill: 38, stroke: 58, tint: 'var(--ui-warning, #c58a3a)', label: 'Revisited' },
}

/* Unseen numbers are dim; every seen state shares one normal bright value. */
function grillNumberColor(state) {
  return state === 'unseen' ? GRILL_DIM_INK : GRILL_BRIGHT_INK
}

/* A 26px opaque circle. The opaque base plus the 1px ring masks the track. */
function grillSegmentStyle(state) {
  const tone = GRILL_TONES[state] || GRILL_TONES.unseen
  return {
    display: 'grid',
    placeItems: 'center',
    width: '26px',
    height: '26px',
    flex: '0 0 26px',
    padding: '0',
    justifySelf: 'center',
    position: 'relative',
    zIndex: 2,
    borderRadius: '50%',
    border: '1px solid color-mix(in srgb, ' + tone.tint + ' ' + tone.stroke + '%, ' + GRILL_BASE + ')',
    backgroundColor: 'color-mix(in srgb, ' + tone.tint + ' ' + tone.fill + '%, ' + GRILL_BASE + ')',
    backgroundImage: 'none',
    boxShadow: '0 0 0 1px ' + GRILL_BASE,
    color: grillNumberColor(state),
    font: 'inherit',
    fontSize: '10px',
    fontWeight: state === 'unseen' ? 400 : 600,
    fontVariantNumeric: 'tabular-nums',
    lineHeight: 1,
    cursor: 'pointer',
    transition: 'background-color 160ms ease, border-color 160ms ease, color 160ms ease',
  }
}


/* The connector runs behind the circles. The fill scales from the left, so its
   animation is one composited transform, never a width or layout change. */
function GrillRail(props) {
  const children = []
  for (let i = 0; i < props.count; i += 1) {
    const state = grillSegmentState(props.current, i, props.answers)
    const kids = [String(i + 1)]
    if (state === 'current') {
      kids.push(jsx('span', {
        key: 'halo', className: 'fg-halo',
        style: {
          position: 'absolute', inset: '-4px', borderRadius: '50%',
          border: '1px solid color-mix(in srgb, var(--ui-warning, #c58a3a) 55%, transparent)',
          opacity: 0, animation: 'fgHalo 2400ms ease-out infinite',
        },
      }, 'halo'))
    } else if (state === 'revisited') {
      kids.push(jsx('span', {
        key: 'dot', className: 'fg-seg-dot',
        style: {
          position: 'absolute', right: '3px', bottom: '3px',
          width: '3px', height: '3px', borderRadius: '50%',
          background: 'color-mix(in srgb, var(--ui-warning, #c58a3a) 92%, ' + GRILL_BASE + ')',
        },
      }, 'dot'))
    } else if (state === 'skipped') {
      kids.push(jsx('span', {
        key: 'slash', className: 'fg-seg-slash',
        style: {
          position: 'absolute', left: '5px', right: '5px', top: '50%', height: '1px',
          background: 'color-mix(in srgb, var(--ui-text-secondary, #9aa4b5) 80%, ' + GRILL_BASE + ')',
          transform: 'translateY(-50%)',
        },
      }, 'slash'))
    }
    children.push(
      jsx('button', {
        key: 'seg' + i,
        type: 'button',
        className: 'fg-segment fg-' + state,
        'aria-label': 'Question ' + (i + 1) + ', ' + GRILL_TONES[state].label,
        title: 'Question ' + (i + 1) + ': ' + GRILL_TONES[state].label,
        onClick: function () { props.onJump(i) },
        style: grillSegmentStyle(state),
        children: kids,
      }, 'seg' + i)
    )
  }
  let reached = props.current
  Object.keys(props.answers).forEach(function (k) {
    if (props.answers[k]) reached = Math.max(reached, Number(k))
  })
  const progress = props.count > 1 ? Math.max(0, reached) / (props.count - 1) : 0
  const arrowStyle = {
    width: '30px', height: '28px', flex: '0 0 30px',
    display: 'grid', placeItems: 'center',
    fontSize: '15px', color: 'var(--ui-text-secondary, var(--foreground))',
  }
  return jsx('div', {
    className: 'fg-rail-row',
    style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '8px 0 14px 0' },
    children: [
      jsx(GrillButton, {
        key: 'back', className: 'fg-arrow', label: 'Back', glyph: '‹',
        extraStyle: arrowStyle, disabled: props.backDisabled, onClick: props.onBack,
      }, 'back'),
      jsx('div', {
        key: 'track', className: 'fg-rail-track',
        style: { position: 'relative', flex: '1 1 0', minWidth: 0, padding: '8px 0 4px' },
        children: [
          jsx('div', {
            key: 'line', className: 'fg-rail-line',
            style: {
              position: 'absolute', left: '5%', right: '5%', top: '21px', height: '6px',
              transform: 'translateY(-50%)', borderRadius: '999px', zIndex: 0,
              background: 'color-mix(in srgb, var(--ui-text-secondary, #6d788c) 16%, transparent)',
            },
            children: jsx('div', {
              key: 'fill', className: 'fg-rail-fill',
              style: {
                position: 'absolute', inset: '0', borderRadius: 'inherit',
                transformOrigin: 'left center', transform: 'scaleX(' + progress + ')',
                transition: 'transform 260ms ease-in-out',
                background: 'linear-gradient(90deg, color-mix(in srgb, var(--ui-warning, #c58a3a) 90%, transparent), color-mix(in srgb, var(--ui-success, #5b9b78) 90%, transparent))',
                boxShadow: '0 0 18px color-mix(in srgb, var(--ui-warning, #c58a3a) 24%, transparent)',
              },
            }, 'fill'),
          }, 'line'),
          jsx('div', {
            key: 'segments', className: 'fg-segments',
            style: {
              position: 'relative', zIndex: 1, display: 'grid',
              gridTemplateColumns: 'repeat(' + props.count + ', minmax(0, 1fr))', gap: '9px',
            },
            children: children,
          }, 'segments'),
        ],
      }, 'track'),
      jsx(GrillButton, {
        key: 'next', className: 'fg-arrow', label: 'Next', glyph: '›',
        extraStyle: arrowStyle, disabled: props.nextDisabled, onClick: props.onNext,
      }, 'next'),
    ],
  }, 'rail-row')
}


function GrillPill(props) {
  return jsx('span', {
    className: 'fg-pill',
    style: Object.assign({}, REC_MARK, {
      marginLeft: '6px',
      color: props.risky ? RISK_TONE : 'var(--ui-text-secondary, var(--foreground))',
      background: 'color-mix(in srgb, ' + (props.risky ? RISK_TONE : 'var(--ui-stroke-secondary, var(--border))') + ' 12%, transparent)',
      border: '1px solid color-mix(in srgb, ' + (props.risky ? RISK_TONE : 'var(--ui-stroke-secondary, var(--border))') + ' 35%, transparent)',
    }),
    children: props.risky ? 'Risky' : 'Recommended',
  }, 'pill')
}

function GrillButton(props) {
  const disabled = Boolean(props.disabled)
  const arrow = props.className === 'fg-arrow'
  return jsx('button', {
    key: props.key,
    type: 'button',
    className: arrow ? 'fg-control fg-arrow' : 'fg-control' + (props.className ? ' ' + props.className : ''),
    disabled: disabled,
    'aria-label': props.label,
    title: props.title || props.label,
    onClick: function () { if (!disabled) props.onClick() },
    style: Object.assign({
      cursor: disabled ? 'default' : 'pointer',
      border: '1px solid color-mix(in srgb, var(--ui-stroke-secondary, var(--border)) 70%, transparent)',
      borderRadius: arrow ? '9px' : '10px',
      background: 'transparent',
      color: disabled
        ? 'var(--ui-text-secondary, var(--foreground))'
        : 'var(--ui-text-primary, var(--foreground))',
      opacity: disabled ? 0.5 : 1,
      padding: arrow ? '0' : '4px 10px',
      font: 'inherit',
      fontSize: arrow ? '15px' : '0.82em',
      lineHeight: 1.35,
    }, arrow ? {
      width: '30px', height: '28px', flex: '0 0 30px',
      display: 'grid', placeItems: 'center',
      color: 'var(--ui-text-secondary, var(--foreground))',
    } : null, props.extraStyle || null),
    children: arrow ? props.glyph : props.label,
  }, props.key)
}


/* Decorative motion is scoped to this block and plugin-owned: a rendered style
   element, never a reach into the app's DOM. Transform and opacity only, and the
   reduced-motion rule turns every decorative animation off. */
function GrillStyle() {
  return jsx('style', {
    key: 'style', className: 'fg-style',
    children: [
      '@keyframes fgHalo{0%{transform:scale(.9);opacity:.55}70%{transform:scale(1.35);opacity:0}100%{transform:scale(1.35);opacity:0}}',
      '@keyframes fgSwap{from{opacity:0;transform:translateY(6px) scale(.985)}to{opacity:1;transform:none}}',
      '@media (max-width: 560px){',
      '.fg-grill{width:100%!important}',
      '.fg-segment{width:22px!important;height:22px!important;font-size:9px!important}',
      '.fg-segments{gap:5px!important}',
      '.fg-rail-line{top:19px!important}',
      '.fg-arrow{width:26px!important;flex-basis:26px!important}',
      '.fg-question-card{padding:13px 12px 15px!important}',
      '}',
      '@media (prefers-reduced-motion: reduce){',
      '.fg-rail-fill{transition:opacity 160ms ease!important}',
      '.fg-question-card{animation:none!important}',
      '.fg-halo{animation:none!important;opacity:.35;transform:scale(1)!important}',
      '}',
    ].join(''),
  }, 'style')
}

/* One final message: every question, numbered, with its answer or an explicit
   skipped marker. Nothing is sent until Send is pressed, so Back can revisit a
   question and change the answer right up to that point. */
function composeGrillPost(questions, answers) {
  return questions.map(function (q, i) {
    const answer = grillAnswer(answers, i)
    const value = answer && typeof answer.value === 'string' ? answer.value.trim() : ''
    const skipped = !answer || answer.skipped === true || !value
    return (i + 1) + '. ' + q.text + ': ' + (skipped ? 'skipped' : value)
  }).join('\n')
}

function Grill(props) {
  const attrs = (props && props.attrs) || {}
  const sessionId = props && props.sessionId
  const source = (props && props.source) || ''
  const sid = typeof attrs.sid === 'string' && attrs.sid ? attrs.sid : ''
  const key = (sid || (typeof sessionId === 'string' && sessionId ? sessionId : 'current')) + '::grill::' + source
  const questions = parseGrillQuestions(attrs, GRILL_LIMIT)
  const state = useGrillState(key)

  function save(idx, value, skipped) {
    const g = grillState(key)
    const answers = Object.assign({}, g.answers)
    answers[String(idx)] = {
      kind: questions[idx].kind,
      value: normalizeAnswer(value),
      skipped: skipped === true,
    }
    g.answers = answers
    if (skipped !== true && g.visited.indexOf(idx) === -1) {
      g.visited = g.visited.concat([idx])
    }
    persistGrill(key, g)
  }

  function jump(idx) {
    const g = grillState(key)
    g.current = idx
    persistGrill(key, g)
  }

  function next() {
    const found = nextUnanswered(questions.length, state.current, state.answers)
    jump(found === -1 ? -1 : found)
  }

  function skip() {
    if (state.current < 0) return
    save(state.current, '', true)
    const found = nextUnanswered(questions.length, state.current, state.answers)
    jump(found === -1 ? -1 : found)
  }

  /* Back follows the visited answers, wraps from the first question and also
     works after skips; it never touches the fixed rail geometry. */
  function back() {
    if (state.sent) return
    const current = state.current
    const visited = state.visited
    if (current < 0) {
      jump(visited.length ? visited[visited.length - 1] : questions.length - 1)
      return
    }
    const at = visited.indexOf(current)
    if (at > 0) jump(visited[at - 1])
    else if (at === 0 && visited.length > 1) jump(visited[visited.length - 1])
    else if (at === -1 && visited.length) jump(visited[visited.length - 1])
    else if (current > 0) jump(current - 1)
    else jump(questions.length - 1)
  }

  function send() {
    const text = composeGrillPost(questions, state.answers)
    if (!text) return
    deliverTurn(sessionId, false, text, function () {
      const g = grillState(key)
      g.sent = true
      persistGrill(key, g)
    }, false)
  }

  if (questions.length === 0) return null
  const idx = state.current
  const question = idx >= 0 && idx < questions.length ? questions[idx] : null
  const card = []
  if (question) {
    const answer = grillAnswer(state.answers, idx)
    card.push(
      jsx('div', {
        key: 'head',
        style: { display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' },
        children: [
          jsx('span', {
            key: 'count',
            style: { fontSize: '0.72em', letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--ui-text-secondary, var(--foreground))' },
            children: 'Question ' + (idx + 1) + ' of ' + questions.length,
          }),
          question.kind === 'o' && question.recommended.indexOf(0) !== -1
            ? jsx(GrillPill, { key: 'rec', children: 'Recommended' }, 'rec')
            : null,
          question.kind === 'o' && question.risky.indexOf(0) !== -1
            ? jsx(GrillPill, { key: 'risk', risky: true, children: 'Risky' }, 'risk')
            : null,
        ],
      }, 'head')
    )
    card.push(
      jsx('div', {
        key: 'question',
        style: { fontSize: '0.95em', lineHeight: 1.4, margin: '2px 0 12px 0' },
        children: question.text,
      }, 'question')
    )
    if (question.kind === 'c') {
      card.push(
        jsx('div', {
          key: 'choices', className: 'fg-choices',
          style: { display: 'grid', gap: '6px', width: '100%' },
          children: question.choices.map(function (choice, ci) {
            const picked = Boolean(answer) && !answer.skipped && answer.value === choice
            return jsx('button', {
              key: 'choice' + ci,
              type: 'button',
              className: 'fg-choice',
              'aria-pressed': picked,
              onClick: function () {
                save(idx, choice, false)
                const found = nextUnanswered(questions.length, idx, grillState(key).answers)
                jump(found === -1 ? -1 : found)
              },
              style: {
                display: 'flex', alignItems: 'center', gap: '7px',
                width: '100%', maxWidth: '100%', justifyContent: 'space-between',
                cursor: 'pointer',
                border: '1px solid color-mix(in srgb, var(--ui-stroke-secondary, var(--border)) ' + (picked ? '65%' : '35%') + ', transparent)',
                borderRadius: '10px',
                background: picked ? 'color-mix(in srgb, var(--ui-text-primary, var(--foreground)) 8%, transparent)' : 'transparent',
                color: 'var(--ui-text-primary, var(--foreground))',
                padding: '6px 10px',
                font: 'inherit',
                fontSize: '0.88em',
                lineHeight: 1.35,
                textAlign: 'left',
              },
              children: [
                jsx('span', {
                  key: 'label', style: { flex: '1 1 0', minWidth: 0 }, children: choice,
                }, 'label'),
                question.recommended.indexOf(ci) !== -1
                  ? jsx(GrillPill, { key: 'rec', children: 'Recommended' }, 'rec')
                  : null,
                question.risky.indexOf(ci) !== -1
                  ? jsx(GrillPill, { key: 'risk', risky: true, children: 'Risky' }, 'risk')
                  : null,
              ],
            }, 'choice' + ci)
          }),
        }, 'choices')
      )
    } else {
      card.push(
        jsx(Input, {
          key: 'field',
          value: answer && !answer.skipped ? answer.value : '',
          disabled: state.sent,
          placeholder: 'Your answer',
          'aria-label': 'Answer question ' + (idx + 1) + ': ' + question.text,
          onChange: function (event) {
            save(idx, event && event.target ? event.target.value : '', false)
          },
        }, 'field')
      )
      card.push(
        jsx('div', {
          key: 'answer-row', className: 'fg-answer-row',
          style: { display: 'flex', justifyContent: 'flex-end', marginTop: '6px' },
          children: jsx(GrillButton, {
            key: 'done', className: 'fg-done-btn', label: 'Done',
            disabled: state.sent,
            onClick: function () {
              const current = grillState(key)
              const a = grillAnswer(current.answers, idx)
              save(idx, a && !a.skipped ? a.value : '', false)
              const found = nextUnanswered(questions.length, idx, grillState(key).answers)
              jump(found === -1 ? -1 : found)
            },
          }, 'done'),
        }, 'answer-row')
      )
    }
  } else {
    card.push(
      jsx('div', {
        key: 'done',
        style: { fontSize: '0.9em', color: 'var(--ui-text-secondary, var(--foreground))' },
        children: 'All ' + questions.length + ' questions answered. Send them as one message.',
      }, 'done')
    )
  }

  return jsx('div', {
    className: 'fg-grill',
    style: {
      margin: '6px 0 2px 0', width: '460px', maxWidth: '100%',
      color: 'var(--ui-text-primary, var(--foreground))',
    },
    children: [
      jsx(GrillStyle, { key: 'style' }, 'style'),
      jsx(GrillRail, {
        key: 'rail',
        count: questions.length, current: idx, answers: state.answers,
        onJump: jump, onBack: back, onNext: next,
        backDisabled: state.sent, nextDisabled: state.sent || idx < 0,
      }, 'rail'),
      jsx('div', {
        key: 'card', className: 'fg-question-card',
        style: {
          height: '400px', overflowY: 'auto', padding: '14px 15px',
          border: '1px solid color-mix(in srgb, var(--ui-stroke-secondary, var(--border)) 35%, transparent)',
          borderRadius: '11px',
          background: 'color-mix(in srgb, var(--ui-text-secondary, #94a3b8) 4%, ' + GRILL_BASE + ')',
          animation: 'fgSwap 220ms ease-out',
        },
        children: card,
      }, 'card-' + idx),
      jsx('div', {
        key: 'controls', className: 'fg-controls',
        style: { display: 'flex', alignItems: 'center', gap: '7px', marginTop: '12px' },
        children: [
          jsx(GrillButton, {
            key: 'skip', label: 'Skip', disabled: state.sent || idx < 0, onClick: skip,
          }, 'skip'),
          jsx('span', { key: 'spacer', style: { flex: '1 1 0' } }, 'spacer'),
          jsx(GrillButton, {
            key: 'send', label: state.sent ? 'Sent' : 'Send',
            title: 'Send every question with its answer or skipped marker as one message',
            disabled: state.sent || Object.keys(state.answers).length < questions.length,
            onClick: send,
          }, 'send'),
        ],
      }, 'controls'),
    ],
  }, 'grill')
}


const plugin = {
  id: 'hermes-next-steps',
  name: 'Next Steps',
  description: 'Clickable next-step question chips after assistant replies',
  register: function register(ctx) {
    storage = (ctx && ctx.storage) || null
    hydrate()
    dropSharedBucket()
    const area =
      typeof TRANSCRIPT_DIRECTIVE_AREA === 'string' && TRANSCRIPT_DIRECTIVE_AREA
        ? TRANSCRIPT_DIRECTIVE_AREA
        : 'transcript.directives'
    if (typeof ctx.onEvent === 'function') {
      /* Settle every block of the session: keys are `<sessionId>::<source>`. */
      const settle = function (sid) {
        if (!sid) return
        const prefix = sid + '::'
        groups.forEach(function (g, key) {
          if (key.indexOf(prefix) === 0 && g.running) {
            g.running = false
            if (activeKey === key) activeKey = null
            emit(key)
          }
        })
      }
      ctx.onEvent('message.complete', settle)
      /* A fresh user/assistant exchange also settles any stuck running state. */
      ctx.onEvent('message.start', settle)
    }
    ctx.register({
      id: 'nextsteps',
      area: area,
      data: {
        name: 'nextsteps',
        render: function render(args) {
          return jsx(Chips, {
            attrs: args && args.attrs,
            sessionId: args && args.sessionId,
            source: args && args.source,
          })
        },
      },
    })
    ctx.register({
      id: 'grill',
      area: area,
      data: {
        name: 'grill',
        render: function render(args) {
          return jsx(Grill, {
            attrs: args && args.attrs,
            sessionId: args && args.sessionId,
            source: args && args.source,
          })
        },
      },
    })
  },
}

export default plugin
