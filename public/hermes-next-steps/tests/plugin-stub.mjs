/* Shared no-app environment for desktop/plugin.js.
 *
 * The renderer needs three imports (TRANSCRIPT_DIRECTIVE_AREA, host, jsx) and two
 * React hooks. Write tiny stand-ins into a temp dir, copy the plugin there as ESM,
 * and return the live modules so a test can mutate `host` and drive components.
 */
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function createPluginEnv(pluginSource) {
  const dir = mkdtempSync(join(tmpdir(), 'next-steps-stub-'))
  const nm = join(dir, 'node_modules')

  function pkg(name, files) {
    const root = join(nm, name)
    mkdirSync(root, { recursive: true })
    for (const [file, body] of Object.entries(files)) writeFileSync(join(root, file), body)
  }

  pkg('@hermes/plugin-sdk', {
    'package.json': JSON.stringify({ name: '@hermes/plugin-sdk', type: 'module', main: 'index.js' }),
    'index.js': [
      "export const TRANSCRIPT_DIRECTIVE_AREA = 'transcript.directives'",
      '// The caller mutates this object the way the app would provide it.',
      'export const emptyState = () => ({',
      '  busy: { get: () => false },',
      "  focusedStoredSessionId: { get: () => '' },",
      '  busyBySession: { get: () => ({}) },',
      '})',
      'export const host = { composer: { submit: () => false }, notify: () => {}, request: null, state: emptyState() }',
      "export const Checkbox = 'Checkbox'",
      "export const Input = 'Input'",
      'export const useValue = (atom) => (atom && typeof atom.get === \'function\' ? atom.get() : atom)',
    ].join('\n'),
  })

  // Minimal hooks: state is kept per call order so a component can be called again
  // and see the values the last call produced, which is enough for one flat tree.
  pkg('react', {
    'package.json': JSON.stringify({
      name: 'react',
      type: 'module',
      main: 'index.js',
      exports: { '.': './index.js', './jsx-runtime': './jsx-runtime.js' },
    }),
    'index.js': [
      'const states = new Map()',
      'const effectDeps = new Map()',
      'const cleanups = []',
      'let cursor = 0',
      'let effectCursor = 0',
      'export function __reset() {',
      '  cursor = 0',
      '  effectCursor = 0',
      '  states.clear()',
      '  effectDeps.clear()',
      '  while (cleanups.length) { const c = cleanups.pop(); try { c() } catch (e) {} }',
      '}',
      'export function useValue(atom) { return atom && typeof atom.get === \"function\" ? atom.get() : atom }',
      'export function useState(initial) {',
      '  const slot = cursor++',
      '  if (!states.has(slot)) states.set(slot, typeof initial === "function" ? initial() : initial)',
      '  const set = (next) => { states.set(slot, typeof next === "function" ? next(states.get(slot)) : next) }',
      '  return [states.get(slot), set]',
      '}',
      '// Effects run on the spot, honouring deps the way React would on a mount.',
      'export function useEffect(fn, deps) {',
      '  const slot = effectCursor++',
      '  const key = deps ? JSON.stringify(deps) : null',
      '  if (deps && effectDeps.get(slot) === key) return',
      '  effectDeps.set(slot, key)',
      '  const cleanup = fn()',
      '  if (typeof cleanup === "function") cleanups.push(cleanup)',
      '}',
    ].join('\n'),
    'jsx-runtime.js': [
      'export function jsx(type, props, key) { return { type, props: props || {}, key } }',
      'export const jsxs = jsx',
      'export const Fragment = "Fragment"',
    ].join('\n'),
  })

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
  const entry = join(dir, 'plugin.mjs')
  copyFileSync(pluginSource, entry)

  const sdk = await import(pathToFileURL(join(nm, '@hermes/plugin-sdk', 'index.js')).href)
  const react = await import(pathToFileURL(join(nm, 'react', 'index.js')).href)
  const plugin = (await import(pathToFileURL(entry).href)).default
  return { sdk, react, plugin, dir, entry }
}
