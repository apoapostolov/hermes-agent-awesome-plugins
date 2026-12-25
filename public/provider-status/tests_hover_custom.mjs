// Custom-hover tests for provider-status.
// Hermes Agent no longer paints native title= hovers: every hint must go
// through the SDK's custom Tip bubble. These tests execute the shipped helpers
// from desktop/plugin.js (with stubbed SDK imports), then assert that no native
// hover props remain and that each provider's tooltip carries its quota data.
// Run: node tests_hover_custom.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, 'desktop', 'plugin.js'), 'utf8')

let pass = 0
const fails = []
function ok(name, cond, detail) {
  if (cond) { pass++; return }
  fails.push(name + (detail ? ' — ' + detail : ''))
}
function has(text, needle) { return String(text ?? '').includes(needle) }

// ── static contract ────────────────────────────────────────────────
ok('no native title= props remain', !/\btitle\s*:/.test(src))
const hintCount = (src.match(/jsx\(Hint,/g) || []).length
ok('every hover goes through Hint/HintStack', hintCount >= 14, 'found ' + hintCount)
ok('only Hint itself uses the bare Tip', (src.match(/jsx\(Tooltip,/g) || []).length === 1)
ok('provider chips still render', src.includes('jsx(ProviderChip,'))
ok('quota rows feed the chip tooltip', src.includes('const quotas = _quotaText(_quotaData(status), id)'))
ok('meta banner uses the error-aware headline', src.includes('metaBannerHeadline(metaError)'))
ok('meta banner no longer hard-codes an unmounted claim', !src.includes('Backend /meta is not mounted. Gateway restart does not remount it.'))

// ── execute the shipped helpers ────────────────────────────────────
// Strip ESM imports and the registration tail; the helpers above them are pure
// and need only a jsx stub that records the element tree.
const cutoff = src.indexOf('const PLUGIN_ID =')
if (cutoff < 0) { console.error('FATAL PLUGIN_ID marker not found'); process.exit(1) }
const body = src.slice(0, cutoff).replace(/^import[\s\S]*?from\s+['"][^'"]+['"]\s*\r?\n/gm, '')
const jsx = (type, props) => ({ type, props })
const stubFn = () => {}
const names = [
  'cn', 'Codicon', 'Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle', 'Button',
  'Checkbox', 'Input', 'Popover', 'PopoverContent', 'PopoverTrigger', 'Tooltip',
  'TipRoot', 'TooltipTrigger', 'TooltipContent', 'StatusDot', 'STATUSBAR_AREAS',
  'queryClient', 'useQuery', 'Fragment', 'jsx', 'jsxs', 'React', 'useEffect',
  'useLayoutEffect', 'useRef', 'useState',
]
const stubs = [
  (...c) => c.join(' '), 'Codicon', 'Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle',
  'Button', 'Checkbox', 'Input', 'Popover', 'PopoverContent', 'PopoverTrigger', 'Tip',
  'TipRoot', 'TooltipTrigger', 'TooltipContent', 'StatusDot', {},
  { setQueryData: stubFn, invalidateQueries: stubFn }, stubFn, 'Fragment', jsx, jsx,
  { useState: stubFn, useCallback: stubFn, Component: class {} }, stubFn, stubFn, stubFn, stubFn,
]
const exposed = 'tipNode, Hint, HintStack, chipTipLabel, _chipTitle, _quotaData, _quotaText, metaBannerHeadline'
const api = new Function(...names, body + `\nreturn { ${exposed} }`)(...stubs)
const { tipNode, Hint, HintStack, chipTipLabel, _quotaData, _quotaText, metaBannerHeadline } = api

// ── node shape ─────────────────────────────────────────────────────
const node = tipNode('peak in 2h\nnext line')
ok('tip label is a custom node, not a string', node && node.type === 'span')
ok('tip label preserves lines', node?.props?.style?.whiteSpace === 'pre-line')
ok('tip label caps its width', node?.props?.style?.maxWidth === '22rem')
ok('empty tip is omitted', tipNode('') === null)

const hinted = Hint({ label: 'Grok left', children: 'chip' })
ok('Hint wraps the SDK Tip', hinted.type === 'Tip')
ok('Hint label is a node', typeof hinted.props.label === 'object' && hinted.props.label.type === 'span')
ok('Hint keeps its child', hinted.props.children === 'chip')
ok('Hint without a label renders the child only', Hint({ label: '', children: 'chip' }) === 'chip')

const stacked = HintStack({ label: 'Renewal day', children: 'day-button' })
ok('HintStack uses a shared Tip root', stacked.type === 'TipRoot')
ok('HintStack stacks the trigger on the same control', stacked.props.children[0].props.children === 'day-button')
ok('HintStack portals a custom content node', stacked.props.children[1].type === 'TooltipContent')

// ── per-provider data ──────────────────────────────────────────────
const now = Math.floor(Date.now() / 1000)
const codex = chipTipLabel('codex', {
  name: 'Codex', ok: true, percent: 37, detail: '↑95% ↓84%',
  quotas: [{ label: '5-Hours', percent: 95 }, { label: 'Weekly', percent: 84 }],
  five_resets_at: now + 3600, fetched_at: now - 30,
}, true)
const codexText = codex?.props?.children ?? ''
ok('codex tip names the provider', has(codexText, 'Codex'))
ok('codex tip shows remaining percent', has(codexText, '63% left'))
ok('codex tip carries each quota window', has(codexText, '5-Hours: 95%') && has(codexText, 'Weekly: 84%'))
ok('codex tip marks the active model', has(codexText, 'active model'))
ok('codex tip keeps the refresh time', has(codexText, 'Refresh'))
ok('codex tip keeps the checked age', has(codexText, 'Checked'))

const glm = chipTipLabel('glm', { name: 'GLM', ok: true, percent: 4, quotas: [{ label: '5-Hours', percent: 96 }] }, false)
ok('glm tip reads used, not left', has(glm?.props?.children, '4% used') && !has(glm?.props?.children, '96% left'))

const deepseek = chipTipLabel('deepseek', { name: 'DeepSeek', ok: true, percent: null, pct: null, balance: 12.4 }, false)
ok('credit tip shows the balance', has(deepseek?.props?.children, '$12.40 left'))
ok('null percent is not shown as 100% left', !has(deepseek?.props?.children, '100% left'))
ok('credit-only tip has no invented quota row', !has(deepseek?.props?.children, '5-Hours:'))

const failed = chipTipLabel('grok', { name: 'Grok', ok: false, needs_auth: true }, false)
ok('error providers still get a custom tip', has(failed?.props?.children, 'Grok · needs auth'))

const quotaFallback = _quotaData({ detail: '↑95% ↓84%', percent: 37 })
ok('compact detail still yields quota rows', quotaFallback.some(q => q.label === '5-Hours'))
ok('quota rows render as text', has(_quotaText(quotaFallback, 'codex'), '5-Hours: 95%'))

const host502 = "HTTP 502: {\"detail\":\"plugin 'provider-status' could not run in this profile's plugin host\"}"
ok('502 host failure names the plugin host', has(metaBannerHeadline(host502), '(502)') && has(metaBannerHeadline(host502), 'plugin host'))
ok('404 still reports /meta not mounted', has(metaBannerHeadline('404 Not Found'), '/meta is not mounted'))
ok('empty meta gets a neutral headline', has(metaBannerHeadline(''), '/meta unavailable'))
ok('raw 502 error stays visible in readable ink', src.includes('children: String(metaError)') && src.includes('var(--ui-text-secondary, var(--foreground))'))

console.log(fails.length ? `hover-custom: ${fails.length} FAILED, ${pass} passed` : `hover-custom: ${pass} checks PASS`)
if (fails.length) {
  for (const f of fails) console.error('  - ' + f)
  process.exit(1)
}
