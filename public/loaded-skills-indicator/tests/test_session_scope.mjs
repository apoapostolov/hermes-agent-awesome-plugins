// Session-scope and accessible-row tests for Loaded Skills Indicator.
// Lifts the shipped SESSION_SCOPE block from desktop/plugin.js and asserts the
// stored-session routing and unavailable-state rules from upstream PRs #1 and #4.
// Run: node tests/test_session_scope.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, '..', 'desktop', 'plugin.js'), 'utf8')
const start = src.indexOf('// SESSION_SCOPE_START')
const end = src.indexOf('// SESSION_SCOPE_END')
if (start < 0 || end < 0 || end < start) {
  console.error('FATAL SESSION_SCOPE markers not found')
  process.exit(1)
}
const block = src.slice(start, end)

let restCalls = []
let fallbackSid = null
const deps = {
  QUERY_KEY: ['loaded-skills'],
  host: {
    state: {
      focusedSessionId: { get: () => 'runtime-1' },
      focusedStoredSessionId: { get: () => 'stored-1' },
      focusedSessionOwner: { get: () => ({ connectionId: 'conn-a', profile: 'default' }) },
      connectionId: { get: () => 'conn-a' },
      profile: { get: () => 'default' },
    },
  },
  fromDisplayTranscript: async sid => { fallbackSid = sid; return { sid, count: 2, skills: [], degraded: true } },
  rest: async url => { restCalls.push(url); return { session_id: 'stored-1', count: 2, skills: [], degraded: false } },
}
const api = new Function('deps', `
  const host = deps.host
  const QUERY_KEY = deps.QUERY_KEY
  const fromDisplayTranscript = deps.fromDisplayTranscript
  let rest = deps.rest
  const setRest = value => { rest = value }
  ${block}
  return { makeScope, readScope, identityKey, fetchSkills, unavailablePayload, unavailableText, setRest }
`)(deps)

let pass = 0
const fails = []
function ok(name, cond, detail) {
  if (cond) { pass++; return }
  fails.push(name + (detail ? ' — ' + detail : ''))
}

const scope = api.readScope()
ok('readScope pairs the persisted id with the exact owner',
  scope.storedId === 'stored-1' && scope.runtimeId === 'runtime-1' && scope.exact && !scope.conflict)
ok('identityKey isolates stored id and owner',
  api.identityKey(scope).includes('stored-1') && api.identityKey(scope).includes('conn-a'))

const conflict = api.makeScope('runtime-1', 'stored-1', { connectionId: 'conn-b', profile: 'default' }, 'conn-a', 'default')
ok('owner mismatch is a conflict, not a zero count', conflict.conflict && !conflict.exact)
const olderHost = api.makeScope('runtime-1', 'stored-1', undefined, '', '')
ok('older hosts without focusedSessionOwner still resolve', olderHost.exact && !olderHost.conflict)

const good = await api.fetchSkills(scope)
ok('REST uses the stored session id, not the runtime id',
  restCalls.length === 1 && restCalls[0] === '/skills?session_id=stored-1', JSON.stringify(restCalls))
ok('successful backend response is not marked unavailable', good.count === 2 && !good.unavailable)

api.setRest(async () => { throw new Error('backend off') })
const degraded = await api.fetchSkills(scope)
ok('backend failure falls back to the display transcript with the runtime id',
  degraded.degraded === true && fallbackSid === 'runtime-1', String(fallbackSid))

const pending = await api.fetchSkills(api.makeScope('runtime-1', '', undefined, '', ''))
ok('missing stored id is unavailable, not zero', pending.unavailable && pending.reason === 'pending' && pending.count === null)
const blocked = await api.fetchSkills(conflict)
ok('mismatched owner is unavailable, not zero', blocked.unavailable && blocked.reason === 'scope')
api.setRest(async () => ({ ok: false }))
const bad = await api.fetchSkills(scope)
ok('malformed backend response is unavailable, not zero', bad.unavailable && bad.reason === 'response')
ok('unavailable text explains the reason', api.unavailableText(pending).includes('not been saved yet'))

const avail = src.slice(src.indexOf('function AvailableRow('), src.indexOf('function SkillsBrowser('))
ok('available rows use two sibling real buttons',
  (avail.match(/type: 'button'/g) || []).length === 2 && !avail.includes("role: 'button'"))

console.log(fails.length ? `session-scope: ${fails.length} FAILED, ${pass} passed` : `session-scope: ${pass} checks PASS`)
if (fails.length) {
  for (const f of fails) console.error('  - ' + f)
  process.exit(1)
}
