/**
 * Provider Status — unified multi-provider statusbar plugin.
 * Registers statusbar bars per enabled provider + gear glyph for setup.
 * Uses ctx.rest() to hit the Python backend at /api/plugins/provider-status/.
 */
import {
  cn, Codicon, Dialog, DialogContent, DialogHeader, DialogTitle, Button, Checkbox, Input,
  Popover, PopoverContent, PopoverTrigger, Tip as Tooltip, Tooltip as TipRoot,
  TooltipTrigger, TooltipContent, StatusDot,
  STATUSBAR_AREAS, queryClient, useQuery,
} from '@hermes/plugin-sdk'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import * as React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// HOVER_HELPERS_START
// The desktop shell no longer paints native title= hovers: the custom Tip
// bubble is the only hover surface. Every hint in this file goes through Hint,
// and every provider chip gets its full quota rows via chipTipLabel.
function tipNode(text) {
  return text ? jsx('span', { style: { whiteSpace: 'pre-line', maxWidth: '22rem' }, children: text }) : null
}

function Hint({ label, children, ...rest }) {
  const node = typeof label === 'string' ? tipNode(label) : label
  if (!node) return children
  return jsx(Tooltip, { label: node, ...rest, children })
}

// For controls that already carry a Radix trigger (the renewal-day Popover),
// stack TooltipTrigger on the SAME button. Wrapping PopoverTrigger in Tip puts
// the hover handlers on a component instead of a DOM node, so no tip opens.
function HintStack({ label, children }) {
  const node = typeof label === 'string' ? tipNode(label) : label
  if (!node) return children
  return jsxs(TipRoot, {
    delayDuration: 0,
    children: [
      jsx(TooltipTrigger, { asChild: true, children }),
      jsx(TooltipContent, { children: node }),
    ],
  })
}

function chipTipLabel(id, status, active) {
  const lines = []
  const head = status?.name || id
  if (status?.ok === false) {
    const err = status.no_plan ? 'no plan' : status.needs_auth ? 'needs auth' : (status.error || 'error')
    return tipNode(head + ' · ' + err)
  }
  const rawPct = status?.percent ?? status?.pct
  const rawBal = status?.balance
  const pct = Number(rawPct)
  const bal = Number(rawBal)
  const hasPct = rawPct != null && Number.isFinite(pct)
  const hasBal = rawBal != null && Number.isFinite(bal)
  let first = head
  if (hasPct) first += ' · ' + (id === 'glm' ? Math.round(pct) + '% used' : Math.max(0, Math.round(100 - pct)) + '% left')
  else if (hasBal) first += ' · $' + bal.toFixed(2) + ' left'
  if (status?.detail) first += ' · ' + status.detail
  if (active) first += ' · active model'
  lines.push(first)
  const quotas = _quotaText(_quotaData(status), id)
  if (quotas) lines.push(quotas)
  const meta = _chipTitle(id, status)
  if (meta) lines.push(meta)
  if (status?.stale) lines.push('cached reading')
  return tipNode(lines.join('\n'))
}
// HOVER_HELPERS_END

const _PS_BUILD = 'v13-custom-hovers'
const STALE_MS = 0 // always refetch on mount — cheap endpoint
const MANUAL_REFRESH_MS = 60_000 // min spacing between click-triggered refetches

// Clicking a chip refetches THAT provider only. Rate-limit is per pid so
// clicking GLM does not block Codex. Gear spins while any chip refresh flies.
const _lastManualRefresh = {}
const _inflightRefresh = new Set()
const REFRESHING_KEY = ['provider-status-refreshing']

// Live Glass setting: html[data-hermes-glass] is set by Appearance → Window
// Translucency. MutationObserver so flipping Glass while a dialog is open
// restyles it without a close/reopen.
function useGlassOn() {
  const [on, setOn] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.hasAttribute('data-hermes-glass'))
  useEffect(() => {
    const el = document.documentElement
    const mo = new MutationObserver(() => setOn(el.hasAttribute('data-hermes-glass')))
    mo.observe(el, { attributes: true, attributeFilter: ['data-hermes-glass'] })
    return () => mo.disconnect()
  }, [])
  return on
}

// FLIP: when row order changes, slide neighbors into their new slots.
function useFlipList(dep) {
  const ref = useRef(null)
  const prev = useRef(new Map())
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const nodes = [...root.querySelectorAll('[data-pid]')]
    const next = new Map()
    for (const n of nodes) next.set(n.getAttribute('data-pid'), n.getBoundingClientRect())
    for (const n of nodes) {
      const id = n.getAttribute('data-pid')
      const a = prev.current.get(id)
      const b = next.get(id)
      if (!a || !b) continue
      const dy = a.top - b.top
      if (Math.abs(dy) < 1) continue
      n.style.transition = 'none'
      n.style.transform = 'translateY(' + dy + 'px)'
      n.getBoundingClientRect()
      n.style.transition = 'transform 180ms ease'
      n.style.transform = ''
      const clear = () => { n.style.transition = ''; n.style.transform = '' }
      n.addEventListener('transitionend', clear, { once: true })
    }
    prev.current = next
  }, [dep])
  return ref
}


function useClickToRefresh(pollMinutes) {
  return React.useCallback(async (pid) => {
    if (!pid || !_rest) return false
    const now = Date.now()
    if (now - (_lastManualRefresh[pid] || 0) < MANUAL_REFRESH_MS) return false
    if (_inflightRefresh.has(pid)) return false
    _lastManualRefresh[pid] = now
    _inflightRefresh.add(pid)
    queryClient.setQueryData(REFRESHING_KEY, true)
    try {
      const fresh = await _rest('/refresh', { method: 'POST', body: { providers: [pid] } })
      if (fresh && typeof fresh === 'object') {
        queryClient.setQueryData(['provider-status-v4', pollMinutes],
          prev => ({ ...(prev || {}), ...fresh }))
        return true
      }
      return false
    } catch {
      return false
    } finally {
      _inflightRefresh.delete(pid)
      queryClient.setQueryData(REFRESHING_KEY, _inflightRefresh.size > 0)
    }
  }, [pollMinutes])
}

// ── tiny status bar chip ──────────────────────────────────────────

function _ageText(unixSec) {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - unixSec))
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm'
  return Math.floor(s / 3600) + 'h'
}

function _countdownText(unixSec) {
  const s = Math.max(0, Math.floor(unixSec - Date.now() / 1000))
  if (s < 3600) return Math.max(1, Math.floor(s / 60)) + 'm'
  if (s < 86400) return Math.floor(s / 3600) + 'h' + String(Math.floor((s % 3600) / 600)) + 'm'
  return Math.floor(s / 86400) + 'd'
}

// 5h refresh remaining: below an hour as m:ss, otherwise hh:mm.
function _fiveHText(unixSec) {
  const s = Math.max(0, Math.floor(unixSec - Date.now() / 1000))
  if (s < 3600) {
    const m = Math.floor(s / 60)
    const ss = String(Math.floor(s % 60)).padStart(2, '0')
    return m + ':' + ss + 'm'
  }
  const h = Math.floor(s / 3600)
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  return h + ':' + m + 'h'
}

// DEEPSEEK_HOURS_START
// Official schedule: https://api-docs.deepseek.com/quick_start/pricing
// Peak: 01:00-04:00 and 06:00-10:00 UTC, Mon-Fri, excluding Chinese public
// holidays. DeepSeek says weekends and Chinese public holidays are fully
// off-peak. Ranges below follow State Council notices for the general public:
// https://www.gov.cn/zhengce/zhengceku/202411/content_6986383.htm
// http://big5.www.gov.cn/gate/big5/www.gov.cn/gongbao/2025/issue_12406/202511/content_7048922.html
// Make-up workdays are outside these ranges and remain off-peak under DeepSeek's
// UTC Monday-Friday rule.
const _DEEPSEEK_PEAK_WINDOWS = [[60, 240], [360, 600]]
const _DEEPSEEK_HOLIDAY_CALENDAR_END = '2026-12-31'
const _CN_HOLIDAY_RANGES = [
  { start: '2025-01-01', end: '2025-01-01', name: "New Year's Day" },
  { start: '2025-01-28', end: '2025-02-04', name: 'Spring Festival' },
  { start: '2025-04-04', end: '2025-04-06', name: 'Qingming Festival' },
  { start: '2025-05-01', end: '2025-05-05', name: 'Labour Day' },
  { start: '2025-05-31', end: '2025-06-02', name: 'Dragon Boat Festival' },
  { start: '2025-10-01', end: '2025-10-08', name: 'National Day and Mid-Autumn Festival' },
  { start: '2026-01-01', end: '2026-01-03', name: "New Year's Day" },
  { start: '2026-02-15', end: '2026-02-23', name: 'Spring Festival' },
  { start: '2026-04-04', end: '2026-04-06', name: 'Qingming Festival' },
  { start: '2026-05-01', end: '2026-05-05', name: 'Labour Day' },
  { start: '2026-06-19', end: '2026-06-21', name: 'Dragon Boat Festival' },
  { start: '2026-09-25', end: '2026-09-27', name: 'Mid-Autumn Festival' },
  { start: '2026-10-01', end: '2026-10-07', name: 'National Day' },
]

function _chinaDateKey(nowMs) {
  // China Standard Time is UTC+8 year-round. The holiday date follows China's
  // calendar even though the peak windows are expressed in UTC.
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function _chinaHolidayAt(dateKey) {
  for (const h of _CN_HOLIDAY_RANGES) {
    if (dateKey >= h.start && dateKey <= h.end) return h
  }
  return null
}

function _deepseekHoursAt(nowMs) {
  const now = new Date(nowMs)
  const dateKey = _chinaDateKey(nowMs)
  const holiday = _chinaHolidayAt(dateKey)
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60
  const weekday = now.getUTCDay()
  const inPeak = weekday >= 1 && weekday <= 5 &&
    _DEEPSEEK_PEAK_WINDOWS.some(([start, end]) => minute >= start && minute < end)
  return { mode: !holiday && inPeak ? 'peak' : 'off-peak', holiday, chinaDate: dateKey }
}

function _deepseekNextChange(nowMs, currentMode) {
  const minuteMs = 60_000
  let cursor = Math.ceil((nowMs + 1) / minuteMs) * minuteMs
  const limit = 15 * 24 * 60
  for (let i = 0; i < limit; i++) {
    if (_deepseekHoursAt(cursor).mode !== currentMode) return cursor
    cursor += minuteMs
  }
  return 0
}

function _scheduleDurationText(unixSec) {
  const s = Math.max(0, Math.floor(unixSec))
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm'
  if (s < 86400) return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'
  return Math.floor(s / 86400) + 'd ' + Math.floor((s % 86400) / 3600) + 'h'
}

function SpeedGauge({ peak, color }) {
  return jsx('svg', {
    width: '0.9rem', height: '0.7rem', viewBox: '0 0 12 8',
    'aria-hidden': 'true', style: { color },
    children: [
      jsx('path', { d: 'M1 7a5 5 0 0 1 10 0', fill: 'none', stroke: 'currentColor', strokeWidth: 0.9, strokeLinecap: 'round' }),
      jsx('line', { x1: 6, y1: 7, x2: peak ? 9.5 : 2.5, y2: peak ? 2.7 : 2.7, stroke: 'currentColor', strokeWidth: 0.9, strokeLinecap: 'round' }),
      jsx('circle', { cx: 6, cy: 7, r: 0.7, fill: 'currentColor' }),
    ],
  })
}

function DeepSeekHours() {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const state = _deepseekHoursAt(nowMs)
  const next = _deepseekNextChange(nowMs, state.mode)
  const peak = state.mode === 'peak'
  const gaugeColor = peak ? '#f59e0b' : 'var(--ui-text-tertiary)'
  const change = next ? (peak ? 'Off-peak in ' : 'Peak in ') + _scheduleDurationText(next / 1000 - nowMs / 1000) : ''
  const label = change
  return jsx(Hint, {
    label: tipNode([label, state.holiday ? 'China holiday: ' + state.holiday.name : '', 'DeepSeek ' + (peak ? 'peak' : 'off-peak') + ' pricing'].filter(Boolean).join('\n')),
    children: jsx('span', {
      className: 'inline-flex shrink-0 items-center gap-0.5 align-middle',
      children: [jsx(SpeedGauge, { peak, color: gaugeColor })],
    }),
  })
}
// DEEPSEEK_HOURS_END

// GLM Coding Plan schedule, per https://docs.z.ai/devpack/overview.
// Peak is Monday-Friday 14:00-18:00 Singapore time (UTC+8); all other times
// are off-peak, with model use consuming half the standard credit rate.
// GLM does not publish a public-holiday exception for this schedule.
// GLM_HOURS_START
const _GLM_UTC_OFFSET_MINUTES = 8 * 60
const _GLM_PEAK_WINDOW = [14 * 60, 18 * 60]

function _glmHoursAt(nowMs) {
  const local = new Date(nowMs + _GLM_UTC_OFFSET_MINUTES * 60_000)
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes() + local.getUTCSeconds() / 60
  const weekday = local.getUTCDay()
  const inPeak = weekday >= 1 && weekday <= 5 && minute >= _GLM_PEAK_WINDOW[0] && minute < _GLM_PEAK_WINDOW[1]
  return { mode: inPeak ? 'peak' : 'off-peak' }
}

function _glmNextChange(nowMs, currentMode) {
  const minuteMs = 60_000
  let cursor = Math.ceil((nowMs + 1) / minuteMs) * minuteMs
  const limit = 8 * 24 * 60
  for (let i = 0; i < limit; i++) {
    if (_glmHoursAt(cursor).mode !== currentMode) return cursor
    cursor += minuteMs
  }
  return 0
}

function GLMHours() {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const state = _glmHoursAt(nowMs)
  const peak = state.mode === 'peak'
  const next = _glmNextChange(nowMs, state.mode)
  const color = peak ? '#f59e0b' : 'var(--ui-text-tertiary)'
  const title = next ? (peak ? 'Off-peak in ' : 'Peak in ') + _scheduleDurationText(next / 1000 - nowMs / 1000) : ''
  return jsx(Hint, {
    label: tipNode([title, 'GLM peak 14:00–18:00 SGT on weekdays'].filter(Boolean).join('\n')),
    children: jsx('span', {
      className: 'inline-flex shrink-0 items-center gap-0.5 align-middle',
      children: jsx(SpeedGauge, { peak, color }),
    }),
  })
}
// GLM_HOURS_END

// GLM: single 5h window, hover is just the two facts.
// window AND a weekly budget; the backend ships them as five_resets_at /
// weekly_resets_at (resets_at alone is min of both and can be the weekly one).
function _chipTitle(id, status) {
  if (id === 'glm') {
    const p = []
    if (status?.resets_at) p.push('Refresh ' + _fiveHText(status.resets_at))
    if (status?.fetched_at) p.push('Checked ' + _ageText(status.fetched_at) + ' ago')
    return p.join(' · ')
  }
  if (id === 'codex') {
    const p = []
    const five = status?.five_resets_at || status?.resets_at
    if (five) p.push('Refresh ' + _fiveHText(five))
    if (status?.weekly_resets_at) p.push('Resets in ' + _countdownText(status.weekly_resets_at))
    if (status?.fetched_at) p.push('Checked ' + _ageText(status.fetched_at) + ' ago')
    return p.join(' · ')
  }
  const parts = []
  if (status?.fetched_at) parts.push('Updated ' + _ageText(status.fetched_at) + ' ago')
  if (status?.resets_at) parts.push('Resets in ' + _countdownText(status.resets_at))
  if (status?.burn?.eta_hours != null && status.burn.eta_hours < 48) {
    parts.push('Estimated ' + (status.burn.eta_hours < 1
      ? Math.max(1, Math.round(status.burn.eta_hours * 60)) + 'm'
      : status.burn.eta_hours + 'h') + ' to ' + (status.burn.rate_per_hour > 0 ? 'cap' : 'empty'))
  }
  return parts.join(' · ')
}

function ProviderChip({ id, name, status, onRefresh, active }) {
  const [okFlash, setOkFlash] = useState(false)
  const loading = status === undefined
  const err = status && status.ok === false
  const pct = status?.percent ?? status?.pct ?? null
  const bal = status?.balance ?? null

  if (loading) {
    return jsxs('span', {
      className: 'inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem]',
      style: { color: 'var(--ui-text-quaternary)' },
      children: [
        jsx(Codicon, { name: status?.icon || 'circle-outline', size: '0.6rem' }),
        jsx('span', { children: name + '…' }),
      ],
    })
  }

  if (err) {
    // Short label + error glyph: hover shows detail, click copies full error
    const errText = status.no_plan ? 'no plan' : status.needs_auth ? 'auth?' : 'error'
    return jsx(ErrorChip, { label: name + ': ' + errText, detail: status.error || 'needs authentication' })
  }

  // Two-tone chip: gray label, colored value, gray direction arrow.
    // Tier rules per quota kind:
    //   increase (5h windows):   amber when rising, bold amber at >=80 used,
    //                            red+bold at >=90 used
    //   exhaust (wk/mo/tavily):  displayed as REMAINING; bold when remaining<=20,
    //                            red+bold when remaining<=10
    //   credit (deepseek):       bold when <$5, red+bold when <$1
    // Every value gets a gray direction arrow so the trend reads at a glance.

    const fmtPct = v => (id === 'tavily' ? v.toFixed(1) : Math.round(v)) + '%'
    const AMBER = '#f59e0b' // matches SignalDot warn

  // Which kind is this provider's headline number?
  const kind =
    id === 'deepseek' || id === 'openrouter' ? 'credit'
    : id === 'glm' ? 'increase'            // 5h window, used % rises
    : id === 'tavily' ? 'exhaust'          // monthly pool -> decreasing
    : id === 'opencode' ? 'exhaust'        // headline = worst exhaust window
    : id === 'grok' ? 'exhaust'
    : 'exhaust'                             // glm default (worst across windows)

  // codex: multi-window (↑5h · ↓weekly) rendered like opencode
  const multi = (id === 'opencode' || id === 'codex') && status?.detail

  let valueCls = ''
  let valueStyle = { color: 'var(--ui-accent)' }
  let valueText = ''
  let tag = ''

  if (pct !== null && pct !== undefined) {
    const display = kind === 'exhaust' ? Math.max(0, 100 - pct) : pct
    valueText = fmtPct(display)

    if (kind === 'increase') {
      // 5h-style: value is "used", rises toward a cap. Amber normally,
      // bold amber at >=80, red+bold at >=90.
      if (display >= 90) { valueCls = 'text-destructive font-semibold'; valueStyle = null }
      else if (display >= 80) { valueCls = 'font-semibold'; valueStyle = { color: AMBER } }
      else { valueCls = ''; valueStyle = { color: AMBER } }
      tag = '↑'
    } else {
      // exhaust-style: value shown is what remains, drains to zero.
      // Amber normally, bold amber at <=20 remaining, red+bold at <=10.
      if (display <= 10) { valueCls = 'text-destructive font-semibold'; valueStyle = null }
      else if (display <= 20) { valueCls = 'font-semibold'; valueStyle = { color: AMBER } }
      else { valueCls = ''; valueStyle = { color: AMBER } }
      tag = '↓'
    }
  } else if (bal !== null && bal !== undefined) {
    valueText = '$' + bal.toFixed(2)
    if (bal < 1) { valueCls = 'text-destructive font-semibold'; valueStyle = null }
    else if (bal < 5) { valueCls = 'font-semibold'; valueStyle = null }
    tag = '↑' // balance increases as you top up / decreases as it burns; show ↑ for headroom
  } else if (status?.detail) {
    valueText = status.detail
  }
  // multi-window providers don't show a separate headline value
  if (multi) { valueText = ''; valueCls = ''; valueStyle = { color: 'var(--ui-accent)' }; tag = '' }

  return jsx(Hint, {
    label: chipTipLabel(id, status, active),
    children: jsxs('span', {
      className: 'inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem] tabular-nums cursor-pointer',
      onClick: async () => {
      const ok = await onRefresh()
      if (!ok) return
      setOkFlash(true)
      setTimeout(() => setOkFlash(false), 400)
    },
    children: [
      jsx(Codicon, { name: id === 'deepseek' ? 'database' : id === 'openrouter' ? 'globe' : id === 'glm' ? 'hubot' : id === 'tavily' ? 'search' : id === 'grok' ? 'comment' : id === 'codex' ? 'code' : 'terminal', size: '0.6rem', style: { color: 'var(--ui-text-quaternary)' } }),
      jsx('span', { style: { color: 'var(--ui-text-tertiary)' }, children: name + ':' }),
      okFlash ? jsx(Codicon, { name: 'check', size: '0.6rem', style: { color: 'var(--ui-text-tertiary)' } }) : null,
      ...(multi
        // multi-window provider: gray arrows + accent values only — no headline repeat
        ? String(status.detail).split(/\s+/).filter(Boolean).map(seg => {
            const arrow = seg[0]
            const payload = parseFloat(seg.slice(1)) // backend sends remaining for both arrows
            let cls = ''
            let segColor = 'var(--ui-accent)'
            let shown = seg.slice(1)
            if (!isNaN(payload)) {
              if (arrow === '↑') {
                // 5h: payload is remaining; show USED (0 = empty window, 100 = burnt).
                // GLM reports firm percentages — round, never decimals.
                const used = 100 - payload
                shown = Math.round(used) + '%'
                if (used >= 90) { cls = 'text-destructive font-semibold'; segColor = null }
                else if (used >= 80) { cls = 'font-semibold'; segColor = AMBER }
                else segColor = AMBER
              } else {
                // decreasing: show remaining as sent
                shown = Math.round(payload) + '%'
                if (payload <= 10) cls = 'text-destructive font-semibold'
                else if (payload <= 20) { cls = 'font-semibold'; segColor = AMBER }
                else segColor = AMBER
              }
            }
            return jsx('span', {
              className: cls,
              children: [
                jsx('span', { style: { color: 'var(--ui-text-quaternary)' }, children: arrow }),
                jsx('span', { style: cls.includes('destructive') ? null : { color: segColor }, children: shown }),
              ],
            })
          })
        : [
            jsx('span', { className: valueCls, style: valueStyle, children: valueText || '—' }),
            valueText ? jsx('span', { style: { color: 'var(--ui-text-quaternary)' }, children: tag }) : null,
          ]),
      // Provider-specific price-window indicators follow the status value/arrow.
      id === 'deepseek' ? jsx(DeepSeekHours, {}) : null,
      id === 'glm' ? jsx(GLMHours, {}) : null,
      status?.stale ? jsx(Codicon, { name: 'warning', size: '0.6rem', style: { color: 'var(--ui-accent-secondary)' } }) : null,
      // Multi-key providers always show the active slot (#1 included) so the
      // bar reads which key is in use; single-key providers stay clean.
      (Number(status?.poolSize) > 1 && status?.slot) ? jsx('span', { style: { color: 'var(--ui-text-quaternary)' }, children: '#' + status.slot }) : null,
    ],
    }),
  })
}

// ── status query hook ─────────────────────────────────────────────

let _rest = null // injected at register(ctx) — ctx.rest hits /api/plugins/provider-status
let _openExternal = null // ctx.os.openExternal: the app DENIES target=_blank window.open
// (window-open-policy.ts, CVE-2026-70608), so external links go through the OS bridge.

// PET_HELPERS_START
// Pure helpers for the agent pet bubble. Every input is a parameter (the pet
// object, the settings, the clock) so the block can be lifted into a node test
// against stub objects. Keep it free of module state, SDK imports, and DOM.
const PET_DEFAULTS = {
  show_quota: true,
  source: 'active',
  fallback_to_worst: true,
  metric: 'auto',
  show_provider_name: true,
  show_percent_sign: true,
  show_unit_word: true,
  show_errors: true,
  providers: '',
  warn_remaining: 20,
  error_remaining: 10,
  warn_balance: 5,
  error_balance: 1,
  ttl_seconds: 8,
}
const PET_SOURCES = ['active', 'worst']
const PET_METRICS = ['auto', 'remaining', 'used', 'balance']
// The host allows 10 says per plugin per 10s. 1.2s locally keeps a live counter
// inside that without dropping a value the user asked to see.
const PET_SAME_TEXT_MS = 1200

function petNormalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const out = { ...PET_DEFAULTS }
  if (typeof r.show_quota === 'boolean') out.show_quota = r.show_quota
  if (typeof r.fallback_to_worst === 'boolean') out.fallback_to_worst = r.fallback_to_worst
  if (typeof r.show_provider_name === 'boolean') out.show_provider_name = r.show_provider_name
  if (typeof r.show_percent_sign === 'boolean') out.show_percent_sign = r.show_percent_sign
  if (typeof r.show_unit_word === 'boolean') out.show_unit_word = r.show_unit_word
  if (typeof r.show_errors === 'boolean') out.show_errors = r.show_errors
  if (PET_SOURCES.includes(r.source)) out.source = r.source
  if (PET_METRICS.includes(r.metric)) out.metric = r.metric
  out.providers = typeof r.providers === 'string' ? r.providers.slice(0, 200) : ''
  const warn = Number(r.warn_remaining)
  const error = Number(r.error_remaining)
  const warnBal = Number(r.warn_balance)
  const errorBal = Number(r.error_balance)
  const ttl = Number(r.ttl_seconds)
  out.warn_remaining = Number.isFinite(warn) && warn > 0 ? Math.round(warn) : PET_DEFAULTS.warn_remaining
  out.error_remaining = Number.isFinite(error) && error > 0 ? Math.round(error) : PET_DEFAULTS.error_remaining
  out.warn_balance = Number.isFinite(warnBal) && warnBal > 0 ? Math.round(warnBal) : PET_DEFAULTS.warn_balance
  out.error_balance = Number.isFinite(errorBal) && errorBal > 0 ? Math.round(errorBal) : PET_DEFAULTS.error_balance
  out.ttl_seconds = Number.isFinite(ttl) && ttl > 0 ? Math.min(60, Math.max(1, Math.round(ttl))) : PET_DEFAULTS.ttl_seconds
  return out
}

// The backend serves the keys exactly as config.yaml spells them; map them onto
// the short names the helpers use. Unknown and missing values fall back.
function petFromRest(data) {
  if (!data || typeof data !== 'object') return petNormalize(null)
  return petNormalize({
    show_quota: data.pet_show_quota,
    source: data.pet_source,
    fallback_to_worst: data.pet_fallback_to_worst,
    metric: data.pet_metric,
    show_provider_name: data.pet_show_provider_name,
    show_percent_sign: data.pet_show_percent_sign,
    show_unit_word: data.pet_show_unit_word,
    show_errors: data.pet_show_errors,
    providers: data.pet_providers,
    warn_remaining: data.pet_warn_remaining,
    error_remaining: data.pet_error_remaining,
    warn_balance: data.pet_warn_balance,
    error_balance: data.pet_error_balance,
    ttl_seconds: data.pet_ttl_seconds,
  })
}

function petAllowed(id, cfg) {
  const list = String(cfg.providers || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  return !list.length || list.includes(String(id || '').toLowerCase())
}

// Thresholds are configured in "percent left", so one pair of knobs covers a
// remaining metric and the mirrored used metric (100 - left).
function petToneForRemaining(left, cfg) {
  if (left <= cfg.error_remaining) return 'error'
  if (left <= cfg.warn_remaining) return 'wait'
  return 'info'
}

function petValue(value, cfg) {
  return Math.round(value) + (cfg.show_percent_sign ? '%' : '')
}

function petMessage(label, body, word, cfg) {
  const head = cfg.show_provider_name && label ? label + ' ' : ''
  const tail = cfg.show_unit_word && word ? ' ' + word : ''
  return head + body + tail
}

function petPayload(id, name, status, cfg) {
  if (!cfg.show_quota || !status || !petAllowed(id, cfg)) return null
  const label = name || id
  if (status.ok === false) {
    if (!cfg.show_errors) return null
    const err = status.no_plan ? 'no plan' : status.needs_auth ? 'auth?' : 'error'
    return { text: petMessage(label, err, '', cfg), tone: 'error' }
  }
  const pct = Number(status.percent ?? status.pct)
  const hasPct = Number.isFinite(pct)
  const bal = Number(status.balance)
  const hasBal = Number.isFinite(bal)
  const kind =
    id === 'deepseek' || id === 'openrouter' ? 'credit'
    : id === 'glm' ? 'increase'
    : 'exhaust'
  let metric = cfg.metric
  if (metric === 'auto') metric = kind === 'credit' ? 'balance' : kind === 'increase' ? 'used' : 'remaining'
  if (metric === 'balance' && hasBal) {
    const n = bal
    const body = '$' + n.toFixed(2)
    const tone = n < cfg.error_balance ? 'error' : n < cfg.warn_balance ? 'wait' : 'info'
    return { text: petMessage(label, body, 'left', cfg), tone }
  }
  if (hasPct) {
    if (metric === 'used') {
      return { text: petMessage(label, petValue(pct, cfg), 'used', cfg), tone: petToneForRemaining(100 - pct, cfg) }
    }
    const left = Math.max(0, 100 - pct)
    const shown = id === 'tavily' ? Math.round(left * 10) / 10 : Math.round(left)
    return { text: petMessage(label, petValue(shown, cfg), 'left', cfg), tone: petToneForRemaining(left, cfg) }
  }
  if (hasBal) {
    const n = bal
    const body = '$' + n.toFixed(2)
    const tone = n < cfg.error_balance ? 'error' : n < cfg.warn_balance ? 'wait' : 'info'
    return { text: petMessage(label, body, 'left', cfg), tone }
  }
  return null
}

function petPick(entries, activePid, cfg) {
  if (!cfg.show_quota || !entries || !entries.length) return [null, null]
  const byId = Object.fromEntries(entries)
  if (cfg.source === 'active' && activePid && byId[activePid]) {
    if (petPayload(activePid, byId[activePid]?.name || activePid, byId[activePid], cfg)) {
      return [activePid, byId[activePid]]
    }
    if (!cfg.fallback_to_worst) return [null, null]
  }
  let worst = null
  for (const [id, s] of entries) {
    const p = petPayload(id, s?.name || id, s, cfg)
    if (!p) continue
    const rank = p.tone === 'error' ? 2 : p.tone === 'wait' ? 1 : 0
    if (!worst || rank > worst.rank) worst = { id, s, rank }
  }
  return worst ? [worst.id, worst.s] : [null, null]
}

function petPush(pet, state, id, name, status, cfg, now) {
  if (!pet || typeof pet.say !== 'function') return
  if (pet.visible && typeof pet.visible.get === 'function' && !pet.visible.get()) return
  const payload = petPayload(id, name, status, cfg)
  const key = payload ? payload.tone + '\0' + payload.text : ''
  if (!payload) {
    if (state.last) {
      state.last = ''
      if (typeof pet.clear === 'function') pet.clear('quota')
    }
    return
  }
  // The key carries the tone, so a tone escalation already breaks the skip and
  // lands immediately. Identical text inside the window is dropped to stay
  // inside the host's 10-says-per-10s cap.
  if (key === state.last && state.at && now - state.at < PET_SAME_TEXT_MS) return
  state.last = key
  state.at = now
  pet.say(payload.text, { id: 'quota', tone: payload.tone, ttlMs: cfg.ttl_seconds * 1000 })
}
// PET_HELPERS_END

let _pet = null
const _petState = { last: '', at: 0 }
let _petCfg = petNormalize(null)

function pushQuotaPet(id, name, status) {
  petPush(_pet, _petState, id, name, status, _petCfg, Date.now())
}

// Every external open goes through ctx.os.openExternal. window.open is denied
// by the app's window-open policy, so an OAuth login that used it never
// reached the browser. The bridge answers a boolean, and `false` means the
// bridge was missing or the OS refused, so report it instead of pretending
// the browser opened.
function openExternal(url) {
  if (!url) return
  Promise.resolve(_openExternal ? _openExternal(url) : false).then(
    ok => {
      if (!ok) console.warn('[provider-status] could not open', url)
    },
    err => console.warn('[provider-status] external open failed', url, err)
  )
}

function useProviderStatus(pollMinutes) {
  return useQuery({
    queryKey: ['provider-status-v4', pollMinutes],
    queryFn: () => _rest ? _rest('/status') : Promise.resolve(null),
    refetchInterval: Math.max(1, pollMinutes || 5) * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: STALE_MS,
  })
}

// ── statusbar item — shows all provider chips inline ───────────────

const SHORT_NAME = {
  grok: 'Grok',
  glm: 'GLM',
  opencode: 'Go',
  openrouter: 'OR',
  codex: 'Codex',
  openai: 'OA',
  anthropic: 'Claude',
  groq: 'GQ',
  cerebras: 'CB',
  moonshot: 'MS',
  minimax: 'MX',
  gemini: 'GM',
  huggingface: 'HF',
  mistral: 'MI',
  qwen: 'QW',
}

function chipName(id, full, compact) {
  if (compact && SHORT_NAME[id]) return SHORT_NAME[id]
  return full || id
}

function StatusBarGroup() {
  const cfgQ = useQuery({
    queryKey: ['provider-config-v5'],
    queryFn: () => _rest ? _rest('/config') : Promise.resolve({ providers: {} }),
    staleTime: 5_000,
  })
  const stQ = useProviderStatus(cfgQ.data?.poll_minutes || 5)
  const statuses = stQ.data
  const pollMin = cfgQ.data?.poll_minutes || 5
  const actQ = useQuery({
    queryKey: ['provider-active-v1'],
    queryFn: () => _rest ? _rest('/active') : Promise.resolve(null),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  })
  const activePid = actQ.data?.pid
  const petQ = useQuery({
    queryKey: ['provider-pet-settings-v1'],
    queryFn: () => (_rest ? _rest('/pet-settings') : Promise.resolve(null)),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  })
  const petCfg = petFromRest(petQ.data)
  const onChipRefresh = useClickToRefresh(pollMin)
  const cfgProviders = cfgQ.data?.providers || {}
  // Custom entries may predate the backend fields; their persisted id prefix
  // still identifies them, and mergeCustomMeta supplies a display name.
  const mergedMeta = mergeCustomMeta({}, cfgQ.data)

  useEffect(() => {
    if (!statuses) return
    _petCfg = petCfg
    const enabled = Object.entries(statuses).filter(([, s]) => s.enabled)
    const [id, s] = petPick(enabled, activePid, petCfg)
    if (!id) { pushQuotaPet(null, null, null); return }
    const label = s.name || mergedMeta[id]?.name || cfgProviders[id]?.name || id
    pushQuotaPet(id, chipName(id, label, false), s)
  }, [statuses, activePid, petCfg, cfgQ.data])

  // Keep the existing provider rows visible while /status is still loading or
  // failed after a cold reboot. The config knows which providers are enabled;
  // ProviderChip renders the loading state until live statuses arrive.
  const order = cfgQ.data?.order || []
  const statusMap = statuses || {}
  const ids = [...new Set([...order, ...Object.keys(cfgProviders), ...Object.keys(statusMap)])]
  const entries = ids
    .filter(id => statusMap[id] ? statusMap[id].enabled : !!cfgProviders[id]?.enabled)
    .map(id => [id, statusMap[id] || undefined])
  if (!entries.length) return null

  // honor the saved order from the settings dialog
  if (order.length) {
    entries.sort((a, b) => {
      const ia = order.indexOf(a[0]); const ib = order.indexOf(b[0])
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
    })
  }

  return jsxs('span', {
    className: 'inline-flex h-full items-center',
    children: entries.map(([id, s]) => {
      const cfgP = cfgProviders[id] || {}
      const idx = s?.pool_index ?? cfgP.pool_index ?? 0
      const poolSize = (cfgP.pool || []).filter(Boolean).length
      const labelName = (s && s.name) || mergedMeta[id]?.name || cfgP.name || id
      const status = s ? { ...s, slot: Number(idx) + 1, poolSize } : undefined
      return jsx(ProviderChip, { key: id, id, name: chipName(id, labelName, entries.length > 2), status, onRefresh: () => onChipRefresh(id), active: id === activePid })
    }),
  })
}

// ── inline error chip (hover = detail, click = copy) ──────────────
// Shows LEFT of the gear. Never replaces any other control.

function ErrorChip({ label, detail }) {
  const [copied, setCopied] = useState(false)
  const copyErr = async () => {
    try { await navigator.clipboard.writeText(detail || label || ''); setCopied(true); setTimeout(() => setCopied(false), 1200) } catch {}
  }
  return jsx(Hint, {
    label: tipNode((label || 'error') + ' · ' + (detail || 'needs authentication') + '  (click to copy)'),
    children: jsx('button', {
      type: 'button', onClick: copyErr,
      className: cn('inline-flex h-full items-center gap-1 rounded-none px-1 text-[0.6875rem]',
        'text-(--color-destructive, #e5484d) hover:bg-(--chrome-action-hover)'),
      children: [
        jsx(Codicon, { name: 'error', size: '0.7rem' }),
        label ? jsx('span', { children: copied ? '✓' : label }) : null,
      ],
    }),
  })
}

// Catches render errors inside the bars slot so the boundary chrome never
// swaps the whole contribution for its own error affordance.
class PluginErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null } }
  static getDerivedStateFromError(err) { return { err } }
  render() {
    if (this.state.err) {
      const msg = this.state.err?.message || String(this.state.err)
      return jsx(ErrorChip, { label: 'plugin', detail: msg })
    }
    return this.props.children
  }
}

// ── gear icon + modal setup dialog ────────────────────────────────

function GearMenu() {
  const [open, setOpen] = useState(false)
  // inline header poll-interval field: config query + local edit state + save
  const cfgQ = useQuery({
    queryKey: ['provider-config-v5'],
    queryFn: () => _rest ? _rest('/config') : Promise.resolve({ providers: {} }),
    staleTime: 5_000,
  })
  const pollMin = cfgQ.data?.poll_minutes || 5
  const [hdrPoll, setHdrPoll] = useState(pollMin)
  useEffect(() => { setHdrPoll(pollMin) }, [pollMin])
  const saveHdrPoll = async () => {
    const v = Math.max(1, parseInt(hdrPoll, 10) || 5)
    await postJson('config', { providers: cfgQ.data?.providers || {}, order: Object.keys(cfgQ.data?.providers || {}), poll_minutes: v })
    postJson('refresh')
    cfgQ.refetch()
  }
  // subscribe to the shared refresh-in-flight flag (set by chip clicks)
  const refreshQ = useQuery({
    queryKey: REFRESHING_KEY,
    queryFn: () => Promise.resolve(false),
    staleTime: Infinity,
    initialData: false,
  })
  const refreshing = !!refreshQ.data

  return jsxs(Fragment, {
    children: [
      jsx(Hint, {
        label: refreshing ? 'refreshing provider quotas…' : 'provider status setup',
        children: jsx('button', {
          type: 'button',
          className: cn(
            'inline-flex h-full items-center gap-1 rounded-none px-1.5 text-[0.6875rem]',
            'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
          ),
          onClick: () => setOpen(true),
          children: jsx(Codicon, {
            name: refreshing ? 'refresh' : 'settings-gear', size: '0.7rem',
            className: refreshing ? 'animate-spin' : undefined,
          }),
        }),
      }),
      jsx(Dialog, {
        open,
        onOpenChange: setOpen,
        children: jsx(DialogContent, {
          onOpenAutoFocus: e => e.preventDefault(),
          className: cn(
            'max-w-md rounded-xl border-(--ui-stroke-secondary)',
            // Glass UI on (html[data-hermes-glass]): thin the fill so the window
            // material reads through, matching the app popover recipe (92% mix
            // + blur). Otherwise the standard near-opaque dialog fill.
            document.documentElement.hasAttribute('data-hermes-glass')
              ? 'bg-[color-mix(in_srgb,var(--ui-bg-elevated)_80%,transparent)] backdrop-blur-xl'
              : 'bg-[color-mix(in_srgb,var(--ui-bg-elevated)_96%,transparent)] backdrop-blur-md'
          ),
          bodyClassName: 'gap-3 overflow-auto max-h-[70vh]',
          children: [
            // h-7 + -mt-1.5 puts the row's vertical center on the absolutely-positioned
            // X button's center (top-2.5 + half of icon-xs), so title/poll/X align.
            jsxs(DialogHeader, { className: 'flex flex-row items-center justify-between gap-2 pr-8 h-7 -mt-2', children: [
              jsx(DialogTitle, { children: 'Provider Status Setup' }),
              // poll interval, inline in the header (left of the X button)
              jsxs('div', { className: 'flex items-center gap-1.5 text-[0.7rem] font-normal shrink-0',
                style: { color: 'var(--ui-text-quaternary)' }, children: [
                jsx('span', { children: 'Refresh every' }),
                jsx('input', { type: 'number', min: 1, max: 60, value: hdrPoll,
                  onChange: e => setHdrPoll(e.target.value),
                  onBlur: () => { if (String(hdrPoll) !== String(pollMin)) saveHdrPoll() },
                  onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur() },
                  className: 'h-6 w-12 rounded border bg-transparent px-1.5 text-[0.7rem] tabular-nums text-right',
                  style: { borderColor: 'var(--ui-border)', color: 'var(--ui-text-secondary)' } }),
                jsx('span', { children: 'min' }),
                jsx(Hint, {
                  label: 'Source on GitHub',
                  children: jsx('a', {
                    href: 'https://github.com/apoapostolov/hermes-agent-awesome-plugins',
                    'aria-label': 'Source on GitHub',
                    target: '_blank',
                    rel: 'noreferrer',
                    onClick: e => { e.preventDefault(); _openExternal?.('https://github.com/apoapostolov/hermes-agent-awesome-plugins') },
                    className: 'inline-flex items-center ml-1.5 text-(--ui-text-quaternary) hover:text-(--ui-text-tertiary)',
                    children: jsx(Codicon, { name: 'github', size: '0.7rem' }),
                  }),
                }),
              ]}),
            ]}),
            jsx(SetupBody, { onDone: () => setOpen(false) }),
          ],
        }),
      }),
    ],
  })
}


// ── experimental Hermes-style dialog (second gear) ────────────────
// Parallel to GearMenu. Does not replace it. Same backend, different chrome:
// house Dialog tokens, accent border, glass-raised when Glass is on, title +
// description + footer, grouped settings-style list.

function ExpGearMenu() {
  const [open, setOpen] = useState(false)
  const glass = useGlassOn()
  const cfgQ = useQuery({
    queryKey: ['provider-config-v5'],
    queryFn: () => _rest ? _rest('/config') : Promise.resolve({ providers: {} }),
    staleTime: 5_000,
  })
  const pollMin = cfgQ.data?.poll_minutes || 5
  const [hdrPoll, setHdrPoll] = useState(pollMin)
  useEffect(() => { setHdrPoll(pollMin) }, [pollMin])
  const saveHdrPoll = async () => {
    const v = Math.max(1, parseInt(hdrPoll, 10) || 5)
    await postJson('config', { providers: cfgQ.data?.providers || {}, order: Object.keys(cfgQ.data?.providers || {}), poll_minutes: v })
    postJson('refresh')
    cfgQ.refetch()
  }
  const refreshQ = useQuery({
    queryKey: REFRESHING_KEY,
    queryFn: () => Promise.resolve(false),
    staleTime: Infinity,
    initialData: false,
  })
  const refreshing = !!refreshQ.data

  // House dialog overlay is bg-black/22 — that kills glass. Thin it only while
  // this experimental dialog is open AND Glass is on.
  useEffect(() => {
    if (!open || !glass) return
    const apply = () => {
      document.querySelectorAll('[data-slot="dialog-overlay"]').forEach(el => {
        el.style.background = 'rgb(0 0 0 / 0.06)'
        el.style.backdropFilter = 'blur(10px)'
        el.style.webkitBackdropFilter = 'blur(10px)'
      })
    }
    apply()
    const id = requestAnimationFrame(apply)
    return () => {
      cancelAnimationFrame(id)
      document.querySelectorAll('[data-slot="dialog-overlay"]').forEach(el => {
        el.style.background = ''
        el.style.backdropFilter = ''
        el.style.webkitBackdropFilter = ''
      })
    }
  }, [open, glass])

  return jsxs(Fragment, {
    children: [
      jsx(Hint, {
        label: 'provider status setup',
        children: jsx('button', {
          type: 'button',
          className: cn(
            'inline-flex h-full items-center gap-1 rounded-none px-1.5 text-[0.6875rem]',
            'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
          ),
          onClick: () => { if (!refreshing) setOpen(true) },
          children: jsx(Codicon, { name: 'settings-gear', size: '0.7rem' }),
        }),
      }),
      jsx(Dialog, {
        open,
        onOpenChange: setOpen,
        children: jsx(DialogContent, {
          onOpenAutoFocus: e => e.preventDefault(),
          className: cn(
            'max-w-lg rounded-xl shadow-nous border-(--ui-accent)',
            glass
              ? 'bg-[color-mix(in_srgb,var(--ui-bg-elevated)_42%,transparent)] backdrop-blur-2xl'
              : 'bg-(--ui-chat-bubble-background)'
          ),
          bodyClassName: 'gap-3 overflow-auto max-h-[80vh] min-h-[26rem]',
          children: [
            jsxs(DialogHeader, { className: 'flex flex-row items-center justify-between gap-2 pr-8 h-7 -mt-2', children: [
              jsx(DialogTitle, { children: 'Providers' }),
              jsxs('div', { className: 'flex items-center gap-1.5 text-[0.7rem] font-normal shrink-0',
                style: { color: 'var(--ui-text-quaternary)' }, children: [
                jsx('span', { children: 'Refresh every' }),
                jsx('input', { type: 'number', min: 1, max: 60, value: hdrPoll,
                  onChange: e => setHdrPoll(e.target.value),
                  onBlur: () => { if (String(hdrPoll) !== String(pollMin)) saveHdrPoll() },
                  onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur() },
                  className: 'h-6 w-12 rounded border bg-transparent px-1.5 text-[0.7rem] tabular-nums text-right',
                  style: { borderColor: 'var(--ui-border)', color: 'var(--ui-text-secondary)' } }),
                jsx('span', { children: 'min' }),
                jsx(Hint, {
                  label: 'Source on GitHub',
                  children: jsx('a', {
                    href: 'https://github.com/apoapostolov/hermes-agent-awesome-plugins',
                    'aria-label': 'Source on GitHub',
                    target: '_blank',
                    rel: 'noreferrer',
                    onClick: e => { e.preventDefault(); _openExternal?.('https://github.com/apoapostolov/hermes-agent-awesome-plugins') },
                    className: 'inline-flex items-center ml-1.5 text-(--ui-text-quaternary) hover:text-(--ui-text-tertiary)',
                    children: jsx(Codicon, { name: 'github', size: '0.7rem' }),
                  }),
                }),
              ]}),
            ]}),
            jsx(SetupBody, { variant: 'hermes' }),
          ],
        }),
      }),
    ],
  })
}


// ── setup dialog body ─────────────────────────────────────────────

// Static copy of backend PROVIDER_META. Used when /meta is 404 (desktop
// backend started before the plugin existed). has_env stays false until
// the Python half actually mounts.
const FALLBACK_META = {
  deepseek: { name: 'DeepSeek', icon: 'database', env: ['DEEPSEEK_API_KEY'], has_env: false },
  glm: { name: 'GLM (z.ai)', icon: 'hubot', env: ['ZAI_API_KEY', 'GLM_API_KEY'], has_env: false },
  tavily: { name: 'Tavily', icon: 'search', env: ['TAVILY_API_KEY'], has_env: false },
  grok: { name: 'Grok (xAI)', icon: 'comment', env: [], has_env: false },
  codex: { name: 'Codex (OpenAI)', icon: 'code', env: [], has_env: false },
  opencode: { name: 'OpenCode Go', icon: 'terminal', env: ['OPENCODE_GO_API_KEY'], has_env: false },
  openrouter: { name: 'OpenRouter', icon: 'globe', env: ['OPENROUTER_API_KEY'], has_env: false },
  openai: { name: 'OpenAI', icon: 'cloud', env: ['OPENAI_API_KEY'], has_env: false },
  anthropic: { name: 'Claude (Anthropic)', icon: 'comment-discussion', env: ['ANTHROPIC_API_KEY'], has_env: false },
  groq: { name: 'Groq', icon: 'zap', env: ['GROQ_API_KEY'], has_env: false },
  cerebras: { name: 'Cerebras', icon: 'chip', env: ['CEREBRAS_API_KEY'], has_env: false },
  moonshot: { name: 'Moonshot Kimi', icon: 'moon', env: ['KIMI_API_KEY', 'KIMI_CODING_API_KEY', 'MOONSHOT_API_KEY'], has_env: false },
  minimax: { name: 'MiniMax', icon: 'symbol-numeric', env: ['MINIMAX_API_KEY'], has_env: false },
  gemini: { name: 'Google Gemini', icon: 'sparkle', env: ['GEMINI_API_KEY'], has_env: false },
  huggingface: { name: 'Hugging Face', icon: 'smiley', env: ['HUGGINGFACE_API_KEY'], has_env: false },
  mistral: { name: 'Mistral', icon: 'wind', env: ['MISTRAL_API_KEY'], has_env: false },
  qwen: { name: 'Qwen', icon: 'archive', env: ['DASHSCOPE_API_KEY'], has_env: false },
}

// CUSTOM_HELPERS_START
const CUSTOM_OPTION = '__custom__'
const CUSTOM_ENDPOINT_TYPES = [
  { value: 'openai-compatible', label: 'OpenAI-compatible' },
  { value: 'anthropic-compatible', label: 'Anthropic-compatible' },
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'custom', label: 'Custom' },
]

function isCustomProvider(pid, pmeta, pc) {
  return !!(pmeta && pmeta.custom) || !!(pc && pc.custom) || String(pid || '').startsWith('custom-')
}

function mergeCustomMeta(meta, cfg) {
  const out = { ...(meta || {}) }
  for (const [pid, pc] of Object.entries((cfg && cfg.providers) || {})) {
    if (!isCustomProvider(pid, out[pid], pc)) continue
    const prev = out[pid] || {}
    let legacy = {}
    if (pc && typeof pc.client_id === 'string' && pc.client_id.trim().startsWith('{')) {
      try { legacy = JSON.parse(pc.client_id) || {} } catch (e) { legacy = {} }
    }
    const rawName = String((pc && (pc.name || pc.email)) || legacy.name || prev.name || 'Custom provider').trim().slice(0, 60)
    const name = rawName || 'Custom provider'
    const pool = Array.isArray(pc && pc.pool) ? pc.pool.filter(Boolean) : []
    out[pid] = {
      ...prev,
      name,
      short: name.slice(0, 12),
      icon: prev.icon || 'plug',
      env: Array.isArray(prev.env) && prev.env.length ? prev.env : [customEnvName(pid)],
      has_env: typeof prev.has_env === 'boolean' ? prev.has_env : pool.length > 0,
      custom: true,
      endpoint_type: (pc && pc.endpoint_type) || legacy.endpoint_type || prev.endpoint_type || 'openai-compatible',
      endpoint_url: (pc && pc.endpoint_url) || legacy.endpoint_url || prev.endpoint_url || '',
    }
  }
  return out
}

function nextCustomNumber(meta, cfg) {
  const used = new Set([
    ...Object.keys(meta || {}),
    ...Object.keys((cfg && cfg.providers) || {}),
  ])
  let n = 1
  while (used.has('custom-' + n)) n++
  return n
}

function customProviderId(n) { return 'custom-' + n }
function customProviderName(n) { return n > 1 ? 'Custom provider ' + n : 'Custom provider' }
function customEnvName(pid) {
  const slug = String(pid || 'custom').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase()
  return (slug || 'CUSTOM') + '_API_KEY'
}

function validateCustomEndpoint(endpointType, endpointUrl) {
  if (!CUSTOM_ENDPOINT_TYPES.some(t => t.value === endpointType)) return 'Choose an endpoint type.'
  const raw = String(endpointUrl || '').trim()
  if (!raw) return 'Enter the endpoint URL.'
  if (raw.length > 500) return 'Endpoint URL is too long.'
  let parsed
  try { parsed = new URL(raw) } catch (e) { return 'Enter a valid http(s) endpoint URL.' }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Enter a valid http(s) endpoint URL.'
  return ''
}
// CUSTOM_HELPERS_END

function _isMetaMap(v) {
  return !!(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length)
}

function metaBannerHeadline(metaError) {
  const err = String(metaError || '')
  if (/502|plugin host|could not run/i.test(err)) {
    return "Backend /meta failed (502): this profile's plugin host could not run. Fully quit and reopen Hermes Agent."
  }
  if (/404|Not Found|not mounted/i.test(err)) {
    return 'Backend /meta is not mounted. Fully quit and reopen the Hermes desktop app.'
  }
  return 'Backend /meta unavailable. Fully quit and reopen the Hermes desktop app.'
}

function useProviderData() {
  const metaQ = useQuery({
    queryKey: ['provider-meta-v5'],
    queryFn: async () => {
      if (!_rest) throw new Error('plugin REST door missing')
      const r = await _rest('/meta')
      if (!_isMetaMap(r)) throw new Error('backend /meta empty or missing (desktop backend not remounted)')
      return r
    },
    staleTime: 60_000,
    retry: 1,
  })
  const cfgQ = useQuery({
    queryKey: ['provider-config-v5'],
    queryFn: () => _rest ? _rest('/config') : Promise.resolve({ providers: {} }),
  })
  const stQ = useProviderStatus(cfgQ.data?.poll_minutes || 5)
  const live = _isMetaMap(metaQ.data)
  const cfg = cfgQ.data || { providers: {} }
  return {
    meta: mergeCustomMeta(live ? metaQ.data : FALLBACK_META, cfg),
    metaLive: live,
    metaWaiting: metaQ.isPending || (metaQ.isFetching && !live && !metaQ.isFetched),
    metaError: metaQ.isError ? (metaQ.error?.message || String(metaQ.error)) : (!live && metaQ.isFetched ? 'backend /meta not mounted' : ''),
    refetchMeta: metaQ.refetch,
    cfg,
    statuses: stQ.data,
    refetchCfg: cfgQ.refetch,
  }
}

async function postJson(path, body) {
  if (!_rest) return null
  try {
    const r = await _rest('/' + path, { method: 'POST', body: body || {} })
    // after any write: mark status + config stale so both bar and dialog refresh
    queryClient.invalidateQueries({ queryKey: ['provider-config-v5'], exact: false, refetchType: 'all' })
    queryClient.invalidateQueries({ queryKey: ['provider-status-v4'], exact: false, refetchType: 'all' })
    queryClient.invalidateQueries({ queryKey: ['provider-meta-v5'], exact: false, refetchType: 'all' })
    return r
  } catch {
    return null
  }
}



function StatusBadge({ st }) {
  if (!st || !st.enabled) return null
  if (st.ok === false && st.needs_auth)
    return jsx('span', { className: 'text-xs', style: { color: 'var(--ui-accent-secondary)' }, children: 'needs auth' })
  if (st.ok === false)
    return jsx('span', { className: 'text-xs text-destructive', children: st.error })
  if (st.ok === true)
    return jsx('span', { className: 'text-xs', style: { color: 'var(--ui-accent)' }, children: 'active' })
  return null
}

// ── per-provider setup row (card) ─────────────────────────────────
// Header: [gripper] [Name] [Login/OAuth] [Key field flex-1] [Badge] [☐] [+]
// SDK Button/Input/Tooltip for a polished look matching Hermes dialogs.

function _quotaText(quotas, id) {
  // Whole-number percents everywhere except Tavily, whose Monthly figure is
  // meaningfully fractional.
  return (quotas || []).map(q => {
    if (q.display != null) return `${q.label}: ${q.display}`
    const pct = id === 'tavily' ? (Math.round(q.percent * 10) / 10) : Math.round(q.percent)
    return `${q.label}: ${pct}%`
  }).join('\n')
}

function _quotaData(status) {
  if (Array.isArray(status?.quotas) && status.quotas.length) return status.quotas
  const labels = { '5h': '5-Hours', wk: 'Weekly', weekly: 'Weekly', mo: 'Monthly', monthly: 'Monthly' }
  const out = (status?.windows || []).flatMap(w => {
    const label = labels[String(w?.label || '').toLowerCase()]
    const pct = Number(w?.pct)
    return label && Number.isFinite(pct)
      ? [{ label, percent: Math.max(0, Math.min(100, Math.round(100 - pct))) }]
      : []
  })
  if (out.length) return out

  // Cached account providers use compact detail strings instead of windows:
  // ↑95% is 5h remaining; following ↓ values are weekly then monthly.
  const detail = String(status?.detail || '')
  const compact = [...detail.matchAll(/([↑↓])\s*(\d+(?:\.\d+)?)%/g)]
  if (compact.length) {
    let downIndex = 0
    return compact.map((m) => {
      const arrow = m[1]
      const percent = Number(m[2])
      const label = arrow === '↑' ? '5-Hours' : downIndex++ === 0 ? 'Weekly' : 'Monthly'
      return { label, percent }
    })
  }

  // Some cached status responses retain only the numeric headline fields.
  // A credit-only provider sends percent: null — treat that as absent, not 0,
  // or its custom tip shows a made-up "5-Hours: 100%" row.
  const rawUsed = status?.percent
  const rawExhaust = status?.exhaust_percent
  const used = Number(rawUsed)
  const exhaust = Number(rawExhaust)
  const period = String(status?.period || '').toLowerCase()
  const numeric = []
  if (rawUsed != null && Number.isFinite(used) && period !== 'weekly' && period !== 'monthly') numeric.push({ label: '5-Hours', percent: Math.max(0, Math.min(100, Math.round((100 - used) * 10) / 10)) })
  if (rawExhaust != null && Number.isFinite(exhaust)) numeric.push({ label: 'Weekly', percent: Math.max(0, Math.min(100, Math.round((100 - exhaust) * 10) / 10)) })
  if (numeric.length) return numeric

  // Grok returns one billing period and percent used.
  if (rawUsed != null && Number.isFinite(used) && (period === 'weekly' || period === 'monthly')) {
    return [{ label: period === 'weekly' ? 'Weekly' : 'Monthly', percent: Math.max(0, Math.min(100, Math.round((100 - used) * 10) / 10)) }]
  }
  return []
}

function SignalDot({ pid, tone, reason, age, quotas, onCheck }) {
  const color = tone === 'ok' ? '#22c55e'
    : tone === 'warn' ? '#f59e0b'
    : tone === 'error' ? '#ef4444'
    : '#6b7280'
  const [hoverResult, setHoverResult] = useState(null)
  const effectiveTone = hoverResult?.tone || tone
  const effectiveQuotas = hoverResult?.quotas?.length ? hoverResult.quotas : quotas
  const fallback = hoverResult?.reason || reason || (effectiveTone === 'ok' ? 'Healthy' : effectiveTone === 'warn' ? 'Quota / retry' : effectiveTone === 'error' ? 'Not working' : 'Checking')
  // Quota rows show on ok AND warn (warn = quota pressure, so rows matter most);
  // error keeps the plain reason. Everything renders on ONE line with a fine
  // dot (spaced both sides) between segments — single line-box, so the app's
  // tooltip chip background covers the whole label.
  const quotaRows = _quotaText(effectiveQuotas, pid)
  const segments = [
    effectiveTone === 'ok' ? 'Healthy' : fallback,
    ...(quotaRows ? quotaRows.split('\n') : []),
  ].map(s => s.trim()).filter(Boolean) // empty quota entries would leave a dangling trailing dot
  // Join with a breakable space before the dot and NBSP after: the label
  // wraps inside the 256px chip, and a plain-space join let lines break right
  // after the dot — a 'trailing' dot with empty space at the end of a line.
  let text = segments.join(' \u00b7\u00a0')
  if (effectiveTone !== 'ok' && age != null) {
    text += ` (checked ${age < 60 ? Math.round(age) + 's' : age < 3600 ? Math.round(age / 60) + 'm' : Math.round(age / 3600) + 'h'} ago)`
  }
  const check = async () => {
    if (onCheck) {
      const result = await onCheck(pid)
      if (result) setHoverResult(result)
    }
  }
  // Plain string label: the chip hugs each wrapped line. A span child would be
  // forced inline-flex (atomic box) and the chip would paint one rectangle
  // behind it — trailing empty space on short wrapped lines.
  return jsx(Hint, {
    label: tipNode(text),
    children: jsx('span', {
      onMouseEnter: check,
      className: 'inline-block shrink-0 rounded-full',
      style: { width: 8, height: 8, background: color, boxShadow: `0 0 0 1px color-mix(in srgb, ${color} 40%, transparent)` },
    }),
  })
}

// TRASH_HELPERS_START
// The title-row trash button always deletes the whole provider. Each key row
// has its own × for deleting just that key, so one icon has one job. The
// helper normalizes the pool without mutating the config.
function trashTarget(conf) {
  const pool = ((conf && conf.pool) || [])
    .map(v => (v == null ? '' : String(v)).trim())
    .filter(Boolean)
  return { kind: 'provider', pool, pool_index: 0, removed: [] }
}
// TRASH_HELPERS_END

function CustomProviderDialog({ open, onOpenChange, pmeta, pc, onSave }) {
  const [endpointType, setEndpointType] = useState(() => (pc && pc.endpoint_type) || (pmeta && pmeta.endpoint_type) || 'openai-compatible')
  const [endpointUrl, setEndpointUrl] = useState(() => (pc && pc.endpoint_url) || (pmeta && pmeta.endpoint_url) || '')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    setEndpointType((pc && pc.endpoint_type) || (pmeta && pmeta.endpoint_type) || 'openai-compatible')
    setEndpointUrl((pc && pc.endpoint_url) || (pmeta && pmeta.endpoint_url) || '')
    setError('')
  }, [open, pc?.endpoint_type, pc?.endpoint_url, pmeta?.endpoint_type, pmeta?.endpoint_url])
  const save = async () => {
    const e = validateCustomEndpoint(endpointType, endpointUrl)
    if (e) { setError(e); return }
    const endpointUrlValue = endpointUrl.trim()
    await onSave({
      endpoint_type: endpointType,
      endpoint_url: endpointUrlValue,
      // Older gateway builds ignore custom endpoint fields but keep client_id.
      client_id: JSON.stringify({ endpoint_type: endpointType, endpoint_url: endpointUrlValue }),
    })
    onOpenChange(false)
  }
  return jsx(Dialog, {
    open,
    onOpenChange,
    children: jsxs(DialogContent, {
      className: cn(
        'max-w-sm rounded-xl border-(--ui-stroke-secondary)',
        document.documentElement.hasAttribute('data-hermes-glass')
          ? 'bg-[color-mix(in_srgb,var(--ui-bg-elevated)_80%,transparent)] backdrop-blur-xl'
          : 'bg-[color-mix(in_srgb,var(--ui-bg-elevated)_96%,transparent)] backdrop-blur-md'
      ),
      bodyClassName: 'gap-3',
      children: [
        jsx(DialogHeader, { className: 'flex flex-row items-center justify-between gap-2 pr-8 h-7 -mt-2', children: jsx(DialogTitle, { children: 'Endpoint settings' }) }),
        jsxs('div', { className: 'flex flex-col gap-1', children: [
          jsx('label', { className: 'text-[0.7rem]', style: { color: 'var(--ui-text-tertiary)' }, children: 'Endpoint type' }),
          jsx('select', {
            'data-ps-select': '',
            value: endpointType,
            onChange: e => { setEndpointType(e.target.value); setError('') },
            className: 'h-8 w-full rounded border px-2 text-[0.78rem] outline-none',
            style: { color: 'var(--ui-text-secondary, var(--foreground))', background: 'var(--ui-bg-elevated, var(--background))', borderColor: 'var(--ui-border)', colorScheme: 'dark light' },
            children: CUSTOM_ENDPOINT_TYPES.map(t => jsx('option', { key: t.value, value: t.value, children: t.label })),
          }),
        ] }),
        jsxs('div', { className: 'flex flex-col gap-1', children: [
          jsx('label', { className: 'text-[0.7rem]', style: { color: 'var(--ui-text-tertiary)' }, children: 'Endpoint URL' }),
          jsx(Input, {
            type: 'text',
            value: endpointUrl,
            onChange: e => { setEndpointUrl(e.target.value); setError('') },
            onKeyDown: e => { if (e.key === 'Enter') save() },
            placeholder: 'https://api.example.com/v1',
            size: 'sm',
            className: 'h-8 font-mono text-[0.75rem]',
          }),
        ] }),
        error ? jsx('div', { className: 'text-[0.7rem] text-destructive', children: error }) : null,
        jsxs('div', { className: 'flex items-center justify-end gap-2 pt-1', children: [
          jsx(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenChange(false), children: 'Cancel' }),
          jsx(Button, { variant: 'default', size: 'sm', onClick: save, children: 'Save' }),
        ] }),
      ],
    }),
  })
}

function ProviderRow({ pid, pmeta: rawPmeta, pc, st, onSave, probe, probeAge, onCheck, variant, dragging, dropOver, onDragStart, onDragOver, onDrop, onDragEnd, onRemove }) {
  const pmeta = rawPmeta || { name: pid, env: [], has_env: false }
  const isCustom = isCustomProvider(pid, pmeta, pc)
  const [nameEdit, setNameEdit] = useState(false)
  const [displayName, setDisplayName] = useState(pmeta.name || 'Custom provider')
  const [nameDraft, setNameDraft] = useState(pmeta.name || 'Custom provider')
  const [customCfgOpen, setCustomCfgOpen] = useState(false)
  useEffect(() => {
    const next = pmeta.name || 'Custom provider'
    setDisplayName(next)
    setNameDraft(next)
  }, [isCustom, pmeta.name])
  const [enabled, setEnabled] = useState(!!pc.enabled)
  const [keys, setKeys] = useState(pc.pool?.length ? [...pc.pool] : [''])
  const [flow, setFlow] = useState(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const isOAuth = pid === 'grok' || pid === 'codex'
  const isResetDay = pid === 'opencode'   // per-key renewal-day dropdown
  const [resetDays, setResetDays] = useState(() => (pc.reset_days || []).map(d => (typeof d === 'number' && d >= 1 && d <= 31) ? d : 0))
  useEffect(() => {
    setResetDays((pc.reset_days || []).map(d => (typeof d === 'number' && d >= 1 && d <= 31) ? d : 0))
  }, [(pc.reset_days || []).join(',')])

  // Renewal-day dropdown: None + 1..31. Compact as the widest value ("None"/"31"),
  // never wraps. Selecting a day marks that key's subscription renewal date.
  // A house Popover — not a native <select> (the OS popup ignores page theming)
  // and not an absolutely-positioned div: the setup body scrolls and the row
  // list clips, so an in-flow menu gets cropped at the dialog edge instead of
  // spilling past it. Popover portals above both clippers and flips, so the
  // last row's menu opens upward rather than off the bottom.
  const [dayMenuFor, setDayMenuFor] = useState(null) // index of open menu

  const dayLabel = d => {
    // 1st..31st: 11-13 keep the 'th' ending (11th, 12th, 13th)
    const suf = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'
    return d + suf
  }

  const resetDaySelect = (i, extraCls) => {
    if (!isResetDay) return null
    const val = resetDays[i] || 0
    const open = dayMenuFor === i
    const pick = d => {
      const n = [...resetDays]
      while (n.length <= i) n.push(0)
      n[i] = d
      setResetDays(n)
      setDayMenuFor(null)
      // normalize: 0 = None (stored as null/omitted)
      const days = n.map(x => x || null)
      persist(undefined, undefined, { reset_days: days })
    }
    return jsx('div', {
      className: 'shrink-0 ' + (extraCls || ''),
      children: jsxs(Popover, {
        open,
        onOpenChange: next => setDayMenuFor(next ? i : null),
        children: [
          jsx(HintStack, {
            label: 'Day of month this subscription renews on.\nSwitches to this key after the day passes.',
            children: jsx(PopoverTrigger, {
              asChild: true,
              children: jsx('button', {
                type: 'button',
                'data-day-button': '',
                className: 'h-6 w-2.6rem rounded border px-0.5 text-[0.65rem] tabular-nums text-center ' + (open ? 'border-(--ui-accent) ' : ''),
                style: {
                  width: '2.6rem',
                  background: 'transparent',
                  borderColor: open ? 'var(--ui-accent)' : 'var(--ui-border)',
                  color: val ? 'var(--ui-text-secondary, var(--foreground))' : 'var(--ui-text-quaternary, var(--foreground))',
                },
                children: val ? dayLabel(val) : 'None',
              }),
            }),
          }),
          jsx(PopoverContent, {
            'data-day-menu': '',
            variant: 'menu',
            align: 'end',
            side: 'bottom',
            sideOffset: 4,
            className: 'w-auto',
            style: { maxHeight: '16rem', overflowY: 'auto', minWidth: '4rem' },
            children: [jsx('button', {
              key: 'n', type: 'button',
              onClick: () => pick(0),
              className: 'block w-full px-2 py-0.5 text-left text-[0.65rem] hover:bg-(--ui-control-hover-background)',
              style: { color: !val ? 'var(--ui-accent)' : 'var(--ui-text-secondary, var(--foreground))' },
              children: 'None',
            })].concat(Array.from({ length: 31 }, (_, k) => k + 1).map(d => jsx('button', {
              key: d, type: 'button',
              onClick: () => pick(d),
              className: 'block w-full px-2 py-0.5 text-left text-[0.65rem] tabular-nums hover:bg-(--ui-control-hover-background)',
              style: { color: val === d ? 'var(--ui-accent)' : 'var(--ui-text-secondary, var(--foreground))' },
              children: dayLabel(d),
            }))),
          }),
        ],
      }),
    })
  }

  useEffect(() => {
    setEnabled(!!pc.enabled)
    setKeys(pc.pool?.length ? [...pc.pool] : [''])
  }, [pc.enabled, (pc.pool || []).join('\n')])

  const persist = async (nextEnabled, nextKeys, updates, removed) => {
    const pool = (nextKeys ?? keys).map(s => s.trim()).filter(Boolean)
    await onSave(pid, { ...pc, enabled: nextEnabled ?? enabled, pool, ...updates }, removed)
  }
  const commitName = () => {
    const nextName = String(nameDraft || '').trim().slice(0, 60)
    if (!nextName) {
      setNameDraft(displayName)
      setNameEdit(false)
      return
    }
    // Keep the accepted name on screen immediately; the refetch may still be
    // in flight or an older backend may drop custom fields.
    setDisplayName(nextName)
    setNameDraft(nextName)
    setNameEdit(false)
    // email carries the name through older gateway builds that ignore `name`.
    if (nextName !== (pmeta.name || '')) persist(undefined, undefined, { name: nextName, email: nextName })
  }
  const customNameNode = isCustom
    ? jsxs(Fragment, { children: [
        nameEdit
          ? jsx('input', {
              autoFocus: true,
              type: 'text',
              value: nameDraft,
              onChange: e => setNameDraft(e.target.value),
              onKeyDown: e => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  commitName()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setNameDraft(displayName)
                  setNameEdit(false)
                }
              },
              className: 'h-6 w-36 rounded border bg-transparent px-1.5 text-sm font-medium shrink-0 outline-none',
              style: { color: 'var(--ui-text-secondary, var(--foreground))', borderColor: 'var(--ui-border)' },
            })
          : jsx('span', { className: 'font-medium text-sm shrink-0', children: displayName }),
        jsx(Hint, { label: nameEdit ? 'save name' : 'rename provider', children: jsx('button', {
          type: 'button',
          'aria-label': nameEdit ? 'Save provider name' : 'Rename provider',
          onClick: e => {
            e.preventDefault()
            if (nameEdit) commitName()
            else { setNameDraft(displayName); setNameEdit(true) }
          },
          className: 'inline-flex h-6 w-5 shrink-0 items-center justify-center rounded text-(--ui-text-tertiary) hover:text-(--ui-text-secondary)',
          children: jsx(Codicon, { name: nameEdit ? 'save' : 'edit', size: '0.75rem' }),
        }) }),
      ] })
    : jsx('span', { className: 'font-medium text-sm shrink-0', children: pmeta.name })

  const setKeyAt = (i, v) => { const n = [...keys]; n[i] = v; setKeys(n) }
  const addKey = () => { setKeys([...keys, '']) }
  const delKey = (i) => {
    const removed = [keys[i]].map(s => s.trim()).filter(Boolean)
    const n = keys.filter((_, j) => j !== i)
    setKeys(n.length ? n : [''])
    // keep the radio honest: deleting the active key falls back to #1; deleting
    // one before it shifts the active index up by one
    let nextIdx = activeIdx
    if (i === activeIdx) nextIdx = 0
    else if (i < activeIdx) nextIdx = activeIdx - 1
    setActiveIdx(nextIdx)
    // The removed VALUE travels with the save: the backend needs it to purge
    // the library slot and the Hermes .env carrier. Without it the pool shrinks
    // here and the next poll re-adds the key from library.env.
    persist(undefined, n.length ? n : [''], { pool_index: nextIdx }, removed)
  }

  const [activeIdx, setActiveIdx] = useState(() => {
    const n = Math.max(1, (pc.pool || []).filter(Boolean).length)
    const idx = Number(pc.pool_index) || 0
    return idx < n ? idx : 0
  })
  useEffect(() => {
    const n = Math.max(1, (pc.pool || []).filter(Boolean).length)
    const idx = Number(pc.pool_index) || 0
    setActiveIdx(idx < n ? idx : 0)
  }, [Number(pc.pool_index) || 0, (pc.pool || []).length])

  // Active-key radio: one per key row. Selecting a row persists pool_index;
  // the backend applies the key to the Hermes env and the dialog refreshes
  // that provider so the statusbar shows the new account immediately.
  const keyActiveRadio = (i) => {
    if (isOAuth) return null
    if (keys.length < 2) return null
    const active = i === activeIdx
    return jsx(Hint, {
      label: active ? 'Active key' : 'Use this key',
      children: jsx('button', {
        type: 'button',
        onClick: () => {
          if (active) return
          setActiveIdx(i)
          persist(undefined, undefined, { pool_index: i })
          postJson('refresh', { providers: [pid] })
        },
        className: 'shrink-0 inline-flex items-center justify-center w-4 h-4 rounded-full border transition-colors ' +
          (active ? 'border-(--ui-accent)' : 'border-(--ui-stroke-secondary) hover:border-(--ui-text-tertiary)'),
        style: { background: active ? 'var(--ui-accent)' : 'transparent' },
        children: active ? jsx('span', { className: 'w-1.5 h-1.5 rounded-full', style: { background: 'var(--background, #fff)' } }) : null,
      }),
    })
  }

  const startLogin = async () => {
    setBusy(true)
    if (pid === 'codex') {
      // Browser flow: backend starts a localhost catcher, we open the authorize page.
      // NOTE: requires the desktop backend to own port 1455 (same as codex CLI).
      try {
        const res = await _rest('/codex/browser/start', { method: 'POST', body: { port: 1455 } })
        setBusy(false)
        if (res?.ok && res.authorize_url) {
          setFlow({ browser: true, authorize_url: res.authorize_url, port: 1455 })
          openExternal(res.authorize_url)
        }
        return
      } catch { setBusy(false); return }
    }
    const res = await postJson(pid + '/device/start')
    setBusy(false)
    if (res?.ok && res.verification_uri) setFlow(res)
  }
  const logout = () => { setFlow(null); persist(undefined, undefined, { access_token: '', refresh_token: '', expires_at: 0 }) }
  const copyCode = async () => {
    try { await navigator.clipboard.writeText(flow.user_code); setCopied(true); setTimeout(() => setCopied(false), 1200) } catch {}
  }

  useEffect(() => {
    // codex browser flow: poll the backend until the localhost catcher got the code
    if (flow?.browser && flow?.port) {
      let cancel = false
      const tick = async () => {
        if (cancel) return
        try {
          const r = await _rest('/codex/browser/poll?port=' + flow.port)
          if (!cancel && r?.ok) {
            setFlow(null)
            queryClient.invalidateQueries({ queryKey: ['provider-config-v5'], exact: false, refetchType: 'all' })
            postJson('refresh')
          }
        } catch {}
      }
      const id = setInterval(tick, 2500)
      return () => { cancel = true; clearInterval(id) }
    }
    // grok device flow
    if (!flow?.device_code) return
    let cancel = false
    const tick = async () => {
      if (cancel) return
      const r = await postJson(pid + '/device/poll', { device_code: flow.device_code })
      if (!cancel && r?.ok) {
        setFlow(null)
        queryClient.invalidateQueries({ queryKey: ['provider-config-v5'], exact: false, refetchType: 'all' })
        postJson('refresh')
      }
    }
    const id = setInterval(tick, 4000)
    return () => { cancel = true; clearInterval(id) }
  }, [flow?.device_code, flow?.browser])

  // ── OAuth login slot ─────────────────────────────────────────
  let loginSlot = null
  if (isOAuth) {
    if (flow?.browser) {
      loginSlot = jsx('span', { className: 'text-[0.7rem] shrink-0', style: { color: 'var(--ui-text-tertiary)' }, children: 'Finish in the browser…' })
    } else if (flow?.user_code) {
      loginSlot = jsxs('span', { className: 'flex items-center gap-1.5 shrink-0', children: [
        jsx(Hint, { label: 'click to copy', children: jsxs('code', { onClick: copyCode, className: 'font-mono text-[0.7rem] font-medium tracking-wider cursor-pointer select-all inline-flex items-center gap-1', style: { color: 'var(--ui-warning)' }, children: [
          flow.user_code,
          copied ? jsx('span', { style: { color: copied ? 'var(--ui-accent)' : 'inherit' }, children: '✓' }) : null,
        ] }) }),
        jsx(Button, { variant: 'default', size: 'sm', className: 'h-6 px-2 text-[0.7rem] shrink-0', onClick: () => openExternal(flow.verification_uri), children: 'Connect ↗' }),
      ]})
    } else {
      loginSlot = pc.access_token
        ? jsx(Hint, { label: st?.email || pc.email || '', children: jsx(Button, { variant: 'secondary', size: 'sm', className: 'h-6 px-2.5 text-[0.7rem] shrink-0', onClick: logout, children: 'Log out' }) })
        : jsx(Button, { variant: 'default', size: 'sm', className: 'h-6 px-3 text-[0.7rem] shrink-0', onClick: startLogin, disabled: busy, children: busy ? '…' : 'Log in' })
    }
  }

  const ph = isCustom
    ? (pmeta.has_env ? 'Key saved for this custom provider' : 'API key')
    : pid === 'anthropic' && !pmeta.has_env
      ? 'Leave blank to use Claude subscription'
      : pmeta.has_env ? 'Key used from Hermes secrets.' : ''
  // With 2+ keys every key gets its own row below the title row, including #1.
  const hasKeySplit = !isOAuth && !!pmeta.env?.length && keys.length >= 2
  const rowIndices = hasKeySplit ? keys.map((_, i) => i) : keys.slice(1).map((_, i) => i + 1)
  const probeFor = idx => (probe?.keys || []).find(row => row.index === idx)

  const [poolStrategy, setPoolStrategy] = useState(() => pc.pool_strategy || 'fill_first')
  useEffect(() => {
    setPoolStrategy(pc.pool_strategy || 'fill_first')
  }, [pc.pool_strategy])

  const poolStrategyFooter = pid !== 'tavily' && !isOAuth && keys.filter(Boolean).length > 1
    ? jsxs('div', {
        className: 'flex items-center justify-end gap-1 text-[0.65rem] leading-none',
        style: { color: 'var(--ui-text-quaternary)' },
        children: [
          jsx('span', { children: 'Key rotation (set in Hermes config):' }),
          jsx('select', {
            'data-ps-select': '',
            value: poolStrategy,
            onChange: e => {
              const value = e.target.value
              setPoolStrategy(value)
              persist(undefined, undefined, { pool_strategy: value })
            },
            className: 'h-5 rounded border px-1 text-[0.65rem] outline-none',
            style: { color: 'var(--ui-text-secondary, var(--foreground))', background: 'var(--ui-bg-elevated, var(--background))', borderColor: 'var(--ui-stroke-secondary)', colorScheme: 'dark light' },
            children: [
              jsx('option', { value: 'fill_first', children: 'Use in Order' }),
              jsx('option', { value: 'round_robin', children: 'Round Robin' }),
              jsx('option', { value: 'least_used', children: 'Least Used' }),
              jsx('option', { value: 'random', children: 'Random' }),
            ],
          }),
        ],
      })
    : null

  const hermes = variant === 'hermes'
  return jsxs('div', {
    'data-pid': pid,
    className: cn(
      hermes ? 'px-3 py-2.5 flex flex-col gap-2' : 'rounded-lg p-2.5 flex flex-col gap-2',
      dragging && 'opacity-40',
      dropOver && !dragging && 'outline outline-1 outline-(--ui-accent) outline-offset-[-1px]'
    ),
    style: hermes ? undefined : { background: 'var(--ui-bg-secondary, rgba(255,255,255,0.03))', border: '1px solid var(--ui-border)' },
    onDragOver: e => {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      onDragOver && onDragOver(e, pid)
    },
    onDrop: e => {
      e.preventDefault()
      const from = e.dataTransfer.getData('application/x-hermes-pid') || e.dataTransfer.getData('text/plain')
      onDrop && onDrop(from, pid)
    },
    children: [
      // ── header row ──
      jsxs('div', { 'data-ps-row': '', className: 'flex items-center gap-2 min-h-[28px]', children: [
        // HTML5 drag handle (only the gripper is draggable so inputs stay usable)
        jsx(Hint, {
          label: 'Drag to reorder',
          children: jsx('span', {
            draggable: true,
            className: 'inline-flex h-6 w-5 shrink-0 cursor-grab items-center justify-center select-none text-(--ui-text-quaternary) active:cursor-grabbing',
            onDragStart: e => {
              e.dataTransfer.setData('text/plain', pid)
              e.dataTransfer.setData('application/x-hermes-pid', pid)
              e.dataTransfer.effectAllowed = 'move'
              onDragStart && onDragStart(pid)
            },
            onDragEnd: () => { onDragEnd && onDragEnd() },
            children: jsx(Codicon, { name: 'gripper', size: '0.85rem' }),
          }),
        }),
        // provider name (custom rows carry an inline rename pencil)
        customNameNode,
        // oauth login / code + connect
        loginSlot,
        // Key #1 stays on the title row only while there is a single key.
        // With 2+ keys every key gets its own row below, including #1.
        !hasKeySplit && !isOAuth && pmeta.env?.length ? keyActiveRadio(0) : null,
        !hasKeySplit && !isOAuth && pmeta.env?.length
          ? jsx(Input, { type: 'password', value: keys[0] || '', onChange: e => setKeyAt(0, e.target.value), onBlur: () => persist(), placeholder: ph, size: 'sm', className: 'flex-1 h-6 font-mono text-[0.7rem] min-w-0' })
          : null,
        !hasKeySplit && !isOAuth && pmeta.env?.length ? resetDaySelect(0) : null,
        // spacer pushes status+controls to the right edge (OAuth or split title row)
        hasKeySplit || isOAuth || !pmeta.env?.length ? jsx('span', { className: 'flex-1' }) : null,
        // custom provider: settings glyph right-aligned on the name row
        isCustom ? jsx(Hint, { label: 'endpoint settings', children: jsx(Button, { variant: 'outline', size: 'icon-xs', 'data-custom-settings': '', className: 'shrink-0 items-center justify-center', onClick: () => setCustomCfgOpen(true), children: jsx(Codicon, { name: 'settings-gear', size: '0.8rem' }) }) }) : null,
        !hasKeySplit && !isCustom ? jsx(SignalDot, { pid, tone: probeFor(0)?.tone, reason: probeFor(0)?.reason, quotas: (probeFor(0)?.quotas?.length ? probeFor(0)?.quotas : _quotaData(st)), age: probeAge, onCheck }) : null,
        // + button (env providers only) — square icon button with add glyph
        !isOAuth && pmeta.env?.length ? jsx(Hint, { label: 'add another key', children: jsx(Button, { variant: 'outline', size: 'icon-xs', className: 'shrink-0 items-center justify-center', onClick: addKey, children: jsx(Codicon, { name: 'add', size: '0.75rem' }) }) }) : null,
        // checkbox
        jsx(Checkbox, { checked: enabled, onCheckedChange: v => { setEnabled(v); persist(v) }, className: 'shrink-0', size: 'sm' }),
        // delete — rightmost. Always deletes the whole provider; key rows carry their own ×.
        jsx(Hint, { label: 'delete provider', children: jsx(Button, { variant: 'ghost', size: 'icon-xs', className: 'shrink-0 text-(--ui-text-quaternary) hover:text-destructive', onClick: () => onRemove && onRemove(pid), children: jsx(Codicon, { name: 'trash', size: '0.75rem' }) }) }),
      ]}),
      isCustom ? jsx(CustomProviderDialog, {
        open: customCfgOpen,
        onOpenChange: setCustomCfgOpen,
        pmeta,
        pc,
        onSave: updates => persist(undefined, undefined, updates),
      }) : null,
      // ── key rows: #1..N below the title row once 2+ keys exist ──
      rowIndices.map(idx => jsxs('div', { className: 'flex items-center gap-2', style: { paddingLeft: '1.75rem' }, children: [
        keyActiveRadio(idx),
        jsx('span', { className: 'text-[0.65rem] tabular-nums shrink-0 w-5 text-right', style: { color: 'var(--ui-text-quaternary)' }, children: '#' + (idx + 1) }),
        jsx(Input, { type: 'password', value: keys[idx] || '', onChange: e => setKeyAt(idx, e.target.value), onBlur: () => persist(), placeholder: idx === 0 ? (ph || 'Key #1') : `Key #${idx + 1}`, size: 'sm', className: 'flex-1 h-6 font-mono text-[0.7rem]' }),
        resetDaySelect(idx),
        !isCustom ? jsx(SignalDot, { pid, tone: probeFor(idx)?.tone, reason: probeFor(idx)?.reason, quotas: (probeFor(idx)?.quotas?.length ? probeFor(idx)?.quotas : (idx === 0 ? _quotaData(st) : probeFor(idx)?.quotas)), age: probeAge, onCheck: () => onCheck(pid, false, idx) }) : null,
        jsx(Hint, { label: 'remove key #' + (idx + 1), children: jsx(Button, { variant: 'ghost', size: 'icon-xs', className: 'text-destructive', onClick: () => delKey(idx), children: jsx(Codicon, { name: 'close', size: '0.7rem' }) }) }),
      ]}, 'k-' + idx)),
      poolStrategyFooter,
    ],
  }, pid)
}
function SetupBody({ variant } = {}) {
  const { meta, metaLive, metaWaiting, metaError, refetchMeta, cfg, statuses, refetchCfg } = useProviderData()
  const provCfg = cfg.providers || {}

  // Row order: persisted in config as `order` (array of pids). New pids append.
  // Local state mirrors it so HTML5 drops render INSTANTLY; save follows async.
  const savedOrder = cfg.order?.length ? cfg.order : []
  const [order, setOrder] = useState(null) // null = not yet derived
  const [dragPid, setDragPid] = useState(null)
  const [overPid, setOverPid] = useState(null)
  // Rows follow saved `order` only. The catalog is the dropdown, never auto-appended.
  // Declared before pidsRaw: the custom-row fallback below reads it during
  // render, and referencing a ref before this line throws a TDZ error.
  const pendingRemove = useRef(new Set())
  const cfgOrder = savedOrder.filter(p => meta[p])
  // Custom rows can be saved before an older backend returns them in `order`.
  // Static catalog providers still follow `order` only.
  const extra = Object.keys(provCfg).filter(p => meta[p]?.custom && !cfgOrder.includes(p) && !pendingRemove.current.has(p))
  const pidsRaw = [...cfgOrder, ...extra]
  const pids = (order ?? pidsRaw).filter(p => meta[p])

  // Rapid add/delete: keep the intended order in a ref, serialize POSTs, and
  // ignore a cfg refetch that still contains a pid we just removed.
  const orderRef = useRef(pids)
  orderRef.current = pids
  const saveChain = useRef(Promise.resolve())
  const savingN = useRef(0)

  const persistNow = async (extra = {}, removeKeys = null) => {
    const latest = [...orderRef.current]
    const gone = [...pendingRemove.current]
    const rest = { ...extra }
    for (const [k, v] of Object.entries(provCfg)) {
      if (gone.includes(k) || !latest.includes(k)) continue
      if (!rest[k]) rest[k] = v
    }
    for (const k of Object.keys(rest)) {
      if (!latest.includes(k)) delete rest[k]
    }
    await postJson('config', { providers: rest, remove: gone, order: latest, poll_minutes: cfg.poll_minutes || undefined, remove_keys: removeKeys || undefined })
    postJson('refresh')
    await refetchCfg()
    if (savingN.current <= 1) {
      for (const p of gone) {
        if (!orderRef.current.includes(p)) pendingRemove.current.delete(p)
      }
    }
  }
  const enqueueCfg = (fn) => {
    savingN.current += 1
    saveChain.current = saveChain.current.then(fn).catch(() => {}).finally(() => { savingN.current -= 1 })
    return saveChain.current
  }

  const [toAdd, setToAdd] = useState('')
  const addable = Object.keys(meta).filter(p => !pids.includes(p) && !meta[p]?.custom)

  const addProvider = () => {
    if (toAdd === CUSTOM_OPTION) {
      const n = nextCustomNumber(meta, cfg)
      const id = customProviderId(n)
      const customCfg = { custom: true, name: customProviderName(n), endpoint_type: 'openai-compatible', endpoint_url: '', enabled: false, pool: [] }
      pendingRemove.current.delete(id)
      const next = [...orderRef.current.filter(p => p !== id), id]
      orderRef.current = next
      setOrder(next)
      setToAdd('')
      queryClient.setQueryData(['provider-config-v5'], old => {
        const base = old && typeof old === 'object' ? old : { providers: {}, order: [], poll_minutes: cfg.poll_minutes || 5 }
        return { ...base, order: next, providers: { ...(base.providers || {}), [id]: { ...((base.providers || {})[id] || {}), ...customCfg } } }
      })
      enqueueCfg(() => persistNow({ [id]: customCfg }))
      return
    }
    if (!toAdd || !meta[toAdd]) return
    const id = toAdd
    pendingRemove.current.delete(id)
    const next = [...orderRef.current.filter(p => p !== id), id]
    orderRef.current = next
    setOrder(next)
    setToAdd('')
    enqueueCfg(() => persistNow({ [id]: { ...(provCfg[id] || {}), enabled: false, pool: (provCfg[id] && provCfg[id].pool) || [] } }))
  }

  const removeProvider = (pid) => {
    pendingRemove.current.add(pid)
    const next = orderRef.current.filter(p => p !== pid)
    orderRef.current = next
    setOrder(next)
    enqueueCfg(() => persistNow())
  }

  useEffect(() => {
    if (savingN.current) return
    const server = (cfg.order || []).filter(p => meta[p])
    if ([...pendingRemove.current].some(p => server.includes(p))) return
    // A save can persist the extra provider before the backend returns it in
    // order; keep the optimistic local row until the server catches up.
    if (order && order.length > server.length && server.every(p => order.includes(p))) return
    setOrder(null)
  }, [cfg.order?.join(','), metaLive, Object.keys(provCfg).sort().join(',')])

  const persistOrder = (nextPids) => {
    orderRef.current = nextPids
    setOrder(nextPids)
    enqueueCfg(() => persistNow())
  }
  // Live HTML5 sortable: as the pointer crosses a row midpoint, splice now
  // (no persist). Persist once on drop / dragend.
  const hoverReorder = (e, toPid) => {
    setOverPid(toPid)
    if (!dragPid || !toPid) return
    const rect = e.currentTarget.getBoundingClientRect()
    const before = e.clientY < rect.top + rect.height / 2
    setOrder(prev => {
      const cur = prev ?? pidsRaw
      const from = cur.indexOf(dragPid)
      const hover = cur.indexOf(toPid)
      if (from < 0 || hover < 0) return prev
      let dest = before ? hover : hover + 1
      if (from < dest) dest -= 1
      if (from === dest) return prev
      const next = [...cur]
      const [item] = next.splice(from, 1)
      next.splice(dest, 0, item)
      return next
    })
  }
  const finishDrag = () => {
    setDragPid(null)
    setOverPid(null)
    const cur = order ?? pidsRaw
    if (cur.join(',') !== pidsRaw.join(',')) persistOrder(cur)
  }

  const flipRef = useFlipList((order ?? pidsRaw).join(','))

  const [probes, setProbes] = useState({})
  const [probeAges, setProbeAges] = useState({})   // pid -> cache age seconds
  const pollMinutes = Math.max(1, Number(cfg.poll_minutes) || 5)
  const statusesRef = useRef(statuses)
  statusesRef.current = statuses
  const checkProbe = React.useCallback(async (pid, force = false, keyIndex = null) => {
    // keyIndex: for multi-key rows, return/dock THAT key's quotas instead of the
    // active (index 0) key — hovering key #3 must check key #3, not reuse key #1.
    if (!_rest || !pid) return null
    try {
      let result = null
      let age = null
      if (!force) {
        const cache = await _rest('/probe-cache')
        const entry = cache?.[pid]
        const maxAge = pollMinutes * 60 * 6
        result = entry?.result
        age = entry?.age_s
        if (!result || age == null || age > maxAge) result = null
      }
      if (!result) {
        // Fire-and-forget queue: the backend probes on a worker thread and
        // marks the pid pending in /probe-cache. Poll until it lands (or give
        // up) instead of holding the request open — a slow provider can then
        // never stall a hover or the dialog.
        await _rest('/probe', { method: 'POST', body: { provider: pid } })
        const deadline = Date.now() + 20000
        while (Date.now() < deadline) {
          await new Promise(r => setTimeout(r, force ? 500 : 1200))
          const cache = await _rest('/probe-cache')
          const entry = cache?.[pid]
          if (entry?.result && !entry?.pending) {
            result = entry.result
            age = entry.age_s
            break
          }
          if (!entry?.pending && entry?.result == null && Date.now() > deadline - 19000) break
        }
        if (!result) return null
      }
      if (result?.keys) {
        // Read statuses through a ref: this callback's deps are [pollMinutes],
        // so a direct closure would freeze the value from the first render
        // (usually undefined) and the quota fallback would always be empty.
        const fallbackQuotas = _quotaData(statusesRef.current?.[pid])
        const primary = result.keys.find(k => k.index === 0) || null
        const withQuotas = primary && !primary.quotas?.length && fallbackQuotas.length
          ? { ...primary, quotas: fallbackQuotas }
          : primary
        setProbes(prev => ({ ...prev, [pid]: result }))
        setProbeAges(prev => ({ ...prev, [pid]: age }))
        if (keyIndex != null && result.keys) {
          // Per-key hover: quota fallback from the ACTIVE key would mislabel this
          // row; only merge when this same row is actually key 0.
          const row = result.keys.find(k => k.index === keyIndex) || null
          if (row) {
            const fb = keyIndex === 0 ? fallbackQuotas : []
            return row.quotas?.length ? row : (fb.length ? { ...row, quotas: fb } : row)
          }
        }
        return withQuotas
      }
    } catch {}
    return null
  }, [pollMinutes])

  // Dialog open = probe everything (all providers, all keys per provider — the
  // backend walks the key pool of a provider in one queued probe, keys in
  // parallel). Queued AFTER the dialog has rendered (small delay) so the
  // entrance animation never competes with probe work; results stream into
  // `probes` state as the cache fills. Deliberately not awaited anywhere.
  const openedRef = useRef(false)
  useEffect(() => {
    if (openedRef.current || metaWaiting || !metaLive) return
    if (!pids.length) return
    openedRef.current = true
    const t = setTimeout(() => {
      for (const pid of pids) {
        checkProbe(pid, true)
      }
    }, 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaWaiting, metaLive, pids.join(',')])
  // Add-provider picker: a house Popover for the same reason as the renewal-day
  // menu — the setup body scrolls and the row list clips, so a menu positioned
  // inside the flow is cropped at the dialog edge. It used to lift the
  // overflow of every scroll ancestor to fake spill; the portal does this
  // properly, and Radix also handles the outside press and Escape.
  const [addMenuOpen, setAddMenuOpen] = useState(false)

  const [applyHermesEnv, setApplyHermesEnv] = useState(Boolean(cfg.apply_hermes_env))
  useEffect(() => {
    setApplyHermesEnv(Boolean(cfg.apply_hermes_env))
  }, [cfg.apply_hermes_env])

  if (metaWaiting) return jsx('div', { className: 'p-2 text-xs', children: 'Loading…' })

  const banner = (!metaLive) ? jsxs('div', {
    className: 'rounded-md border px-2 py-1.5 text-[0.7rem] leading-snug',
    style: { borderColor: 'var(--ui-stroke-secondary)', color: 'var(--ui-text-secondary)' },
    children: [
      jsx('div', { children: metaBannerHeadline(metaError) }),
      metaError ? jsx('div', { className: 'mt-1 font-mono text-[0.7rem]', style: { color: 'var(--ui-text-secondary, var(--foreground))' }, children: String(metaError) }) : null,
      jsx(Button, { variant: 'ghost', size: 'sm', className: 'mt-1 h-6 px-2', onClick: () => refetchMeta(), children: 'Retry' }),
    ],
  }) : null

  const saveProvider = async (pid, next, removedKeys) => {
    // removedKeys: the key VALUES just deleted for this provider. The backend
    // purges the library slot + Hermes .env carrier and tombstones them.
    const remove_keys = removedKeys?.length ? { [pid]: removedKeys } : undefined
    await postJson('config', { providers: { ...provCfg, [pid]: next }, order: pids, poll_minutes: cfg.poll_minutes || undefined, apply_hermes_env: applyHermesEnv, remove_keys })
    postJson('refresh')
    refetchCfg()
  }

  const saveApplyHermesEnv = async value => {
    setApplyHermesEnv(value)
    await postJson('config', { apply_hermes_env: value, order: pids })
    refetchCfg()
  }

  const rows = pids.map((pid) =>
    jsx(ProviderRow, {
      key: pid, pid, pmeta: meta[pid], pc: provCfg[pid] || {}, st: statuses?.[pid], probe: probes[pid], probeAge: probeAges[pid], onCheck: checkProbe, onSave: saveProvider,
      variant,
      dragging: dragPid === pid,
      dropOver: overPid === pid,
      onDragStart: setDragPid,
      onDragOver: hoverReorder,
      onDrop: finishDrag,
      onDragEnd: finishDrag,
      onRemove: removeProvider,
    }))
  const addRow = jsxs('div', { className: 'flex items-center gap-2', children: [
        jsx('div', { className: 'flex-1 min-w-0', children: jsxs(Popover, {
          open: addMenuOpen,
          onOpenChange: setAddMenuOpen,
          children: [
            jsx(PopoverTrigger, {
              asChild: true,
              children: jsx('button', {
                type: 'button',
                'data-add-picker': '',
                className: 'h-7 w-full flex items-center justify-between rounded border px-2 text-[0.75rem]',
                style: {
                  background: 'var(--ui-bg-elevated, var(--background))',
                  borderColor: addMenuOpen ? 'var(--ui-accent)' : 'var(--ui-border)',
                  color: toAdd ? 'var(--ui-text-secondary, var(--foreground))' : 'var(--ui-text-quaternary, var(--foreground))',
                },
                children: [
                  jsx('span', { children: toAdd ? (toAdd === CUSTOM_OPTION ? 'Custom...' : (meta[toAdd]?.name || toAdd)) : 'Add a provider…' }),
                  jsx('span', { style: { color: 'var(--ui-text-quaternary, var(--foreground))' }, children: '▾' }),
                ],
              }),
            }),
            jsx(PopoverContent, {
              variant: 'menu',
              align: 'start',
              side: 'bottom',
              sideOffset: 4,
              className: 'p-0.5',
              style: { width: 'var(--radix-popover-trigger-width)', maxHeight: '16rem', overflowY: 'auto' },
              children: [
                ...addable.map(p => jsx('button', {
                  key: p, type: 'button',
                  onClick: () => { setToAdd(p); setAddMenuOpen(false) },
                  className: 'block w-full px-2 py-1 text-left text-[0.75rem] hover:bg-(--ui-control-hover-background)',
                  style: { color: toAdd === p ? 'var(--ui-accent)' : 'var(--ui-text-secondary, var(--foreground))' },
                  children: meta[p].name || p,
                })),
                jsx('button', {
                  key: CUSTOM_OPTION, type: 'button', 'data-custom-option': '',
                  onClick: () => { setToAdd(CUSTOM_OPTION); setAddMenuOpen(false) },
                  className: 'block w-full px-2 py-1 text-left text-[0.75rem] hover:bg-(--ui-control-hover-background) border-t border-(--ui-stroke-secondary)',
                  style: { color: toAdd === CUSTOM_OPTION ? 'var(--ui-accent)' : 'var(--ui-text-secondary, var(--foreground))' },
                  children: 'Custom...',
                }),
              ],
            }),
          ],
        }) }),
        jsx(Hint, { label: 'add provider', children: jsx(Button, { variant: 'outline', size: 'icon-xs', className: 'shrink-0 h-7 w-7 items-center justify-center', disabled: !toAdd, onClick: addProvider, children: jsx(Codicon, { name: 'add', size: '0.8rem' }) }) }),
      ] })

  return jsxs('div', { className: 'flex flex-col gap-3', style: { fontSize: '0.8125rem' },
    children: [
      banner,
      addRow,
      variant === 'hermes'
        ? jsx('div', { ref: flipRef, className: 'overflow-hidden rounded-lg border border-(--stroke-nous) divide-y divide-(--ui-stroke-secondary)', children: rows })
        : jsx('div', { ref: flipRef, className: 'flex flex-col gap-2', children: rows }),
      jsxs('div', {
        className: 'flex items-center justify-end gap-1 text-[0.65rem] leading-none',
        style: { color: 'var(--ui-text-quaternary)' },
        children: [
          jsx(Checkbox, { checked: applyHermesEnv, onCheckedChange: value => saveApplyHermesEnv(Boolean(value)), size: 'sm' }),
          jsx('span', { children: 'Apply Changes to Hermes .env' }),
        ],
      }),
    ] })
}

// ── plugin registration ───────────────────────────────────────────

const PLUGIN_ID = 'provider-status'

export default {
  id: PLUGIN_ID,
  name: 'Provider Quota Status',
  description: 'Unified multi-provider usage bars in the statusbar with a setup modal.',

  register(ctx) {
    _rest = ctx.rest // plugin-scoped REST door to /api/plugins/provider-status (auth handled)
    _openExternal = ctx.os?.openExternal ?? null
    _pet = ctx.pet && typeof ctx.pet.say === 'function' ? ctx.pet : null

    // A save in Settings > Plugins lands through the same writer as this
    // plugin's own dialog, and the backend now broadcasts it. Drive the same
    // refresh the dialog does, so the pet bubble and the chips do not wait for
    // their 60s poll.
    ctx.onEvent('plugin.provider-status.settings.changed', () => {
      queryClient.invalidateQueries({ queryKey: ['provider-pet-settings-v1'], exact: false, refetchType: 'all' })
      queryClient.invalidateQueries({ queryKey: ['provider-status-v4'], exact: false, refetchType: 'all' })
    })

  // Theme fixes: native <select> popups ignore inherited colors and render
  // light-on-light in dark mode; the SDK checkbox checked fill (bg-primary) is
  // near-white in dark mode and reads harsh. Both rules are scoped to this
  // plugin's own nodes ([data-ps-select], [data-ps-row]) and never reach the
  // rest of the app.
  const STYLE_ID = 'provider-status-theme-fix'
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
    select[data-ps-select] option {
      background: var(--ui-bg-elevated, var(--background, inherit));
      color: var(--ui-text-secondary, var(--foreground));
    }
    [data-ps-row] [data-slot="checkbox"][data-state="checked"],
    [data-ps-row] [data-slot="checkbox"][data-state="indeterminate"] {
      background: color-mix(in srgb, var(--ui-accent, var(--foreground)) 55%, transparent) !important;
      border-color: color-mix(in srgb, var(--ui-accent, var(--foreground)) 70%, transparent) !important;
      color: var(--ui-text-primary, var(--foreground)) !important;
    }
  `
  document.head.appendChild(style)
  ctx.onDispose(() => document.getElementById(STYLE_ID)?.remove())


    // Statusbar group — compact chips for all enabled providers.
    // ErrorBoundary keeps a render failure contained to this slot; the gear
    // contribution below is separate and can never be replaced by an error.
    ctx.register({
      id: 'bars',
      area: STATUSBAR_AREAS.right,
      order: 50,
      render: () => jsx(PluginErrorBoundary, { children: jsx(StatusBarGroup, {}) }),
    })

    // Old card-style GearMenu is parked (function kept). Hermes-style dialog is the live gear.
    ctx.register({
      id: 'gear',
      area: STATUSBAR_AREAS.right,
      order: 51, // right after the provider chips (50); other plugins sit further right
      render: () => jsx(PluginErrorBoundary, { children: jsx(ExpGearMenu, {}) }),
    })
  },
}
