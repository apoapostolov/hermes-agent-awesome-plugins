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
 *  2. Shift+Enter and Shift+click send as Steer. Both dispatch a click on the
 *     composer's existing ghost Steer button (`controls.tsx`
 *     renderSteerButton → `steerDraft('steer')` in `hooks/use-composer-submit.ts`),
 *     which clears the draft, freezes `@terminal` chips and re-queues the text
 *     when the turn already ended.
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
const SHIFT_ROOT_ATTR = 'data-better-prompter-shift'
const SHIFT_LABEL_ATTR = 'data-better-prompter-shift-label'
const SHIFT_TEXT_ATTR = 'data-better-prompter-shift-text'

const STEER_ICON = 'svg[class*="steering-wheel"], svg[data-pixel-icon="joystick"]'
const GLYPH_LABEL = 'Steer this queued message now'
const GLYPH_IDLE_LABEL = 'Steering needs a running turn'
const SHIFT_LABEL = 'Steer message'

const CSS = `
.bp-steer-glyph {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  align-self: flex-start;
  width: 1rem;
  height: 1rem;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0.25rem;
  background: transparent;
  color: var(--ui-text-tertiary, var(--muted-foreground, currentColor));
  cursor: pointer;
  font-size: 0.8125rem;
  line-height: 1;
}

.bp-steer-glyph:hover:not(:disabled) {
  background: var(--chrome-action-hover, var(--ui-row-hover-background, color-mix(in srgb, currentColor 12%, transparent)));
  color: var(--foreground, currentColor);
}

.bp-steer-glyph:focus-visible {
  outline: 1px solid color-mix(in srgb, var(--dt-composer-ring, currentColor) 60%, transparent);
  outline-offset: 1px;
}

.bp-steer-glyph:disabled {
  opacity: 0.4;
  cursor: default;
}

/* The Shift label. The app owns the button's text node and rewrites it on every
   render, so the swap is a pseudo-element over a hidden label span: React can
   change the span's text all it likes and the label still reads "Steer message"
   for as long as Shift is down. */
html[data-better-prompter-shift='1'] [data-better-prompter-shift-text] {
  display: none;
}

html[data-better-prompter-shift='1'] [data-better-prompter-shift-label]::before {
  content: attr(data-better-prompter-shift-label);
  white-space: nowrap;
}
`

let shiftHeld = false

function isElement(node) {
  return Boolean(node) && typeof node.closest === 'function'
}

/** The row's (or composer's) own steer button, matched on its glyph. */
function findSteerButton(scope) {
  if (!scope) {
    return null
  }

  const icon = scope.querySelector(STEER_ICON)

  if (icon) {
    const button = icon.closest('button')

    if (button) {
      return button
    }
  }

  // Fallback for a shell whose icon set moved: the steer button is the only
  // action in the row that names itself. Localized, so it is a last resort.
  for (const button of scope.querySelectorAll('button')) {
    if (/steer/i.test(button.getAttribute('aria-label') || '')) {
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

function stopEvent(event) {
  event.preventDefault()
  event.stopPropagation()
}

function onGlyphClick(event) {
  stopEvent(event)

  const row = isElement(event.currentTarget) ? event.currentTarget.closest("[data-slot='status-row']") : null
  const steer = row ? findSteerButton(row.querySelector(ROW_ACTIONS) || row) : null

  if (steer && !steer.disabled) {
    steer.click()
  }
}

function createGlyph() {
  const button = document.createElement('button')

  button.className = 'bp-steer-glyph'
  button.type = 'button'
  button.setAttribute(GLYPH_ATTR, '1')

  const icon = document.createElement('i')

  icon.className = 'codicon codicon-debug-step-over'
  icon.setAttribute('aria-hidden', 'true')
  button.appendChild(icon)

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

  if (glyph.disabled !== !ready) {
    glyph.disabled = !ready
  }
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

  syncShift()
}

function labelSpan(button) {
  for (const child of Array.from(button.children)) {
    if (child.tagName === 'SPAN') {
      return child
    }
  }

  return null
}

/** Point every live composer's primary button at "Steer message" while Shift is down. */
function syncShift() {
  const root = document.documentElement

  for (const cluster of document.querySelectorAll(COMPOSER_ACTIONS)) {
    const primary = cluster.querySelector('button[type="submit"]')

    if (!primary) {
      continue
    }

    const label = labelSpan(primary)
    const steer = shiftHeld ? steerReady(composerFor(primary)) : null

    if (steer && label) {
      primary.setAttribute(SHIFT_LABEL_ATTR, SHIFT_LABEL)
      label.setAttribute(SHIFT_TEXT_ATTR, '1')
    } else {
      primary.removeAttribute(SHIFT_LABEL_ATTR)

      if (label) {
        label.removeAttribute(SHIFT_TEXT_ATTR)
      }
    }
  }

  if (shiftHeld && document.querySelector('[' + SHIFT_LABEL_ATTR + ']')) {
    root.setAttribute(SHIFT_ROOT_ATTR, '1')
  } else {
    root.removeAttribute(SHIFT_ROOT_ATTR)
  }
}

function setShift(next) {
  if (shiftHeld === next) {
    return
  }

  shiftHeld = next
  syncShift()
}

function onKeyDown(event) {
  if (event.key === 'Shift') {
    setShift(true)

    return
  }

  if (!event.shiftKey) {
    // A keyup can be lost to another window; any later bare keypress proves the
    // modifier is up, so the label never sticks on.
    setShift(false)

    return
  }

  if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
    return
  }

  if (!isElement(event.target) || !event.target.closest(COMPOSER_INPUT)) {
    return
  }

  const steer = steerReady(composerFor(event.target))

  if (!steer) {
    return
  }

  // Steer only when a steer is actually available; otherwise the newline the
  // core would insert stays untouched.
  event.preventDefault()
  event.stopPropagation()
  steer.click()
  syncShift()
}

function onKeyUp(event) {
  if (event.key === 'Shift') {
    setShift(false)
  }
}

function onWindowBlur() {
  setShift(false)
}

function onClickCapture(event) {
  if (!event.shiftKey || !isElement(event.target)) {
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

  // Shift+click on the Queue/Send button is the same redirect as Shift+Enter:
  // the form submit is cancelled and the core steer button is pressed instead.
  event.preventDefault()
  event.stopPropagation()
  steer.click()
  syncShift()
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

    shiftHeld = false
    syncShift()

    document.querySelectorAll('[' + GLYPH_ATTR + ']').forEach(node => node.remove())
    document.querySelectorAll('[' + ROW_ATTR + ']').forEach(row => row.removeAttribute(ROW_ATTR))

    for (const attr of [SHIFT_ROOT_ATTR, SHIFT_LABEL_ATTR, SHIFT_TEXT_ATTR]) {
      document.querySelectorAll('[' + attr + ']').forEach(node => node.removeAttribute(attr))
    }

    document.getElementById(STYLE_ID)?.remove()
  }
}

export default {
  id: ID,
  name: 'Better Prompter',
  description: 'A steer glyph on every queued message, and Shift+Enter or Shift+click to send as Steer.',
  defaultEnabled: true,
  register(ctx) {
    ctx.onDispose(start(ctx))
  }
}
