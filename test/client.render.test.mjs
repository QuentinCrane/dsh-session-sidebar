/**
 * Render smoke tests for the browser bundle.
 *
 * The client plugin is a self-registering window script, so this harness wires
 * the minimum DSH surface it touches (slot registry, stores, workspace/session
 * controllers) and mounts the real `sidebar.workspaces` component in linkedom.
 * Each test re-evaluates the bundle so module-level stores start clean.
 *
 * Labels come from the plugin's own `zh` dictionary, read out of client.js, so
 * copy changes never desynchronise the assertions.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { parseHTML } from 'linkedom'

const require = createRequire(import.meta.url)
const React = require('react')
const { createRoot } = require('react-dom/client')
const { act } = React

// ---------------------------------------------------------------------------
// DOM bootstrap (must exist before client.js evaluates)
// ---------------------------------------------------------------------------
// linkedom loads in milliseconds where jsdom costs ~30s on this machine, and it
// covers the DOM surface these assertions touch.
const { document, window } = parseHTML('<!doctype html><html><body></body></html>')
globalThis.window = window
globalThis.document = document
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true })
globalThis.HTMLElement = window.HTMLElement
globalThis.Node = window.Node
globalThis.Event = window.Event
globalThis.IS_REACT_ACT_ENVIRONMENT = true

// The bundle reaches for browser APIs linkedom does not implement.
const storage = new Map()
window.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => { storage.set(key, String(value)) },
  removeItem: (key) => { storage.delete(key) },
  clear: () => { storage.clear() },
}
Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true, writable: true })

// Node's timer functions, captured before the window facade wraps them.
const nativeSetTimeout = globalThis.setTimeout.bind(globalThis)
const nativeClearTimeout = globalThis.clearTimeout.bind(globalThis)
const nativeSetInterval = globalThis.setInterval.bind(globalThis)
const nativeClearInterval = globalThis.clearInterval.bind(globalThis)

// Rows hold a 60s clock interval; track every interval the bundle creates so the
// file can release them and the runner exits right after the assertions.
const liveIntervals = new Set()
window.setTimeout = (fn, ms, ...rest) => nativeSetTimeout(fn, ms, ...rest)
window.clearTimeout = (id) => nativeClearTimeout(id)
window.setInterval = (fn, ms, ...rest) => {
  const id = nativeSetInterval(fn, ms, ...rest)
  liveIntervals.add(id)
  return id
}
window.clearInterval = (id) => {
  liveIntervals.delete(id)
  nativeClearInterval(id)
}
window.requestAnimationFrame = (cb) => nativeSetTimeout(() => cb(Date.now()), 16)
window.cancelAnimationFrame = (id) => nativeClearTimeout(id)
globalThis.requestAnimationFrame = window.requestAnimationFrame
globalThis.cancelAnimationFrame = window.cancelAnimationFrame
window.matchMedia = () => ({
  matches: false,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
})
// linkedom exposes Event but no MouseEvent/KeyboardEvent subclasses.
window.MouseEvent = window.Event
window.KeyboardEvent = window.Event
globalThis.MouseEvent = window.Event
window.getComputedStyle = () => ({ opacity: '1', getPropertyValue: () => '' })
globalThis.getComputedStyle = window.getComputedStyle
window.Element.prototype.getBoundingClientRect = () => ({
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0,
})

test.after(() => {
  for (const id of liveIntervals) clearInterval(id)
  liveIntervals.clear()
})

// The bundle kicks off background host syncs from effects; those legitimately
// resolve outside act(), so keep the report readable.
const consoleError = console.error
console.error = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('not wrapped in act')) return
  consoleError(...args)
}

// ---------------------------------------------------------------------------
// Dictionary — the plugin's real zh strings, parsed from its source
// ---------------------------------------------------------------------------
const PLUGIN_SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const ZH_BLOCK = PLUGIN_SOURCE.slice(
  PLUGIN_SOURCE.indexOf('    const zh = {'),
  PLUGIN_SOURCE.indexOf('    const en = {'),
)
const DICT = Object.fromEntries(
  [...ZH_BLOCK.matchAll(/^\s*'([^']+)':\s*'(.*)',$/gm)].map((m) => [m[1], m[2]]),
)
assert.ok(Object.keys(DICT).length > 100, 'dictionary parsed')

const t = (key, params) => {
  const template = DICT[key] ?? key.split('.').pop()
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ''))
}

const fire = (element, type) => element.dispatchEvent(new window.Event(type, { bubbles: true }))

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------
function createStore(initial) {
  let state = initial
  const listeners = new Set()
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch }
      for (const fn of listeners) fn()
    },
    hook(selector) {
      return React.useSyncExternalStore(
        (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        () => selector(state),
        () => selector(state),
      )
    },
  }
}

function initialHostState() {
  return {
    revision: 1,
    baselineAt: 1,
    pinMode: 'hybrid',
    defaultPinTarget: 'space',
    hideSpacePinsInWorkspace: true,
    alwaysShowPinSpace: true,
    pinSpaceExpanded: true,
    pinScopes: {},
    spaceOrder: [],
    readAt: {},
    forceUnread: {},
    activityPrefs: {
      showPrioritySection: true,
      includePinnedInPriority: false,
      includeScheduledInPriority: false,
      unreadOnly: false,
    },
    appearance: { accent: '' },
  }
}

let importSeq = 0

async function createHarness(options = {}) {
  document.body.innerHTML = ''
  storage.clear()

  const sessionsStore = createStore({ phase: 'ready', ids: [], byId: {}, projectionsBySession: {} })
  const workspacesStore = createStore({ items: [], archivedSessionIds: [], pinnedSessionIds: [] })
  const statusStore = createStore(new Map())
  const panelStore = createStore({ activePanelId: null })

  const calls = { pin: [], unpin: [], open: [], archive: [] }
  // Mirrors the shipped service: pinning drives the registry, which is what
  // makes the row actually move (and therefore what FLIP animates).
  const uiWorkspace = {
    pinSession: async (id) => {
      calls.pin.push(id)
      const pinned = workspacesStore.get().pinnedSessionIds ?? []
      if (!pinned.includes(id)) workspacesStore.set({ pinnedSessionIds: [...pinned, id] })
    },
    unpinSession: async (id) => {
      calls.unpin.push(id)
      const pinned = workspacesStore.get().pinnedSessionIds ?? []
      workspacesStore.set({ pinnedSessionIds: pinned.filter((pinnedId) => pinnedId !== id) })
    },
    openSession: (id) => { calls.open.push(id) },
    archiveSession: async (id) => { calls.archive.push(id) },
    unarchiveSession: async () => {},
    forkSession: async () => {},
    startSession: () => {},
    pickDirectory: async () => null,
    listDirectory: async () => ({ path: '/tmp', entries: [], crumbs: [{ name: 'tmp', path: '/tmp' }] }),
  }

  let hostState = initialHostState()
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), init })
    let next = hostState
    if (init.method === 'POST') {
      const body = JSON.parse(init.body)
      const failure = await options.intercept?.(body)
      if (failure) return { ok: false, status: 400, json: async () => ({ ok: false, error: failure }) }
      next = { ...hostState, revision: hostState.revision + 1 }
      if (body.action === 'pin_space') {
        await uiWorkspace.pinSession(body.sessionId)
        next.pinScopes = { ...hostState.pinScopes, [body.sessionId]: 'space' }
        next.spaceOrder = [body.sessionId, ...hostState.spaceOrder]
      }
      if (body.action === 'pin_workspace') {
        await uiWorkspace.pinSession(body.sessionId)
        next.pinScopes = { ...hostState.pinScopes, [body.sessionId]: 'workspace' }
      }
      if (body.action === 'unpin') {
        await uiWorkspace.unpinSession(body.sessionId)
        const scopes = { ...hostState.pinScopes }
        delete scopes[body.sessionId]
        next.pinScopes = scopes
        next.spaceOrder = hostState.spaceOrder.filter((id) => id !== body.sessionId)
      }
      if (body.action === 'set_appearance') {
        next.appearance = {
          ...hostState.appearance,
          ...(body.appearance ?? {}),
          ...(body.accent !== undefined ? { accent: body.accent } : {}),
        }
      }
      if (body.action === 'set_activity_prefs') next.activityPrefs = { ...hostState.activityPrefs, ...body }
      if (body.action === 'set_pin_config') next = { ...next, ...body }
      hostState = next
    } else {
      await options.interceptGet?.()
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, state: next }) }
  }

  let entry = null
  window.__ModuleLoader__ = {
    load({ id, factory }) {
      entry = {
        id,
        exports: factory((name) => {
          if (name === 'react') return React
          if (name === '@deepseek-ai/dsh-client-ui-primitives' && options.primitives) return options.primitives
          throw new Error(`unexpected require: ${name}`)
        }),
      }
    },
  }
  // Fresh URL per harness → fresh module-level stores.
  await import(`../client.js?h=${(importSeq += 1)}`)
  assert.ok(entry, 'client bundle registered itself')
  // DSH refuses to load the bundle unless this id matches package.json `name`.
  assert.equal(entry.id, 'dsh-session-sidebar', 'module loader id matches package name')

  const registered = { sidebar: null, overlay: null, settings: null }
  const effects = []
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') effects.push(cleanup)
      return typeof cleanup === 'function' ? cleanup : () => {}
    },
    inject(names, run) {
      if (!names.includes('remote.schedule') || !options.schedule) return
      run({
        effect: this.effect,
        on: this.on,
        remote: { schedule: options.schedule, $on: () => () => {} },
      })
    },
    on: () => () => {},
    get: () => undefined,
    logger: { warn() {}, info() {} },
    locale: { register: () => () => {}, bind: () => t },
    slots: {
      inject(_name, cb) { cb() },
      register(def, Component) {
        if (def.name === 'sidebar.workspaces') registered.sidebar = Component
        if (def.name === 'shell.overlay') registered.overlay = Component
        if (def.name === 'settings.general.item') registered.settings = Component
        return () => {}
      },
    },
    sessions: {
      search: options.search ?? (async () => ({ ok: true, value: { items: [], hasMore: false } })),
      refreshProjections: async (id) => options.refreshProjections?.(id, (projection) => {
        const current = sessionsStore.get().projectionsBySession
        sessionsStore.set({ projectionsBySession: { ...current, [id]: { values: { dshSessionSidebar: projection } } } })
      }),
      searchResultLimit: 20,
      using: async (_id, _opts, fn) => fn({ binding: { session: { rename: async () => ({ ok: true, value: {} }) } } }),
    },
    workspaces: {
      list: { getSnapshot: workspacesStore.get },
      create: async () => ({ workspaceId: 'ws-new' }),
      rename: async () => {},
      delete: async () => {},
      insertBefore: async () => {},
    },
    uiWorkspace,
    layout: {},
    remote: {},
  }
  entry.exports.apply(ctx)
  assert.ok(registered.sidebar, 'sidebar.workspaces registrant captured')

  const mounted = []
  const overlayRoots = []

  function mountOverlay() {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    overlayRoots.push(root)
    act(() => { root.render(React.createElement(registered.overlay, { t })) })
    return host
  }

  function mount({ wide = true } = {}) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    mounted.push(root)
    const props = {
      wide,
      expandSidebar: () => {},
      useSessions: (sel) => sessionsStore.hook(sel),
      useWorkspaces: (sel) => workspacesStore.hook(sel),
      useSessionStatus: (sel) => statusStore.hook(sel),
      usePanelInfo: (sel) => panelStore.hook(sel),
      t,
    }
    act(() => { root.render(React.createElement(registered.sidebar, props)) })
    return container
  }

  function mountResponsiveSidebar() {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    mounted.push(root)
    function HostSidebar() {
      const [wide, setWide] = React.useState(false)
      return React.createElement(registered.sidebar, {
        key: wide ? 'wide' : 'rail',
        wide,
        expandSidebar: () => setWide(true),
        useSessions: (sel) => sessionsStore.hook(sel),
        useWorkspaces: (sel) => workspacesStore.hook(sel),
        useSessionStatus: (sel) => statusStore.hook(sel),
        usePanelInfo: (sel) => panelStore.hook(sel),
        t,
      })
    }
    act(() => { root.render(React.createElement(HostSidebar)) })
    return container
  }

  function mountSettings() {
    assert.ok(registered.settings, 'settings.general.item registrant captured')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    mounted.push(root)
    act(() => { root.render(React.createElement(registered.settings, { t })) })
    return container
  }

  function seed({ sessions, workspaces, pinned = [], archived = [] }) {
    const byId = {}
    for (const s of sessions) byId[s.id] = s
    sessionsStore.set({ ids: sessions.map((s) => s.id), byId })
    workspacesStore.set({ items: workspaces, pinnedSessionIds: pinned, archivedSessionIds: archived })
  }

  function clickMenu(container, label, menuLabel = DICT['viewOptions.label']) {
    const anchor = container.querySelector(`[aria-label="${menuLabel}"]`)
    assert.ok(anchor, `menu anchor ${menuLabel} present`)
    act(() => fire(anchor, 'click'))
    const host = mountOverlay()
    const item = [...host.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.includes(label))
    assert.ok(item, `menu item ${label} present`)
    act(() => fire(item, 'click'))
    return host
  }

  function cleanup() {
    for (const root of mounted) act(() => root.unmount())
    for (const root of overlayRoots) act(() => root.unmount())
    mounted.length = 0
    overlayRoots.length = 0
    for (const dispose of effects.reverse()) dispose()
    document.body.innerHTML = ''
  }

  return {
    mount,
    mountResponsiveSidebar,
    mountOverlay,
    mountSettings,
    seed,
    clickMenu,
    cleanup,
    calls,
    requests,
    externalAppearance: (accent) => {
      hostState = { ...hostState, revision: hostState.revision + 1, appearance: { ...hostState.appearance, accent } }
    },
    rowKeys: (container) => [...container.querySelectorAll('[data-row-key]')].map((el) => el.dataset.rowKey),
    byText: (container, selector, text) => [...container.querySelectorAll(selector)].find((el) => el.textContent.includes(text)),
  }
}

function makeSession(id, title, extra = {}) {
  return {
    id,
    title,
    blank: false,
    origin: 'user',
    updatedAt: Date.now() - 60_000,
    running: false,
    retainedBy: {},
    projectionValues: {},
    ...extra,
  }
}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => nativeSetTimeout(resolve, 0))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
test('renders workspace groups, session rows and the pinned area header', async () => {
  const h = await createHarness()
  try {
    h.seed({
      sessions: [
        makeSession('s1', '修复侧栏动画'),
        makeSession('s2', '数据库课程设计'),
        makeSession('s3', '复盘 PR #15'),
      ],
      workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1', 's2', 's3'] }],
      pinned: ['s2'],
    })
    const container = h.mount()

    assert.ok(container.querySelector('.dshAp_root'), 'root rendered')
    assert.deepEqual(h.rowKeys(container), [
      'pinned-space:header',
      'session:space:s2',
      'projects:header',
      'ws:ws-1',
      'session:ws:ws-1:s1',
      'session:ws:ws-1:s3',
    ])
    assert.ok(h.byText(container, '.dshAp_wsSourceTag', 'rma-trace'), 'pinned row carries a source badge')
    assert.equal(container.querySelectorAll('.dshAp_row').length, 3)
  } finally {
    h.cleanup()
  }
})

test('changing the session count does not violate hook order', async () => {
  const h = await createHarness()
  try {
    const container = h.mount()
    // The old inline row helper added one useRef/useMemo pair per row to the
    // parent's hook list, so this loop is the regression that used to throw.
    for (let count = 1; count <= 6; count += 1) {
      const sessions = Array.from({ length: count }, (_v, i) => makeSession(`s${i}`, `会话${i}`))
      act(() => {
        h.seed({
          sessions,
          workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: sessions.map((s) => s.id) }],
        })
      })
      // The default watermark shows five rows; the rest sit behind "n more".
      assert.equal(
        container.querySelectorAll('.dshAp_row').length,
        Math.min(count, 5),
        `rendered ${Math.min(count, 5)} of ${count} rows`,
      )
      if (count > 5) {
        assert.ok(container.querySelector('.dshAp_overflowBtn'), 'overflow row appears past the watermark')
      }
    }
  } finally {
    h.cleanup()
  }
})

test('collapsing a workspace hides only its sessions and keeps the header', async () => {
  const h = await createHarness()
  try {
    h.seed({
      sessions: [makeSession('s1', '会话一'), makeSession('s2', '会话二')],
      workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1', 's2'] }],
    })
    const container = h.mount()
    act(() => fire(container.querySelector('.dshAp_wsRow'), 'click'))

    const keys = h.rowKeys(container)
    assert.ok(keys.includes('ws:ws-1'))
    assert.ok(!keys.includes('session:ws:ws-1:s1'))
    assert.equal(container.querySelectorAll('.dshAp_row').length, 0)
  } finally {
    h.cleanup()
  }
})

test('「单列表」 grouping renders one flat list with workspace badges', async () => {
  const h = await createHarness()
  try {
    h.seed({
      sessions: [makeSession('s1', '会话一'), makeSession('s2', '会话二')],
      workspaces: [
        { workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1'] },
        { workspaceId: 'ws-2', title: 'dsh-session-sidebar', path: '/tmp/pins', sessionIds: ['s2'] },
      ],
    })
    const container = h.mount()
    h.clickMenu(container, DICT['groupBy.flat'])

    const keys = h.rowKeys(container)
    assert.ok(keys.includes('flat:header'), 'flat header rendered')
    assert.ok(keys.includes('session:flat:s1'))
    assert.ok(keys.includes('session:flat:s2'))
    assert.ok(!container.querySelector('.dshAp_wsRow'), 'no workspace header in flat mode')
    assert.equal(container.querySelectorAll('.dshAp_wsSourceTag').length, 2, 'every flat row shows its workspace badge')
  } finally {
    h.cleanup()
  }
})

test('flat list pages large histories and keeps the selected session visible', async () => {
  const h = await createHarness()
  try {
    const sessions = Array.from({ length: 83 }, (_, i) => makeSession(`flat${i}`, `Session ${i}`, {
      updatedAt: 2_000_000_000_000 - i,
      retainedBy: i === 82 ? { mainView: 1 } : {},
    }))
    h.seed({ sessions, workspaces: [] })
    const root = h.mount()
    h.clickMenu(root, DICT['groupBy.flat'])
    const rows = () => root.querySelectorAll('[data-row-key^="session:flat:"]')
    assert.equal(rows().length, 41, 'first page plus selected session')
    assert.ok(root.querySelector('[data-row-key="session:flat:flat82"]'))
    const keyboardRow = root.querySelector('[data-row-key="session:flat:flat0"]')
    const enter = new window.Event('keydown', { bubbles: true, cancelable: true })
    Object.defineProperty(enter, 'key', { value: 'Enter' })
    act(() => keyboardRow.dispatchEvent(enter))
    assert.deepEqual(h.calls.open, ['flat0'])
    act(() => fire(root.querySelector('[data-row-key="overflow:flat"]'), 'click'))
    assert.equal(rows().length, 81)
    act(() => fire(root.querySelector(`[aria-label="${DICT['activity.open']}"]`), 'click'))
    act(() => fire(root.querySelector(`[aria-label="${DICT['activity.close']}"]`), 'click'))
    assert.equal(rows().length, 81, 'expanded page survives switching views')
    act(() => fire(root.querySelector('[data-row-key="overflow:flat"]'), 'click'))
    assert.equal(rows().length, 83)
    act(() => fire(root.querySelector('[data-row-key="overflow:flat"]'), 'click'))
    assert.equal(rows().length, 41, 'collapse keeps the current session')
  } finally { h.cleanup() }
})

test('flat list dragging preserves hidden rows in the full manual order', async () => {
  const h = await createHarness()
  try {
    const sessions = Array.from({ length: 83 }, (_, i) => makeSession(`drag${i}`, `Session ${i}`, {
      updatedAt: 2_000_000_000_000 - i,
    }))
    h.seed({ sessions, workspaces: [] })
    const root = h.mount()
    h.clickMenu(root, DICT['groupBy.flat'])
    const source = root.querySelector('[data-row-key="session:flat:drag0"]')
    const start = new window.Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(start, 'dataTransfer', { value: { setData() {} } })
    act(() => source.dispatchEvent(start))
    const target = root.querySelector('[data-row-key="session:flat:drag1"]')
    const drop = new window.Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'clientY', { value: 1 })
    act(() => target.dispatchEvent(drop))
    const firstIds = () => [...root.querySelectorAll('[data-row-key^="session:flat:"]')].map((el) => el.dataset.rowKey)
    assert.deepEqual(firstIds().slice(0, 2), ['session:flat:drag1', 'session:flat:drag0'])
    act(() => fire(root.querySelector('[data-row-key="overflow:flat"]'), 'click'))
    act(() => fire(root.querySelector('[data-row-key="overflow:flat"]'), 'click'))
    assert.equal(firstIds().length, 83)
    assert.equal(firstIds().at(-1), 'session:flat:drag82', 'unmounted tail was retained in order')
  } finally { h.cleanup() }
})

test('flat search can open an unmounted tail session with the keyboard', async () => {
  const h = await createHarness()
  try {
    const sessions = Array.from({ length: 83 }, (_, i) => makeSession(`find${i}`, `Session ${i}`, {
      updatedAt: 2_000_000_000_000 - i,
    }))
    h.seed({ sessions, workspaces: [] })
    const root = h.mount()
    h.clickMenu(root, DICT['groupBy.flat'])
    assert.equal(root.querySelector('[data-row-key="session:flat:find82"]'), null)
    act(() => fire(root.querySelector(`[aria-label="${DICT['search.label']}"]`), 'click'))
    const input = root.querySelector('.dshAp_searchInput')
    // linkedom does not implement the browser input event machinery React
    // detects at module initialization; exercise the real controlled handler.
    const propsKey = Object.keys(input).find((key) => key.startsWith('__reactProps$'))
    assert.ok(propsKey)
    act(() => input[propsKey].onChange({ target: { value: 'Session 82' } }))
    const match = root.querySelector('[data-row-key="search:find82"]')
    assert.ok(match, 'search includes sessions outside the mounted page')
    const enter = new window.Event('keydown', { bubbles: true, cancelable: true })
    Object.defineProperty(enter, 'key', { value: 'Enter' })
    act(() => match.dispatchEvent(enter))
    assert.deepEqual(h.calls.open, ['find82'])
  } finally { h.cleanup() }
})

test('quick pin makes one Host write and follows the native membership snapshot', async () => {
  const h = await createHarness()
  try {
    h.seed({
      sessions: [makeSession('s1', '会话一')],
      workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1'] }],
    })
    const container = h.mount()

    const pinBtn = container.querySelector(`[aria-label="${DICT['action.pinSpace']}"]`)
    assert.ok(pinBtn, 'quick pin button rendered')
    await act(async () => {
      fire(pinBtn, 'click')
      await flush()
    })

    assert.deepEqual(h.calls.pin, ['s1'], 'Host alone updates the native pin')
    const posts = h.requests.filter((r) => r.init?.method === 'POST')
    assert.equal(posts.length, 1)
    assert.equal(JSON.parse(posts[0].init.body).action, 'pin_space')
    assert.ok(container.querySelector('[data-row-key="session:space:s1"]'))
  } finally {
    h.cleanup()
  }
})

test('the settings row paints the sidebar accent and can fall back to the brand token', async () => {
  const h = await createHarness()
  try {
    document.documentElement.removeAttribute('style')
    const container = h.mountSettings()

    assert.ok(
      h.byText(container, '.dshAp_accentTitle', DICT['appearance.accent.title']),
      'accent row renders its localized title',
    )

    const violet = container.querySelector(`[aria-label^="${DICT['appearance.accent.violet']}"]`)
    assert.ok(violet, 'violet preset rendered')
    await act(async () => {
      fire(violet, 'click')
      await flush()
    })

    const write = h.requests
      .filter((r) => r.init?.method === 'POST')
      .map((r) => JSON.parse(r.init.body))
      .find((body) => body.action === 'set_appearance')
    assert.ok(write, 'accent change reaches the host API')
    assert.equal(write.appearance.accent, '#7C3AED')
    assert.equal(
      document.documentElement.style.getPropertyValue('--dshAp-accent'),
      '#7C3AED',
      'plugin accent variable published on the document root',
    )
    assert.equal(
      document.documentElement.style.getPropertyValue('--dshAp-accent-contrast'),
      '#FFFFFF',
      'solid accent fills get a readable foreground',
    )
    assert.equal(container.querySelector('.dshAp_accentHex').value, '#7C3AED', 'hex field mirrors the saved color')

    const follow = container.querySelector(`[aria-label^="${DICT['appearance.accent.follow']}"]`)
    await act(async () => {
      fire(follow, 'click')
      await flush()
    })
    assert.equal(
      document.documentElement.style.getPropertyValue('--dshAp-accent'),
      '',
      'following the brand token removes the override',
    )

    // The same row links to the full panel, so the feature is reachable from
    // where the accent control already lives.
    const more = container.querySelector('.dshAp_linkBtn')
    assert.ok(more, 'link to the full appearance panel rendered')
    act(() => fire(more, 'click'))
    const dialogHost = h.mountOverlay()
    assert.ok(dialogHost.querySelector('.dshAp_appearanceCard'), 'full appearance panel opens from the settings row')
  } finally {
    h.cleanup()
  }
})

test('the collapsed rail keeps the settings menu (and the appearance entry) reachable', async () => {
  const h = await createHarness()
  try {
    const container = h.mount({ wide: false })
    assert.ok(container.querySelector('.dshAp_rail'), 'rail rendered')

    const anchor = container.querySelector(`[aria-label="${DICT['viewOptions.label']}"]`)
    assert.ok(anchor, 'rail settings button rendered')
    act(() => fire(anchor, 'click'))

    const overlayHost = h.mountOverlay()
    const item = [...overlayHost.querySelectorAll('[role="menuitem"]')]
      .find((el) => el.textContent.includes(DICT['menu.appearance']))
    assert.ok(item, 'appearance entry present in the rail menu')
  } finally {
    h.cleanup()
  }
})

test('activity is a standalone bell toggle with its attention indicator', async () => {
  const h = await createHarness()
  try {
    h.seed({ sessions: [makeSession('running', 'Running', { running: true })], workspaces: [] })
    const root = h.mount()
    const toolbar = root.querySelector('.dshAp_toolbar')
    const bell = toolbar.querySelector(`[aria-label="${DICT['activity.open']}"]`)
    assert.ok(bell)
    assert.equal(toolbar.querySelector('.dshAp_toolbarViews'), null, 'no parallel session/activity navigation')
    assert.equal(bell.textContent, '', 'bell has no adjacent activity label')
    assert.ok(bell.querySelector('svg'))
    assert.ok(bell.querySelector('.dshAp_bellBadge'), 'running session produces an attention dot')
    assert.equal(bell.getAttribute('aria-pressed'), 'false')
    act(() => fire(bell, 'click'))
    assert.equal(bell.getAttribute('aria-label'), DICT['activity.close'])
    assert.equal(bell.getAttribute('aria-pressed'), 'true')
    assert.ok(root.querySelector('.dshAp_activityFilters'), 'bell opens activity view')
    assert.ok(toolbar.querySelector(`[aria-label="${DICT['activity.menu.show']}"]`), 'activity options stay reachable')
    act(() => fire(bell, 'click'))
    assert.equal(bell.getAttribute('aria-pressed'), 'false')
    assert.equal(root.querySelector('.dshAp_activityFilters'), null, 'bell returns to sessions')
  } finally { h.cleanup() }
})

test('toolbar uses host primitives when available', async () => {
  const h = await createHarness({ primitives: {
    Button: ({ variant, size, children, ...props }) => React.createElement('button', { ...props, 'data-native-button': `${variant}:${size}` }, children),
    Tooltip: ({ label, children }) => React.createElement(React.Fragment, null, React.cloneElement(children, { 'data-native-tooltip': label })),
    IconSearchOutlineRegular: ({ size }) => React.createElement('svg', { 'data-native-search': size }),
  } })
  try {
    const root = h.mount()
    const bell = root.querySelector(`[aria-label="${DICT['activity.open']}"]`)
    assert.equal(bell.getAttribute('data-native-button'), 'ghost:sm')
    assert.equal(bell.getAttribute('data-native-tooltip'), DICT['activity.open'])
    assert.ok(root.querySelector(`[aria-label="${DICT['search.label']}"] [data-native-search]`))
    act(() => fire(bell, 'click'))
    assert.equal(bell.getAttribute('aria-pressed'), 'true')
    assert.ok(root.querySelector(`[aria-label="${DICT['activity.menu.show']}"]`))
  } finally { h.cleanup() }
})

test('the collapsed bell remains a toggle without a text label', async () => {
  const h = await createHarness()
  try {
    const root = h.mount({ wide: false })
    const bell = root.querySelector(`[aria-label="${DICT['activity.open']}"]`)
    assert.ok(bell?.querySelector('svg'))
    assert.equal(bell.textContent, '')
    act(() => fire(bell, 'click'))
    assert.equal(bell.getAttribute('aria-label'), DICT['activity.close'])
    assert.equal(bell.getAttribute('aria-pressed'), 'true')
    act(() => fire(bell, 'click'))
    assert.equal(bell.getAttribute('aria-pressed'), 'false')
  } finally { h.cleanup() }
})

test('the rail bell opens activity when expansion remounts the sidebar component', async () => {
  const h = await createHarness()
  try {
    const root = h.mountResponsiveSidebar()
    const bell = root.querySelector(`.dshAp_rail [aria-label="${DICT['activity.open']}"]`)
    assert.ok(bell, 'host starts in collapsed rail mode')
    await act(async () => { fire(bell, 'click'); await flush() })
    assert.ok(root.querySelector('.dshAp_rootWide'), 'host expanded and remounted the wide component')
    assert.ok(root.querySelector('.dshAp_activityFilters'), 'activity survives the remount')
    assert.equal(root.querySelector('.dshAp_headerTitle').textContent, DICT['nav.activity'])
    assert.equal(root.querySelector(`[aria-label="${DICT['activity.close']}"]`)?.getAttribute('aria-pressed'), 'true')
  } finally { h.cleanup() }
})

test('the appearance panel drives palettes, state colors and detail switches', async () => {
  const h = await createHarness()
  try {
    const container = h.mount()
    const overlayHost = h.clickMenu(container, DICT['menu.appearance'])

    const dialog = overlayHost.querySelector('[role="dialog"]')
    assert.ok(dialog, 'appearance dialog opened from the plugin settings menu')
    assert.ok(
      h.byText(dialog, '.dshAp_appearanceSectionTitle', DICT['appearance.section.states']),
      'state color section rendered',
    )

    const lastAppearanceWrite = () => h.requests
      .filter((r) => r.init?.method === 'POST')
      .map((r) => JSON.parse(r.init.body))
      .filter((body) => body.action === 'set_appearance')
      .pop()

    // Palette tabs swap the swatch set.
    const mutedTab = [...dialog.querySelectorAll('.dshAp_paletteTab')]
      .find((el) => el.textContent.includes(DICT['appearance.palette.muted']))
    assert.ok(mutedTab, 'muted palette tab rendered')
    act(() => fire(mutedTab, 'click'))
    const mutedSwatch = overlayHost.querySelector('[aria-label="颜色 #7C8BA1"]')
    assert.ok(mutedSwatch, 'muted palette swatches rendered')

    await act(async () => {
      fire(mutedSwatch, 'click')
      await flush()
    })
    assert.equal(lastAppearanceWrite().appearance.accent, '#7C8BA1')
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#7C8BA1')

    // Row density is one root attribute the CSS keys off.
    const compact = [...overlayHost.querySelectorAll('.dshAp_segment')]
      .find((el) => el.textContent === DICT['appearance.density.compact'])
    assert.ok(compact, 'density segment rendered')
    await act(async () => {
      fire(compact, 'click')
      await flush()
    })
    assert.equal(lastAppearanceWrite().appearance.density, 'compact')
    assert.equal(document.documentElement.dataset.dshapDensity, 'compact')

    // The tint switch and a state color round-trip through the same action.
    const tintSwitch = overlayHost.querySelector('[role="switch"]')
    await act(async () => {
      fire(tintSwitch, 'click')
      await flush()
    })
    assert.equal(lastAppearanceWrite().appearance.tintPriority, false)
    assert.equal(document.documentElement.dataset.dshapTint, 'off')

    const unreadRow = [...overlayHost.querySelectorAll('.dshAp_stateRow')]
      .find((row) => row.textContent.includes(DICT['appearance.state.unread']))
    const autoChip = unreadRow.querySelector('.dshAp_chip')
    await act(async () => {
      fire(autoChip, 'click')
      await flush()
    })
    assert.equal(lastAppearanceWrite().appearance.unread, '')
  } finally {
    h.cleanup()
  }
})

test('the Priority section carries the accent hook and renders its cards', async () => {
  const h = await createHarness()
  try {
    h.seed({
      sessions: [makeSession('s1', '正在运行的会话', { running: true })],
      workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1'] }],
    })
    const container = h.mount()

    const bell = container.querySelector(`[aria-label="${DICT['activity.open']}"]`)
    assert.ok(bell, 'activity bell rendered')
    await act(async () => {
      fire(bell, 'click')
      await flush()
    })

    const header = container.querySelector('[data-row-key="act:priority:header"]')
    assert.ok(header, 'priority header rendered')
    assert.ok(
      header.className.includes('dshAp_actGroupTitleAccent'),
      'priority header opts into the accent color',
    )
    assert.ok(container.querySelector('.dshAp_priorityCard'), 'priority card rendered')
  } finally {
    h.cleanup()
  }
})

test('archived sessions cannot be opened and surface a toast', async () => {
  const h = await createHarness()
  try {
    h.seed({
      sessions: [makeSession('s1', '归档会话')],
      workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1'] }],
      archived: ['s1'],
    })
    const container = h.mount()
    // Archived rows are hidden by the default filter; switch to "archived only".
    const overlayHost = h.clickMenu(container, DICT['filter.onlyArchived'])

    const row = container.querySelector('.dshAp_row')
    assert.ok(row, 'archived row visible under the archived filter')
    act(() => fire(row, 'click'))

    assert.deepEqual(h.calls.open, [], 'archived session not opened')
    assert.ok(h.byText(overlayHost, '.dshAp_toast', '取消归档'), 'toast explains why')
  } finally {
    h.cleanup()
  }
})

test('the activity view lists running and unread chats', async () => {
  const h = await createHarness()
  try {
    h.seed({
      sessions: [
        makeSession('s1', '运行中的任务', { running: true }),
        makeSession('s2', '完成的对话', {
          projectionValues: { dshSessionSidebar: { lastTurnEndAt: Date.now(), lastAssistantSnippet: '已完成修改。' } },
        }),
        makeSession('s3', '空闲的旧对话'),
      ],
      workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1', 's2', 's3'] }],
    })
    const container = h.mount()

    const bell = container.querySelector(`[aria-label="${DICT['activity.open']}"]`)
    assert.ok(bell, 'bell button rendered')
    act(() => fire(bell, 'click'))

    assert.ok(container.querySelector('.dshAp_activityFilters'), 'activity filters shown')
    assert.ok(container.querySelectorAll('.dshAp_priorityCard').length >= 1, 'priority cards rendered')
    assert.ok(h.byText(container, '.dshAp_actSection', DICT['date.today']), 'date-grouped feed rendered')
  } finally {
    h.cleanup()
  }
})

test('activity pages recent rows and filters running sessions', async () => {
  const h = await createHarness()
  try {
    const sessions = Array.from({ length: 45 }, (_, i) => makeSession(`s${i}`, `History ${i}`, { running: i === 0 }))
    h.seed({ sessions, workspaces: [] })
    const root = h.mount()
    act(() => fire(root.querySelector(`[aria-label="${DICT['activity.open']}"]`), 'click'))
    assert.equal(root.querySelectorAll('[data-row-key^="act:item:"]').length, 40)
    act(() => fire(root.querySelector('.dshAp_overflowBtn'), 'click'))
    assert.equal(root.querySelectorAll('[data-row-key^="act:item:"]').length, 44)
    act(() => fire(root.querySelector('[data-activity-filter="running"]'), 'click'))
    assert.equal(root.querySelectorAll('.dshAp_priorityCard').length, 1)
    assert.equal(root.querySelectorAll('[data-row-key^="act:item:"]').length, 0)
  } finally {
    h.cleanup()
  }
})

test('opening a menu does not re-sort unchanged activity data', async () => {
  const h = await createHarness()
  const originalSort = Array.prototype.sort
  let activitySorts = 0
  try {
    const sessions = Array.from({ length: 100 }, (_, i) => makeSession(`sort${i}`, `Activity ${i}`, {
      running: true,
      updatedAt: Date.now() - i * 1000,
      projectionValues: { dshSessionSidebar: { lastTurnEndAt: 0 } },
    }))
    h.seed({ sessions, workspaces: [] })
    const root = h.mount()
    await act(async () => { fire(root.querySelector(`[aria-label="${DICT['activity.open']}"]`), 'click'); await flush() })
    Array.prototype.sort = function (compare) {
      if (this.length > 1 && this[0]?.lastTurnEndAt !== undefined && this[0]?.id !== undefined) activitySorts += 1
      return originalSort.call(this, compare)
    }
    const anchor = root.querySelector('.dshAp_actHoverMenuBtn')
    assert.ok(anchor)
    act(() => fire(anchor, 'click'))
    assert.equal(activitySorts, 0, 'a menu-only repaint reuses the activity ordering')
  } finally {
    Array.prototype.sort = originalSort
    h.cleanup()
  }
})

test('activity hydrates cold projections beyond the first 24 without parallel requests', async () => {
  const calls = []
  let active = 0
  let maxActive = 0
  const h = await createHarness({ refreshProjections: async (id, publish) => {
    calls.push(id)
    active += 1
    maxActive = Math.max(maxActive, active)
    await Promise.resolve()
    publish(id === 's49' ? { lastTurnEndAt: Date.now(), lastAssistantSnippet: 'Loaded last reply' } : {})
    active -= 1
  } })
  try {
    h.seed({ sessions: Array.from({ length: 50 }, (_, i) => makeSession(`s${i}`, `History ${i}`)), workspaces: [] })
    const root = h.mount()
    await act(async () => { fire(root.querySelector(`[aria-label="${DICT['activity.open']}"]`), 'click'); await flush() })
    assert.equal(calls.length, 50)
    assert.equal(maxActive, 1)
    assert.ok(h.byText(root, '.dshAp_priorityCard', 'Loaded last reply'), 'the last cold session can become unread with its snippet')
  } finally { h.cleanup() }
})

test('closing activity cancels queued projection work and failures retry on reopening', async () => {
  const calls = []
  let release
  const held = new Promise((resolve) => { release = resolve })
  const h = await createHarness({ refreshProjections: async (id) => {
    calls.push(id)
    if (calls.length === 1) { await held; return { ok: false } }
    return { ok: true }
  } })
  try {
    h.seed({ sessions: [makeSession('s1', 'One'), makeSession('s2', 'Two')], workspaces: [] })
    const root = h.mount()
    const toggle = root.querySelector(`[aria-label="${DICT['activity.open']}"]`)
    await act(async () => { fire(toggle, 'click'); await flush() })
    assert.deepEqual(calls, ['s1'])
    act(() => fire(root.querySelector(`[aria-label="${DICT['activity.close']}"]`), 'click'))
    await act(async () => { release(); await flush() })
    assert.deepEqual(calls, ['s1'], 'no further requests after closing')
    await act(async () => { fire(toggle, 'click'); await flush() })
    assert.deepEqual(calls, ['s1', 's1', 's2'], 'failed request retried and remaining work completed')
  } finally { h.cleanup() }
})

test('visible clients poll external host changes while preserving pending optimistic writes', async () => {
  let tick
  let cleared = false
  const originalSetInterval = window.setInterval
  const originalClearInterval = window.clearInterval
  const fakeTimer = {}
  window.setInterval = (fn, ms) => {
    if (ms === 10000) { tick = fn; return fakeTimer }
    return originalSetInterval(fn, ms)
  }
  window.clearInterval = (id) => {
    if (id === fakeTimer) { cleared = true; return }
    originalClearInterval(id)
  }
  let release
  const held = new Promise((resolve) => { release = resolve })
  let h
  try {
    h = await createHarness({ intercept: async (body) => { if (body.action === 'set_appearance') await held } })
    const root = h.mountSettings()
    await act(flush)
    assert.ok(tick, 'host sync interval registered')
    h.externalAppearance('#123456')
    await act(async () => { tick(); await flush() })
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#123456')
    const violet = root.querySelector(`[aria-label^="${DICT['appearance.accent.violet']}"]`)
    act(() => fire(violet, 'click'))
    h.externalAppearance('#654321')
    await act(async () => { tick(); await flush() })
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#7C3AED', 'pending optimistic write survives an external sync')
    await act(async () => { release(); await flush() })
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#7C3AED')
  } finally {
    release?.()
    h?.cleanup()
    window.setInterval = originalSetInterval
    window.clearInterval = originalClearInterval
  }
  assert.equal(cleared, true, 'sync interval disposed with the plugin')
})

test('hidden tabs do not poll and focus refreshes immediately when visible', async () => {
  let tick
  let started = 0
  let stopped = 0
  const originalSetInterval = window.setInterval
  const originalClearInterval = window.clearInterval
  const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  const fakeTimer = {}
  window.setInterval = (fn, ms) => ms === 10000 ? (started += 1, tick = fn, fakeTimer) : originalSetInterval(fn, ms)
  window.clearInterval = (id) => { if (id === fakeTimer) stopped += 1; else originalClearInterval(id) }
  let h
  try {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    h = await createHarness()
    h.mountSettings()
    await act(flush)
    const before = h.requests.length
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    act(() => document.dispatchEvent(new window.Event('visibilitychange')))
    assert.equal(stopped, 1, 'hidden page stops the timer')
    await act(async () => { tick(); tick(); await flush() })
    assert.equal(h.requests.length, before, 'hidden periodic ticks send no requests')
    h.externalAppearance('#123456')
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')); await flush() })
    assert.equal(h.requests.length, before + 1)
    assert.equal(started, 2, 'visible page restarts exactly one timer')
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#123456')
    await act(async () => { window.dispatchEvent(new window.Event('focus')); await flush() })
    assert.equal(started, 2, 'focus does not create a second timer')
  } finally {
    h?.cleanup()
    if (visibility) Object.defineProperty(document, 'visibilityState', visibility)
    else delete document.visibilityState
    window.setInterval = originalSetInterval
    window.clearInterval = originalClearInterval
  }
})

test('a stalled host read times out and the next focus can synchronize', async () => {
  const originalSetTimeout = window.setTimeout
  const originalClearTimeout = window.clearTimeout
  const fakeTimer = {}
  let expire
  let release
  const held = new Promise((resolve) => { release = resolve })
  let reads = 0
  window.setTimeout = (fn, ms, ...args) => ms === 8000 ? (expire = fn, fakeTimer) : originalSetTimeout(fn, ms, ...args)
  window.clearTimeout = (id) => { if (id !== fakeTimer) originalClearTimeout(id) }
  let h
  try {
    h = await createHarness({ interceptGet: async () => { reads += 1; if (reads === 1) await held } })
    h.mountSettings()
    assert.equal(reads, 1)
    h.externalAppearance('#123456')
    await act(async () => { expire(); await flush() })
    assert.equal(h.requests[0].init.signal.aborted, true)
    await act(async () => { window.dispatchEvent(new window.Event('focus')); await flush() })
    assert.equal(reads, 2)
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#123456')
    await act(async () => { release(); await flush() })
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#123456', 'late response cannot replace recovered state')
  } finally {
    release?.()
    h?.cleanup()
    window.setTimeout = originalSetTimeout
    window.clearTimeout = originalClearTimeout
  }
})

test('an older host read cannot overwrite a newer successful write', async () => {
  let blockRead = false
  let release
  const held = new Promise((resolve) => { release = resolve })
  const h = await createHarness({ interceptGet: async () => { if (blockRead) await held } })
  try {
    const root = h.mountSettings()
    await act(flush)
    h.externalAppearance('#123456')
    blockRead = true
    act(() => document.dispatchEvent(new window.Event('visibilitychange')))
    const violet = root.querySelector(`[aria-label^="${DICT['appearance.accent.violet']}"]`)
    await act(async () => { fire(violet, 'click'); await flush() })
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#7C3AED')
    await act(async () => { release(); await flush() })
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'), '#7C3AED', 'older response ignored by revision')
  } finally { release(); h.cleanup() }
})

test('a failed optimistic setting rolls back only its own change', async () => {
  let release
  const held = new Promise((resolve) => { release = resolve })
  const h = await createHarness({
    intercept: async (body) => {
      if (body.appearance?.accent === '#7C3AED') { await held; return 'fixture failure' }
    },
  })
  try {
    const root = h.mountSettings()
    const first = root.querySelector(`[aria-label^="${DICT['appearance.accent.violet']}"]`)
    const second = root.querySelector(`[aria-label^="${DICT['appearance.accent.blue']}"]`)
    assert.ok(first && second)
    act(() => { fire(first, 'click'); fire(second, 'click') })
    await act(async () => { release(); await flush() })
    assert.equal(h.requests.filter((r) => r.init.method === 'POST').length, 2)
    assert.equal(document.documentElement.style.getPropertyValue('--dshAp-accent'),
      JSON.parse(h.requests.filter((r) => r.init.method === 'POST').at(-1).init.body).appearance.accent)
  } finally {
    h.cleanup()
  }
})

test('only active schedules targeting existing sessions add a row marker', async () => {
  const h = await createHarness({
    schedule: { async catalog() {
      return { ok: true, value: [
        { status: 'active', target: { kind: 'session', sessionId: 's1' } },
        { status: 'paused', target: { kind: 'session', sessionId: 's2' } },
        { status: 'active', target: { kind: 'new_once', sessionId: 's2' } },
      ] }
    } },
  })
  try {
    h.seed({
      sessions: [makeSession('s1', 'Scheduled'), makeSession('s2', 'Paused')],
      workspaces: [{ workspaceId: 'ws-1', title: 'Project', path: '/tmp/project', sessionIds: ['s1', 's2'] }],
    })
    const root = h.mount()
    await act(flush)
    assert.ok(root.querySelector(`[data-row-key$=":s1"] [title="${DICT['status.scheduled']}"]`))
    assert.equal(root.querySelector(`[data-row-key$=":s2"] [title="${DICT['status.scheduled']}"]`), null)
  } finally {
    h.cleanup()
  }
})

test('pin changes animate rows instead of snapping (FLIP stays enabled)', async () => {
  const h = await createHarness()
  const originalRect = window.Element.prototype.getBoundingClientRect
  const originalAnimate = window.Element.prototype.animate
  let animations = 0
  try {
    h.seed({
      sessions: [makeSession('s1', '会话一'), makeSession('s2', '会话二')],
      workspaces: [{ workspaceId: 'ws-1', title: 'rma-trace', path: '/tmp/rma', sessionIds: ['s1', 's2'] }],
    })
    const container = h.mount()

    // linkedom reports empty rects and has no Web Animations API; supply just
    // enough for the FLIP pass to consider rows visible and observable.
    window.Element.prototype.getBoundingClientRect = () => ({
      top: 0, bottom: 32, left: 0, right: 200, width: 200, height: 32, x: 0, y: 0,
    })
    window.Element.prototype.animate = function animate() {
      animations += 1
      return { cancel() {}, onfinish: null }
    }

    // Motion only starts after the first pointer/key input inside the list.
    act(() => fire(container.querySelector('.dshAp_treeContainer'), 'pointerdown'))

    const pinBtns = container.querySelectorAll(`[aria-label="${DICT['action.pinSpace']}"]`)
    assert.equal(pinBtns.length, 2, 'both rows offer the quick pin')
    await act(async () => {
      fire(pinBtns[1], 'click')
      await flush()
      await flush()
    })

    assert.ok(animations > 0, 'FLIP animations ran for the entering/leaving rows')
    assert.ok(h.rowKeys(container).includes('session:space:s2'), 'row moved into the pinned area')
  } finally {
    window.Element.prototype.getBoundingClientRect = originalRect
    if (originalAnimate === undefined) delete window.Element.prototype.animate
    else window.Element.prototype.animate = originalAnimate
    h.cleanup()
  }
})
