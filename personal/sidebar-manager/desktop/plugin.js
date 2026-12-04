/**
 * Hermes Desktop Zen — Hermes desktop plugin.
 *
 * A dim list-ordered glyph after Search chats, or Customize Tabs on the Chats
 * rail button's right-click menu, enters edit mode.
 * In edit mode, nav rows (Skills, Messaging, plugin pages, …) and session
 * sections (Pinned, Recents, platforms, Cron jobs) can be clicked on/off
 * and reordered from a grip with a pointer-driven lift, a landing line and
 * animated neighbor displacement.
 * Order and hidden ids persist in localStorage.
 */

import { SIDEBAR_NAV_PREFS_AREA } from '@hermes/plugin-sdk'
import * as pluginSdk from '@hermes/plugin-sdk'
import { useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'sidebar-manager'
const KEY = 'hermes.sidebar-manager.v1'
const STYLE_ID = 'sidebar-manager-style'
const MIME = 'application/x-sbm-id'
const NEW_TOUR = 'sidebar-nav-new-session'
const TOP_KEY = 'local.thisDeviceAlwaysOnTop'
const AGE_KEY = 'local.bracketSessionsByAge'
const MIN_KEY = 'local.minimizeBracketsOnLaunch'
const ALERT_KEY = 'local.surfaceHiddenSectionsWithNotifications'
const INSTALLED_KEY = 'local.showInstalledByDefault'
const PORTAL_NAV = '[data-slot="global-nav"] button[data-nav-spot], [data-slot="global-nav"] button[aria-label]'
const PORTAL_SECTION = '[data-slot="sidebar"] .portal-section'
const PORTAL_NAV_BY_LABEL = {
  Chats: 'new-session',
  Agents: 'profiles',
  Connections: 'messaging',
  Capabilities: 'capabilities',
  Library: 'artifacts',
  Routines: 'cron',
  Notifications: 'notifications',
  System: 'system',
}
// The rail's ids changed with the redesign: Connections took Messaging's job,
// and core nav rows are declared in simplified-global-nav.tsx. Keep the user's
// old ids in storage; translate only at the contribution boundary.
const PORTAL_NAV_ALIAS = { messaging: 'connections', connections: 'messaging' }
// Every nav row wraps its button in <ContextMenuTrigger asChild>, and Slot
// merges the trigger's props last — that overwrites `data-slot` with
// `context-menu-trigger`, so `data-slot="sidebar-menu-button"` no longer matches
// anything. `data-sidebar` is set by SidebarMenuButton itself and is not
// claimed by the trigger, so it survives the merge. Keep both for the case where
// a row renders without the context-menu wrapper.
const NAV_BUTTON = '[data-sidebar="menu-button"], [data-slot="sidebar-menu-button"]'
const PINNED_LABELS = new Set(['Pinned', 'المثبتة', 'ピン留め', '已置顶', '已釘選'])
// Extension rail rows carry only a generic data-nav-spot. Their contribution
// ids are `<plugin id>:<registered id>`, so translate the visible label here.
const EXT_NAV_BY_LABEL = {
  'RSS Reader': 'rss-reader:navigation',
  Catalog: 'hermes-catalog-redesign:nav-catalog',
  GitHub: 'githermes:route-github',
  Kanban: 'kanban:nav',
  Data: 'data:nav',
  Gmail: 'gmail:nav',
  Mocks: 'mock-review:nav',
  'Memory Wiki': 'memory-wiki:nav',
  Today: 'hermes-genui-today-nav',
}

const CSS = `
html:not([data-sbm-edit="1"]) [data-sbm-off="1"]:not([data-sbm-alert-shown="1"]) { display: none !important; }
html[data-sbm-edit="1"] [data-sbm-off="1"] {
  opacity: 0.38;
  filter: grayscale(0.15);
}
[data-sbm-edit-btn] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  color: rgba(242, 242, 242, 0.7);
  background: rgba(242, 242, 242, 0.05);
  cursor: pointer;
  border-radius: 3px;
  user-select: none;
  -webkit-app-region: no-drag;
}
[data-sbm-edit-btn]:hover {
  color: rgb(242, 242, 242);
  background: rgba(242, 242, 242, 0.1);
}
html[data-sbm-edit="1"] [data-sbm-edit-btn] {
  color: var(--ui-accent, var(--theme-primary, currentColor));
  background: color-mix(in srgb, var(--ui-accent, currentColor) 20%, rgba(242, 242, 242, 0.05));
}
[data-sbm-edit-btn] .codicon { font-size: 11px; line-height: 1; display: block; }
[data-sbm-grip] {
  display: none;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 18px;
  flex-shrink: 0;
  cursor: grab;
  color: var(--ui-text-quaternary, var(--ui-text-tertiary, currentColor));
  user-select: none;
  -webkit-user-drag: element;
}
html[data-sbm-edit="1"] [data-sbm-grip] { display: inline-flex; }
[data-sbm-grip]:active { cursor: grabbing; }
[data-sbm-grip] .codicon { font-size: 11px; line-height: 1; display: block; }
[data-sbm-dragging] {
  opacity: 0.42;
  outline: 1px dashed color-mix(in srgb, var(--ui-accent, currentColor) 70%, transparent);
  outline-offset: -1px;
}
html[data-sbm-edit="1"] [data-sbm-id][data-sbm-kind],
html[data-sbm-edit="1"] [data-sbm-drop-slot="1"] { position: relative; }
html[data-sbm-edit="1"] [data-sbm-drop-slot="1"] {
  flex: 0 0 auto;
  border: 1px dashed color-mix(in srgb, var(--ui-accent, currentColor) 55%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--ui-accent, currentColor) 9%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ui-accent, currentColor) 12%, transparent);
  pointer-events: none;
  animation: sbm-slot-in 180ms cubic-bezier(.2, .8, .2, 1);
}
@keyframes sbm-slot-in {
  from { opacity: 0; transform: scale(0.9); }
  to { opacity: 1; transform: scale(1); }
}
html[data-sbm-edit="1"] [data-sbm-drop-before="1"]::before,
html[data-sbm-edit="1"] [data-sbm-drop-after="1"]::after,
html[data-sbm-edit="1"] [data-sbm-drop-slot="1"][data-sbm-drop-before="1"]::before,
html[data-sbm-edit="1"] [data-sbm-drop-slot="1"][data-sbm-drop-after="1"]::after {
  content: '';
  position: absolute;
  left: 6px;
  right: 6px;
  height: 2px;
  border-radius: 2px;
  background: var(--ui-accent, var(--theme-primary, currentColor));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ui-accent, currentColor) 28%, transparent),
              0 0 10px color-mix(in srgb, var(--ui-accent, currentColor) 45%, transparent);
  z-index: 4;
  pointer-events: none;
  transform-origin: center;
  animation: sbm-drop-line 140ms cubic-bezier(.2, .8, .2, 1);
}
html[data-sbm-edit="1"] [data-sbm-drop-before="1"]::before { top: -1px; }
html[data-sbm-edit="1"] [data-sbm-drop-after="1"]::after { bottom: -1px; }
@keyframes sbm-drop-line {
  from { opacity: 0; transform: scaleX(0.55); }
  to { opacity: 1; transform: scaleX(1); }
}
[data-sbm-lift] {
  position: fixed !important;
  z-index: 2147483000;
  pointer-events: none !important;
  margin: 0 !important;
  box-sizing: border-box;
  opacity: 0.97;
  border: 1px solid color-mix(in srgb, var(--ui-accent, currentColor) 42%, transparent);
  border-radius: 8px;
  background: var(--ui-bg-panel, var(--ui-card, #17171a));
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.32), 0 3px 10px rgba(0, 0, 0, 0.22);
  transform-origin: center;
  will-change: transform;
}
@media (prefers-reduced-motion: reduce) {
  html[data-sbm-edit="1"] [data-sbm-drop-before="1"]::before,
  html[data-sbm-edit="1"] [data-sbm-drop-after="1"]::after { animation: none; }
  [data-sbm-lift] { box-shadow: 0 6px 16px rgba(0, 0, 0, 0.24); }
}
[data-sbm-tab][data-sbm-tab-off="1"] {
  display: none !important;
}
html[data-sbm-edit="1"] [data-sbm-tab] { cursor: pointer; }
[data-sbm-source-off="1"],
[data-sbm-age-hidden="1"] { display: none !important; }
.sbm-menu-check {
  display: flex;
  align-items: center;
  margin-left: auto;
  padding-left: 8px;
  min-width: 14px;
}
[data-sbm-age-divider] {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 8px 2px;
  border: 0;
  background: transparent;
  color: var(--ui-text-quaternary, var(--ui-text-tertiary, currentColor));
  font-size: 0.64rem;
  font-weight: 600;
  letter-spacing: 0.12em;
  line-height: 1.2;
  text-transform: uppercase;
  cursor: pointer;
  user-select: none;
}
[data-sbm-age-divider] .sbm-age-label { flex-shrink: 0; }
[data-sbm-age-divider] .sbm-age-rule {
  flex: 1;
  min-width: 16px;
  height: 1px;
  background: var(--ui-stroke-tertiary, rgba(242, 242, 242, 0.12));
}
[data-sbm-age-divider] .sbm-age-caret {
  font-size: 10px;
  opacity: 0;
  transition: opacity 100ms ease;
}
[data-sbm-age-divider]:hover .sbm-age-caret,
[data-sbm-age-divider]:focus-visible .sbm-age-caret { opacity: 1; }
[data-sbm-manage-tabs] .codicon,
[data-sbm-customize] .codicon,
[data-sbm-device-option] .codicon {
  font-size: 0.9rem;
}
html[data-sbm-edit="1"] [data-sbm-nav],
html[data-sbm-edit="1"] [data-sbm-tab],
html[data-sbm-edit="1"] [data-sbm-sec-head],
html[data-sbm-edit="1"] [data-sbm-agent-head],
html[data-sbm-edit="1"] [data-sbm-more],
html[data-sbm-edit="1"] [data-sbm-device],
html[data-sbm-edit="1"] [data-sbm-device-head],
html[data-sbm-edit="1"] [data-sbm-project] {
  position: relative;
}
html[data-sbm-edit="1"] [data-sbm-nav]::after,
html[data-sbm-edit="1"] [data-sbm-tab]::after,
html[data-sbm-edit="1"] [data-sbm-sec-head]::after,
html[data-sbm-edit="1"] [data-sbm-more]::after,
html[data-sbm-edit="1"] [data-sbm-project]::after {
  content: '';
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border: 1px dashed color-mix(in srgb, var(--ui-accent, currentColor) 58%, transparent);
  border-radius: 3px;
  pointer-events: none;
  z-index: 2147483647;
}
/* Heading frames are body-level overlays. A pseudo-element or outline on the
   heading is clipped by the agent row's overflow and the machine card's rounded
   corners, so the visible frame ends up narrower and behind the header. */
html:not([data-sbm-edit="1"]) [data-sbm-frame-overlay] { display: none !important; }
[data-sbm-frame-overlay] {
  position: fixed;
  box-sizing: border-box;
  border: 1px dashed color-mix(in srgb, var(--ui-accent, currentColor) 50%, transparent);
  border-radius: 9px;
  pointer-events: none;
  z-index: 2147483647;
}
[data-sbm-frame-overlay][data-sbm-frame-kind="device"] { border-radius: 12px 12px 0 0; }
[data-sbm-frame-overlay][data-sbm-frame-hover="1"] { border-width: 2px; }
html[data-sbm-edit="1"] [data-sbm-sec-head]::after,
html[data-sbm-edit="1"] [data-sbm-more]::after,
html[data-sbm-edit="1"] [data-sbm-project]::after {
  border-color: color-mix(in srgb, var(--ui-accent, currentColor) 50%, transparent);
}
html[data-sbm-edit="1"] [data-sbm-nav]:hover::after,
html[data-sbm-edit="1"] [data-sbm-tab]:hover::after,
html[data-sbm-edit="1"] [data-sbm-sec-head]:hover::after,
html[data-sbm-edit="1"] [data-sbm-more]:hover::after,
html[data-sbm-edit="1"] [data-sbm-project]:hover::after {
  border-width: 2px;
}
[data-sbm-danger="1"] { color: var(--ui-red, #f87171) !important; }
[data-sbm-modal-backdrop] {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.58);
  -webkit-app-region: no-drag;
}
[data-sbm-modal-card] {
  width: min(440px, calc(100vw - 48px));
  box-sizing: border-box;
  padding: 18px;
  border: 1px solid var(--ui-stroke-secondary, rgba(242, 242, 242, 0.14));
  border-radius: 8px;
  background: var(--ui-bg-panel, #17171a);
  color: var(--ui-text-primary, #f2f2f2);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.5);
  font-size: 13px;
}
[data-sbm-modal-card] h2 { margin: 0 0 10px; font-size: 15px; font-weight: 650; }
[data-sbm-modal-card] p { margin: 0 0 16px; line-height: 1.5; color: var(--ui-text-secondary, rgba(242, 242, 242, 0.78)); }
[data-sbm-modal-row] { display: flex; justify-content: flex-end; gap: 8px; }
[data-sbm-modal-row] button {
  min-height: 28px;
  padding: 4px 12px;
  border-radius: 4px;
  border: 1px solid var(--ui-stroke-secondary, rgba(242, 242, 242, 0.14));
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
}
[data-sbm-modal-row] [data-sbm-modal-confirm] {
  border-color: var(--ui-red, #f87171);
  color: var(--ui-red, #f87171);
}
[data-sbm-modal-row] button:disabled { opacity: 0.5; cursor: default; }
`

let edit = false
let state = emptyState()
let drag = null
let pending = null
let didDrag = false
let clickGuard = false
let gripClickGuard = false
let scheduled = false
let rest = null
let sessionSources = {}
let thisDeviceTop = false
let bracketAge = false
let minimizeOnLaunch = false
let surfaceHiddenNotifications = false
let showInstalledByDefault = false
let lastRoute = ''
const knownBadges = new WeakSet()
const frameOverlays = new WeakMap()
const frameHoverArmed = new WeakSet()
let originalPushState = null
let originalReplaceState = null
const autoClickedInstalled = new WeakSet()
const autoOpenedFilters = new WeakSet()
const autoClosedFilters = new WeakSet()
let launchMinimizePending = false
const collapsedAge = new Set()
let lastContextDevice = ''
let lastContextAgent = ''
let bulkModal = null
let observer = null
let pluginStorage = null
let prefsDispose = null
const dragArmed = new WeakSet()

function emptyState() {
  return {
    navOrder: [], navHidden: [], secOrder: [], secHidden: [],
    deviceHidden: [], deviceOptions: {}, agentOptions: {}, projectHidden: [], agentHidden: [], moreHidden: [], tabHidden: [],
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return emptyState()
    const data = JSON.parse(raw)
    return {
      navOrder: listOf(data.navOrder),
      navHidden: listOf(data.navHidden),
      secOrder: listOf(data.secOrder),
      secHidden: listOf(data.secHidden),
      deviceHidden: listOf(data.deviceHidden),
      projectHidden: listOf(data.projectHidden),
      agentHidden: listOf(data.agentHidden),
      moreHidden: listOf(data.moreHidden),
      deviceOptions: data.deviceOptions && typeof data.deviceOptions === 'object' ? data.deviceOptions : {},
      agentOptions: data.agentOptions && typeof data.agentOptions === 'object' ? data.agentOptions : {},
      tabHidden: listOf(data.tabHidden),
    }
  } catch {
    return emptyState()
  }
}

function listOf(value) {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : []
}

const ALERT_SELECTOR = '[data-slot="rail-alert"], [data-attention="unread"], .portal-hidden-dot[data-attention="unread"], [data-glyph="dot"][data-state="unread"], .portal-nav-row-count'

function hasNotification(el) {
  if (!el) return false
  if (el.matches('[data-slot="rail-alert"], [data-attention="unread"]')) return true
  for (const badge of el.querySelectorAll(ALERT_SELECTOR)) {
    if (badge.classList?.contains('portal-nav-row-count')) {
      const count = Number((badge.textContent || '').trim())
      if (!Number.isFinite(count) || count <= 0) continue
    }
    return true
  }
  return false
}

function currentRoute() {
  return window.location.pathname + window.location.search
}

function badgesNow() {
  return [...document.querySelectorAll(ALERT_SELECTOR)]
}

function applyNotificationReveal() {
  const route = currentRoute()
  if (route !== lastRoute) {
    lastRoute = route
    document.querySelectorAll('[data-sbm-alert-shown]').forEach(el => el.removeAttribute('data-sbm-alert-shown'))
    // A badge that survives a route change is not a new notification. Keep it
    // remembered so the hidden row stays hidden until the badge is replaced.
    badgesNow().forEach(badge => knownBadges.add(badge))
  }
  if (!surfaceHiddenNotifications || edit) return
  for (const el of document.querySelectorAll('[data-sbm-off="1"][data-sbm-alert-shown]')) {
    if (!hasNotification(el)) setFlag(el, 'data-sbm-alert-shown', false)
  }
  for (const el of document.querySelectorAll('[data-sbm-off="1"]')) {
    const fresh = [...el.querySelectorAll(ALERT_SELECTOR)].some(badge => !knownBadges.has(badge))
    if (fresh && hasNotification(el)) {
      for (const badge of el.querySelectorAll(ALERT_SELECTOR)) knownBadges.add(badge)
      setFlag(el, 'data-sbm-alert-shown', true)
    }
  }
}

function watchNavigation() {
  const patch = name => {
    const original = window.history[name]
    if (typeof original !== 'function' || original.__sbmPatched) return null
    const wrapped = function (...args) {
      const result = original.apply(this, args)
      requestPaint()
      return result
    }
    wrapped.__sbmPatched = true
    window.history[name] = wrapped
    return original
  }
  originalPushState = patch('pushState')
  originalReplaceState = patch('replaceState')
  window.addEventListener('popstate', requestPaint)
}

function updateHeadingFrames() {
  if (!edit) {
    document.querySelectorAll('[data-sbm-frame-overlay]').forEach(el => el.remove())
    return
  }
  const seen = new Set()
  const specs = [
    ['[data-sbm-device-head]', 'device'],
    ['[data-sbm-agent-head]', 'agent']
  ]
  for (const [selector, kind] of specs) {
    for (const heading of document.querySelectorAll(selector)) {
      const rect = heading.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      let overlay = frameOverlays.get(heading)
      if (!overlay || !overlay.isConnected) {
        overlay = document.createElement('div')
        overlay.setAttribute('data-sbm-frame-overlay', kind)
        overlay.setAttribute('data-sbm-frame-kind', kind)
        document.body.appendChild(overlay)
        frameOverlays.set(heading, overlay)
      }
      if (!frameHoverArmed.has(heading)) {
        frameHoverArmed.add(heading)
        heading.addEventListener('mouseenter', () => {
          frameOverlays.get(heading)?.setAttribute('data-sbm-frame-hover', '1')
        })
        heading.addEventListener('mouseleave', () => {
          frameOverlays.get(heading)?.removeAttribute('data-sbm-frame-hover')
        })
      }
      const pad = kind === 'agent' ? 9 : 0
      overlay.style.left = `${rect.left - pad}px`
      overlay.style.top = `${rect.top}px`
      overlay.style.width = `${rect.width + pad * 2}px`
      overlay.style.height = `${rect.height}px`
      seen.add(overlay)
    }
  }
  for (const overlay of document.querySelectorAll('[data-sbm-frame-overlay]')) {
    if (!seen.has(overlay)) overlay.remove()
  }
}

function catalogFiltersTrigger() {
  for (const el of document.querySelectorAll('button,[role="button"]')) {
    const label = (el.getAttribute('aria-label') || '').trim()
    const text = (el.textContent || '').trim()
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue
    if (label.startsWith('Filters') || text === 'Filters') return el
  }
  return null
}

function visibleInstalledButton() {
  for (const leaf of document.querySelectorAll('*')) {
    if (leaf.children.length) continue
    if (!/^Installed$/i.test((leaf.textContent || '').trim())) continue
    const button = leaf.closest('button,[role="button"]')
    if (!button || button.getAttribute('aria-pressed') !== 'false' || autoClickedInstalled.has(button)) continue
    const rect = button.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return button
  }
  return null
}

function applyInstalledDefault() {
  if (!showInstalledByDefault || !document.querySelector('[data-catalog-filters]')) return
  const installed = visibleInstalledButton()
  if (installed) {
    autoClickedInstalled.add(installed)
    installed.click()
    const close = catalogFiltersTrigger()
    if (close && !autoClosedFilters.has(close)) {
      autoClosedFilters.add(close)
      close.click()
    }
    return
  }
  const trigger = catalogFiltersTrigger()
  if (trigger && !autoOpenedFilters.has(trigger)) {
    autoOpenedFilters.add(trigger)
    trigger.click()
  }
}

function saveState() {
  const raw = JSON.stringify(state)
  try {
    if (pluginStorage && typeof pluginStorage.set === 'function') pluginStorage.set(KEY, state)
    else localStorage.setItem(KEY, raw)
  } catch {
    localStorage.setItem(KEY, raw)
  }
  syncPrefs()
}

function previewOrder(ids, draggingId, dropIndex) {
  const list = Array.isArray(ids) ? ids : []
  if (!draggingId || typeof dropIndex !== 'number' || !Number.isFinite(dropIndex)) return list
  const moved = list.includes(draggingId)
  if (!moved) return list
  const rest = list.filter(id => id !== draggingId)
  const target = Math.min(Math.max(Math.trunc(dropIndex), 0), rest.length)
  return [...rest.slice(0, target), draggingId, ...rest.slice(target)]
}

function dropIndexAt(ids, draggingId, overId, isAfter) {
  const rest = (Array.isArray(ids) ? ids : []).filter(id => id !== draggingId)
  const base = rest.indexOf(overId)
  return base < 0 ? null : base + (isAfter ? 1 : 0)
}

function mergeOrder(saved, live) {
  const liveSet = new Set(live)
  const out = []
  for (const id of saved) {
    if (liveSet.has(id) && !out.includes(id)) out.push(id)
  }
  for (const id of live) {
    if (!out.includes(id)) out.push(id)
  }
  return out
}

function sameList(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function setFlag(el, name, on) {
  const cur = el.getAttribute(name)
  if (on) {
    if (cur !== '1') el.setAttribute(name, '1')
  } else if (cur !== null) {
    el.removeAttribute(name)
  }
}

const reorderAnimations = new WeakMap()
const activeReorderAnimations = new Set()
const LIFT_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'

function reducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function clearDropIndicator() {
  for (const el of document.querySelectorAll('[data-sbm-drop-before], [data-sbm-drop-after]')) {
    el.removeAttribute('data-sbm-drop-before')
    el.removeAttribute('data-sbm-drop-after')
  }
}

function applyDropIndicator(kind, ids, rows, group = null) {
  if (!group) clearDropIndicator()
  if (!drag || drag.kind !== kind) return
  const scopeRows = group ? rows.filter(row => row.group === group) : rows
  const scopeIds = ids.filter(id => scopeRows.some(row => row.id === id))
  const rest = scopeIds.filter(id => id !== drag.id)
  const before = rest.length > drag.dropIndex
  const markerId = before ? rest[drag.dropIndex] : rest[rest.length - 1]
  if (!markerId) return
  const markerEl = rowMap(scopeRows).get(markerId)?.el
  if (!markerEl) return
  setFlag(markerEl, before ? 'data-sbm-drop-before' : 'data-sbm-drop-after', true)
}

function rowGroup(el, kind) {
  if (kind !== 'nav') return null
  return el.closest('[data-slot="rail-core"], [data-slot="rail-plugins"], .portal-rail-foot') || el.parentElement
}

function kindRows(kind, group = null) {
  const out = []
  for (const el of document.querySelectorAll(`[data-sbm-id][data-sbm-kind="${kind}"]`)) {
    if (group && rowGroup(el, kind) !== group) continue
    const box = el.getBoundingClientRect()
    if (!box.width && !box.height) continue
    out.push({ el, id: el.getAttribute('data-sbm-id'), box, group: rowGroup(el, kind) })
  }
  return out
}

function rowLayoutTop(el) {
  let top = 0
  for (let node = el; node; node = node.offsetParent) top += node.offsetTop || 0
  if (top) return top
  return el.getBoundingClientRect().top + (window.scrollY || 0)
}

function dropIndexFromPoint(kind, y, draggingId, group = null) {
  const rest = kindRows(kind, group).filter(row => row.id !== draggingId)
  const pointerY = y + (window.scrollY || 0)
  for (let i = 0; i < rest.length; i++) {
    if (pointerY < rowLayoutTop(rest[i].el) + (rest[i].el.offsetHeight || rest[i].box.height) / 2) return i
  }
  return rest.length
}

function globalDropIndexFor(kind, group, localIndex, draggingId) {
  const global = orderFor(kind, currentOrderIds(kind))
  const restGlobal = global.filter(id => id !== draggingId)
  const restGroup = kindRows(kind, group).map(row => row.id).filter(id => id !== draggingId)
  if (!restGroup.length) return restGlobal.length
  if (localIndex >= restGroup.length) return restGlobal.indexOf(restGroup[restGroup.length - 1]) + 1
  return restGlobal.indexOf(restGroup[localIndex])
}

function captureRowRects(kind, group = null) {
  const rects = new Map()
  for (const row of kindRows(kind, group)) rects.set(row.id, row.box)
  return rects
}

function animateRowRects(rects, kind, group = null, draggingId = null) {
  if (!rects || !rects.size || reducedMotion()) return
  for (const row of kindRows(kind, group)) {
    if (row.id === draggingId) continue
    const before = rects.get(row.id)
    if (!before) continue
    const dx = before.left - row.box.left
    const dy = before.top - row.box.top
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
    const running = reorderAnimations.get(row.el)
    if (running) running.cancel()
    if (typeof row.el.animate !== 'function') continue
    const animation = row.el.animate(
      [{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
      { duration: 260, easing: LIFT_EASE },
    )
    reorderAnimations.set(row.el, animation)
    activeReorderAnimations.add(animation)
    const clear = () => {
      activeReorderAnimations.delete(animation)
      reorderAnimations.delete(row.el)
    }
    animation.onfinish = animation.oncancel = clear
  }
}

function createLiftClone(rowEl, rect) {
  const clone = rowEl.cloneNode(true)
  clone.removeAttribute('data-sbm-id')
  clone.removeAttribute('data-sbm-kind')
  clone.removeAttribute('data-sbm-dragging')
  clone.removeAttribute('data-sbm-drop-before')
  clone.removeAttribute('data-sbm-drop-after')
  clone.setAttribute('data-sbm-lift', '1')
  clone.setAttribute('aria-hidden', 'true')
  Object.assign(clone.style, {
    left: `${rect.left}px`, top: `${rect.top}px`,
    width: `${rect.width}px`, height: `${rect.height}px`,
  })
  document.body.appendChild(clone)
  return clone
}

function createDropSlot(rect) {
  const slot = document.createElement('div')
  slot.setAttribute('data-sbm-drop-slot', '1')
  slot.style.width = `${rect.width}px`
  slot.style.height = `${rect.height}px`
  return slot
}

function insertDropSlot(index) {
  if (!drag?.slot || !drag.group) return
  const rest = kindRows(drag.kind, drag.group).filter(row => row.el !== drag.el)
  const ref = rest[index]?.el || null
  if (ref) drag.group.insertBefore(drag.slot, ref)
  else drag.group.appendChild(drag.slot)
}

function setSlotIndicator(after) {
  if (!drag?.slot) return
  setFlag(drag.slot, 'data-sbm-drop-before', !after)
  setFlag(drag.slot, 'data-sbm-drop-after', after)
}

function moveLiftClone(dx, dy) {
  if (!drag?.clone) return
  drag.lastDx = dx
  drag.lastDy = dy
  drag.clone.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${reducedMotion() ? 1 : 1.04})`
}

function settleLiftClone(done, d = drag) {
  if (!d?.clone) return done?.()
  const clone = d.clone
  const rowEl = d.el
  const finalRect = d.landingRect || kindRows(d.kind, d.group).find(row => row.id === d.id)?.box
  const targetX = finalRect ? finalRect.left - d.rect.left : d.lastDx
  const targetY = finalRect ? finalRect.top - d.rect.top : d.lastDy
  const finish = () => {
    clone.remove()
    if (rowEl) {
      rowEl.style.display = ''
      rowEl.style.opacity = ''
    }
    done?.()
  }
  if (reducedMotion() || typeof clone.animate !== 'function') return finish()
  const animation = clone.animate([
    { transform: `translate3d(${d.lastDx}px, ${d.lastDy}px, 0) scale(${reducedMotion() ? 1 : 1.04})`, opacity: 0.97 },
    { transform: `translate3d(${targetX}px, ${targetY}px, 0) scale(1)`, opacity: 1 },
  ], { duration: 260, easing: LIFT_EASE })
  animation.onfinish = animation.oncancel = finish
}

function setEdit(on) {
  edit = Boolean(on)
  const root = document.documentElement
  if (edit) {
    if (root.getAttribute('data-sbm-edit') !== '1') root.setAttribute('data-sbm-edit', '1')
  } else if (root.hasAttribute('data-sbm-edit')) {
    root.removeAttribute('data-sbm-edit')
  }
  paint()
}

function newSessionButton() {
  const tour = document.querySelector(`[data-tour="${NEW_TOUR}"]`)
  if (!tour) {
    const portal = document.querySelector('[data-slot="new-session-split"] .portal-new-session-main')
    return portal || null
  }
  return tour.closest(NAV_BUTTON) || tour.closest('button')
}

function editHost() {
  const search = document.querySelector('[data-zone-pane="sessions"] button[aria-label="Search chats"]')
  if (search && search.parentElement) return { host: search.parentElement, after: search }
  const button = newSessionButton()
  return button ? { host: button, after: null } : null
}

function ensureEditBtn() {
  const icon = '<i class="codicon codicon-list-ordered" aria-hidden="true"></i>'
  const found = editHost()
  if (!found) return null
  const { host, after } = found
  let btn = host.querySelector(':scope > [data-sbm-edit-btn]')
  if (btn) {
    if (!btn.querySelector('.codicon-list-ordered')) btn.innerHTML = icon
    return btn
  }
  btn = document.createElement('span')
  btn.setAttribute('data-sbm-edit-btn', '1')
  btn.setAttribute('role', 'button')
  btn.setAttribute('tabindex', '0')
  btn.title = 'Edit sidebar'
  btn.innerHTML = icon
  if (after && after.parentNode === host) host.insertBefore(btn, after.nextSibling)
  else host.appendChild(btn)
  const toggle = event => {
    event.preventDefault()
    event.stopPropagation()
    setEdit(!edit)
  }
  btn.addEventListener('pointerdown', event => {
    event.preventDefault()
    event.stopPropagation()
  })
  btn.addEventListener('click', toggle)
  btn.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') toggle(event)
  })
  return btn
}

function onContextTarget(event) {
  const kebab = event.target.closest?.('[data-slot="dropdown-menu-trigger"]')
  if (event.button !== 2 && !kebab) return
  const device = event.target.closest?.('[data-sbm-device]')
  lastContextDevice = device ? (device.getAttribute('data-sbm-device') || '') : ''
  const group = event.target.closest?.('[data-slot="agent-group"]')
  lastContextAgent = group ? (group.getAttribute('aria-label') || '') : ''
}

function navIdFrom(li) {
  const tour = li.querySelector('[data-tour^="sidebar-nav-"]')
  if (!tour) return ''
  const value = tour.getAttribute('data-tour') || ''
  if (value === NEW_TOUR) return ''
  return value.startsWith('sidebar-nav-') ? value.slice('sidebar-nav-'.length) : ''
}

function collectNav() {
  const button = newSessionButton()
  if (!button) return { ul: null, rows: [] }
  const ul = button.closest('[data-slot="sidebar-menu"]')
  if (!ul) return { ul: null, rows: [] }
  const rows = []
  for (const li of ul.querySelectorAll(':scope > [data-slot="sidebar-menu-item"]')) {
    const id = navIdFrom(li)
    if (!id) continue
    rows.push({ el: li, id, kind: 'nav' })
  }
  return { ul, rows }
}

function sectionLabel(group) {
  const label = group.querySelector('span.uppercase')
  return label ? label.textContent.trim() : ''
}

function collectSections() {
  const scope = document.querySelector('[data-sessions-mode]')
  if (!scope) return { parent: null, rows: [], search: false }
  const groups = [...scope.querySelectorAll(':scope > [data-slot="sidebar-group"]')]
  const search = !groups.some(group => PINNED_LABELS.has(sectionLabel(group)))
  if (search) return { parent: scope, rows: [], search: true }
  const rows = []
  for (const group of groups) {
    const id = sectionLabel(group)
    if (!id) continue
    rows.push({ el: group, id, kind: 'sec' })
  }
  return { parent: scope, rows, search: false }
}

function ensureGrip(host) {
  let grip = host.querySelector(':scope > [data-sbm-grip]')
  if (!grip) {
    grip = document.createElement('span')
    grip.setAttribute('data-sbm-grip', '1')
    grip.draggable = false
    grip.title = 'Drag to reorder'
    grip.innerHTML = '<i class="codicon codicon-gripper" aria-hidden="true"></i>'
    host.insertBefore(grip, host.firstChild)
    grip.addEventListener('pointerdown', event => {
      const el = event.currentTarget.closest('[data-sbm-id]')
      if (el) onGripPointerDown(event, el)
    })
  }
  return grip
}

function navGripHost(li) {
  return li.querySelector(NAV_BUTTON) || li.querySelector('button')
}

function secGripHost(group) {
  const header = group.firstElementChild
  if (!header) return null
  return header.querySelector(':scope > button') || header.querySelector(':scope > div') || header
}

function placeGrip(row, host) {
  for (const grip of [...row.el.querySelectorAll('[data-sbm-grip]')]) {
    if (!host || grip.parentNode !== host) grip.remove()
  }
  if (edit && host) ensureGrip(host)
}

function markRow(row) {
  if (row.el.getAttribute('data-sbm-id') !== row.id) row.el.setAttribute('data-sbm-id', row.id)
  if (row.el.getAttribute('data-sbm-kind') !== row.kind) row.el.setAttribute('data-sbm-kind', row.kind)
}

function applyHidden(row, hidden) {
  setFlag(row.el, 'data-sbm-off', hidden)
}

function applyOrder(parent, orderedEls, keepFirst) {
  if (!parent) return
  const wanted = []
  if (keepFirst && keepFirst.parentNode === parent) wanted.push(keepFirst)
  for (const el of orderedEls) {
    if (el.parentNode !== parent || el === keepFirst) continue
    if (!wanted.includes(el)) wanted.push(el)
  }
  const current = [...parent.children].filter(el => wanted.includes(el))
  let same = current.length === wanted.length
  if (same) {
    for (let i = 0; i < wanted.length; i++) {
      if (current[i] !== wanted[i]) {
        same = false
        break
      }
    }
  }
  if (same) return
  for (const el of wanted) parent.appendChild(el)
}

function liveIds(rows) {
  return rows.map(row => row.id)
}

function hiddenSet(kind) {
  if (kind === 'nav') return new Set(state.navHidden)
  if (kind === 'device') return new Set(state.deviceHidden)
  return new Set(state.secHidden)
}

function orderFor(kind, live) {
  const saved = kind === 'nav' ? state.navOrder : state.secOrder
  return mergeOrder(saved, live)
}

function writeOrder(kind, next) {
  if (kind === 'nav') {
    if (sameList(state.navOrder, next)) return
    state.navOrder = next
  } else {
    if (sameList(state.secOrder, next)) return
    state.secOrder = next
  }
  saveState()
}

function toggleHidden(kind, id) {
  const key = kind === 'nav' ? 'navHidden' : kind === 'tab' ? 'tabHidden' : kind === 'device' ? 'deviceHidden' : kind === 'project' ? 'projectHidden' : kind === 'agent' ? 'agentHidden' : kind === 'more' ? 'moreHidden' : 'secHidden'
  const cur = new Set(state[key])
  if (cur.has(id)) cur.delete(id)
  else cur.add(id)
  state[key] = [...cur]
  saveState()
  paint()
}

function rowMap(rows) {
  const map = new Map()
  for (const row of rows) map.set(row.id, row)
  return map
}

function orderedEls(rows, ids) {
  const map = rowMap(rows)
  const out = []
  for (const id of ids) {
    const row = map.get(id)
    if (row) out.push(row.el)
  }
  return out
}

function currentDragIds() {
  if (!drag) return null
  return previewOrder(drag.ids, drag.id, drag.globalDropIndex ?? drag.dropIndex)
}

function paintNav() {
  const { ul, rows } = collectNav()
  if (!ul) return
  const live = liveIds(rows)
  const ids = drag && drag.kind === 'nav' ? currentDragIds() : orderFor('nav', live)
  if (!(drag && drag.kind === 'nav')) {
    if (!sameList(state.navOrder, ids)) {
      state.navOrder = ids
      saveState()
    }
  }
  const hidden = hiddenSet('nav')
  for (const row of rows) {
    markRow(row)
    applyHidden(row, hidden.has(row.id))
    const host = navGripHost(row.el)
    placeGrip(row, host)
    setFlag(row.el, 'data-sbm-dragging', Boolean(drag && drag.kind === 'nav' && drag.id === row.id))
  }
  const newLi = newSessionButton()?.closest('[data-slot="sidebar-menu-item"]') || null
  if (!(drag && drag.kind === 'nav' && drag.slot)) {
    applyOrder(ul, orderedEls(rows, ids), newLi)
    applyDropIndicator('nav', ids, rows)
  }
}

function paintSections() {
  const { parent, rows, search } = collectSections()
  if (!parent || search) {
    if (parent) {
      for (const group of parent.querySelectorAll(':scope > [data-slot="sidebar-group"]')) {
        group.querySelectorAll('[data-sbm-grip]').forEach(el => el.remove())
      }
    }
    return
  }
  const live = liveIds(rows)
  const ids = drag && drag.kind === 'sec' ? currentDragIds() : orderFor('sec', live)
  if (!(drag && drag.kind === 'sec')) {
    if (!sameList(state.secOrder, ids)) {
      state.secOrder = ids
      saveState()
    }
  }
  const hidden = hiddenSet('sec')
  for (const row of rows) {
    markRow(row)
    applyHidden(row, hidden.has(row.id))
    const host = secGripHost(row.el)
    placeGrip(row, host)
    setFlag(row.el, 'data-sbm-dragging', Boolean(drag && drag.kind === 'sec' && drag.id === row.id))
  }
  if (!(drag && drag.kind === 'sec' && drag.slot)) {
    applyOrder(parent, orderedEls(rows, ids), null)
    applyDropIndicator('sec', ids, rows)
  }
}

function paint() {
  const btn = ensureEditBtn()
  if (btn) btn.title = edit ? 'Done managing tabs and sidebar' : 'Manage tabs and sidebar'
  paintNav()
  paintSections()
  paintPortal()
  paintTabs()
  paintSessions()
  paintAgeDividers()
  applyDeviceOrder()
  applyNotificationReveal()
  applyInstalledDefault()
  updateHeadingFrames()
}

function requestPaint() {
  if (scheduled) return
  scheduled = true
  requestAnimationFrame(() => {
    scheduled = false
    paint()
  })
}

function currentOrderIds(kind) {
  if (kind === 'nav') {
    const rows = collectNav().rows
    return rows.length ? liveIds(rows) : portalNavIds()
  }
  return liveIds(collectSections().rows)
}

function onGripPointerDown(event, rowEl) {
  if (event.button !== 0 || !edit || drag) return
  const id = rowEl.getAttribute('data-sbm-id')
  const kind = rowEl.getAttribute('data-sbm-kind')
  if (!id || !kind) return
  event.preventDefault()
  event.stopPropagation()
  gripClickGuard = true
  setTimeout(() => { gripClickGuard = false }, 500)
  const ids = currentOrderIds(kind)
  const box = rowEl.getBoundingClientRect()
  pending = {
    rowEl, id, kind, ids, fromIndex: ids.indexOf(id),
    pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
    rect: { left: box.left, top: box.top, width: box.width, height: box.height },
  }
  try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* capture is best-effort */ }
}

function liftPending(event) {
  const p = pending
  if (!p) return
  pending = null
  const clone = createLiftClone(p.rowEl, p.rect)
  const slot = createDropSlot(p.rect)
  const group = rowGroup(p.rowEl, p.kind)
  drag = {
    id: p.id, kind: p.kind, ids: p.ids, fromIndex: p.fromIndex,
    group, slot,
    dropIndex: p.fromIndex,
    globalDropIndex: p.fromIndex,
    rect: p.rect, el: p.rowEl, clone,
    pointerId: p.pointerId, startX: p.startX, startY: p.startY,
    lastDx: 0, lastDy: 0,
  }
  p.rowEl.style.display = 'none'
  insertDropSlot(p.fromIndex)
  setSlotIndicator(false)
  moveLiftClone(event.clientX - p.startX, event.clientY - p.startY)
  didDrag = true
  paint()
}

function updateReorderFromPoint(y) {
  if (!drag) return
  const next = dropIndexFromPoint(drag.kind, y, drag.id, drag.group)
  if (next === null || next === drag.dropIndex) return
  const rects = captureRowRects(drag.kind, drag.group)
  drag.dropIndex = next
  drag.globalDropIndex = globalDropIndexFor(drag.kind, drag.group, next, drag.id)
  insertDropSlot(next)
  const restCount = kindRows(drag.kind, drag.group).filter(row => row.el !== drag.el).length
  setSlotIndicator(next >= restCount)
  paint()
  animateRowRects(rects, drag.kind, drag.group, drag.id)
  }

function onReorderPointerMove(event) {
  if (pending && event.pointerId === pending.pointerId) {
    const dx = event.clientX - pending.startX
    const dy = event.clientY - pending.startY
    if (Math.hypot(dx, dy) < 3) return
    liftPending(event)
  }
  if (!drag || event.pointerId !== drag.pointerId) return
  event.preventDefault()
  moveLiftClone(event.clientX - drag.startX, event.clientY - drag.startY)
  updateReorderFromPoint(event.clientY)
}

function finishReorder(commit) {
  if (!drag) { pending = null; return }
  const d = drag
  // Capture the preview slot before React can re-render the rail back to its
  // old order; the clone must land where the separator already pointed.
  d.landingRect = d.slot?.getBoundingClientRect() || kindRows(d.kind, d.group).find(row => row.id === d.id)?.box || d.rect
  d.slot?.remove()
  if (d.el) d.el.style.display = ''
  if (commit) writeOrder(d.kind, previewOrder(d.ids, d.id, d.globalDropIndex ?? d.dropIndex))
  drag = null
  paint()
  requestAnimationFrame(() => {
    if (drag) return
    const rects = captureRowRects(d.kind, d.group)
    paint()
    animateRowRects(rects, d.kind, d.group, d.id)
  })
  if (didDrag) {
    clickGuard = true
    setTimeout(() => { clickGuard = false }, 0)
  }
  settleLiftClone(() => {
    didDrag = false
  }, d)
}

function onReorderPointerUp(event) {
  if (drag && event.pointerId !== drag.pointerId) return
  if (pending && event.pointerId !== pending.pointerId) return
  finishReorder(Boolean(drag))
}

function onReorderPointerCancel(event) {
  if (drag && event.pointerId !== drag.pointerId) return
  if (pending && event.pointerId !== pending.pointerId) return
  if (drag) {
    const rects = captureRowRects(drag.kind, drag.group)
    drag.slot?.remove()
    if (drag.el) drag.el.style.display = ''
    drag.dropIndex = drag.fromIndex
    drag.globalDropIndex = drag.fromIndex
    paint()
    animateRowRects(rects, drag.kind, drag.group, drag.id)
  }
  pending = null
  finishReorder(false)
}

function isTrailingSectionAction(event, group) {
  const header = group.firstElementChild
  if (!header || !header.contains(event.target)) return false
  const grip = event.target.closest('[data-sbm-grip]')
  if (grip) return true
  const labelBtn = header.querySelector('button')
  if (labelBtn && labelBtn.contains(event.target)) return false
  return true
}

function onClickCapture(event) {
  const ageDivider = event.target.closest('[data-sbm-age-divider]')
  if (ageDivider) {
    if (event.__sbmAgeHandled) return
    event.__sbmAgeHandled = true
    event.preventDefault()
    event.stopPropagation()
    const scope = ageDivider.getAttribute('data-sbm-age-scope') || ''
    const key = ageDivider.getAttribute('data-sbm-age-bucket') || ''
    const full = `${scope}:${key}`
    if (collapsedAge.has(full)) collapsedAge.delete(full)
    else collapsedAge.add(full)
    paintAgeDividers()
    return
  }
  if (event.target.closest('[data-sbm-manage-tabs]')) {
    event.preventDefault()
    event.stopPropagation()
    setEdit(true)
    setTimeout(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), 0)
    return
  }
  if (gripClickGuard || clickGuard || pending || drag || didDrag) {
    gripClickGuard = false
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (!edit) return
  const tab = event.target.closest('[data-sbm-tab]')
  if (tab) {
    const id = tab.getAttribute('data-sbm-tab')
    if (id) {
      event.preventDefault()
      event.stopPropagation()
      toggleHidden('tab', id)
      return
    }
  }
  const portalNav = event.target.closest('[data-sbm-nav]')
  if (portalNav) {
    const id = portalNav.getAttribute('data-sbm-nav')
    if (id && !event.target.closest('[data-sbm-grip]')) {
      event.preventDefault()
      event.stopPropagation()
      toggleHidden('nav', id)
      return
    }
  }
  const more = event.target.closest('[data-sbm-more]')
  if (more) {
    const id = more.getAttribute('data-sbm-more')
    if (id && !event.target.closest('[data-sbm-grip]')) {
      event.preventDefault()
      event.stopPropagation()
      toggleHidden('more', id)
      return
    }
  }
  const project = event.target.closest('[data-sbm-project]')
  if (project) {
    const id = project.getAttribute('data-sbm-project')
    if (id && !event.target.closest('[data-sbm-grip]')) {
      event.preventDefault()
      event.stopPropagation()
      toggleHidden('project', id)
      return
    }
  }
  const agentItem = event.target.closest('[data-sbm-agent-item]')
  if (agentItem) {
    const id = agentItem.getAttribute('data-sbm-agent-item')
    if (id && !event.target.closest('[data-sbm-grip]')) {
      event.preventDefault()
      event.stopPropagation()
      toggleHidden('agent', id)
      return
    }
  }
  const device = event.target.closest('[data-sbm-device]')
  if (device) {
    const id = device.getAttribute('data-sbm-device')
    if (id && !event.target.closest('[data-sbm-grip]')) {
      event.preventDefault()
      event.stopPropagation()
      toggleHidden('device', id)
      return
    }
  }
  const secHead = event.target.closest('[data-sbm-sec-head]')
  if (secHead) {
    const id = secHead.getAttribute('data-sbm-id')
    if (id && !event.target.closest('[data-sbm-grip]')) {
      event.preventDefault()
      event.stopPropagation()
      toggleHidden('sec', id)
      return
    }
  }
  if (event.target.closest('[data-sbm-edit-btn]')) return
  if (event.target.closest('[data-sbm-grip]')) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  const row = event.target.closest('[data-sbm-id]')
  if (!row) return
  const kind = row.getAttribute('data-sbm-kind')
  const id = row.getAttribute('data-sbm-id')
  if (!kind || !id) return
  if (kind === 'sec') {
    const header = row.firstElementChild
    if (!header || !header.contains(event.target)) return
    if (isTrailingSectionAction(event, row)) return
  }
  event.preventDefault()
  event.stopPropagation()
  toggleHidden(kind, id)
}

function onKeydown(event) {
  if (event.key === 'Escape' && (drag || pending)) {
    event.preventDefault()
    event.stopPropagation()
    onReorderPointerCancel({ pointerId: drag?.pointerId ?? pending.pointerId })
    return
  }
  if (event.key === 'Escape' && edit) {
    event.stopPropagation()
    setEdit(false)
  }
}

function SettingsPage({ ctx }) {
  const [on, setOn] = useState(Boolean(ctx.storage && typeof ctx.storage.get === 'function' && ctx.storage.get(TOP_KEY, false) === true))
  const change = next => {
    setOn(next)
    ctx.storage?.set?.(TOP_KEY, next)
    thisDeviceTop = next
    applyDeviceOrder()
  }
  const [ageOn, setAgeOn] = useState(Boolean(ctx.storage && typeof ctx.storage.get === 'function' && ctx.storage.get(AGE_KEY, false) === true))
  const changeAge = next => {
    setAgeOn(next)
    ctx.storage?.set?.(AGE_KEY, next)
    bracketAge = next
    paintAgeDividers()
  }
  const [minOn, setMinOn] = useState(Boolean(ctx.storage && typeof ctx.storage.get === 'function' && ctx.storage.get(MIN_KEY, false) === true))
  const changeMin = next => {
    setMinOn(next)
    ctx.storage?.set?.(MIN_KEY, next)
    minimizeOnLaunch = next
  }
  const [alertOn, setAlertOn] = useState(Boolean(ctx.storage && typeof ctx.storage.get === 'function' && ctx.storage.get(ALERT_KEY, false) === true))
  const changeAlert = next => {
    setAlertOn(next)
    ctx.storage?.set?.(ALERT_KEY, next)
    surfaceHiddenNotifications = next
    paint()
  }
  const [installedOn, setInstalledOn] = useState(Boolean(ctx.storage && typeof ctx.storage.get === 'function' && ctx.storage.get(INSTALLED_KEY, false) === true))
  const changeInstalled = next => {
    setInstalledOn(next)
    ctx.storage?.set?.(INSTALLED_KEY, next)
    showInstalledByDefault = next
    paint()
  }
  const ToggleRow = pluginSdk.ToggleRow
  const control = ToggleRow
    ? jsx(ToggleRow, {
      checked: on,
      id: 'sbm-this-device-top',
      label: 'This Device always on top',
      description: 'Keep This device first in the Agents section of the redesigned sidebar, even when alphabetical order would place it elsewhere.',
      onChange: change,
    })
    : jsx('input', {
      type: 'checkbox',
      checked: on,
      'aria-label': 'This Device always on top',
      onChange: event => change(event.target.checked),
    })
  return jsxs('div', { children: [
    jsx('h3', { style: { margin: '0 0 8px', fontSize: '1rem' }, children: 'Agents' }),
    control,
    ToggleRow
      ? jsx(ToggleRow, {
        checked: ageOn,
        id: 'sbm-bracket-age',
        label: 'Bracket Sessions by Age',
        description: 'Group older sessions under Earlier today, Yesterday, 2 days ago, 3 days ago, This week, Last week, This month, Last month and Older. Click a caption to collapse its rows.',
        onChange: changeAge,
      })
      : jsx('input', {
        type: 'checkbox',
        checked: ageOn,
        'aria-label': 'Bracket Sessions by Age',
        onChange: event => changeAge(event.target.checked),
      }),
    ToggleRow
      ? jsx(ToggleRow, {
        checked: minOn,
        id: 'sbm-minimize-brackets-on-launch',
        label: 'Minimize Brackets on Launch',
        description: 'Start every date bracket collapsed when the desktop client opens, as long as Bracket Sessions by Age is on.',
        onChange: changeMin,
      })
      : jsx('input', {
        type: 'checkbox',
        checked: minOn,
        'aria-label': 'Minimize Brackets on Launch',
        onChange: event => changeMin(event.target.checked),
      }),
    ToggleRow
      ? jsx(ToggleRow, {
        checked: alertOn,
        id: 'sbm-surface-hidden-notifications',
        label: 'Surface Hidden Sections if they have Notifications',
        description: 'Keep a hidden sidebar row visible while it carries an unread dot or count. It hides again as soon as the badge clears.',
        onChange: changeAlert,
      })
      : jsx('input', {
        type: 'checkbox',
        checked: alertOn,
        'aria-label': 'Surface Hidden Sections if they have Notifications',
        onChange: event => changeAlert(event.target.checked),
      }),
    jsx('h3', { style: { margin: '16px 0 8px', fontSize: '1rem' }, children: 'Plugins & Skills' }),
    ToggleRow
      ? jsx(ToggleRow, {
        checked: installedOn,
        id: 'sbm-show-installed-by-default',
        label: 'Show Installed by Default',
        description: 'Open the Plugins or Skills catalog on its Installed facet instead of the available list. A filter you choose after opening stays yours.',
        onChange: changeInstalled,
      })
      : jsx('input', {
        type: 'checkbox',
        checked: installedOn,
        'aria-label': 'Show Installed by Default',
        onChange: event => changeInstalled(event.target.checked),
      }),
  ] })
}

function start(ctx) {
  pluginStorage = ctx && ctx.storage ? ctx.storage : null
  rest = typeof ctx.rest === 'function' ? ctx.rest : null
  thisDeviceTop = Boolean(pluginStorage && typeof pluginStorage.get === 'function' && pluginStorage.get(TOP_KEY, false) === true)
  bracketAge = Boolean(pluginStorage && typeof pluginStorage.get === 'function' && pluginStorage.get(AGE_KEY, false) === true)
  minimizeOnLaunch = Boolean(pluginStorage && typeof pluginStorage.get === 'function' && pluginStorage.get(MIN_KEY, false) === true)
  surfaceHiddenNotifications = Boolean(pluginStorage && typeof pluginStorage.get === 'function' && pluginStorage.get(ALERT_KEY, false) === true)
  showInstalledByDefault = Boolean(pluginStorage && typeof pluginStorage.get === 'function' && pluginStorage.get(INSTALLED_KEY, false) === true)
  lastRoute = currentRoute()
  launchMinimizePending = minimizeOnLaunch && bracketAge
  state = loadState()
  if (pluginStorage && typeof pluginStorage.get === 'function') {
    try {
      const saved = pluginStorage.get(KEY, null)
      if (saved && typeof saved === 'object') {
        state = {
          navOrder: listOf(saved.navOrder), navHidden: listOf(saved.navHidden),
          secOrder: listOf(saved.secOrder), secHidden: listOf(saved.secHidden),
          deviceHidden: listOf(saved.deviceHidden),
          projectHidden: listOf(saved.projectHidden),
          agentHidden: listOf(saved.agentHidden),
          moreHidden: listOf(saved.moreHidden),
          deviceOptions: saved.deviceOptions && typeof saved.deviceOptions === 'object' ? saved.deviceOptions : {},
          agentOptions: saved.agentOptions && typeof saved.agentOptions === 'object' ? saved.agentOptions : {},
          tabHidden: listOf(saved.tabHidden),
        }
      }
    } catch { /* fall back to the legacy key */ }
  }
  syncPrefs()
  registerPrefs(ctx)
  document.getElementById(STYLE_ID)?.remove()
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)

  paint()
  injectMenuRows()
  void loadSessionSources()
  observer = new MutationObserver(() => {
    injectMenuRows()
    if (drag) return
    requestPaint()
  })
  observer.observe(document.body, { childList: true, subtree: true })

  document.addEventListener('pointermove', onReorderPointerMove, true)
  document.addEventListener('pointerup', onReorderPointerUp, true)
  document.addEventListener('pointercancel', onReorderPointerCancel, true)
  document.addEventListener('click', onClickCapture, true)
  document.addEventListener('pointerdown', onContextTarget, true)
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('scroll', updateHeadingFrames, true)
  window.addEventListener('resize', updateHeadingFrames)
  watchNavigation()

  return () => {
    observer?.disconnect()
    observer = null
    document.removeEventListener('pointermove', onReorderPointerMove, true)
    document.removeEventListener('pointerup', onReorderPointerUp, true)
    document.removeEventListener('pointercancel', onReorderPointerCancel, true)
    document.removeEventListener('click', onClickCapture, true)
    document.removeEventListener('pointerdown', onContextTarget, true)
    window.removeEventListener('keydown', onKeydown, true)
    window.removeEventListener('scroll', updateHeadingFrames, true)
    window.removeEventListener('resize', updateHeadingFrames)
    window.removeEventListener('popstate', requestPaint)
    if (originalPushState) window.history.pushState = originalPushState
    if (originalReplaceState) window.history.replaceState = originalReplaceState
    document.querySelectorAll('[data-sbm-frame-overlay]').forEach(el => el.remove())
    closeBulkModal()
    document.getElementById(STYLE_ID)?.remove()
    document.documentElement.removeAttribute('data-sbm-edit')
    document.querySelectorAll('[data-sbm-edit-btn], [data-sbm-grip]').forEach(el => el.remove())
    document.querySelectorAll('[data-sbm-device]').forEach(el => el.removeAttribute('data-sbm-device'))
    document.querySelectorAll('[data-sbm-device-head]').forEach(el => el.removeAttribute('data-sbm-device-head'))
    document.querySelectorAll('[data-sbm-alert-shown]').forEach(el => el.removeAttribute('data-sbm-alert-shown'))
  document.querySelectorAll('[data-sbm-project], [data-sbm-agent-item], [data-sbm-agent-head], [data-sbm-more], [data-sbm-sec-head]').forEach(el => {
    el.removeAttribute('data-sbm-project')
    el.removeAttribute('data-sbm-agent-item')
    el.removeAttribute('data-sbm-agent-head')
    el.removeAttribute('data-sbm-more')
    el.removeAttribute('data-sbm-sec-head')
  })
    document.querySelectorAll('[data-sbm-tab]').forEach(el => {
      el.removeAttribute('data-sbm-tab')
      el.removeAttribute('data-sbm-tab-off')
    })
    document.querySelectorAll('[data-sbm-manage-tabs], [data-sbm-customize], [data-sbm-device-option], [data-sbm-agent-option], [data-sbm-agent-separator]').forEach(el => el.remove())
    lastContextDevice = ''
    lastContextAgent = ''
    document.querySelectorAll('[data-sbm-id]').forEach(el => {
      el.removeAttribute('data-sbm-id')
      el.removeAttribute('data-sbm-kind')
      el.removeAttribute('data-sbm-off')
      el.removeAttribute('data-sbm-dragging')
      el.style.transition = ''
      el.style.transform = ''
    })
    document.querySelectorAll('[data-sbm-drop-before], [data-sbm-drop-after]').forEach(el => {
      el.removeAttribute('data-sbm-drop-before')
      el.removeAttribute('data-sbm-drop-after')
    })
    prefsDispose?.()
    prefsDispose = null
    for (const animation of activeReorderAnimations) animation.cancel?.()
    activeReorderAnimations.clear()
    document.querySelector('[data-sbm-lift]')?.remove()
    document.querySelector('[data-sbm-drop-slot]')?.remove()
    drag?.clone?.remove()
    drag = null
    pending = null
    edit = false
    pluginStorage = null
  }
}

// --- Redesigned shell (portal sidebar + global rail) -----------------------
// The old DOM (sidebar-menu, data-sessions-mode, hover-marquee) is gone in the
// Dec 2 client. Nav hide/order now goes through the SDK's sidebarNav.prefs
// contribution; core keeps ownership of the rail. Session sections still have
// no SDK seam, so the personal edition marks and re-orders those rows itself.
function portalNavId(btn) {
  const label = (btn.getAttribute('aria-label') || '').trim()
  if (PORTAL_NAV_BY_LABEL[label]) return PORTAL_NAV_BY_LABEL[label]
  if (EXT_NAV_BY_LABEL[label]) return EXT_NAV_BY_LABEL[label]
  if (btn.getAttribute('data-nav-spot') === 'plugin') {
    return `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}:nav`
  }
  return ''
}

function portalSectionId(group) {
  const slot = group.getAttribute('data-slot') || ''
  if (slot === 'pinned-shelf') return 'Pinned'
  if (slot === 'agent-section') return 'Agents'
  if (slot === 'group-chats-section') return 'Group chats'
  return (group.querySelector('[data-slot="sidebar-section-label"]')?.textContent || '').replace(/\s+/g, ' ').trim()
}

function portalNavIds() {
  return [...new Set([...document.querySelectorAll(PORTAL_NAV)].map(portalNavId).filter(Boolean))]
}

function prefsPayload() {
  const current = new Set(portalNavIds())
  const mapId = id => {
    const next = PORTAL_NAV_ALIAS[id] || id
    return current.has(next) ? next : (current.has(id) ? id : next)
  }
  return {
    // Hidden rows must stay in the DOM so edit mode can bring them back.
    // Core's `hide` removes the button entirely, which strands the off state.
    hide: [],
    order: [...new Set(state.navOrder.map(mapId))],
  }
}

function syncPrefs() {
  if (!pluginStorage && !document.querySelector('[data-slot="global-nav"]')) return
  const data = prefsPayload()
  if (prefsDispose) {
    // Re-registering the same contribution id replaces the entry in core's
    // registry, so no teardown is needed between paints.
    pluginStorage = pluginStorage || null
  }
  try {
    const ctxRegister = globalThis.__sbmRegister
    if (typeof ctxRegister === 'function') {
      prefsDispose = ctxRegister([{ id: 'nav-prefs', area: SIDEBAR_NAV_PREFS_AREA, data }])
    }
  } catch { /* the contribution is best-effort for non-SDK harnesses */ }
}

function registerPrefs(ctx) {
  if (!ctx || typeof ctx.registerMany !== 'function') return
  globalThis.__sbmRegister = cs => ctx.registerMany(cs)
  syncPrefs()
  ctx.onDispose(() => { delete globalThis.__sbmRegister })
}

// Tab context menus have no SDK seam. Clone a real menu row's classes so the
// injected entry inherits the shell's own option styling, and keep the click
// here: it only flips personal edit mode, it never navigates or closes tabs.
function makeMenuRow(menu, attrs, label, checked, onClick, anchor) {
  const native = menu.querySelector('[role="menuitem"]')
  const row = document.createElement('div')
  row.setAttribute('role', attrs.role)
  row.setAttribute(attrs.marker, '1')
  if (attrs.danger) row.setAttribute('data-sbm-danger', '1')
  if (attrs.role === 'menuitemcheckbox') row.setAttribute('aria-checked', checked ? 'true' : 'false')
  if (native) row.className = native.className
  if (attrs.extraClass) row.className = `${row.className} ${attrs.extraClass}`.trim()
  if (attrs.nativeStyle) {
    row.setAttribute('data-slot', attrs.role === 'menuitemcheckbox' ? 'dropdown-menu-checkbox-item' : 'dropdown-menu-item')
    row.setAttribute('data-orientation', 'vertical')
    row.setAttribute('data-radix-collection-item', '')
    if (attrs.role !== 'menuitemcheckbox') row.setAttribute('data-variant', 'default')
    row.tabIndex = -1
  }
  if (!attrs.nativeStyle) {
    row.style.cssText = [
      'display:flex', 'align-items:center', 'gap:8px', 'min-height:32px',
      'padding:4px 10px', 'border-radius:3px', 'font-size:14px', 'cursor:pointer'
    ].join(';')
  }
  const paint = () => {
    if (attrs.role !== 'menuitemcheckbox') {
      row.innerHTML = `<span class="codicon ${attrs.glyph}" aria-hidden="true"></span><span>${label}</span>`
      return
    }
    const checked = row.getAttribute('aria-checked') === 'true'
    if (attrs.nativeStyle) row.setAttribute('data-state', checked ? 'checked' : 'unchecked')
    const glyph = checked ? '<span class="codicon codicon-check" aria-hidden="true"></span>' : ''
    const checkClass = attrs.nativeStyle ? 'ml-auto flex items-center pl-2 text-foreground' : 'sbm-menu-check'
    row.innerHTML = `<span>${label}</span><span class="${checkClass}" aria-hidden="true">${glyph}</span>`
  }
  paint()
  row.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    onClick(row, paint)
  })
  menu.insertBefore(row, anchor || null)
  return row
}

function optionOn(options, key) {
  if (!options) return true
  if (options.channels === false && (key === 'discord' || key === 'telegram')) return false
  return options[key] !== false
}

function setOption(options, key, value) {
  if (key === 'discord' || key === 'telegram') {
    if (value && options.channels === false) options.channels = true
  }
  options[key] = value
}

function sessionTargetsForAgent(agentId) {
  const targets = []
  const seen = new Set()
  for (const row of document.querySelectorAll('[data-session-key]')) {
    const group = row.closest('[data-slot="agent-group"]')
    if (!group || (group.getAttribute('aria-label') || '') !== agentId) continue
    if (row.closest('[hidden]') || row.closest('[data-sbm-off="1"], [data-sbm-source-off="1"]')) continue
    const section = row.closest('[data-slot="sidebar-group"], .portal-section, [data-sbm-sec-portal]')
    if (section && PINNED_LABELS.has(sectionLabel(section))) continue
    let key = null
    try { key = JSON.parse(row.getAttribute('data-session-key') || 'null') } catch { continue }
    if (!Array.isArray(key) || !key[2]) continue
    const id = String(key[2])
    const profile = String(key[1] || 'default')
    const unique = `${profile}|${id}`
    if (seen.has(unique)) continue
    seen.add(unique)
    targets.push({ id, profile })
  }
  return targets
}

function closeBulkModal() {
  if (bulkModal) bulkModal.remove()
  bulkModal = null
}

async function waitForGateway() {
  const host = pluginSdk.host
  for (let i = 0; i < 20; i++) {
    if (typeof host?.getGateway === 'function' && host.getGateway()) return
    if (host?.state?.gateway?.get?.() === 'open') return
    await new Promise(resolve => setTimeout(resolve, 150))
  }
}

async function runBulkSessions(kind, targets) {
  const host = pluginSdk.host
  if (!host || typeof host.request !== 'function') throw new Error('Gateway requests are unavailable in this build')
  await waitForGateway()
  const failures = []
  for (const { id, profile } of targets) {
    try {
      if (kind === 'archive') {
        await host.request('session.archive', { session_id: id, archived: true, profile })
      } else {
        const gateway = typeof host.getGateway === 'function' ? host.getGateway() : null
        const protocol = gateway?.protocol
        if (typeof protocol?.retainedMutation !== 'function') throw new Error('Delete needs the current desktop build')
        const params = protocol.retainedMutation(id, profile, 'delete', {}, true)
        await host.request('session.mutate', params)
      }
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  if (failures.length) throw new Error(`${failures.length} of ${targets.length} sessions failed: ${failures[0]}`)
}

function showBulkSessionModal(kind, agentId, targets) {
  closeBulkModal()
  const verb = kind === 'delete' ? 'Delete' : 'Archive'
  const backdrop = document.createElement('div')
  backdrop.setAttribute('data-sbm-modal-backdrop', '1')
  const card = document.createElement('div')
  card.setAttribute('data-sbm-modal-card', '1')
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  card.setAttribute('aria-label', `${verb} all visible sessions`)
  const title = document.createElement('h2')
  title.textContent = `${verb} all visible sessions for ${agentId || 'this agent'}?`
  const body = document.createElement('p')
  body.textContent = `${targets.length} visible session${targets.length === 1 ? '' : 's'} will be ${kind === 'delete' ? 'deleted' : 'archived'}. Pinned sessions are excluded, along with sessions in hidden channels and rows hidden from the chat list. Sessions inside closed age brackets are included.`
  const row = document.createElement('div')
  row.setAttribute('data-sbm-modal-row', '1')
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const confirm = document.createElement('button')
  confirm.type = 'button'
  confirm.setAttribute('data-sbm-modal-confirm', '1')
  confirm.setAttribute('data-sbm-danger', '1')
  confirm.textContent = `${verb} ${targets.length}`
  confirm.disabled = targets.length === 0
  cancel.addEventListener('click', closeBulkModal)
  confirm.addEventListener('click', async () => {
    confirm.disabled = true
    cancel.disabled = true
    confirm.textContent = kind === 'delete' ? 'Deleting…' : 'Archiving…'
    try {
      await runBulkSessions(kind, targets)
      closeBulkModal()
    } catch (error) {
      body.textContent = error instanceof Error ? error.message : String(error)
      confirm.textContent = 'Try again'
      confirm.disabled = false
      cancel.disabled = false
    }
  })
  row.append(cancel, confirm)
  card.append(title, body, row)
  backdrop.appendChild(card)
  backdrop.addEventListener('mousedown', event => { if (event.target === backdrop) closeBulkModal() })
  document.body.appendChild(backdrop)
  bulkModal = backdrop
  confirm.focus()
}

function injectMenuRows() {
  for (const menu of document.querySelectorAll('[data-slot="context-menu-content"][data-state="open"]')) {
    const items = [...menu.querySelectorAll('[role="menuitem"]')]
    if (!items.length) continue
    const hideChats = items.find(item => /^hide chats$/i.test((item.textContent || '').trim()))
    if (!hideChats) continue
    if (!menu.querySelector('[data-sbm-customize]')) {
      makeMenuRow(menu, {
        role: 'menuitem', marker: 'data-sbm-customize', glyph: 'codicon-list-unordered'
      }, 'Customize Tabs', false, () => {
        setEdit(true)
        setTimeout(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), 0)
      }, hideChats)
    }
    const deviceId = lastContextDevice
    if (!deviceId || menu.querySelector('[data-sbm-device-option]')) continue
    const anchor = hideChats
    if (!menu.querySelector('[data-sbm-device-heading]')) {
      makeMenuRow(menu, {
        role: 'menuitem', marker: 'data-sbm-device-heading', glyph: 'codicon-broadcast', nativeStyle: true
      }, 'Channels', false, () => {}, anchor)
    }
    const options = state.deviceOptions[deviceId] || { channels: true, crons: true }
    const rows = [
      ['discord', 'Discord'],
      ['telegram', 'Telegram'],
      ['crons', 'Crons'],
    ]
    for (const [key, label] of rows) {
      makeMenuRow(menu, {
        role: 'menuitemcheckbox', marker: 'data-sbm-device-option', nativeStyle: true,
        extraClass: 'portal-agent-menu-setting'
      }, label, optionOn(options, key), (row, redraw) => {
        const current = state.deviceOptions[deviceId] || { channels: true, crons: true }
        const next = row.getAttribute('aria-checked') !== 'true'
        setOption(current, key, next)
        row.setAttribute('aria-checked', next ? 'true' : 'false')
        redraw()
        state.deviceOptions[deviceId] = current
        saveState()
        paint()
      }, anchor)
    }
    if (!menu.querySelector('[data-sbm-device-separator]')) {
      const separator = document.createElement('div')
      separator.setAttribute('role', 'separator')
      separator.setAttribute('aria-orientation', 'horizontal')
      separator.setAttribute('data-slot', 'dropdown-menu-separator')
      separator.setAttribute('data-sbm-device-separator', '1')
      separator.style.cssText = 'margin:4px -4px;height:1px;background:var(--ui-stroke-tertiary, rgba(242, 242, 242, 0.12))'
      menu.insertBefore(separator, anchor)
    }
  }
  for (const menu of document.querySelectorAll('[data-slot="dropdown-menu-content"][data-state="open"]')) {
    const items = [...menu.querySelectorAll('[role="menuitem"]')]
    if (!items.some(item => /view and manage agent|hide from chat list/i.test((item.textContent || '').trim()))) continue
    const agentId = lastContextAgent
    if (!agentId || menu.querySelector('[data-sbm-agent-option]')) continue
    if (!menu.querySelector('[data-sbm-agent-heading]')) {
      makeMenuRow(menu, {
        role: 'menuitem', marker: 'data-sbm-agent-heading', glyph: 'codicon-broadcast', nativeStyle: true
      }, 'Channels', false, () => {}, items.find(item => /hide from chat list/i.test((item.textContent || '').trim())) || null)
    }
    const hideItem = items.find(item => /hide from chat list/i.test((item.textContent || '').trim())) || null
    const anchor = hideItem
    const options = state.agentOptions[agentId] || { channels: true, crons: true }
    const rows = [
      ['discord', 'Discord'],
      ['telegram', 'Telegram'],
      ['crons', 'Crons'],
    ]
    for (const [key, label] of rows) {
      makeMenuRow(menu, {
        role: 'menuitemcheckbox', marker: 'data-sbm-agent-option', nativeStyle: true,
        extraClass: 'portal-agent-menu-setting'
      }, label, optionOn(options, key), (row, redraw) => {
        const current = state.agentOptions[agentId] || { channels: true, crons: true }
        const next = row.getAttribute('aria-checked') !== 'true'
        setOption(current, key, next)
        row.setAttribute('aria-checked', next ? 'true' : 'false')
        redraw()
        state.agentOptions[agentId] = current
        saveState()
        paint()
      }, anchor)
    }
    if (!menu.querySelector('[data-sbm-agent-separator]')) {
      const separator = document.createElement('div')
      separator.setAttribute('role', 'separator')
      separator.setAttribute('aria-orientation', 'horizontal')
      separator.setAttribute('data-slot', 'dropdown-menu-separator')
      separator.setAttribute('data-sbm-agent-separator', '1')
      separator.style.cssText = 'margin:4px -4px;height:1px;background:var(--ui-stroke-tertiary, rgba(242, 242, 242, 0.12))'
      menu.insertBefore(separator, anchor)
    }
    const afterHide = hideItem.nextElementSibling || null
    const openDialog = kind => {
      const targets = sessionTargetsForAgent(agentId)
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      showBulkSessionModal(kind, agentId, targets)
    }
    if (!menu.querySelector('[data-sbm-agent-archive]')) {
      makeMenuRow(menu, {
        role: 'menuitem', marker: 'data-sbm-agent-archive', glyph: 'codicon-archive', nativeStyle: true,
        danger: true
      }, 'Archive All Sessions', false, () => openDialog('archive'), afterHide)
    }
    if (!menu.querySelector('[data-sbm-agent-delete]')) {
      makeMenuRow(menu, {
        role: 'menuitem', marker: 'data-sbm-agent-delete', glyph: 'codicon-trash', nativeStyle: true,
        danger: true
      }, 'Delete All Sessions', false, () => openDialog('delete'), afterHide)
    }
  }
}

function sourceCategory(row, sessionId) {
  const source = sessionSources[sessionId] || ''
  if (source === 'telegram' || source === 'discord') return source
  if (source === 'cron' || source === 'schedule') return 'crons'
  if (/^\d{8}_\d{6}_/.test(sessionId)) return 'discord'
  if (/^(telegram|tg)[-_:]/i.test(sessionId)) return 'telegram'
  const title = (row.querySelector('[data-slot="session-title"]')?.textContent || '').trim()
  if (/ · [A-Z][a-z]{2} \d{2} \d{2}:\d{2}$/.test(title)) return 'crons'
  return ''
}

function ageLocaleWeekStart() {
  try {
    const locale = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale)
    const info = locale.weekInfo || locale.getWeekInfo?.()
    return typeof info?.firstDay === 'number' ? info.firstDay % 7 : 1
  } catch {
    return 1
  }
}

function ageNominalDay(ms) {
  const d = new Date(ms - 4 * 3600000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function ageWeekStart(ms, weekStartsOn) {
  const d = new Date(ms)
  const back = (d.getDay() - weekStartsOn + 7) % 7
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime()
}

function ageBucket(ms, nowMs, weekStartsOn) {
  const nominal = ageNominalDay(ms)
  const today = ageNominalDay(nowMs)
  const dayDiff = Math.round((today - nominal) / 86400000)
  if (dayDiff <= 0) return { at: nominal, key: 'today', kind: 'today' }
  if (dayDiff === 1) return { at: nominal, key: 'yesterday', kind: 'yesterday' }
  if (dayDiff === 2) return { at: nominal, key: 'two-days', kind: 'twoDays' }
  if (dayDiff === 3) return { at: nominal, key: 'three-days', kind: 'threeDays' }
  const week = ageWeekStart(today, weekStartsOn)
  if (nominal >= week) return { at: nominal, key: 'this-week', kind: 'thisWeek' }
  const previous = new Date(week)
  if (nominal >= new Date(previous.getFullYear(), previous.getMonth(), previous.getDate() - 7).getTime()) {
    return { at: nominal, key: 'last-week', kind: 'lastWeek' }
  }
  const d = new Date(nominal)
  const now = new Date(today)
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
    return { at: nominal, key: 'this-month', kind: 'thisMonth' }
  }
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime()
  if (nominal >= prevMonth) return { at: nominal, key: 'last-month', kind: 'lastMonth' }
  return { at: nominal, key: 'older', kind: 'older' }
}

function ageLabel(bucket) {
  switch (bucket.kind) {
    case 'today': return 'Earlier today'
    case 'yesterday': return 'Yesterday'
    case 'twoDays': return '2 days ago'
    case 'threeDays': return '3 days ago'
    case 'thisWeek': return 'This week'
    case 'lastWeek': return 'Last week'
    case 'thisMonth': return 'This month'
    case 'lastMonth': return 'Last month'
    default: return 'Older'
  }
}

// The classic client never labelled the newest burst: cut it at the first
// real pause closest to five sessions, then bucket everything below it.
function ageHeadCutoff(times, nowMs, weekStartsOn) {
  let bestIdx = -1
  let bestScore = Number.POSITIVE_INFINITY
  let runEnded = false
  for (let i = 1; i < times.length; i++) {
    const gap = times[i - 1] - times[i]
    const endsRun = gap > 8 * 3600000
    if (gap >= 30 * 60000 || endsRun) {
      const score = Math.abs(Math.log(i / 5))
      if (score < bestScore) {
        bestScore = score
        bestIdx = i
        runEnded = endsRun
      }
    }
    if (endsRun) break
  }
  if (bestIdx < 0) return Number.NEGATIVE_INFINITY
  if (runEnded && ageBucket(times[0], nowMs, weekStartsOn).key === ageBucket(times[bestIdx], nowMs, weekStartsOn).key) {
    return Number.POSITIVE_INFINITY
  }
  return times[bestIdx - 1]
}

function ageScope(row) {
  const section = row.closest('[data-sbm-sec-portal]')
  const device = row.closest('[data-sbm-device]')
  const agent = row.closest('[data-slot="agent-group"]')
  return [
    section ? section.getAttribute('data-sbm-sec-portal') : '',
    device ? device.getAttribute('data-sbm-device') : '',
    agent ? agent.getAttribute('aria-label') : '',
  ].join('|')
}

function paintAgeDividers() {
  const existing = [...document.querySelectorAll('[data-sbm-age-divider]')]
  if (!bracketAge) {
    for (const divider of existing) divider.remove()
    for (const row of document.querySelectorAll('[data-sbm-age-group],[data-sbm-age-hidden]')) {
      row.removeAttribute('data-sbm-age-group')
      row.removeAttribute('data-sbm-age-hidden')
    }
    document.documentElement.removeAttribute('data-sbm-age-signature')
    return
  }
  const containers = new Map()
  for (const row of document.querySelectorAll('[data-session-key]')) {
    const time = row.querySelector('time[datetime]')
    if (!time) continue
    const section = row.closest('[data-sbm-sec-portal]')
    const label = section ? (section.getAttribute('data-sbm-sec-portal') || '') : ''
    if (label === 'Pinned' || /search/i.test(label)) continue
    const ts = Date.parse(time.getAttribute('datetime') || '')
    const parent = row.parentElement
    if (!Number.isFinite(ts) || !parent) continue
    if (!containers.has(parent)) containers.set(parent, [])
    containers.get(parent).push({ row, ts })
  }
  const now = Date.now()
  const weekStartsOn = ageLocaleWeekStart()
  const desired = []
  const flags = []
  for (const [parent, rows] of containers) {
    const cutoff = ageHeadCutoff(rows.map(item => item.ts).sort((a, b) => b - a), now, weekStartsOn)
    const scope = ageScope(rows[0].row)
    const emitted = new Set()
    let lastKey = null
    for (const { row, ts } of rows) {
      let groupKey = '__recent__'
      let bucket = null
      if (ts < cutoff) {
        bucket = ageBucket(ts, now, weekStartsOn)
        groupKey = bucket.key
      }
      if (groupKey !== '__recent__' && !emitted.has(groupKey)) {
        emitted.add(groupKey)
        desired.push({ parent, row, scope, key: groupKey, label: ageLabel(bucket) })
      }
      flags.push({ row, scope, key: groupKey })
      lastKey = groupKey
    }
    void lastKey
  }
  const signature = [...containers.entries()].map(([parent, rows]) => {
    const buckets = desired.filter(item => item.parent === parent).map(item => item.key).join(',')
    const ids = rows.map(item => item.row.getAttribute('data-session-key') || '').join(',')
    return `${buckets}::${ids}`
  }).join('||')
  if (signature !== document.documentElement.getAttribute('data-sbm-age-signature')) {
    for (const divider of existing) divider.remove()
    for (const item of desired) {
      const divider = document.createElement('button')
      divider.type = 'button'
      divider.setAttribute('data-sbm-age-divider', '1')
      divider.setAttribute('data-sbm-age-scope', item.scope)
      divider.setAttribute('data-sbm-age-bucket', item.key)
      divider.innerHTML = `<span class="sbm-age-label"></span><span class="sbm-age-rule"></span><span class="sbm-age-caret codicon" aria-hidden="true"></span>`
      divider.querySelector('.sbm-age-label').textContent = item.label
      item.parent.insertBefore(divider, item.row)
    }
    document.documentElement.setAttribute('data-sbm-age-signature', signature)
  }
  if (launchMinimizePending && desired.length) {
    for (const item of desired) collapsedAge.add(`${item.scope}:${item.key}`)
    launchMinimizePending = false
  }
  for (const divider of document.querySelectorAll('[data-sbm-age-divider]')) {
    const full = `${divider.getAttribute('data-sbm-age-scope')}:${divider.getAttribute('data-sbm-age-bucket')}`
    const collapsed = collapsedAge.has(full)
    divider.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
    divider.title = collapsed ? 'Expand sessions' : 'Collapse sessions'
    const caret = divider.querySelector('.sbm-age-caret')
    if (caret) caret.className = `sbm-age-caret codicon codicon-chevron-${collapsed ? 'right' : 'down'}`
  }
  for (const { row, scope, key } of flags) {
    row.setAttribute('data-sbm-age-group', key)
    setFlag(row, 'data-sbm-age-hidden', key !== '__recent__' && collapsedAge.has(`${scope}:${key}`))
  }
}

function paintSessions() {
  for (const row of document.querySelectorAll('[data-session-key]')) {
    let key = null
    try {
      key = JSON.parse(row.getAttribute('data-session-key') || 'null')
    } catch { continue }
    const id = Array.isArray(key) ? key[2] : null
    if (!id) continue
    const category = sourceCategory(row, id)
    row.setAttribute('data-sbm-source', category || 'local')
    const device = row.closest('[data-sbm-device]')
    const deviceId = device ? device.getAttribute('data-sbm-device') : ''
    const agentGroup = row.closest('[data-slot="agent-group"]')
    const agentKey = agentGroup ? (agentGroup.getAttribute('aria-label') || '') : ''
    // Agent and device settings are separate scopes. An agent with no setting
    // shows every source even when its device has one turned off.
    const options = agentGroup
      ? state.agentOptions[agentKey]
      : (deviceId ? state.deviceOptions[deviceId] : null)
    const off = Boolean(options && (
      !optionOn(options, category) && category !== ''
    ))
    setFlag(row, 'data-sbm-source-off', off)
  }
}

function applyDeviceOrder() {
  if (!thisDeviceTop) return
  const device = [...document.querySelectorAll('[data-sbm-device]')]
    .find(el => el.getAttribute('data-sbm-device') === 'This device')
  if (!device || !device.parentElement || device.parentElement.firstElementChild === device) return
  device.parentElement.insertBefore(device, device.parentElement.firstElementChild)
}

async function loadSessionSources() {
  if (typeof rest !== 'function') return
  try {
    const data = await rest('/session-sources', { timeoutMs: 8000 })
    sessionSources = data && data.sources && typeof data.sources === 'object' ? data.sources : {}
    paintSessions()
  } catch { /* DOM heuristics still classify channels and crons */ }
}

function tabId(tab) {
  return tab.getAttribute('data-pane-tab-id') || tab.getAttribute('aria-label') || ''
}

function paintTabs() {
  const hidden = new Set(state.tabHidden)
  for (const tab of document.querySelectorAll('[data-slot="pane-tab"]')) {
    const id = tabId(tab)
    if (!id) continue
    tab.setAttribute('data-sbm-tab', id)
    setFlag(tab, 'data-sbm-tab-off', hidden.has(id))
  }
}

function applyPortalNavOrder(buttons) {
  const rows = []
  for (const btn of buttons) {
    const id = portalNavId(btn)
    if (!id) continue
    const group = rowGroup(btn, 'nav')
    if (!group) continue
    rows.push({ el: btn, id, group })
  }
  if (!rows.length) return
  if (drag && drag.kind === 'nav' && drag.slot) return
  clearDropIndicator()
  const ids = drag && drag.kind === 'nav' ? currentDragIds() : orderFor('nav', rows.map(row => row.id))
  for (const group of new Set(rows.map(row => row.group))) {
    const groupRows = rows.filter(row => row.group === group)
    const live = new Set(groupRows.map(row => row.id))
    const ordered = ids.filter(id => live.has(id))
    for (const row of groupRows) {
      if (!ordered.includes(row.id)) ordered.push(row.id)
    }
    applyOrder(group, orderedEls(groupRows, ordered), null)
    if (!drag || drag.kind !== 'nav' || groupRows.some(row => row.id === drag.id)) {
      applyDropIndicator('nav', ids, groupRows, group)
    }
  }
}

function paintPortal() {
  const buttons = [...document.querySelectorAll(PORTAL_NAV)]
  const hidden = new Set(state.navHidden)
  for (const btn of buttons) {
    const id = portalNavId(btn)
    if (!id) continue
    btn.setAttribute('data-sbm-nav', id)
    setFlag(btn, 'data-sbm-id', true)
    btn.setAttribute('data-sbm-id', id)
    btn.setAttribute('data-sbm-kind', 'nav')
    setFlag(btn, 'data-sbm-off', hidden.has(id))
    setFlag(btn, 'data-sbm-dragging', Boolean(drag && drag.kind === 'nav' && drag.id === id))
    if (edit) {
      btn.draggable = false
      if (!dragArmed.has(btn)) {
        dragArmed.add(btn)
        btn.addEventListener('pointerdown', event => onGripPointerDown(event, btn))
      }
    } else if (btn.draggable) {
      btn.draggable = false
    }
  }
  applyPortalNavOrder(buttons)
  const parent = document.querySelector('.portal-sidebar-sections')
  if (!parent) return
  const groups = [...parent.querySelectorAll(PORTAL_SECTION)].filter(group => portalSectionId(group))
  const secHidden = new Set(state.secHidden)
  const deviceHidden = new Set(state.deviceHidden)
  for (const device of parent.querySelectorAll('[data-slot="gateway-group"]')) {
    const heading = device.querySelector('[data-slot="gateway-heading"]')
    const id = (heading?.getAttribute('aria-label') || heading?.textContent || '').replace(/\s+/g, ' ').trim()
    if (!id) continue
    device.setAttribute('data-sbm-device', id)
    device.setAttribute('data-sbm-id', id)
    device.setAttribute('data-sbm-kind', 'device')
    setFlag(device, 'data-sbm-off', deviceHidden.has(id))
    if (heading) heading.setAttribute('data-sbm-device-head', id)
  }
  const projectHidden = new Set(state.projectHidden)
  const agentHidden = new Set(state.agentHidden)
  const moreHidden = new Set(state.moreHidden)
  for (const agent of parent.querySelectorAll('[data-slot="agent-group"]')) {
    const label = (agent.getAttribute('aria-label') || '').trim()
    if (!label) continue
    const device = agent.closest('[data-sbm-device]')?.getAttribute('data-sbm-device') || ''
    const id = `${device}|${label}`
    agent.setAttribute('data-sbm-agent-item', id)
    agent.setAttribute('data-sbm-id', id)
    agent.setAttribute('data-sbm-kind', 'agent')
    setFlag(agent, 'data-sbm-off', agentHidden.has(id))
    const heading = agent.querySelector('[data-slot="agent-heading"]')
    if (heading) heading.setAttribute('data-sbm-agent-head', id)
  }
  for (const more of parent.querySelectorAll('[data-slot="row-button"].portal-session-more')) {
    const agent = more.closest('[data-slot="agent-group"]')
    const label = agent ? (agent.getAttribute('aria-label') || '') : ''
    const device = agent?.closest('[data-sbm-device]')?.getAttribute('data-sbm-device') || ''
    const id = `${device}|${label}|show-more`
    more.setAttribute('data-sbm-more', id)
    more.setAttribute('data-sbm-id', id)
    more.setAttribute('data-sbm-kind', 'more')
    setFlag(more, 'data-sbm-off', moreHidden.has(id))
  }
  for (const project of parent.querySelectorAll('[data-slot="portal-project-group"]')) {
    const name = (project.querySelector('[data-slot="portal-project-row"] [data-slot="tooltip-trigger"]')?.textContent || '').replace(/\s+/g, ' ').trim()
    if (!name) continue
    const agent = project.closest('[data-slot="agent-group"]')?.getAttribute('aria-label') || ''
    const id = `${agent}|${name}`
    project.setAttribute('data-sbm-project', id)
    project.setAttribute('data-sbm-id', id)
    project.setAttribute('data-sbm-kind', 'project')
    setFlag(project, 'data-sbm-off', projectHidden.has(id))
  }
  for (const group of groups) {
    const id = portalSectionId(group)
    group.setAttribute('data-sbm-id', id)
    group.setAttribute('data-sbm-kind', 'sec')
    group.setAttribute('data-sbm-sec-portal', id)
    setFlag(group, 'data-sbm-off', secHidden.has(id))
    const header = group.querySelector('[data-slot="sidebar-section-label"]')
    if (header) {
      header.setAttribute('data-sbm-sec-head', id)
      header.setAttribute('data-sbm-id', id)
      header.setAttribute('data-sbm-kind', 'sec')
    }
    placeGrip({ el: group }, header)
  }
  const ids = drag && drag.kind === 'sec' ? currentDragIds() : orderFor('sec', groups.map(portalSectionId))
  applyOrder(parent, orderedEls(groups.map(group => ({ el: group, id: portalSectionId(group) })), ids), null)
  applyDeviceOrder()
}

export default {
  id: ID,
  name: 'Hermes Desktop Zen',
  description: 'Reorder and hide sidebar nav rows, sections and agent devices from a dim glyph after Search chats.',
  defaultEnabled: false,
  register(ctx) {
    if (typeof ctx.registerSettingsPage === 'function') {
      ctx.registerSettingsPage({
        id: ID,
        title: 'Hermes Desktop Zen',
        icon: 'list-unordered',
        order: 70,
        render: () => jsx(SettingsPage, { ctx }),
      })
    }
    ctx.onDispose(start(ctx))
  },
}
