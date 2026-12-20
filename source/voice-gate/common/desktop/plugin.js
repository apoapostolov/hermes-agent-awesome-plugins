import * as sdk from '@hermes/plugin-sdk'
import { createElement as h, useEffect, useMemo, useState } from 'react'

const {
  Button, ErrorState, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
  Separator, Skeleton, Switch, Textarea, Tip, host, useMutation, usePluginI18n, useQuery,
  useQueryClient, useValue
} = sdk

export const ID = 'voice-gate'
export const EXCEPTIONS_EXAMPLE = 'signposting: README.md, *.generated.md\nbold_lead_bullets: CHANGELOG.md\nmarketing_adjectives: release-notes.txt'
export const ONLY_PATHS_EXAMPLE = 'Sermon/**\nLetters/**\n*bulletin*.md'
const VALE_URL = 'https://github.com/vale-cli/vale#install'
const hint = { color: 'var(--ui-text-tertiary)', fontSize: 12, lineHeight: 1.5, margin: 0 }
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }
export const CHOICE_LABELS = {
  warn: 'Ask once', improve: 'Review and revise', skip: 'Off', off: 'Off',
  advisory: 'Include Vale findings', auto: 'Choose automatically', docs: 'Documentation',
  'technical-blog': 'Technical article', blog: 'Article or essay', casual: 'Conversation',
  linkedin: 'Social post', 'investor-email': 'Investor email', fiction: 'Fiction',
  log: 'Log findings and finish', review: 'Keep the review turn going'
}
const FORMATTING = new Set(['em_dashes', 'bold_pseudo_headings', 'bold_lead_bullets', 'hashtag_stuffing', 'title_case_headings', 'decorative_headers', 'label_periods', 'unnecessary_hyphenation'])
const DELIVERY = new Set(['assistant_residue', 'template_residue', 'tool_fingerprints', 'citation_residue', 'reasoning_residue', 'closing_offers'])
const WORDS = new Set(['buzzwords', 'marketing_adjectives', 'banned_words', 'significance_inflation', 'copula_avoidance', 'hedges', 'filler', 'transitions', 'trailing_qualifiers', 'vague_authority', 'real_actual', 'moral_category', 'tier1a', 'tier1b', 'tier2', 'tier3', 'tier3_phrases', 'load_bearing_metaphor', 'significance_adverbs'])

const EN = {
  settingsFor: profile => `Settings for ${profile === 'default' ? 'Hermes' : profile}.`,
  connectHint: 'Connect Hermes to load Voice Gate settings.',
  loadingHint: 'Loading Voice Gate settings… Hermes may take a minute to read installed plugins.',
  loadTitle: 'Could not load Voice Gate settings.',
  retry: 'Try again',
  save: 'Save changes',
  saving: 'Saving changes…',
  saved: 'Changes saved.',
  saveFailed: 'Changes were not saved. Your edits are still here; try saving again.',
  saveTip: 'Change a setting to enable Save.',
  saveTipDirty: 'Save these changes for this profile.',
  unavailable: 'Voice Gate is not available in this profile. Enable it in Capabilities, then reopen this page.',
  sectionReview: 'When to review',
  sectionVale: 'Vale checks',
  sectionExceptions: 'Exceptions',
  sectionBots: 'Bots',
  sectionAdvanced: 'Advanced rules',
  wordsClaims: 'Words and claims',
  sentencePatterns: 'Sentence and paragraph patterns',
  formatting: 'Formatting',
  leftover: 'Leftover draft and assistant text',
  valeIntro1: 'Vale checks your writing against a set of style rules, entirely on your computer.',
  valeIntro2: 'To install it, follow the ',
  valeLink: 'Vale installation guide on GitHub',
  valeIntro3: '. Leave the executable path blank to use an installed copy.',
  openFailed: url => `Open ${url} in your browser for installation instructions.`,
  advancedIntro: 'The built-in checks are on by default. Open a group to adjust individual rules. A match may be deliberate; read the passage before changing it.',
  unattendedLabel: 'Scheduled and headless runs',
  choice_warn: 'Ask once',
  choice_improve: 'Review and revise',
  choice_skip: 'Off',
  choice_off: 'Off',
  choice_advisory: 'Include Vale findings',
  choice_auto: 'Choose automatically',
  choice_docs: 'Documentation',
  'choice_technical-blog': 'Technical article',
  choice_blog: 'Article or essay',
  choice_casual: 'Conversation',
  choice_linkedin: 'Social post',
  'choice_investor-email': 'Investor email',
  choice_fiction: 'Fiction',
  choice_log: 'Log findings and finish',
  choice_review: 'Keep the review turn going',
  numberError: label => `${label}: enter a number.`,
  choiceError: label => `${label}: select one of the available values.`
}
const LOCALES = { en: EN }
const REDESIGN_EN = {
  sectionBots: 'Agents',
  unattendedLabel: 'Routines and headless runs',
  connectHint: 'Connect to this machine to load Voice Gate settings.'
}
const I18N_OPTIONS = { redesign: { en: REDESIGN_EN } }

function choiceLabel(t, value) {
  const key = `choice_${value}`
  const translated = t(key)
  if (translated !== key) return translated
  return CHOICE_LABELS[value] ?? value
}

function fallbackT(key) {
  const value = EN[key]
  return value == null ? key : value
}

// @if personal
const DIAGNOSTICS_KEY = 'voice-gate.personal.settings-diagnostics.v1'

// Keep local settings timing even when the backend cannot answer. Values and
// error messages can contain private data, so only fixed metadata is retained.
export function settingsDiagnostic(event, fields = {}) {
  try {
    let events
    try { events = JSON.parse(window.localStorage.getItem(DIAGNOSTICS_KEY) || '[]') } catch { events = [] }
    if (!Array.isArray(events)) events = []
    events = events.slice(-127)
    events.push({ time: new Date().toISOString(), event, ...fields })
    let serialized = JSON.stringify(events)
    while (serialized.length > 32768 && events.length > 1) {
      events.shift()
      serialized = JSON.stringify(events)
    }
    if (serialized.length <= 32768) window.localStorage.setItem(DIAGNOSTICS_KEY, serialized)
  } catch { /* Logging cannot prevent loading or saving settings. */ }
}
// @endif

export function settingsQueryKey(route) {
  return [ID, 'settings', route.connectionId, route.profile, route.targetProfile]
}

export async function settingsRequest(route, params) {
  // @if personal
  const started = Date.now()
  const operation = `${started}-${Math.random().toString(36).slice(2, 10)}`
  const action = params.action === 'settings' ? 'save' : 'load'
  settingsDiagnostic('request.start', { operation, action, fieldsCount: Object.keys(params.values || {}).length })
  // @endif
  try {
    const result = await host.requestProfile(route, 'plugins.manage', { ...params, profile: route.targetProfile }, undefined, { spawnPriority: 'foreground' })
    // @if personal
    settingsDiagnostic('request.finish', { operation, action, elapsedMs: Date.now() - started, ok: result?.ok !== false })
    // @endif
    return result
  } catch (error) {
    // @if personal
    settingsDiagnostic('request.error', { operation, action, elapsedMs: Date.now() - started })
    // @endif
    throw error
  }
}

function textValue(field) {
  if (field.type === 'enum') return String(field.value ?? field.default ?? field.choices?.[0] ?? '')
  return field.type === 'boolean' ? String((field.value ?? field.default) === true) : String(field.value ?? '')
}

export function changedValues(fields, draft, t = fallbackT) {
  const values = {}
  for (const field of fields) {
    const raw = draft[field.key] ?? ''
    if (raw === textValue(field)) continue
    if (field.type === 'boolean') values[field.key] = raw === 'true'
    else if (field.type === 'number') {
      if (raw.trim() === '' || !Number.isFinite(Number(raw))) throw new Error(t('numberError', field.label))
      values[field.key] = Number(raw)
    } else {
      if (field.type === 'enum' && !field.choices?.includes(raw)) throw new Error(t('choiceError', field.label))
      values[field.key] = raw
    }
  }
  return values
}

function Setting({ field, draft, setDraft, disabled, prefix, t }) {
  const id = `${prefix}-${field.key}`
  // @if personal
  const label = field.key === 'unattended_mode' ? t('unattendedLabel') : field.label
  // @else
  const label = field.label
  // @endif
  const props = {
    id, disabled, 'aria-describedby': `${id}-hint`,
    value: draft[field.key] ?? '',
    onChange: event => {
      const value = event.currentTarget.value
      setDraft(current => ({ ...current, [field.key]: value }))
    }
  }
  let control
  const multiline = field.key === 'exceptions'
    ? { rows: 5, placeholder: EXCEPTIONS_EXAMPLE }
    : field.key === 'only_paths' ? { rows: 6, placeholder: ONLY_PATHS_EXAMPLE } : null
  if (multiline) {
    control = h(Textarea, { ...props, rows: Number(field.rows) || multiline.rows,
      placeholder: field.placeholder || multiline.placeholder,
      style: { width: '100%', boxSizing: 'border-box', resize: 'vertical', lineHeight: '20px', minHeight: 114 }, spellCheck: false })
  } else if (field.type === 'boolean') {
    control = h(Switch, { id, disabled, 'aria-describedby': `${id}-hint`, 'aria-label': label,
      checked: props.value === 'true', onCheckedChange: checked => setDraft(current => ({ ...current, [field.key]: String(checked) })) })
  } else if (field.type === 'enum') {
    control = h(Select, { disabled, value: props.value, onValueChange: value => setDraft(current => ({ ...current, [field.key]: value })), 'aria-label': label },
      h(SelectTrigger, { id, 'aria-describedby': `${id}-hint`, 'aria-label': label }, h(SelectValue)),
      h(SelectContent, null, ...(field.choices ?? []).map(value => h(SelectItem, { key: value, value }, choiceLabel(t, value)))))
  } else {
    control = h(Input, { ...props, type: field.type === 'number' ? 'number' : 'text' })
  }
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0,
    ...(field.key === 'only_paths' ? { gridColumn: '1 / -1' } : {}) } },
    h('label', { htmlFor: id, style: { fontSize: 12, fontWeight: 500 } }, label), control,
    h('p', { id: `${id}-hint`, style: hint }, field.description))
}

function SettingsBody({ ctx, route }) {
  const t = usePluginI18n(ID)
  const queryClient = useQueryClient()
  const queryKey = useMemo(() => settingsQueryKey(route), [route.connectionId, route.profile, route.targetProfile])
  const settingsQuery = useQuery({
    queryKey,
    queryFn: () => settingsRequest(route, { action: 'list' }),
    retry: false
  })
  const [fields, setFields] = useState(null)
  const [draft, setDraft] = useState({})
  const [pluginKey, setPluginKey] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const adopt = row => {
    if (!row?.key || !row.settings_schema?.length) throw new Error(t('unavailable'))
    setPluginKey(row.key)
    setFields(row.settings_schema)
    setDraft(Object.fromEntries(row.settings_schema.map(field => [field.key, textValue(field)])))
    // @if personal
    settingsDiagnostic('form.ready', { fieldsCount: row.settings_schema.length })
    // @endif
  }
  const saveMutation = useMutation({
    mutationFn: async values => {
      const result = await settingsRequest(route, { action: 'settings', key: pluginKey, values })
      if (!result?.ok) throw new Error(t('saveFailed'))
      return result
    },
    onError: () => {
      // @if personal
      settingsDiagnostic('form.save_error')
      // @endif
    }
  })
  const row = useMemo(() => {
    const rows = settingsQuery.data?.plugins ?? []
    return rows.find(item => item.key === ID || item.name === 'Voice Gate')
  }, [settingsQuery.data])
  useEffect(() => {
    if (!row) return
    try {
      setError('')
      adopt(row)
    } catch (failure) {
      setError(String(failure?.message ?? failure))
    }
  }, [row])
  useEffect(() => {
    if (settingsQuery.error) {
      // @if personal
      settingsDiagnostic('form.load_error')
      // @endif
      setError(String(settingsQuery.error?.message ?? settingsQuery.error))
    }
  }, [settingsQuery.error])

  const save = async event => {
    event.preventDefault()
    setError('')
    setSaved(false)
    try {
      const values = changedValues(fields, draft, t)
      const result = await saveMutation.mutateAsync(values)
      if (result.plugin) {
        adopt(result.plugin)
        queryClient.setQueryData(queryKey, current => ({ ...(current ?? {}), plugins: [result.plugin] }))
      } else {
        setFields(current => current.map(field => Object.hasOwn(values, field.key) ? { ...field, value: values[field.key] } : field))
      }
      setSaved(true)
    } catch (failure) {
      setError(String(failure?.message ?? failure))
    }
  }
  const busy = saveMutation.isPending
  if (!fields) {
    const loadFailed = Boolean(error) || (settingsQuery.isError && !settingsQuery.isFetching)
    if (loadFailed) {
      return h(ErrorState, {
        title: t('loadTitle'),
        description: error || String(settingsQuery.error?.message ?? settingsQuery.error),
      }, h(Button, { type: 'button', variant: 'outline', size: 'sm', onClick: () => { setError(''); void settingsQuery.refetch() } }, t('retry')))
    }
    return h('div', { style: { display: 'grid', justifyItems: 'start', gap: 12, width: '100%' } },
      h('p', { role: 'status', style: hint }, t('loadingHint')),
      h(Skeleton, { style: { width: '100%', height: 28 } }),
      h(Skeleton, { style: { width: '70%', height: 28 } }))
  }
  const props = { draft, setDraft: update => { setSaved(false); setDraft(update) }, disabled: busy, prefix: `${ID}-${route.profile}`, t }
  const controls = items => items.map(field => h(Setting, { ...props, key: field.key, field }))
  const section = (title, items, intro) => items.length ? h('section', { 'aria-label': title, style: { display: 'grid', gap: 12 } },
    h('h3', { style: { margin: 0, fontSize: 13, fontWeight: 500 } }, title), intro,
    h('div', { style: grid }, ...controls(items))) : null
  const disclosure = (title, ...children) => h('details', { style: { borderTop: '1px solid var(--ui-border)', paddingTop: 16 } },
    h('summary', { style: { cursor: 'pointer', fontSize: 13, fontWeight: 500 } }, title),
    h('div', { style: { display: 'grid', gap: 20, paddingTop: 16 } }, ...children))
  const dirty = fields.some(field => (draft[field.key] ?? '') !== textValue(field))
  const checks = fields.filter(field => field.key.startsWith('tell_'))
  const inGroup = names => checks.filter(field => names.has(field.key.slice(5)))
  return h('form', { onSubmit: save, style: { display: 'grid', gap: 24, width: '100%' } },
    h('p', { style: hint }, t('settingsFor', route.profile)),
    section(t('sectionReview'), fields.filter(field => !/^(apply_|tell_|vale_)/.test(field.key) && field.key !== 'exceptions')),
    disclosure(t('sectionVale'), section(t('sectionVale'), fields.filter(field => field.key.startsWith('vale_')),
      h('p', { style: hint },
        h('span', { style: { display: 'block' } }, t('valeIntro1')),
        h('span', { style: { display: 'block' } }, t('valeIntro2'),
          h('a', { href: VALE_URL, style: { color: 'var(--ui-accent)', textDecoration: 'underline' }, onClick: event => {
            event.preventDefault()
            void ctx.os.openExternal(VALE_URL).then(ok => { if (!ok) setError(t('openFailed', VALE_URL)) })
          } }, t('valeLink')), t('valeIntro3'))))),
    h(Separator, { style: { margin: 0 } }),
    h('section', { 'aria-label': t('sectionExceptions'), style: { display: 'grid', gap: 8, width: '100%' } },
      ...controls(fields.filter(field => field.key === 'exceptions'))),
    disclosure(t('sectionBots'), section(t('sectionBots'), fields.filter(field => field.key.startsWith('apply_')))),
    disclosure(t('sectionAdvanced'),
      h('p', { style: hint }, t('advancedIntro')),
      disclosure(t('wordsClaims'), section(t('wordsClaims'), inGroup(WORDS))),
      disclosure(t('sentencePatterns'), section(t('sentencePatterns'), checks.filter(field => !WORDS.has(field.key.slice(5)) && !FORMATTING.has(field.key.slice(5)) && !DELIVERY.has(field.key.slice(5))))),
      disclosure(t('formatting'), section(t('formatting'), inGroup(FORMATTING))),
      disclosure(t('leftover'), section(t('leftover'), inGroup(DELIVERY)))),
    error ? h('p', { role: 'alert', style: { ...hint, color: 'var(--ui-red)' } }, error) : null,
    h(Separator, { style: { margin: 0 } }),
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 } },
      saved ? h('span', { role: 'status', style: hint }, t('saved')) : null,
      h(Tip, { label: dirty ? t('saveTipDirty') : t('saveTip') },
        h(Button, { type: 'submit', size: 'sm', variant: 'outline', disabled: busy || !dirty }, busy ? t('saving') : t('save')))))
}

function SettingsPage({ ctx }) {
  const t = usePluginI18n(ID)
  const queryClient = useQueryClient()
  const profile = useValue(host.state.profile) || 'default'
  const connectionId = useValue(host.state.connectionId)
  const route = useMemo(() => ({ profile, targetProfile: profile, connectionId }), [profile, connectionId])
  useEffect(() => {
    if (!connectionId || typeof host.onEvent !== 'function') return undefined
    const dispose = host.onEvent('plugin.voice-gate.settings.changed', () => {
      void queryClient.invalidateQueries({ queryKey: [ID, 'settings', connectionId, profile] })
    })
    return () => { if (typeof dispose === 'function') dispose() }
  }, [connectionId, profile, queryClient])
  if (!connectionId) return h('p', { role: 'status', style: hint }, t('connectHint'))
  return h(SettingsBody, { key: `${connectionId}:${profile}`, ctx, route })
}

export default {
  id: ID, name: 'Voice Gate', description: 'Writing rules, Vale checks, and file exceptions.',
  register(ctx) {
    if (ctx?.i18n && typeof ctx.i18n.register === 'function') ctx.i18n.register(LOCALES, I18N_OPTIONS)
    if (typeof ctx.registerSettingsPage !== 'function' || !host?.requestProfile || !host.state?.profile || !host.state?.connectionId ||
      ![Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea, useValue,
        Tip, Skeleton, ErrorState, Separator, useQuery, useMutation, useQueryClient, usePluginI18n].every(Boolean)) return
    ctx.registerSettingsPage({ id: 'settings', title: 'Voice Gate', icon: 'edit', render: () => h(SettingsPage, { ctx }) })
  }
}
