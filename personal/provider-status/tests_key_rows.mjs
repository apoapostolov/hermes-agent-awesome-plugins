// Key-row layout contract for provider-status.
// When an API-key provider has 2+ keys, key #1 must leave the title row and
// render as a numbered row with the same controls as #2..N.
// Run: node tests_key_rows.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, 'desktop', 'plugin.js'), 'utf8')
let pass = 0
const fails = []
function ok(name, cond) { cond ? pass++ : fails.push(name) }

ok('split condition requires API keys and 2+ rows',
  src.includes('const hasKeySplit = !isOAuth && !!pmeta.env?.length && keys.length >= 2'))
ok('row indices include #1 when split and start at #2 when single',
  src.includes('const rowIndices = hasKeySplit ? keys.map((_, i) => i) : keys.slice(1).map((_, i) => i + 1)'))
ok('active-key selector appears as soon as 2 key rows exist',
  src.includes('if (keys.length < 2) return null'))
ok('title-row key input only renders when not split',
  src.includes("!hasKeySplit && !isOAuth && pmeta.env?.length\n          ? jsx(Input,"))
ok('title-row status dot only renders when not split, and custom rows hide it',
  src.includes('!hasKeySplit && !isCustom ? jsx(SignalDot,'))
ok('key rows render the 1-based count',
  src.includes("children: '#' + (idx + 1)"))
ok('key rows give key #1 its own password field',
  src.includes("placeholder: idx === 0 ? (ph || 'Key #1') : `Key #${idx + 1}`"))
ok('key rows give key #1 its own date field',
  src.includes('resetDaySelect(idx)'))
ok('key rows give key #1 its own status dot and use the passed probe handler',
  src.includes('onCheck: () => onCheck(pid, false, idx)'))
ok('key rows give key #1 its own delete button',
  src.includes("label: 'remove key #' + (idx + 1)") && src.includes('onClick: () => delKey(idx)'))
ok('title-row trash always deletes the provider',
  src.includes("jsx(Hint, { label: 'delete provider', children:"))
ok('title-row trash has no key-deletion branch', !src.includes("if (target.kind === 'key')"))

console.log(fails.length ? `key-rows: ${fails.length} FAILED, ${pass} passed` : `key-rows: ${pass} checks PASS`)
if (fails.length) {
  for (const f of fails) console.error('  - ' + f)
  process.exit(1)
}
