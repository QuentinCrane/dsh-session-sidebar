import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'

import {
  extractMessageSnippet,
  initProjectionState,
  foldSessionActivity,
  SessionSidebarGlobalStateSchema,
  createInitialGlobalState,
  resolveEffectivePinScope,
  computeSessionUnread,
  reducePinSession,
  reduceUnpinSession,
  reduceMarkRead,
  reduceMarkUnread,
  reduceMarkAllRead,
  reduceSetAppearance,
  normalizeAccentColor,
  createDefaultAppearance,
  DOMAIN_NAME,
} from '../src/state.js'
import { apply, name as pluginName } from '../index.js'

test('extractMessageSnippet strips markdown and clamps length', () => {
  const snippet = extractMessageSnippet([
    {
      type: 'text',
      text: '## 评估结果\n满足。按你列出的**四项要求**，查看 [报告](https://example.com) 如下：\n```sql\nSELECT * FROM users;\n```',
    },
  ], 60)
  assert.ok(!snippet.includes('##'))
  assert.ok(!snippet.includes('**'))
  assert.ok(snippet.includes('满足。按你列出的四项要求'))
  assert.ok(snippet.length <= 61)
})

test('foldSessionActivity preserves reference on unrelated events and folds assistant/turn events', () => {
  const s0 = initProjectionState()
  const s1 = foldSessionActivity(s0, { type: 'tool/call', time: 1000, data: {} })
  assert.equal(s1, s0)

  const s2 = foldSessionActivity(s1, {
    type: 'assistant/message',
    time: 2000,
    data: { message: { content: [{ type: 'text', text: '已完成修改并验证通过。' }] } },
  })
  assert.equal(s2.lastAssistantSnippet, '已完成修改并验证通过。')
  assert.equal(s2.lastAssistantAt, 2000)

  const s3 = foldSessionActivity(s2, {
    type: 'turn/end',
    time: 2500,
    data: { reason: { kind: 'completed' } },
  })
  assert.equal(s3.lastTurnEndAt, 2500)
  assert.equal(s3.lastTurnReason, 'completed')
  assert.equal(s3.turnCount, 1)
})

test('SessionSidebarGlobalStateSchema rejects null sentinel for storageDomain compatibility', () => {
  assert.equal(SessionSidebarGlobalStateSchema.safeParse(null).success, false)
  const valid = SessionSidebarGlobalStateSchema.safeParse(createInitialGlobalState(1000))
  assert.equal(valid.success, true)
})

test('dual pin scopes and unread state transitions', () => {
  let state = createInitialGlobalState(1000)
  state = reducePinSession(state, 'sess-1', 'space')
  state = reducePinSession(state, 'sess-2', 'workspace')

  assert.equal(resolveEffectivePinScope('sess-1', true, state), 'space')
  assert.equal(resolveEffectivePinScope('sess-2', true, state), 'workspace')
  assert.equal(resolveEffectivePinScope('sess-1', false, state), null)

  // Session finishing after baselineAt is unread until marked read
  assert.equal(
    computeSessionUnread({ sessionId: 'sess-1', running: false, lastTurnEndAt: 2000, updatedAt: 2000 }, state),
    true,
  )
  state = reduceMarkRead(state, 'sess-1', 2500)
  assert.equal(
    computeSessionUnread({ sessionId: 'sess-1', running: false, lastTurnEndAt: 2000, updatedAt: 2000 }, state),
    false,
  )

  // Explicit markUnread overrides readAt until marked read again
  state = reduceMarkUnread(state, 'sess-1')
  assert.equal(
    computeSessionUnread({ sessionId: 'sess-1', running: false, lastTurnEndAt: 2000, updatedAt: 2000 }, state),
    true,
  )
  state = reduceMarkAllRead(state, ['sess-1'], 3000)
  assert.equal(
    computeSessionUnread({ sessionId: 'sess-1', running: false, lastTurnEndAt: 2000, updatedAt: 2000 }, state),
    false,
  )

  state = reduceUnpinSession(state, 'sess-1')
  assert.equal(state.pinScopes['sess-1'], undefined)
})

test('Host apply registers projection and tool and executes pin/read actions', async () => {
  let registeredProjection = null
  let registeredTool = null
  const pinned = new Set()
  let stored = createInitialGlobalState()

  const mockWorkspaceRegistry = {
    list: () => [{ id: 'ws-1', title: 'mysql大作业', path: '/tmp/mysql', sessionIds: ['s-1', 's-2'] }],
    get pinnedSessionIds() { return [...pinned] },
    get archivedSessionIds() { return [] },
    async pinSession(id) { pinned.add(id) },
    async unpinSession(id) { pinned.delete(id) },
  }

  const mockSessionController = {
    async list() {
      return {
        items: [
          {
            sessionId: 's-1',
            running: true,
            blank: false,
            updatedAt: 5000,
            projections: { values: { title: '附录 B 核心代码与测试记录索引', dshSessionSidebar: { lastTurnEndAt: 0, lastAssistantSnippet: '' } } },
          },
          {
            sessionId: 's-2',
            running: false,
            blank: false,
            updatedAt: 4000,
            projections: { values: { title: '规划数据库课程设计报告', dshSessionSidebar: { lastTurnEndAt: 9999999999999, lastAssistantSnippet: '已完成规划。' } } },
          },
        ],
      }
    },
  }

  const mockCtx = {
    sessionProjections: {
      register(def) {
        registeredProjection = def
        return () => {}
      },
    },
    tools: {
      register(def) {
        registeredTool = def
        return () => {}
      },
    },
    effect(fn) {
      const cleanup = fn()
      return typeof cleanup === 'function' ? cleanup : () => {}
    },
    inject(deps, cb) {
      if (deps.includes('tools')) cb(mockCtx)
      if (deps.includes('storageDomain')) cb({ effect: mockCtx.effect, storageDomain: {
        async open() { return { close: async () => {}, global: {
          get: () => stored,
          set: async (value) => { stored = value },
        } } },
      } })
      return () => {}
    },
    get(name) {
      if (name === 'workspaceRegistry') return mockWorkspaceRegistry
      if (name === 'sessionController') return mockSessionController
      return undefined
    },
  }

  apply(mockCtx)
  assert.ok(registeredProjection)
  assert.ok(registeredTool)
  // Identity locks: package name and projection key must stay in sync.
  assert.equal(pluginName, 'dsh-session-sidebar')
  assert.equal(registeredProjection.key, 'dshSessionSidebar')

  const pinRes = await registeredTool.execute({ action: 'pin_space', session_id: 's-2' }, {})
  assert.equal(pinRes.ok, true)
  assert.equal(pinRes.pinScope, 'space')
  assert.equal(pinned.has('s-2'), true)

  const actRes = await registeredTool.execute({ action: 'list_activity' }, {})
  assert.equal(actRes.ok, true)
  assert.equal(actRes.runningCount, 1)
  assert.equal(actRes.unreadCount, 1)
  assert.equal(actRes.items[0].workspaceTitle, 'mysql大作业')

  const accentRes = await registeredTool.execute({ action: 'set_appearance', accent: '#0e9f9f' }, {})
  assert.equal(accentRes.ok, true)
  assert.equal(accentRes.appearance.accent, '#0E9F9F')

  const refused = await registeredTool.execute({ action: 'set_appearance', accent: 'brand blue' }, {})
  assert.equal(refused.ok, false, 'invalid hex is refused, not silently stored')

  const resetRes = await registeredTool.execute({ action: 'set_appearance', accent: '' }, {})
  assert.equal(resetRes.ok, true)
  assert.equal(resetRes.appearance.accent, '')
})

test('Host persists sidebar state across restarts using a valid storage unit name', async () => {
  let persisted
  const names = []
  const facility = {
    async open(spec) {
      names.push(spec.name)
      // The JSON storage backend rejects hyphens in unit names.
      assert.match(spec.name, /^[a-zA-Z0-9_]+$/)
      let state = persisted === undefined ? spec.global.initial : spec.global.schema.parse(persisted)
      return { close: async () => {}, global: {
        get: () => state,
        set: async (next) => { state = structuredClone(next); persisted = structuredClone(next) },
      } }
    },
  }
  async function start() {
    let tool
    const disposers = []
    const ctx = {
      sessionProjections: { register() {} },
      effect(setup) { const dispose = setup(); if (typeof dispose === 'function') disposers.push(dispose) },
      inject(names, run) {
        if (names.includes('storageDomain')) run({ effect: ctx.effect, storageDomain: facility })
        if (names.includes('tools')) run({ effect: ctx.effect, tools: { register: (entry) => { tool = entry } } })
      },
      get: () => undefined,
    }
    await apply(ctx)
    return { tool, close: () => { for (const dispose of disposers.reverse()) dispose() } }
  }
  const first = await start()
  assert.equal((await first.tool.execute({ action: 'mark_unread', session_id: 's-1' })).ok, true)
  assert.equal((await first.tool.execute({ action: 'set_appearance', accent: '#123456' })).ok, true)
  first.close()
  const second = await start()
  const result = await second.tool.execute({ action: 'status' })
  assert.equal(result.state.forceUnread['s-1'], true)
  assert.equal(result.state.appearance.accent, '#123456')
  assert.deepEqual(names, [DOMAIN_NAME, DOMAIN_NAME])
  second.close()
})

test('writes fail visibly until storage is ready and when opening storage fails', async () => {
  let tool
  let attachStorage
  let failOpen
  let pinCalls = 0
  const disposers = []
  const ctx = {
    sessionProjections: { register() {} },
    effect(setup) { const dispose = setup(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject(names, run) {
      if (names.includes('tools')) run({ effect: ctx.effect, tools: { register: (entry) => { tool = entry } } })
      if (names.includes('storageDomain')) attachStorage = (storageDomain) => run({ effect: ctx.effect, storageDomain })
    },
    get: (key) => key === 'workspaceRegistry' ? {
      pinnedSessionIds: [],
      async pinSession() { pinCalls += 1 },
    } : undefined,
  }
  await apply(ctx)
  const beforeReady = await tool.execute({ action: 'mark_unread', session_id: 's-1' })
  assert.equal(beforeReady.ok, false)
  assert.match(beforeReady.error, /storage is unavailable/)
  assert.equal((await tool.execute({ action: 'pin_space', session_id: 's-1' })).ok, false)
  assert.equal(pinCalls, 0, 'native pins must not change when durable storage is unavailable')
  assert.equal((await tool.execute({ action: 'status' })).ok, true)

  attachStorage({ open: () => new Promise((_resolve, reject) => { failOpen = reject }) })
  const whileOpening = tool.execute({ action: 'mark_unread', session_id: 's-2' })
  failOpen(new Error('disk unavailable'))
  const failed = await whileOpening
  assert.equal(failed.ok, false)
  assert.match(failed.error, /disk unavailable/)

  let state = createInitialGlobalState()
  attachStorage({ open: async () => ({ close: async () => {}, global: {
    get: () => state,
    set: async (next) => { state = next },
  } }) })
  assert.equal((await tool.execute({ action: 'mark_unread', session_id: 's-3' })).ok, true)
  assert.equal(state.forceUnread['s-3'], true)
  for (const dispose of disposers.reverse()) dispose()
  assert.equal((await tool.execute({ action: 'mark_unread', session_id: 's-4' })).ok, false)
})

test('extractMessageSnippet supports string content and fallback', () => {
  const snippet = extractMessageSnippet('直接以字符串形式返回的消息内容')
  assert.equal(snippet, '直接以字符串形式返回的消息内容')
})

test('running session does not report unread even with forceUnread', () => {
  const state = { forceUnread: { 's-1': true } }
  assert.equal(computeSessionUnread({ sessionId: 's-1', running: true }, state), false)
  assert.equal(computeSessionUnread({ sessionId: 's-1', running: false }, state), true)
})

test('partial bulk reads preserve unrelated reminders and global reads cover unknown sessions', () => {
  let state = createInitialGlobalState(100)
  state = reduceMarkUnread(state, 'a')
  state = reduceMarkUnread(state, 'b')
  state = reduceMarkAllRead(state, ['a'], 200)
  assert.equal(computeSessionUnread({ sessionId: 'a', lastTurnEndAt: 180 }, state), false)
  assert.equal(computeSessionUnread({ sessionId: 'b', lastTurnEndAt: 180 }, state), true)
  assert.equal(computeSessionUnread({ sessionId: 'cold', lastTurnEndAt: 180 }, state), true)

  state = reduceMarkAllRead(state, null, 250)
  assert.equal(state.allReadAt, 250)
  assert.deepEqual(state.readAt, {}, 'the shared watermark supersedes redundant per-session entries')
  assert.equal(computeSessionUnread({ sessionId: 'cold', completionUnread: true, updatedAt: 240 }, state), false)
  assert.equal(computeSessionUnread({ sessionId: 'cold', lastTurnEndAt: 251 }, state), true)
})

test('activity previews ignore non-append and interrupted messages without splitting emoji', () => {
  const event = { type: 'assistant/message', time: 200, data: { message: { content: 'Useful text' } } }
  const state = foldSessionActivity(initProjectionState(), event)
  assert.equal(foldSessionActivity(state, { ...event, surfaceOp: 'replace' }), state)
  assert.equal(foldSessionActivity(state, { ...event, data: { ...event.data, interrupted: true } }), state)
  assert.equal(foldSessionActivity(state, { ...event, time: 100 }), state)
  assert.equal(extractMessageSnippet('a🙂b', 2), 'a…')
})

test('the HTTP route gates owner access and validates method, JSON, and request size', async () => {
  let route
  const ctx = {
    sessionProjections: { register() {} },
    effect: (setup) => setup(),
    inject(names, run) {
      if (names.includes('webServer')) run({
        effect: this.effect, webServer: { register: (entry) => { route = entry } },
      })
    },
    get: () => undefined,
  }
  await apply(ctx)
  assert.equal(route.auth, 'required')
  const owner = { principal: { kind: 'owner' } }
  async function request(method, body, peer = owner, type = 'application/json; charset=utf-8') {
    const req = Readable.from(body ? [Buffer.from(body)] : [])
    Object.assign(req, { method, headers: { 'content-type': type } })
    let status
    let headers
    let data
    await route.handler(req, {
      writeHead: (code, fields) => { status = code; headers = fields },
      end: (value) => { data = JSON.parse(value) },
    }, peer)
    return { status, headers, data }
  }
  assert.equal((await request('GET', '', null)).status, 401)
  assert.equal((await request('GET', '', { principal: { kind: 'guest' } })).status, 403)
  assert.equal((await request('GET')).status, 200)
  const method = await request('DELETE')
  assert.equal(method.status, 405)
  assert.equal(method.headers.Allow, 'GET, POST')
  assert.equal((await request('POST', '{}', owner, 'text/plain')).status, 415)
  assert.equal((await request('POST', '[]')).status, 400)
  assert.equal((await request('POST', ' '.repeat(65_537))).status, 413)
})

test('failed pin storage rolls native membership back and keeps the write queue usable', async () => {
  let tool
  let state = createInitialGlobalState(100)
  let refuseWrite = true
  let releasePin
  const held = new Promise((resolve) => { releasePin = resolve })
  const membership = new Set()
  const calls = []
  const registry = {
    get pinnedSessionIds() { return [...membership] },
    async pinSession(id) { calls.push('pin'); await held; membership.add(id) },
    async unpinSession(id) { calls.push('unpin'); membership.delete(id) },
  }
  const ctx = {
    sessionProjections: { register() {} }, effect: (setup) => setup(),
    inject(names, run) {
      if (names.includes('tools')) run({ effect: this.effect, tools: { register: (entry) => { tool = entry } } })
      if (names.includes('storageDomain')) run({ effect: this.effect, storageDomain: {
        async open() {
          return { close: async () => {}, global: { get: () => state, async set(next) {
            if (refuseWrite) { refuseWrite = false; throw new Error('test write failed') }
            state = next
          } } }
        },
      } })
    },
    get: (key) => key === 'workspaceRegistry' ? registry : undefined,
  }
  await apply(ctx)
  const first = tool.execute({ action: 'pin_space', session_id: 's-1' })
  const second = tool.execute({ action: 'mark_unread', session_id: 's-2' })
  releasePin()
  assert.equal((await first).ok, false)
  assert.equal((await second).ok, true)
  assert.deepEqual(calls, ['pin', 'unpin'])
  assert.deepEqual([...membership], [])
  assert.deepEqual(state.pinScopes, {})
  assert.equal(state.forceUnread['s-2'], true)
})

test('accent normalization takes #RGB, #RRGGBB and bare hex, and rejects the rest', () => {
  assert.equal(normalizeAccentColor('#4176e6'), '#4176E6')
  assert.equal(normalizeAccentColor('4176E6'), '#4176E6')
  assert.equal(normalizeAccentColor('  #abc '), '#AABBCC')
  assert.equal(normalizeAccentColor(''), '')
  assert.equal(normalizeAccentColor('rebeccapurple'), '')
  assert.equal(normalizeAccentColor('#12345'), '')
  assert.equal(normalizeAccentColor(null), '')
})

test('set_appearance overrides the brand token and resets back to it', () => {
  const base = createInitialGlobalState(1000)
  assert.deepEqual(base.appearance, createDefaultAppearance(), 'defaults follow DSH')

  const custom = reduceSetAppearance(base, { accent: '#0e9f9f' })
  assert.equal(custom.appearance.accent, '#0E9F9F')
  assert.ok(custom.revision > base.revision)

  // A half-typed or malformed value never wipes the saved color.
  const ignored = reduceSetAppearance(custom, { accent: '#12' })
  assert.equal(ignored.appearance.accent, '#0E9F9F')

  const reset = reduceSetAppearance(custom, { accent: '' })
  assert.equal(reset.appearance.accent, '')

  // Documents written before the field existed still parse.
  const legacy = SessionSidebarGlobalStateSchema.parse({ revision: 3, baselineAt: 5 })
  assert.deepEqual(legacy.appearance, createDefaultAppearance())
  assert.equal(SessionSidebarGlobalStateSchema.parse({ appearance: { accent: '#ABCDEF' } }).appearance.accent, '#ABCDEF')
})

test('state colors, appearance switches and custom css vars round-trip', () => {
  let state = createInitialGlobalState(1000)

  state = reduceSetAppearance(state, { unread: '#e5484d', running: '#0e9f9f' })
  assert.equal(state.appearance.unread, '#E5484D')
  assert.equal(state.appearance.running, '#0E9F9F')
  assert.equal(state.appearance.pinned, '', 'untouched fields keep inheriting')

  state = reduceSetAppearance(state, { intensity: 'strong', density: 'compact', tintPriority: false })
  assert.equal(state.appearance.intensity, 'strong')
  assert.equal(state.appearance.density, 'compact')
  assert.equal(state.appearance.tintPriority, false)

  // Invalid enum / boolean values are ignored instead of corrupting the state.
  const ignored = reduceSetAppearance(state, { intensity: 'max', density: 'huge', tintPriority: 'no' })
  assert.equal(ignored.appearance.intensity, 'strong')
  assert.equal(ignored.appearance.density, 'compact')
  assert.equal(ignored.appearance.tintPriority, false)

  state = reduceSetAppearance(state, { cssVars: '  --dshAp-accent: #123456;  ' })
  assert.equal(state.appearance.cssVars, '--dshAp-accent: #123456;')

  // Schema caps the advanced payload and normalizes colors read from disk.
  const parsed = SessionSidebarGlobalStateSchema.parse({
    appearance: { unread: '#abc', intensity: 'soft', tintPriority: false, cssVars: 'x'.repeat(5000) },
  })
  assert.equal(parsed.appearance.unread, '#AABBCC')
  assert.equal(parsed.appearance.intensity, 'soft')
  assert.equal(parsed.appearance.tintPriority, false)
  assert.equal(parsed.appearance.cssVars, '', 'oversized css payload is dropped')
})
