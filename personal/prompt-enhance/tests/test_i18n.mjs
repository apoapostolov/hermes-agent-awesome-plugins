// Proves the plugin's i18n bundles stay in parity and that every literal
// message key used in the UI exists in both English and Chinese.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, '..', 'desktop', 'plugin.js'), 'utf8')

const start = src.indexOf('const MESSAGES = {')
const end = src.indexOf('\nconst LEGACY_PRESETS', start)
if (start < 0 || end < 0) throw new Error('MESSAGES block not found')
const literal = src.slice(src.indexOf('{', start), end).trim()
const MESSAGES = vm.runInNewContext(`(${literal})`)

function flatten(tree, prefix = '') {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return value && typeof value === 'object' && !Array.isArray(value)
      ? flatten(value, path)
      : [path]
  })
}

const en = flatten(MESSAGES.en).sort()
const zh = flatten(MESSAGES.zh).sort()
const onlyEn = en.filter(key => !zh.includes(key))
const onlyZh = zh.filter(key => !en.includes(key))
if (onlyEn.length || onlyZh.length) {
  throw new Error(`bundle keys differ: en-only=${onlyEn.join(',')} zh-only=${onlyZh.join(',')}`)
}
if (!en.length) throw new Error('no message keys found')

for (const locale of ['en', 'zh']) {
  const bundle = MESSAGES[locale]
  for (const key of ['enhance', 'library', 'promptLibrary', 'noComposer', 'returnOnly', 'contextLabel', 'enhancers']) {
    if (typeof bundle[key] !== 'string' || !bundle[key]) throw new Error(`missing ${locale}.${key}`)
  }
  for (const preset of ['clarify', 'tighten', 'grammar', 'expand', 'summarize']) {
    const entry = bundle.preset && bundle.preset[preset]
    if (!entry || typeof entry.name !== 'string' || typeof entry.body !== 'string') {
      throw new Error(`missing ${locale}.preset.${preset}`)
    }
  }
  for (const level of ['session', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']) {
    if (typeof bundle.thinking[level] !== 'string' || !bundle.thinking[level]) {
      throw new Error(`missing ${locale}.thinking.${level}`)
    }
  }
  const expected = locale === 'zh' ? '思考强度：High' : 'Thinking level: High'
  if (bundle.thinkingLevel('High') !== expected) {
    throw new Error(`${locale}.thinkingLevel must interpolate into its localized title`)
  }
}

if (MESSAGES.en.thinkingLevel('High') === MESSAGES.zh.thinkingLevel('High')) {
  throw new Error('thinkingLevel must differ per locale')
}
if (MESSAGES.en.enhance === MESSAGES.zh.enhance) throw new Error('enhance label must differ per locale')

const used = new Set()
for (const match of src.matchAll(/\b(?:t|translate)\('([^']+)'/g)) used.add(match[1])
const known = new Set(en)
const unknown = [...used].filter(key => !known.has(key))
if (unknown.length) throw new Error(`unknown message keys: ${unknown.join(', ')}`)

console.log(`prompt-enhance i18n: ${en.length} keys in en and zh, ${used.size} literal keys resolved, both locales switch the thinking label`)
