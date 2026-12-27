// Custom provider tests for provider-status.
// Lifts the shipped CUSTOM_HELPERS block from desktop/plugin.js so these checks
// run the real merge, numbering and endpoint validation helpers.
// Run: node tests_custom_providers.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, 'desktop', 'plugin.js'), 'utf8')
const startMark = '// CUSTOM_HELPERS_START'
const endMark = '// CUSTOM_HELPERS_END'
const start = src.indexOf(startMark)
const end = src.indexOf(endMark)
if (start < 0 || end < 0 || end < start) {
  console.error(`FATAL custom helper markers not found (start=${start}, end=${end})`)
  process.exit(1)
}
const block = src.slice(start, end)
const helpers = new Function(`${block}\nreturn { CUSTOM_OPTION, CUSTOM_ENDPOINT_TYPES, isCustomProvider, mergeCustomMeta, nextCustomNumber, customProviderId, customProviderName, customEnvName, validateCustomEndpoint }`)()

let pass = 0
const fails = []
function ok(name, cond, detail) {
  if (cond) { pass++; return }
  fails.push(name + (detail ? ' — ' + detail : ''))
}

const base = {
  deepseek: { name: 'DeepSeek', env: ['DEEPSEEK_API_KEY'], has_env: true },
}
const cfg = {
  providers: {
    'custom-1': {
      custom: true,
      name: '  Local Relay  ',
      endpoint_type: 'openai-compatible',
      endpoint_url: 'https://relay.example.test/v1',
    },
  },
}
const merged = helpers.mergeCustomMeta(base, cfg)
ok('custom meta is synthesized from config', merged['custom-1']?.custom === true)
ok('custom name is trimmed for the row', merged['custom-1']?.name === 'Local Relay')
ok('custom rows carry an API key env slot', Array.isArray(merged['custom-1']?.env) && merged['custom-1'].env[0] === 'CUSTOM_1_API_KEY')
ok('custom env name is stable across dashes', helpers.customEnvName('custom-3') === 'CUSTOM_3_API_KEY')
ok('custom endpoint metadata survives', merged['custom-1']?.endpoint_type === 'openai-compatible' && merged['custom-1']?.endpoint_url === 'https://relay.example.test/v1')
ok('static provider meta is untouched', merged.deepseek?.name === 'DeepSeek')
const legacy = helpers.mergeCustomMeta({}, { providers: { 'custom-7': { email: 'Legacy Relay', client_id: JSON.stringify({ endpoint_type: 'anthropic-compatible', endpoint_url: 'https://legacy.example/v1' }), enabled: true } } })
ok('legacy email carries the custom name', legacy['custom-7']?.name === 'Legacy Relay')
ok('legacy client_id carries endpoint metadata', legacy['custom-7']?.endpoint_type === 'anthropic-compatible' && legacy['custom-7']?.endpoint_url === 'https://legacy.example/v1')

const used = helpers.mergeCustomMeta(base, { providers: { 'custom-1': { custom: true, name: 'A' }, 'custom-2': { custom: true, name: 'B' } } })
ok('next custom id skips existing custom rows', helpers.nextCustomNumber(used, { providers: {} }) === 3)
ok('first custom name is neutral', helpers.customProviderName(1) === 'Custom provider')
ok('later custom names are numbered', helpers.customProviderName(3) === 'Custom provider 3')
ok('custom id is deterministic', helpers.customProviderId(2) === 'custom-2')

ok('valid https endpoint passes', helpers.validateCustomEndpoint('openai-compatible', 'https://api.example.com/v1') === '')
ok('localhost http endpoint passes', helpers.validateCustomEndpoint('custom', 'http://localhost:11434/v1') === '')
ok('empty URL is rejected', /Enter the endpoint URL/.test(helpers.validateCustomEndpoint('openai-compatible', '   ')))
ok('non-http URL is rejected', /valid http\(s\)/.test(helpers.validateCustomEndpoint('openai-compatible', 'ftp://api.example.com')))
ok('invalid endpoint type is rejected', /Choose an endpoint type/.test(helpers.validateCustomEndpoint('bogus', 'https://api.example.com')))
ok('overlong URL is rejected', /too long/.test(helpers.validateCustomEndpoint('custom', 'https://example.com/' + 'a'.repeat(500))))

// Static UI contract: Custom... is the last dropdown option, custom rows carry
// the pencil rename control and a right-aligned settings glyph, and the modal
// fields exist.
ok('Custom... option is present verbatim', src.includes("children: 'Custom...'"))
ok('dropdown option carries the custom marker', src.includes("'data-custom-option': ''") && src.includes('key: CUSTOM_OPTION'))
ok('custom option is appended after addable providers', src.indexOf('...addable.map') > 0 && src.indexOf('...addable.map') < src.indexOf("key: CUSTOM_OPTION"))
ok('custom row has pencil rename and save in edit mode', src.includes("label: nameEdit ? 'save name' : 'rename provider'") && src.includes("'aria-label': nameEdit ? 'Save provider name' : 'Rename provider'") && src.includes("name: nameEdit ? 'save' : 'edit'"))
ok('Enter in the custom name input commits the name', src.includes("if (e.key === 'Enter') {") && src.includes('commitName()'))
ok('editing custom name keeps the edit glyph button', src.includes("nameEdit\n          ? jsx('input'") && src.includes("'aria-label': nameEdit ? 'Save provider name' : 'Rename provider'"))
ok('accepted custom name is kept optimistically on screen', src.includes('setDisplayName(nextName)') && src.includes("children: displayName"))
ok('custom name mirrors into legacy email field', src.includes('{ name: nextName, email: nextName }'))
ok('custom endpoint mirrors into legacy client_id field', src.includes('client_id: JSON.stringify({ endpoint_type: endpointType, endpoint_url: endpointUrlValue })'))
ok('custom row has settings glyph', src.includes("data-custom-settings") && src.includes("name: 'settings-gear'"))
ok('endpoint modal has both fields', src.includes("children: 'Endpoint settings'") && src.includes("children: 'Endpoint type'") && src.includes("children: 'Endpoint URL'"))
ok('custom helpers are before useProviderData', src.indexOf('CUSTOM_HELPERS_START') < src.indexOf('function useProviderData'))
ok('status bar falls back to enabled config providers while status is pending',
  src.includes('statusMap[id] ? statusMap[id].enabled : !!cfgProviders[id]?.enabled'))
ok('status bar custom chip uses the provider name, not the custom-N id',
  src.includes('const labelName = (s && s.name) || mergedMeta[id]?.name || cfgP.name || id'))
ok('pet bubble label also resolves a custom provider name',
  src.includes('const label = s.name || mergedMeta[id]?.name || cfgProviders[id]?.name || id'))
ok('status bar no longer returns null before /status resolves',
  !src.includes('  if (!statuses) return null\n\n  const entries = Object.entries(statuses)'))
const providerRow = src.slice(src.indexOf('function ProviderRow('), src.indexOf('function SetupBody('))
ok('key-row probe callback uses the passed onCheck handler',
  providerRow.includes('onCheck: () => onCheck(pid, false, idx)') && !providerRow.includes('checkProbe('))
ok('optimistic custom row survives server order without it',
  src.includes('pidsRaw = [...cfgOrder, ...extra]') && src.includes('meta[p]?.custom && !cfgOrder.includes(p)'))
ok('optimistic add merges into an existing config cache',
  src.includes("queryClient.setQueryData(['provider-config-v5'], old => {"))
ok('custom provider key rows show API key input and add-key control',
  src.includes('pmeta.env?.length') && src.includes("ph = isCustom") && src.includes("'API key'"))
ok('custom multi-key rows hide the quota status dot',
  src.includes('!isCustom ? jsx(SignalDot,'))
ok('add effect keeps an optimistic order until the server catches up',
  src.includes('if (order && order.length > server.length && server.every(p => order.includes(p))) return'))
ok('pendingRemove is declared before pidsRaw reads it',
  src.indexOf('const pendingRemove = useRef(new Set())') > 0 &&
  src.indexOf('const pendingRemove = useRef(new Set())') < src.indexOf('const extra = Object.keys(provCfg)') &&
  src.indexOf('const extra = Object.keys(provCfg)') < src.indexOf('const pidsRaw = [...cfgOrder, ...extra]'))

console.log(fails.length ? `custom-providers: ${fails.length} FAILED, ${pass} passed` : `custom-providers: ${pass} checks PASS`)
if (fails.length) {
  for (const f of fails) console.error('  - ' + f)
  process.exit(1)
}
