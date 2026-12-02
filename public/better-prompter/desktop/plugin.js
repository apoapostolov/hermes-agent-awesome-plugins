/**
 * Public Better Prompter. One composer action, drawn in an SDK contribution
 * area, steers the current draft into a running turn. Nothing here reads or
 * writes app-owned markup, so the desktop surface gate stays inside the SDK.
 */
import { Button, Codicon, COMPOSER_AREAS, GHOST_ICON_BTN, host, useValue } from '@hermes/plugin-sdk'
import { jsx } from 'react/jsx-runtime'

const ID = 'better-prompter'

async function steerNow(sessionId) {
  if (!sessionId) return

  const draft = await host.composer.getDraft(sessionId)
  const text = typeof draft === 'string' ? draft.trim() : ''

  if (!text || text.startsWith('/')) return

  try {
    const result = await host.request('session.steer', { session_id: sessionId, text })

    if (result && result.status === 'rejected') return
  } catch (_) {
    return
  }

  await host.composer.setDraft(sessionId, '')
}

function SteerAction() {
  const busy = Boolean(useValue(host.state.busy))
  const sessionId = useValue(host.state.focusedSessionId) || ''

  return jsx(Button, {
    'aria-label': 'Steer message',
    className: GHOST_ICON_BTN,
    disabled: !busy || !sessionId,
    onClick: () => steerNow(sessionId),
    size: 'icon',
    title: 'Send this draft as a steer into the running turn',
    type: 'button',
    variant: 'ghost',
  }, jsx(Codicon, { name: 'debug-step-over', size: '0.875rem' }))
}

export default {
  id: ID,
  name: 'Better Prompter',
  description: 'A Steer button in the composer that sends the draft into the running turn through the plugin SDK.',
  defaultEnabled: true,
  register(ctx) {
    ctx.register({
      id: 'steer-action',
      area: COMPOSER_AREAS.actions,
      order: 10,
      render: () => jsx(SteerAction, {}),
    })
  },
}
