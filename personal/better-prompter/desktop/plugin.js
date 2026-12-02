/**
 * Better Prompter — personal desktop plugin (id: better-prompter).
 *
 * Two composer tweaks. Both drive the app's OWN controls instead of repeating a
 * gateway call, so the core keeps ownership of queue retirement, transport
 * freezing and the steer failure toast.
 *
 *  1. A steer glyph in front of every queued message. Clicking it dispatches a
 *     click on the row's existing trailing Steer button
 *     (`queue-panel.tsx` renderEntryActions, `onSteerNow` → `steerQueuedNow` /
 *     `steerQueuedPrompt` in `queue-slot.tsx`). That path sends the RPC, retires
 *     the queue entry and reports a failed steer; a plugin-side
 *     `session.steer` call would skip all three.
 *
 *  2. Ctrl+Enter and Ctrl+click send as Steer while a turn runs. Both dispatch
 *     a click on the composer's existing ghost Steer button (`controls.tsx`
 *     renderSteerButton → `steerDraft('steer')` in `hooks/use-composer-submit.ts`),
 *     which clears the draft, freezes `@terminal` chips and re-queues the text
 *     when the turn already ended. With no steer available, Ctrl+Enter presses
 *     the composer's own primary button so a fresh session can still send.
 *
 * DOM hooks, verified against apps/desktop/src (December 2026 build):
 *  - `[data-slot="composer-status-stack"] [data-slot="status-row"]` — queue rows
 *    (StatusRow in components/chat/status-row.tsx).
 *  - `.status-row-icon .codicon-comment` — the leading glyph only a queued
 *    message row carries (`leading={<Codicon name="comment" />}`).
 *  - `.status-row-content` — where the glyph goes: INSIDE the content column, so
 *    the row's four-column grid and its hover-revealed action column are left
 *    exactly as the app draws them.
 *  - `.status-row-actions button` — the trailing Steer button, found by its
 *    steering-wheel icon: `tabler-icon-steering-wheel` in the classic shell,
 *    `[data-pixel-icon="joystick"]` in the portal shell (TABLER_PIXEL mapping).
 *  - `[data-slot="composer-trailing-actions"] button[type="submit"]` — the
 *    primary Send/Queue/Stop button; its label is a child <span>.
 *  - `[data-slot="composer-rich-input"]` — the contenteditable draft editor.
 *
 * Every global is namespaced: the `bp-` class prefix and `data-better-prompter-*`
 * attributes. Nothing is written to app storage or localStorage.
 */

const ID = 'better-prompter'
const STYLE_ID = 'better-prompter-style'

const ROW = "[data-slot='composer-status-stack'] [data-slot='status-row']"
const ROW_CONTENT = '.status-row-content'
const ROW_ACTIONS = '.status-row-actions'
const ROW_LEAD_GLYPH = '.status-row-icon .codicon-comment'

const COMPOSER_ROOT = '[data-slot="composer-root"]'
const COMPOSER_INPUT = '[data-slot="composer-rich-input"]'
const COMPOSER_ACTIONS = '[data-slot="composer-trailing-actions"]'
const COMPOSER_ATTACHMENTS = '[data-slot="composer-attachments"]'
const COMPOSER_BODY = '[data-slot="composer-fade"]'
// The "editing a queued prompt" banner (QueuedEditBanner in chat-bar-parts.tsx).
// Its second class is the only stable marker it ships; while it is up the draft
// belongs to a queue entry, not to the live turn, so Enter must stay Enter.
const EDIT_BANNER = '[class*="bg-accent/18"]'

const GLYPH_ATTR = 'data-better-prompter-steer'
const ROW_ATTR = 'data-better-prompter-row'
const CTRL_ROOT_ATTR = 'data-better-prompter-ctrl'
const CTRL_LABEL_ATTR = 'data-better-prompter-ctrl-label'
const CTRL_TEXT_ATTR = 'data-better-prompter-ctrl-text'

const STEER_ICON = 'svg[class*="steering-wheel"], svg[data-pixel-icon="joystick"]'
// The app's pixel Joystick, the same glyph its own queued-row Steer button uses.
const STEER_PATH = 'M4 14h16v2H4zm0 6h16v2H4zm-2-4h2v4H2zm18 0h2v4h-2zM10 2h4v2h-4zM8 4h2v4H8zm6 0h2v4h-2zm-4 4h4v2h-4zm1 2h2v4h-2zm-4 2h2v2H7z'
const SEND_ICON = 'svg[class*="corner-down-left"], svg[data-pixel-icon="corner-down-left"]'
const ROW_DISMISS = '.status-row-dismiss button'
const GLYPH_LABEL = 'Steer this queued message now'
const GLYPH_IDLE_LABEL = 'Send this queued message now (no running turn to steer)'
const CTRL_LABEL = 'Steer message'

const CSS = `
.bp-steer-glyph {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  align-self: center;
  width: 0.875rem;
  height: 0.875rem;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--foreground, currentColor);
  opacity: 0.45;
  cursor: pointer;
  line-height: 1;
}

.bp-steer-glyph svg {
  width: 0.8rem;
  height: 0.8rem;
  font-size: 0.8rem;
}

.bp-steer-glyph:hover {
  opacity: 1;
}

.bp-steer-glyph:focus-visible {
  outline: 1px solid color-mix(in srgb, var(--dt-composer-ring, currentColor) 60%, transparent);
  outline-offset: 1px;
}


/* The Ctrl label. The app owns the button's text node and rewrites it on every
   render, so the swap is a pseudo-element over a hidden label span: React can
   change the span's text all it likes and the label still reads "Steer message"
   for as long as Ctrl is down. */
html[data-better-prompter-ctrl='1'] [data-better-prompter-ctrl-text] {
  display: none;
}

html[data-better-prompter-ctrl='1'] [data-better-prompter-ctrl-label]::before {
  content: attr(data-better-prompter-ctrl-label);
  white-space: nowrap;
}
`

let ctrlHeld = false

function isElement(node) {
  return Boolean(node) && typeof node.closest === 'function'
}

/** The row's (or composer's) own steer button, matched on its glyph. */
function findSteerButton(scope) {
  if (!scope) {
    return null
  }

  for (const icon of scope.querySelectorAll(STEER_ICON)) {
    const button = icon.closest('button')

    if (button && !button.hasAttribute(GLYPH_ATTR)) {
      return button
    }
  }

  // Fallback for a shell whose icon set moved: the steer button is the only
  // action in the row that names itself. Localized, so it is a last resort.
  for (const button of scope.querySelectorAll('button')) {
    if (button.hasAttribute(GLYPH_ATTR)) {
      continue
    }

    if (/steer/i.test(button.getAttribute('aria-label') || '')) {
      return button
    }
  }

  return null
}

/** The row's Send/Send-next button, used when no running turn can take a steer. */
function findSendButton(scope) {
  if (!scope) {
    return null
  }

  for (const icon of scope.querySelectorAll(SEND_ICON)) {
    const button = icon.closest('button')

    if (button && !button.hasAttribute(GLYPH_ATTR)) {
      return button
    }
  }

  for (const button of scope.querySelectorAll('button')) {
    if (button.hasAttribute(GLYPH_ATTR)) {
      continue
    }

    if (/^(send|next)/i.test(button.getAttribute('aria-label') || '')) {
      return button
    }
  }

  return null
}

function composerFor(node) {
  return isElement(node) ? node.closest(COMPOSER_ROOT) : null
}

function draftText(root) {
  const editor = root && root.querySelector(COMPOSER_INPUT)

  return editor ? (editor.textContent || '').trim() : ''
}

function editingQueuedPrompt(root) {
  const body = root.querySelector(COMPOSER_BODY)

  return Boolean(body && body.querySelector(EDIT_BANNER))
}

/**
 * The steer the composer would perform right now, or null. Mirrors the guards
 * `steerDraft` applies itself (text present, no attachments, no slash command)
 * so a swallowed newline always has a steer behind it.
 */
function steerReady(root) {
  if (!root) {
    return null
  }

  const text = draftText(root)

  if (!text || text.startsWith('/') || editingQueuedPrompt(root)) {
    return null
  }

  if (root.querySelector(COMPOSER_ATTACHMENTS)) {
    return null
  }

  const steer = findSteerButton(root)

  return steer && !steer.disabled ? steer : null
}

/** The composer's own Send button, used by Ctrl+Enter when no steer exists. */
function sendButton(root) {
  if (!root || editingQueuedPrompt(root) || !draftText(root)) {
    return null
  }

  const primary = root.querySelector(COMPOSER_ACTIONS + ' button[type="submit"]')

  if (!primary || primary.disabled) {
    return null
  }

  // A busy turn with no draft shows Stop here; never end the turn on Ctrl+Enter.
  if (/^(stop|cancel|interrupt)/i.test(primary.getAttribute('aria-label') || '')) {
    return null
  }

  return primary
}

function stopEvent(event) {
  event.preventDefault()
  event.stopPropagation()
}

function queuedText(row) {
  const content = row.querySelector(ROW_CONTENT)

  if (!content || content.querySelector('button:not([' + GLYPH_ATTR + '])')) {
    return ''
  }

  return (content.textContent || '').trim()
}

/**
 * A server-owned queued row can ship with no actions at all: core hides both
 * Steer and Send, so there is no button to press. Keep the glyph useful by
 * handing its text to the app's own composer and pressing the composer's
 * Steer (or, with no turn to steer into, its primary send button). The row's
 * own Delete button retires the original entry, so nothing is duplicated.
 */
async function sendQueuedViaComposer(row) {
  const text = queuedText(row)

  if (!text || text.startsWith('/')) {
    return
  }

  const host = globalThis.__HERMES_PLUGIN_SDK__?.host

  if (!host || typeof host.request !== 'function') {
    return
  }

  // The host exposes session ids and busy state as signals, not plain values.
  const state = host.state || {}
  const session = state.focusedSessionId?.value || state.activeSessionId?.value || null
  const busy = Boolean(state.busy?.value ?? state.busy?.get?.())

  // With a live turn, the gateway can take the text directly. The row's own
  // Delete button then retires the card, so nothing waits in the queue.
  if (busy && session) {
    try {
      const result = await host.request('session.steer', { session_id: session, text })

      if (!result || result.status !== 'rejected') {
        row.querySelector(ROW_DISMISS)?.click()

        return
      }
    } catch (_) {
      // A refused or unsupported steer falls through to the send path.
    }
  }

  // No turn to steer into: hand the text to the composer and press its own
  // primary button, which queues the message as an ordinary next prompt.
  if (typeof host.composer?.setDraft !== 'function') {
    return
  }

  const accepted = await host.composer.setDraft(session, text)

  if (!accepted) {
    return
  }

  row.querySelector(ROW_DISMISS)?.click()

  const composer = composerFor(row) ||
    [...document.querySelectorAll(COMPOSER_ROOT)].find(node => node.getClientRects().length)
  const primary = composer?.querySelector(COMPOSER_ACTIONS + ' button[type="submit"]')

  if (primary && !primary.disabled) {
    primary.click()
  }
}

async function onGlyphClick(event) {
  stopEvent(event)

  const row = isElement(event.currentTarget) ? event.currentTarget.closest("[data-slot='status-row']") : null

  if (!row) {
    return
  }

  const scope = row.querySelector(ROW_ACTIONS) || row
  const steer = findSteerButton(scope)

  if (steer && !steer.disabled) {
    steer.click()

    return
  }

  const send = findSendButton(scope)

  if (send && !send.disabled) {
    send.click()

    return
  }

  await sendQueuedViaComposer(row)
}

function createGlyph() {
  const button = document.createElement('button')

  button.className = 'bp-steer-glyph'
  button.type = 'button'
  button.setAttribute(GLYPH_ATTR, '1')

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')

  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '1em')
  svg.setAttribute('height', '1em')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  svg.setAttribute('data-icon-set', 'pixel')
  svg.setAttribute('data-pixel-icon', 'joystick')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'codicon codicon-joystick')
  svg.setAttribute('focusable', 'false')
  svg.setAttribute('style', 'font-size:0.8rem;width:0.8rem;height:0.8rem')

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')

  path.setAttribute('d', STEER_PATH)
  svg.appendChild(path)
  button.appendChild(svg)

  // The row is a plain div, not a button, so nothing is nested; the press still
  // stops here so no row-level handler or composer focus change sees it.
  button.addEventListener('mousedown', stopEvent)
  button.addEventListener('click', onGlyphClick)

  return button
}

function syncGlyph(glyph, row) {
  const steer = findSteerButton(row.querySelector(ROW_ACTIONS))
  const ready = Boolean(steer) && !steer.disabled
  const label = ready ? GLYPH_LABEL : GLYPH_IDLE_LABEL

  if (glyph.getAttribute('aria-label') !== label) {
    glyph.setAttribute('aria-label', label)
  }

  if (glyph.title !== label) {
    glyph.title = label
  }

  glyph.setAttribute('data-better-prompter-mode', ready ? 'steer' : 'send')
}

function decorate() {
  for (const row of document.querySelectorAll(ROW)) {
    if (!row.querySelector(ROW_LEAD_GLYPH)) {
      continue
    }

    const content = row.querySelector(ROW_CONTENT)

    if (!content) {
      continue
    }

    let glyph = content.querySelector('[' + GLYPH_ATTR + ']')

    if (!glyph) {
      glyph = createGlyph()
      content.insertBefore(glyph, content.firstChild)
    }

    if (!row.hasAttribute(ROW_ATTR)) {
      row.setAttribute(ROW_ATTR, '1')
    }

    syncGlyph(glyph, row)
  }

  syncCtrl()
}

function labelSpan(button) {
  for (const child of Array.from(button.children)) {
    if (child.tagName === 'SPAN') {
      return child
    }
  }

  return null
}

/** Point every live composer's primary button at "Steer message" while Ctrl is down. */
function syncCtrl() {
  const root = document.documentElement

  for (const cluster of document.querySelectorAll(COMPOSER_ACTIONS)) {
    const primary = cluster.querySelector('button[type="submit"]')

    if (!primary) {
      continue
    }

    const label = labelSpan(primary)
    const steer = ctrlHeld ? steerReady(composerFor(primary)) : null

    if (steer && label) {
      primary.setAttribute(CTRL_LABEL_ATTR, CTRL_LABEL)
      label.setAttribute(CTRL_TEXT_ATTR, '1')
    } else {
      primary.removeAttribute(CTRL_LABEL_ATTR)

      if (label) {
        label.removeAttribute(CTRL_TEXT_ATTR)
      }
    }
  }

  if (ctrlHeld && document.querySelector('[' + CTRL_LABEL_ATTR + ']')) {
    root.setAttribute(CTRL_ROOT_ATTR, '1')
  } else {
    root.removeAttribute(CTRL_ROOT_ATTR)
  }
}

function setCtrl(next) {
  if (ctrlHeld === next) {
    return
  }

  ctrlHeld = next
  syncCtrl()
}

function onKeyDown(event) {
  if (event.key === 'Control') {
    setCtrl(true)

    return
  }

  if (!event.ctrlKey) {
    // A keyup can be lost to another window; any later bare keypress proves the
    // modifier is up, so the label never sticks on.
    setCtrl(false)

    return
  }

  if (event.key !== 'Enter' || event.metaKey || event.shiftKey || event.altKey || event.isComposing) {
    return
  }

  if (!isElement(event.target) || !event.target.closest(COMPOSER_INPUT)) {
    return
  }

  const root = composerFor(event.target)
  const steer = steerReady(root)

  // Steer while a turn can take it; otherwise send with the composer's own
  // button, which is Send when no session has started. Editing a queued
  // prompt and Stop keep their own Enter behaviour.
  const action = steer || sendButton(root)

  if (!action) {
    return
  }

  event.preventDefault()
  event.stopPropagation()
  action.click()
  syncCtrl()
}

function onKeyUp(event) {
  if (event.key === 'Control') {
    setCtrl(false)
  }
}

function onWindowBlur() {
  setCtrl(false)
}

function onClickCapture(event) {
  if (!event.ctrlKey || !isElement(event.target)) {
    return
  }

  const primary = event.target.closest('button[type="submit"]')

  if (!primary) {
    return
  }

  const steer = steerReady(composerFor(primary))

  if (!steer) {
    return
  }

  // Ctrl+click on the Queue/Send button is the same redirect as Ctrl+Enter:
  // the form submit is cancelled and the core steer button is pressed instead.
  event.preventDefault()
  event.stopPropagation()
  steer.click()
  syncCtrl()
}

function injectStyle() {
  document.getElementById(STYLE_ID)?.remove()

  const style = document.createElement('style')

  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
}

function start(ctx) {
  injectStyle()

  const off = [
    ctx.addEventListener(document, 'keydown', onKeyDown, true),
    ctx.addEventListener(document, 'keyup', onKeyUp, true),
    ctx.addEventListener(document, 'click', onClickCapture, true),
    ctx.addEventListener(window, 'blur', onWindowBlur, true)
  ]

  let cancelTick = null

  const observer = new MutationObserver(() => {
    if (cancelTick) {
      return
    }

    // setTimeout, not requestAnimationFrame: a backgrounded window stops
    // running frames and the queue drawer must still settle.
    cancelTick = ctx.setTimeout(() => {
      cancelTick = null
      decorate()
    }, 60)
  })

  observer.observe(document.body, { childList: true, subtree: true })

  decorate()

  return () => {
    observer.disconnect()

    if (cancelTick) {
      cancelTick()
      cancelTick = null
    }

    for (const remove of off) {
      remove()
    }

    ctrlHeld = false
    syncCtrl()

    document.querySelectorAll('[' + GLYPH_ATTR + ']').forEach(node => node.remove())
    document.querySelectorAll('[' + ROW_ATTR + ']').forEach(row => row.removeAttribute(ROW_ATTR))

    for (const attr of [CTRL_ROOT_ATTR, CTRL_LABEL_ATTR, CTRL_TEXT_ATTR]) {
      document.querySelectorAll('[' + attr + ']').forEach(node => node.removeAttribute(attr))
    }

    document.getElementById(STYLE_ID)?.remove()
  }
}

export default {
  id: ID,
  name: 'Better Prompter',
  description: 'A steer glyph on every queued message, and Ctrl+Enter or Ctrl+click to send as Steer.',
  defaultEnabled: true,
  register(ctx) {
    ctx.onDispose(start(ctx))
  }
}
