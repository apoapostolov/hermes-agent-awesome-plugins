/** Exercise the real page with a fake gateway; never save live Hermes settings.
 * Uses the host's existing React/jsdom development dependencies.
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const runtime = process.env.HERMES_AGENT_ROOT || resolve(pluginRoot, '../../hermes-agent')
const require = createRequire(resolve(runtime, 'package.json'))
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
const React = require('react')
const { createRoot } = require('react-dom/client')
const { act } = React
const requests = [], opened = []
let listBehavior = 'ok', finishList, currentProfile = 'default'
const fields = [
  { key: 'mode', type: 'string', value: 'improve', label: 'Mode', description: 'Review mode.' },
  // @if personal
  { key: 'unattended_mode', type: 'enum', value: 'log', choices: ['log', 'review'], label: 'Scheduled and headless runs', description: 'Unattended mode.' },
  // @endif
  { key: 'vale_mode', type: 'string', value: 'advisory', label: 'Vale second opinion', description: 'Vale mode.' },
  { key: 'vale_min_alerts', type: 'number', value: 3, label: 'Vale minimum alerts', description: 'Minimum.' },
  { key: 'vale_path', type: 'string', value: '', label: 'Vale binary', description: 'Optional executable path.' },
  { key: 'exceptions', type: 'string', value: '', label: 'Exceptions', description: 'One exception per line: rule_name: file_pattern, file_pattern.' },
  { key: 'only_paths', type: 'string', value: '', label: 'Quiet mode file allowlist', description: 'One glob per line, used only by quiet mode.' }
]
const row = { key: 'voice-gate', name: 'Voice Gate', settings_schema: fields }
globalThis.__vgHost = {
  state: { profile: { get: () => currentProfile }, connectionId: { get: () => 'local' } },
  __listeners: new Map(),
  onEvent(type, callback) {
    const rows = this.__listeners.get(type) || []
    rows.push(callback)
    this.__listeners.set(type, rows)
    return () => { this.__listeners.set(type, (this.__listeners.get(type) || []).filter(item => item !== callback)) }
  },
  __emit(type, payload) {
    for (const callback of this.__listeners.get(type) || []) callback({ type, payload })
  },
  async requestProfile(route, method, params, _timeoutMs, options) {
    assert.equal(route.targetProfile, currentProfile)
    assert.equal(route.connectionId, 'local')
    assert.equal(method, 'plugins.manage')
    assert.equal(options.spawnPriority, 'foreground')
    requests.push(params)
    if (params.action === 'list') {
      if (listBehavior === 'fail') throw new Error('Backend unavailable')
      if (listBehavior === 'pending') return new Promise(resolve => { finishList = resolve })
      return { plugins: [row] }
    }
    for (const [key, value] of Object.entries(params.values)) fields.find(field => field.key === key).value = value
    return { ok: true, plugin: row }
  }
}
const temporary = await mkdtemp(resolve(tmpdir(), 'voice-gate-ui-'))
const reactUrl = pathToFileURL(require.resolve('react')).href
const mock = `import React from ${JSON.stringify(reactUrl)};
const { useCallback, useEffect, useRef, useState } = React;
export const host = globalThis.__vgHost;
export const useValue = atom => atom.get();
export const Input = props => React.createElement('input', props);
export const Textarea = props => React.createElement('textarea', {className:'placeholder:text-muted-foreground', ...props});
export const Button = ({variant,size,...props}) => React.createElement('button', props);
export const Switch = ({onCheckedChange,checked,...props}) => React.createElement('input', {...props,type:'checkbox',checked,onChange:e=>onCheckedChange(e.target.checked)});
export const Select = ({onValueChange,...props}) => React.createElement('div', props);
export const SelectContent = props => React.createElement('div',props);
export const SelectItem = ({value,children,...props}) => React.createElement('span',{'data-value':value,...props},children);
export const SelectTrigger = props => React.createElement('span',props);
export const SelectValue = () => null;
export const Tip = ({label,children,...props}) => React.createElement('span',{'data-tip':label,...props},children);
export const Skeleton = props => React.createElement('div',{'data-skeleton':'',...props});
export const ErrorState = ({title,description,children,...props}) => React.createElement('div',{role:'alert','data-error-state':'',...props},
  title ? React.createElement('strong',null,title) : null,
  description ? React.createElement('p',null,description) : null,
  children);
export const Separator = props => React.createElement('hr',props);
const cache = new Map();
const stopped = new Set();
function samePrefix(key, prefix) {
  if (!Array.isArray(prefix)) return JSON.stringify(key) === JSON.stringify(prefix);
  if (!Array.isArray(key) || key.length < prefix.length) return false;
  return prefix.every((value, index) => JSON.stringify(value) === JSON.stringify(key[index]));
}
function entryFor(key) {
  const id = JSON.stringify(key);
  if (!cache.has(id)) cache.set(id, { key, data: undefined, error: null, status: 'idle', promise: null, listeners: new Set() });
  return cache.get(id);
}
async function run(entry, force) {
  if (entry.promise && !force) return entry.promise;
  entry.status = entry.data === undefined ? 'pending' : 'refreshing';
  if (entry.data === undefined) entry.error = null;
  for (const listener of entry.listeners) listener();
  const promise = Promise.resolve().then(() => entry.queryFn({ signal: new AbortController().signal })).then(data => {
    entry.data = data; entry.error = null; entry.status = 'success';
    for (const listener of entry.listeners) listener();
    return data;
  }).catch(error => {
    entry.error = error; entry.status = 'error';
    for (const listener of entry.listeners) listener();
    throw error;
  }).finally(() => { if (entry.promise === promise) entry.promise = null });
  entry.promise = promise;
  return promise;
}
export function useQuery(options) {
  const entry = entryFor(options.queryKey);
  entry.queryFn = options.queryFn;
  const [, bump] = useState(0);
  useEffect(() => {
    const listener = () => bump(value => value + 1);
    entry.listeners.add(listener);
    if (options.enabled !== false && entry.status === 'idle') run(entry).catch(() => {});
    return () => { entry.listeners.delete(listener) };
  }, [entry]);
  const refetch = useCallback(() => run(entry, true), [entry]);
  return { data: entry.data, error: entry.error, isPending: entry.status === 'pending', isLoading: entry.status === 'pending', isError: entry.status === 'error', isFetching: entry.status === 'pending' || entry.status === 'refreshing', refetch };
}
export function useMutation(options) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const mutateAsync = useCallback(async value => {
    setPending(true); setError(null);
    try {
      const result = await options.mutationFn(value);
      await options.onSuccess?.(result, value);
      return result;
    } catch (failure) {
      setError(failure);
      await options.onError?.(failure, value);
      throw failure;
    } finally { setPending(false) }
  }, [options]);
  return { mutateAsync, mutate: mutateAsync, isPending: pending, error, reset: () => { setError(null) } };
}
const client = {
  async invalidateQueries({ queryKey } = {}) {
    const jobs = [];
    for (const entry of cache.values()) {
      if (queryKey === undefined || samePrefix(entry.key, queryKey)) {
        if (entry.promise) jobs.push(entry.promise.catch(() => {}).then(() => run(entry, true).catch(() => {})));
        else jobs.push(run(entry, true).catch(() => {}));
      }
    }
    await Promise.all(jobs);
  },
  setQueryData(queryKey, data) {
    const entry = entryFor(queryKey); entry.data = data; entry.error = null; entry.status = 'success';
    for (const listener of entry.listeners) listener();
  }
};
export function useQueryClient() { return client; }
export function usePluginI18n(id) {
  const registered = globalThis.__vgI18n || { bundles: {}, options: {} };
  const bundle = { ...(registered.bundles.en || {}) };
  return (key, ...args) => {
    const value = bundle[key];
    if (typeof value === 'function') return value(...args);
    return value == null ? key : value;
  };
}`
await writeFile(resolve(temporary, 'sdk.mjs'), mock)
const source = (await readFile(resolve(pluginRoot, 'desktop/plugin.js'), 'utf8'))
  .replace("from '@hermes/plugin-sdk'", `from ${JSON.stringify(pathToFileURL(resolve(temporary, 'sdk.mjs')).href)}`)
  .replace("from 'react'", `from ${JSON.stringify(reactUrl)}`)
await writeFile(resolve(temporary, 'page.mjs'), source)
const page = await import(pathToFileURL(resolve(temporary, 'page.mjs')).href)
assert.ok(!source.includes('hideAgentSettings'), 'the no-op hideAgentSettings prop is gone')
assert.ok(!source.includes('Promise.race'), 'settings loading no longer hand-rolls a 120-second race')
assert.ok(!source.includes('SETTINGS_TIMEOUT_MS'), 'settings no longer carries its own timeout race')
for (const token of ['useQuery', 'useMutation', 'useQueryClient', 'usePluginI18n', 'i18n.register',
  'Tip', 'Skeleton', 'ErrorState', 'Separator', 'plugin.voice-gate.settings.changed', 'invalidateQueries']) {
  assert.ok(source.includes(token), `desktop page should use ${token}`)
}
let contribution
const ctx = {
  registerSettingsPage: value => { contribution = value },
  os: { openExternal: async url => { opened.push(url); return true } },
  i18n: {
    register: (bundles, options) => { globalThis.__vgI18n = { bundles, options } },
    t: (key, ...args) => { const bundle = globalThis.__vgI18n?.bundles?.en || {}; const value = bundle[key]; return typeof value === 'function' ? value(...args) : (value ?? key) }
  }
}
page.default.register(ctx)
assert.ok(contribution, 'settings page registered')
assert.ok(!Object.hasOwn(contribution, 'hideAgentSettings'), 'the custom settings page does not pass the no-op prop')
assert.ok(globalThis.__vgI18n?.bundles?.en, 'an English i18n bundle is registered')
assert.equal((globalThis.__vgI18n.options?.redesign?.en?.sectionBots || '').toLowerCase(), 'agents')
assert.match(globalThis.__vgI18n.options?.redesign?.en?.unattendedLabel || '', /Routines/i)
assert.ok(page.CHOICE_LABELS?.log && page.CHOICE_LABELS?.review, 'unattended choices have labels')
const root = createRoot(document.getElementById('root'))
const flush = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
try {
  await act(async () => { root.render(React.createElement(React.StrictMode, null, contribution.render())) })
  await flush()
  assert.equal(requests.filter(request => request.action === 'list').length, 1, 'StrictMode shares its in-flight inventory load')
  const disclosures = [...document.querySelectorAll('form > details')]
  assert.deepEqual(disclosures.map(node => node.querySelector('summary').textContent), ['Vale checks', 'Bots', 'Advanced rules'])
  assert.ok(disclosures.every(node => !node.open), 'Optional controls start collapsed')
  // @if personal
  const unattended = document.querySelector('[data-value="log"]')
  assert.equal(unattended.textContent, page.CHOICE_LABELS.log)
  assert.equal(document.querySelector('[data-value="review"]').textContent, page.CHOICE_LABELS.review)
  // @endif
  const input = document.querySelector('#voice-gate-default-exceptions')
  assert.equal(input.rows, 5)
  assert.equal(input.style.width, '100%')
  assert.equal(input.closest('section').style.width, '100%')
  assert.match(input.placeholder, /signposting: README\.md/)
  assert.match(input.className, /placeholder:text-muted/)
  const allowlistArea = document.querySelector('#voice-gate-default-only_paths')
  assert.ok(allowlistArea, 'the quiet allowlist renders as a textarea')
  assert.equal(allowlistArea.tagName, 'TEXTAREA')
  assert.equal(allowlistArea.rows, 6)
  assert.equal(allowlistArea.style.width, '100%')
  assert.ok(allowlistArea.placeholder.includes('Sermon/**'))
  assert.ok(allowlistArea.placeholder.includes('*bulletin*.md'))
  assert.match(allowlistArea.className, /placeholder:text-muted/)
  const vale = document.querySelector('[aria-label="Vale checks"]')
  assert.equal(vale.querySelector('p').children.length, 2)
  assert.match(vale.querySelector('p').textContent, /entirely on your computer/)
  assert.ok(vale.querySelector('a'))
  const link = vale.querySelector('a')
  await act(async () => { link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })) })
  assert.equal(opened[0], 'https://github.com/vale-cli/vale#install')
  const value = 'signposting: docs/**\nbold_lead_bullets: README.md'
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(input.value, value)
  assert.ok(document.querySelector('[data-tip]'), 'Tip is used for a help affordance')
  assert.ok(document.querySelector('hr'), 'Separator is used')
  const save = document.querySelector('button[type="submit"]')
  assert.equal(save.disabled, false)
  await act(async () => { document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  await flush()
  assert.deepEqual(requests.at(-1).values, { exceptions: value })
  assert.equal(save.disabled, true)
  assert.equal(document.querySelector('[role="status"]').textContent, 'Changes saved.')
  const allowlist = 'Sermon/**\nLetters/**'
  const allowlistInput = document.querySelector('#voice-gate-default-only_paths')
  await act(async () => {
    setter.call(allowlistInput, allowlist)
    allowlistInput.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(allowlistInput.value.split('\n').length, 2)
  const saveAllowlist = document.querySelector('button[type="submit"]')
  assert.equal(saveAllowlist.disabled, false)
  await act(async () => { document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  await flush()
  assert.deepEqual(requests.at(-1).values, { only_paths: allowlist }, 'a two-row allowlist saves as one newline-separated value')
  assert.equal(saveAllowlist.disabled, true)
  assert.equal(document.querySelector('[role="status"]').textContent, 'Changes saved.')
  assert.throws(() => page.changedValues([{ key: 'count', type: 'number', value: 3, label: 'Count' }], { count: 'NaN' }))
  const beforeEvent = requests.filter(request => request.action === 'list').length
  await act(async () => { globalThis.__vgHost.__emit('plugin.voice-gate.settings.changed', { written: ['only_paths'] }) })
  await flush()
  assert.ok(requests.filter(request => request.action === 'list').length > beforeEvent, 'the core settings-changed event invalidates the query')
  const reloadedAllowlist = document.querySelector('#voice-gate-default-only_paths')
  assert.deepEqual(reloadedAllowlist.value.split('\n'), ['Sermon/**', 'Letters/**'], 'reload keeps both allowlist rows')
  listBehavior = 'fail'
  currentProfile = 'broken'
  await act(async () => { root.render(React.createElement(React.Fragment, { key: 'failed-load' }, contribution.render())) })
  await flush()
  assert.ok(document.querySelector('[data-error-state][role="alert"]'), 'load failure uses ErrorState')
  assert.match(document.querySelector('[role="alert"]').textContent, /Could not load Voice Gate settings.*Backend unavailable/)
  const retry = [...document.querySelectorAll('button')].find(node => node.textContent === 'Try again')
  assert.ok(retry)
  listBehavior = 'pending'
  await act(async () => { retry.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await flush()
  assert.ok(document.querySelector('[data-skeleton]'), 'loading uses Skeleton')
  assert.match(document.body.textContent, /may take a minute/)
  await act(async () => { finishList({ plugins: [row] }) })
  await flush()
  assert.equal(document.querySelector('#voice-gate-broken-exceptions').rows, 5, 'A delayed retry can still render the settings')
  // ---- personal-only diagnostics kept through the rewrite
  // @if personal
  const diagnosticKey = 'voice-gate.personal.settings-diagnostics.v1'
  const history = JSON.parse(window.localStorage.getItem(diagnosticKey))
  assert.ok(history.some(row => row.event === 'request.error'))
  assert.ok(history.some(row => row.event === 'request.finish' && row.action === 'save'))
  assert.ok(!JSON.stringify(history).includes(value), 'Setting values must not enter diagnostic history')
  for (let i = 0; i < 150; i++) page.settingsDiagnostic('test', { sequence: i })
  assert.equal(JSON.parse(window.localStorage.getItem(diagnosticKey)).length, 128)
  for (let i = 0; i < 150; i++) page.settingsDiagnostic('test', { detail: 'x'.repeat(1000) })
  assert.ok(window.localStorage.getItem(diagnosticKey).length * 2 <= 65536)
  window.localStorage.setItem(diagnosticKey, '{invalid')
  page.settingsDiagnostic('recovered')
  assert.equal(JSON.parse(window.localStorage.getItem(diagnosticKey))[0].event, 'recovered')
  const originalStore = window.Storage.prototype.setItem
  window.Storage.prototype.setItem = () => { throw new Error('quota') }
  try { assert.doesNotThrow(() => page.settingsDiagnostic('unwritable')) } finally { window.Storage.prototype.setItem = originalStore }
  // @endif
  console.log('Settings page React Query, event invalidation, SDK primitives, labels and i18n passed.')
} finally {
  await act(async () => { root.unmount() })
  dom.window.close()
  await rm(temporary, { recursive: true, force: true })
}
