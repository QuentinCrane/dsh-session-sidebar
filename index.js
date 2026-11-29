/**
 * dsh-session-sidebar — Host plugin entry.
 *
 * Responsibilities:
 * 1. Register the `dshSessionSidebar` session projection unit (`ctx.sessionProjections`)
 *    so assistant reply snippets and turn completion timestamps fold incrementally
 *    and reach the browser without cold-session reads.
 * 2. Persist dual-pin scopes (`space` vs `workspace`), pin mode, and session
 *    read/unread watermarks in `ctx.storageDomain`.
 * 3. Expose one shared operation surface to both the Web UI (`/dsh-session-sidebar/api`)
 *    and the Agent (`activity_pins` tool), keeping `workspaceRegistry` pins in sync.
 */

import {
  PROJECTION_KEY,
  DOMAIN_NAME,
  API_ROUTE,
  TOOL_NAME,
  PIN_MODES,
  PIN_TARGETS,
  initProjectionState,
  foldSessionActivity,
  SessionSidebarProjectionSchema,
  createInitialGlobalState,
  SessionSidebarGlobalStateSchema,
  resolveEffectivePinScope,
  computeSessionUnread,
  reducePinSession,
  reduceUnpinSession,
  reduceReorderSpacePins,
  reduceSetPinConfig,
  reduceMarkRead,
  reduceMarkUnread,
  reduceMarkAllRead,
  reduceSetActivityPrefs,
  reduceSetAppearance,
  normalizeAccentColor,
  APPEARANCE_COLOR_FIELDS,
  APPEARANCE_INTENSITIES,
  APPEARANCE_DENSITIES,
  APPEARANCE_CSS_VARS_MAX,
} from './src/state.js'

export const name = 'dsh-session-sidebar'
export const inject = ['sessionProjections']

/** Every `activity_pins` action, in the order the tool advertises them. */
export const TOOL_ACTIONS = [
  'status',
  'list_activity',
  'list_pins',
  'pin_space',
  'pin_workspace',
  'unpin',
  'set_pin_mode',
  'mark_read',
  'mark_unread',
  'mark_all_read',
  'set_activity_prefs',
  'set_appearance',
]

function readRequestJson(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      if (total > maxBytes) return
      total += chunk.length
      if (total > maxBytes) {
        chunks.length = 0
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (total > maxBytes) return
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text.trim() === '' ? {} : JSON.parse(text))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('Request was aborted.')))
  })
}

function sendJson(res, status, payload, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(JSON.stringify(payload))
}

export async function apply(ctx) {
  // 1. Incremental per-session projection for assistant preview & turn completion timestamp
  const projection = ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: 2,
    stateSchema: SessionSidebarProjectionSchema,
    init: () => initProjectionState(),
    apply: (state, event) => foldSessionActivity(state, event),
    wire: {
      viewSchema: SessionSidebarProjectionSchema,
      view: (state) => state,
    },
  })

  // 2. Durable global state backed by storageDomain. A default snapshot keeps
  // status readable before storage is ready, but writes must never silently
  // succeed in memory when persistent storage is unavailable.
  const fallbackState = createInitialGlobalState()
  let domainHandle = null
  let domainReadyPromise = null
  let domainOpenError = null
  let disposed = false
  let writeChain = Promise.resolve()

  ctx.effect(() => {
    disposed = false
    return () => {
      disposed = true
      const openDomain = domainHandle
      domainHandle = null
      if (openDomain !== null) {
        openDomain.close().catch(() => {})
      }
    }
  }, 'dsh-session-sidebar: domain lifecycle')

  ctx.inject(['storageDomain'], (storageCtx) => {
    storageCtx.effect(() => {
      let active = true
      domainOpenError = null
      domainReadyPromise = storageCtx.storageDomain.open({
        name: DOMAIN_NAME,
        version: 1,
        layout: 'single',
        global: {
          schema: SessionSidebarGlobalStateSchema,
          initial: createInitialGlobalState(),
        },
        tables: {},
      }).then((domain) => {
        if (!active || disposed) {
          domain.close().catch(() => {})
          return null
        }
        domainHandle = domain
        return domain
      }).catch((error) => {
        if (active && !disposed) domainOpenError = error
        ctx.logger?.warn?.(`dsh-session-sidebar: storageDomain open failed (${String(error)})`)
        return null
      })

      return () => {
        active = false
        const current = domainHandle
        domainHandle = null
        domainReadyPromise = null
        if (current !== null) {
          current.close().catch(() => {})
        }
      }
    }, 'dsh-session-sidebar: open storage domain')
  })

  function storageUnavailable() {
    const detail = domainOpenError instanceof Error ? `: ${domainOpenError.message}` : ''
    return new Error(`Persistent sidebar storage is unavailable${detail}`)
  }

  async function readState(requireStorage = false) {
    if (domainHandle === null && domainReadyPromise !== null) {
      await domainReadyPromise
    }
    if (domainHandle !== null) {
      return domainHandle.global.get()
    }
    if (requireStorage) throw storageUnavailable()
    return fallbackState
  }

  function queueMutation(operation) {
    const nextOp = writeChain.then(() => {
      if (disposed) throw new Error('The sidebar was unloaded.')
      return operation()
    })
    writeChain = nextOp.then(() => {}, () => {})
    return nextOp
  }

  async function saveState(current, candidate) {
    if (disposed) throw new Error('The sidebar was unloaded.')
    if (domainHandle === null) throw storageUnavailable()
    if (candidate === current) return current
    const next = SessionSidebarGlobalStateSchema.parse(candidate)
    await domainHandle.global.set(next)
    return next
  }

  function mutateState(reducer) {
    return queueMutation(async () => {
      const current = await readState(true)
      return saveState(current, reducer(current))
    })
  }

  function changePin(sessionId, pinned, target) {
    return queueMutation(async () => {
      const registry = ctx.get('workspaceRegistry')
      if (!registry) throw new Error('Workspace pinning is unavailable in this profile.')
      const current = await readState(true)
      const wasPinned = registry.pinnedSessionIds.includes(sessionId)
      if (pinned !== wasPinned) {
        if (pinned) await registry.pinSession(sessionId)
        else await registry.unpinSession(sessionId)
      }
      try {
        const candidate = pinned ? reducePinSession(current, sessionId, target) : reduceUnpinSession(current, sessionId)
        const state = await saveState(current, candidate)
        return {
          ok: true,
          sessionId,
          ...(pinned ? { pinScope: state.pinScopes[sessionId] } : {}),
          registrySynced: true,
          pinnedSessionIds: [...registry.pinnedSessionIds],
          state,
        }
      } catch (error) {
        if (pinned !== wasPinned && registry.pinnedSessionIds.includes(sessionId) === pinned) {
          try {
            if (wasPinned) await registry.pinSession(sessionId)
            else await registry.unpinSession(sessionId)
          } catch (rollbackError) {
            ctx.logger?.warn?.('dsh-session-sidebar: workspace pin rollback failed', rollbackError)
          }
        }
        throw error
      }
    })
  }

  async function collectHostSessions(signal) {
    const workspaceRegistry = ctx.get('workspaceRegistry')
    const sessionController = ctx.get('sessionController')
    const workspaces = workspaceRegistry ? workspaceRegistry.list() : []
    const pinnedSessionIds = workspaceRegistry ? [...workspaceRegistry.pinnedSessionIds] : []
    const archivedSessionIds = workspaceRegistry ? [...workspaceRegistry.archivedSessionIds] : []

    const workspaceBySession = new Map()
    for (const ws of (workspaces ?? [])) {
      for (const sid of (ws.sessionIds ?? [])) {
        if (!workspaceBySession.has(sid)) {
          workspaceBySession.set(sid, {
            workspaceId: ws.id,
            title: ws.title,
            path: ws.path,
          })
        }
      }
    }

    let summaries = []
    if (sessionController !== undefined) {
      const timeout = AbortSignal.timeout(5000)
      const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      const listed = await sessionController.list({}, abortSignal)
      summaries = listed?.items ?? []
    }

    return {
      workspaces,
      pinnedSessionIds,
      archivedSessionIds,
      workspaceBySession,
      summaries,
    }
  }

  /**
   * Shared business operation dispatcher used by BOTH the Web UI and Agent Tool.
   */
  async function executeOperation(rawAction, params = {}, signal) {
    const action = typeof rawAction === 'string' ? rawAction.trim() : ''
    try {
      switch (action) {
        case 'status': {
          const state = await readState()
          return { ok: true, state }
        }

        case 'pin_space':
        case 'pin_workspace':
        case 'pin': {
          const sessionId = typeof (params.sessionId ?? params.session_id) === 'string'
            ? (params.sessionId ?? params.session_id).trim()
            : ''
          if (!sessionId) {
            return { ok: false, error: 'Provide session_id for this action.' }
          }
          const target = action === 'pin_space'
            ? 'space'
            : action === 'pin_workspace'
              ? 'workspace'
              : (PIN_TARGETS.includes(params.target) ? params.target : undefined)

          return await changePin(sessionId, true, target)
        }

        case 'unpin': {
          const sessionId = typeof (params.sessionId ?? params.session_id) === 'string'
            ? (params.sessionId ?? params.session_id).trim()
            : ''
          if (!sessionId) {
            return { ok: false, error: 'Provide session_id for this action.' }
          }
          return await changePin(sessionId, false)
        }

        case 'reorder_space_pins': {
          const sessionIds = params.sessionIds ?? params.session_ids
          if (!Array.isArray(sessionIds)) {
            return { ok: false, error: 'sessionIds must be an array of session ids.' }
          }
          const state = await mutateState((cur) => {
            const pinned = ctx.get('workspaceRegistry')?.pinnedSessionIds
            if (!pinned) return cur
            const valid = new Set(pinned)
            return reduceReorderSpacePins(cur, sessionIds.filter((id) => valid.has(id)))
          })
          return { ok: true, spaceOrder: state.spaceOrder, state }
        }

        case 'set_pin_mode':
        case 'set_pin_config': {
          const pinMode = params.pinMode ?? params.pin_mode
          const defaultPinTarget = params.defaultPinTarget ?? params.default_pin_target
          if (pinMode !== undefined && !PIN_MODES.includes(pinMode)) {
            return { ok: false, error: `pin_mode must be one of: ${PIN_MODES.join(', ')}.` }
          }
          if (defaultPinTarget !== undefined && !PIN_TARGETS.includes(defaultPinTarget)) {
            return { ok: false, error: `default_pin_target must be one of: ${PIN_TARGETS.join(', ')}.` }
          }
          const patch = {
            pinMode,
            defaultPinTarget,
            hideSpacePinsInWorkspace: params.hideSpacePinsInWorkspace ?? params.hide_space_pins_in_workspace,
            alwaysShowPinSpace: params.alwaysShowPinSpace ?? params.always_show_pin_space,
            pinSpaceExpanded: params.pinSpaceExpanded ?? params.pin_space_expanded,
          }
          const state = await mutateState((cur) => reduceSetPinConfig(cur, patch))
          return { ok: true, state }
        }

        case 'mark_read': {
          const sessionId = typeof (params.sessionId ?? params.session_id) === 'string'
            ? (params.sessionId ?? params.session_id).trim()
            : ''
          if (!sessionId) {
            return { ok: false, error: 'Provide session_id for this action.' }
          }
          const now = Date.now()
          const ts = Number.isFinite(params.timestamp) && params.timestamp > 0
            ? Math.min(params.timestamp, now)
            : now
          const state = await mutateState((cur) => reduceMarkRead(cur, sessionId, ts))
          return { ok: true, sessionId, readAt: state.readAt[sessionId], state }
        }

        case 'mark_unread': {
          const sessionId = typeof (params.sessionId ?? params.session_id) === 'string'
            ? (params.sessionId ?? params.session_id).trim()
            : ''
          if (!sessionId) {
            return { ok: false, error: 'Provide session_id for this action.' }
          }
          const state = await mutateState((cur) => reduceMarkUnread(cur, sessionId))
          return { ok: true, sessionId, unread: true, state }
        }

        case 'mark_all_read': {
          const requested = params.sessionIds ?? params.session_ids
          const ids = Array.isArray(requested) ? [...new Set(requested.filter((id) => typeof id === 'string' && id !== ''))] : null
          // The global baseline covers unloaded sessions without listing or writing
          // a watermark for each session in the profile.
          const state = await mutateState((cur) => reduceMarkAllRead(cur, ids, Date.now()))
          return { ok: true, markedCount: ids?.length ?? null, state }
        }

        case 'set_activity_prefs': {
          const patch = {
            showPrioritySection: params.showPrioritySection ?? params.show_priority_section,
            includePinnedInPriority: params.includePinnedInPriority ?? params.include_pinned_in_priority,
            includeScheduledInPriority: params.includeScheduledInPriority ?? params.include_scheduled_in_priority,
            unreadOnly: params.unreadOnly ?? params.unread_only,
          }
          const state = await mutateState((cur) => reduceSetActivityPrefs(cur, patch))
          return { ok: true, activityPrefs: state.activityPrefs, state }
        }

        case 'set_appearance': {
          // Accepts a flat patch (`accent`, `density`, …) or one nested
          // `appearance` object; snake_case aliases keep the Agent tool natural.
          const source = params.appearance !== null && typeof params.appearance === 'object' && !Array.isArray(params.appearance)
            ? { ...params.appearance }
            : {}
          for (const field of APPEARANCE_COLOR_FIELDS) {
            if (params[field] !== undefined) source[field] = params[field]
          }
          if (params.intensity !== undefined) source.intensity = params.intensity
          if (params.density !== undefined) source.density = params.density
          if (params.tintPriority !== undefined) source.tintPriority = params.tintPriority
          if (params.tint_priority !== undefined) source.tintPriority = params.tint_priority
          if (params.cssVars !== undefined) source.cssVars = params.cssVars
          if (params.css_vars !== undefined) source.cssVars = params.css_vars

          if (Object.keys(source).length === 0) {
            return { ok: false, error: `Provide at least one appearance field: ${[...APPEARANCE_COLOR_FIELDS, 'intensity', 'density', 'tintPriority', 'cssVars'].join(', ')}.` }
          }

          for (const field of APPEARANCE_COLOR_FIELDS) {
            const raw = source[field]
            if (raw === undefined || raw === null || raw === '') continue
            if (normalizeAccentColor(raw) === '') {
              return { ok: false, error: `${field} must be a hex color such as #4176E6, or an empty string to follow its default.` }
            }
          }
          if (source.intensity !== undefined && !APPEARANCE_INTENSITIES.includes(source.intensity)) {
            return { ok: false, error: `intensity must be one of: ${APPEARANCE_INTENSITIES.join(', ')}.` }
          }
          if (source.density !== undefined && !APPEARANCE_DENSITIES.includes(source.density)) {
            return { ok: false, error: `density must be one of: ${APPEARANCE_DENSITIES.join(', ')}.` }
          }
          if (source.tintPriority !== undefined && typeof source.tintPriority !== 'boolean') {
            return { ok: false, error: 'tintPriority must be a boolean.' }
          }
          if (source.cssVars !== undefined && (typeof source.cssVars !== 'string' || source.cssVars.length > APPEARANCE_CSS_VARS_MAX)) {
            return { ok: false, error: `cssVars must stay under ${APPEARANCE_CSS_VARS_MAX} characters.` }
          }

          const state = await mutateState((cur) => reduceSetAppearance(cur, source))
          return { ok: true, appearance: state.appearance, state }
        }

        case 'list_activity':
        case 'list_pins': {
          const state = await readState()
          const { pinnedSessionIds, archivedSessionIds, workspaceBySession, summaries } = await collectHostSessions(signal)
          const pinnedSet = new Set(pinnedSessionIds)
          const archivedSet = new Set(archivedSessionIds)

          const items = []
          for (const s of summaries) {
            if (s.origin === 'subagent' || s.blank || archivedSet.has(s.sessionId)) continue
            const ws = workspaceBySession.get(s.sessionId)
            const projections = s.projectionValues ?? s.projections?.values
            const titleVal = projections?.title
            const title = typeof titleVal === 'string'
              ? titleVal
              : (typeof titleVal?.title === 'string' ? titleVal.title : '')
            const proj = projections?.[PROJECTION_KEY] ?? {}
            const pinScope = resolveEffectivePinScope(s.sessionId, pinnedSet.has(s.sessionId), state)
            const unread = computeSessionUnread({
              sessionId: s.sessionId,
              running: s.running,
              lastTurnEndAt: proj.lastTurnEndAt ?? 0,
              updatedAt: s.updatedAt,
            }, state)

            if (action === 'list_pins' && pinScope === null) continue

            items.push({
              sessionId: s.sessionId,
              title: title || s.title || 'Untitled session',
              workspaceId: ws?.workspaceId ?? null,
              workspaceTitle: ws?.title ?? (s.cwd ? s.cwd.split(/[/\\]/).filter(Boolean).pop() ?? '' : ''),
              running: s.running,
              unread,
              pinScope,
              updatedAt: s.updatedAt,
              lastTurnEndAt: proj.lastTurnEndAt ?? 0,
              lastAssistantSnippet: proj.lastAssistantSnippet ?? '',
            })
          }

          if (action === 'list_pins') {
            const orderMap = new Map(state.spaceOrder.map((id, idx) => [id, idx]))
            items.sort((a, b) => {
              if (a.pinScope !== b.pinScope) return a.pinScope === 'space' ? -1 : 1
              const oa = orderMap.get(a.sessionId) ?? 999999
              const ob = orderMap.get(b.sessionId) ?? 999999
              if (oa !== ob) return oa - ob
              return b.updatedAt - a.updatedAt
            })
          } else {
            items.sort((a, b) => {
              if (a.running !== b.running) return a.running ? -1 : 1
              if (a.unread !== b.unread) return a.unread ? -1 : 1
              return b.updatedAt - a.updatedAt
            })
          }

          return {
            ok: true,
            pinMode: state.pinMode,
            defaultPinTarget: state.defaultPinTarget,
            runningCount: items.filter((i) => i.running).length,
            unreadCount: items.filter((i) => i.unread).length,
            items,
          }
        }

        default:
          return { ok: false, error: `Unknown action '${action}'. Use one of: ${TOOL_ACTIONS.join(', ')}.` }
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  // 3. Authenticated Web route consumed by the Client sidebar UI
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: API_ROUTE,
      auth: 'required',
      handler: async (req, res, authorizedPeer) => {
        // The rc.5 WebServer invokes handlers without a Peer. Its Connection
        // service owns the same source and identity checks before dispatch.
        const admission = authorizedPeer ? { peer: authorizedPeer } : ctx.get('connection')?.admit?.(req)
        const peer = admission?.peer
        if (peer?.principal?.kind !== 'owner') {
          sendJson(res, admission?.rejection ?? (peer ? 403 : 401), { ok: false, error: 'Owner access required.' })
          return
        }

        if (req.method === 'GET') {
          const result = await executeOperation('status')
          sendJson(res, result.ok ? 200 : 500, result)
          return
        }

        if (req.method === 'POST') {
          const contentType = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
          if (contentType !== 'application/json') {
            sendJson(res, 415, { ok: false, error: 'Use application/json.' })
            return
          }
          let body
          try {
            body = await readRequestJson(req)
          } catch (error) {
            if (res.destroyed) return
            sendJson(res, error?.status ?? 400, {
              ok: false,
              error: error instanceof Error ? error.message : 'Invalid JSON body.',
            })
            return
          }
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(res, 400, { ok: false, error: 'Expected a JSON object.' })
            return
          }
          const result = await executeOperation(body.action, body, peer.signal)
          sendJson(res, result.ok ? 200 : 400, result)
          return
        }

        sendJson(res, 405, { ok: false, error: 'Method not allowed.' }, { Allow: 'GET, POST' })
      },
    }), 'dsh-session-sidebar: api route')
  })

  // 4. Agent Tool sharing the exact same Host operation surface
  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.effect(() => toolsCtx.tools.register({
      name: TOOL_NAME,
      description: 'Inspect running and unread sessions, mark them read or unread, manage dual pinning (a standalone Pinned list or inside a workspace), and customize the sidebar appearance (accent and state colors, tint strength, row density).',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: TOOL_ACTIONS,
            description: 'Operation to run.',
          },
          session_id: {
            type: 'string',
            description: 'Session to act on (pin_space, pin_workspace, unpin, mark_read, mark_unread).',
          },
          pin_mode: {
            type: 'string',
            enum: PIN_MODES,
            description: 'Pin presentation: hybrid (per session), space (all pins in the Pinned list), or workspace (all pins inside their workspace).',
          },
          default_pin_target: {
            type: 'string',
            enum: PIN_TARGETS,
            description: 'Quick-pin target in hybrid mode.',
          },
          hide_space_pins_in_workspace: {
            type: 'boolean',
            description: 'Omit Pinned-space sessions from their workspace list.',
          },
          always_show_pin_space: {
            type: 'boolean',
            description: 'Keep the Pinned list header visible when it is empty.',
          },
          show_priority_section: {
            type: 'boolean',
            description: 'Show the Priority section at the top of the activity view.',
          },
          include_pinned_in_priority: {
            type: 'boolean',
            description: 'Include pinned sessions in the Priority section.',
          },
          include_scheduled_in_priority: {
            type: 'boolean',
            description: 'Include sessions with active schedules in the Priority section.',
          },
          unread_only: {
            type: 'boolean',
            description: 'Show only running and unread sessions in the activity view.',
          },
          accent: {
            type: 'string',
            description: 'Sidebar accent color as a hex value (#RGB or #RRGGBB) for set_appearance; an empty string follows the DSH brand color again.',
          },
          appearance: {
            type: 'object',
            description: 'Appearance patch for set_appearance: { accent, unread, pinned, running, pending } as hex colors ("" follows the default), intensity (soft|standard|strong), density (compact|standard|comfortable), tintPriority (boolean), cssVars (string of --dshAp-* declarations).',
            additionalProperties: true,
          },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
          },
          required: ['ok'],
          additionalProperties: true,
        },
        render(_args, value) {
          return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
        },
      },
      isConcurrencySafe(args) {
        const a = args?.action
        return a === 'status' || a === 'list_activity' || a === 'list_pins'
      },
      async execute(args, exec) {
        return executeOperation(args?.action, args ?? {}, exec?.signal)
      },
    }), 'dsh-session-sidebar: agent tool')
  })
  await projection
}
