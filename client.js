/**
 * dsh-session-sidebar — Client UI plugin (browser bundle).
 *
 * Occupies `sidebar.workspaces` at `priority: -10` and registers a floating
 * popover/modal/toast layer in `shell.overlay`.
 *
 * Key capabilities:
 * 1. Codex-inspired Activity View (`查看活动` / `⌥⌘U`):
 *    - Bell button with live running/unread indicator and active accent state.
 *    - `优先级` (Priority) card section for running, pending-interaction, and
 *      unread completed chats (plus optional Pinned / Scheduled chats), with
 *      the Codex `...` menu (`优先事项部分`, `已置顶`, `定时任务`, `仅未读与运行中`,
 *      `全部标为已读`, `归档聊天`).
 *    - Date-grouped feed (`今天`, `昨天`, `星期X`, date) showing each chat's
 *      source workspace and 2-line latest assistant reply preview.
 * 2. Dual Session Pinning:
 *    - Standalone top-level pinned area placed strictly ABOVE the project list.
 *    - Explicit choice between Original DSH Pinning (in-workspace) vs Standalone
 *      Pinned-area pinning (global + per-session hybrid).
 * 3. FLIP Transition Animations (AnimatedRows) matching native DSH:
 *    - Smooth 200ms glide on row movement/reordering, 100ms fade on enter/exit.
 *    - Chevron rotation transitions and hover marquee title scrolling.
 *    - Workspace expansion state 100% isolated and synced with native
 *      `dsh.workspace.view.v5` in localStorage so pinning/reading never collapses folders.
 * 4. Single trailing status spinner (strictly one spinner on active running rows).
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-sidebar',
  factory(require) {
    const React = require('react')
    // DSH exposes its UI primitives as a platform module. Keep the sidebar
    // usable on compatible hosts that do not provide this optional module.
    let primitives = {}
    try { primitives = require('@deepseek-ai/dsh-client-ui-primitives') ?? {} } catch (_err) {}
    const NativeButton = primitives.Button
    const NativeTooltip = primitives.Tooltip
    const NativeSearchIcon = primitives.IconSearchOutlineRegular
    const {
      createElement: h,
      Fragment,
      Component,
      createRef,
      useState,
      useEffect,
      useLayoutEffect,
      useMemo,
      useRef,
      useCallback,
      useSyncExternalStore,
    } = React

    const PLUGIN_ID = 'dsh-session-sidebar'
    const LOCALE_NS = 'dsh-session-sidebar'
    const PROJECTION_KEY = 'dshSessionSidebar'
    const API_URL = '/dsh-session-sidebar/api'
    const DSH_NATIVE_VIEW_KEY = 'dsh.workspace.view.v5'
    const VIEW_STORAGE_KEY = 'dsh-session-sidebar:view:v2'
    const FLAT_ORDER_KEY = '__flat_session_order__'
    const SESSION_WATERMARK_BASE = 5
    const SESSION_WATERMARK_AUTO_MAX = 50
    const SEARCH_DEBOUNCE_MS = 250
    const SEARCH_MAX_CHARS = 500
    const ACTIVITY_PAGE_SIZE = 40
    const FLAT_PAGE_SIZE = 40
    const HOST_SYNC_INTERVAL_MS = 10000
    const HOST_READ_TIMEOUT_MS = 8000
    const EMPTY_LIST = { ids: [], byId: {}, projectionsBySession: {} }
    const EMPTY_ITEMS = []
    const EMPTY_STATUS = new Map()

    // Mirrors DSH's motion tokens: --ds-transition-duration(-fast) and
    // --ds-ease-in-out. CSS reads the vars; the Web Animations API needs literals.
    const ROW_FADE_MS = 100
    const ROW_GLIDE_MS = 200
    const ROW_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)'

    // Sidebar appearance. The plugin paints with `var(--dshAp-*, <DSH token>)`,
    // so empty settings keep every highlight on DSH's own tokens and only
    // user-picked hex values override them — the rest of the shell never repaints.
    const ACCENT_VAR = '--dshAp-accent'
    const ACCENT_CONTRAST_VAR = '--dshAp-accent-contrast'
    const APPEARANCE_COLOR_KEYS = ['accent', 'unread', 'pinned', 'running', 'pending']
    const APPEARANCE_VARS = {
      accent: '--dshAp-accent',
      unread: '--dshAp-unread',
      pinned: '--dshAp-pinned',
      running: '--dshAp-running',
      pending: '--dshAp-pending',
    }
    const APPEARANCE_INTENSITIES = ['soft', 'standard', 'strong']
    const APPEARANCE_DENSITIES = ['compact', 'standard', 'comfortable']
    const CUSTOM_VAR_NAME = /^--dshap-[a-z0-9-]+$/i
    const DEFAULT_APPEARANCE = {
      accent: '',
      unread: '',
      pinned: '',
      running: '',
      pending: '',
      intensity: 'standard',
      tintPriority: true,
      density: 'standard',
      cssVars: '',
    }
    const ACCENT_PRESETS = [
      { hex: '#2F6FEB', labelKey: 'appearance.accent.blue' },
      { hex: '#4F46E5', labelKey: 'appearance.accent.indigo' },
      { hex: '#7C3AED', labelKey: 'appearance.accent.violet' },
      { hex: '#A855F7', labelKey: 'appearance.accent.purple' },
      { hex: '#D6409F', labelKey: 'appearance.accent.magenta' },
      { hex: '#E5484D', labelKey: 'appearance.accent.red' },
      { hex: '#D9822B', labelKey: 'appearance.accent.orange' },
      { hex: '#C99A2E', labelKey: 'appearance.accent.gold' },
      { hex: '#6E9F2E', labelKey: 'appearance.accent.olive' },
      { hex: '#2E9E5B', labelKey: 'appearance.accent.green' },
      { hex: '#0E9F9F', labelKey: 'appearance.accent.teal' },
      { hex: '#0E9BC0', labelKey: 'appearance.accent.cyan' },
      { hex: '#64748B', labelKey: 'appearance.accent.slate' },
      { hex: '#6B4F3B', labelKey: 'appearance.accent.brown' },
    ]

    // Swatch sets for the appearance panel. The first set is also what the DSH
    // General row offers, so both surfaces show the same "classic" palette.
    const ACCENT_PALETTES = [
      { id: 'classic', labelKey: 'appearance.palette.classic', colors: ACCENT_PRESETS.map((preset) => preset.hex) },
      {
        id: 'muted',
        labelKey: 'appearance.palette.muted',
        colors: ['#7C8BA1', '#8C7B9E', '#A08A79', '#7E9B86', '#6F9AA8', '#A98A8A', '#9A9A72', '#8A8F99'],
      },
      {
        id: 'vivid',
        labelKey: 'appearance.palette.vivid',
        colors: ['#1D6BFF', '#6A2BFF', '#C81EFF', '#FF2D78', '#FF3B30', '#FF8A00', '#B5D400', '#00C26E'],
      },
      {
        id: 'neutral',
        labelKey: 'appearance.palette.neutral',
        colors: ['#2B2F36', '#454B54', '#5F6772', '#7A828D', '#98A1AC', '#B7BEC7'],
      },
    ]

    /** Normalize user input to `#RRGGBB`, or `''` when it is not a hex color. */
    function normalizeAccent(value) {
      if (typeof value !== 'string') return ''
      const trimmed = value.trim()
      if (trimmed === '') return ''
      const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
      if (/^#[0-9a-fA-F]{6}$/.test(withHash)) return withHash.toUpperCase()
      if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
        const [r, g, b] = withHash.slice(1)
        return `#${r}${r}${g}${g}${b}${b}`.toUpperCase()
      }
      return ''
    }

    /**
     * WCAG relative luminance of a `#RRGGBB` color, used to pick readable text
     * on solid accent fills (a light accent on white text would vanish).
     */
    function accentContrast(hex) {
      const value = normalizeAccent(hex)
      if (value === '') return 'var(--dsw-alias-bg-base)'
      const channel = (start) => {
        const c = parseInt(value.slice(start, start + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
      return luminance > 0.55 ? '#1B1B1F' : '#FFFFFF'
    }

    // -------------------------------------------------------------------------
    // Bilingual Dictionaries
    // -------------------------------------------------------------------------
    const zh = {
      'section.workspaces': '工作区',
      'section.projects': '项目',
      'section.sessions': '会话',
      'section.activity': '活动',
      'nav.sidebar': '会话侧栏视图',
      'nav.sessions': '会话',
      'nav.activity': '活动',
      'nav.togglePin': '置顶或取消置顶当前会话',
      'activity.filter': '筛选会话活动',
      'activity.filter.all': '全部',
      'activity.filter.pending': '待处理',
      'activity.filter.running': '运行中',
      'activity.filter.unread': '未读',
      'activity.filter.empty': '此筛选下没有会话',
      'activity.more': '显示更多活动',
      'search.unavailable': '暂时无法搜索会话内容',
      'section.pinnedSpace': '置顶区',
      'section.priority': '优先级',
      'section.ungrouped': '未分组',
      'workspace.defaultName': '默认工作区',
      'workspace.add': '添加工作区',
      'session.new': '新会话',
      'session.untitled': '未命名会话',
      'activity.open': '打开活动视图',
      'activity.close': '关闭活动视图',
      'activity.backToWorkspaces': '返回工作区',
      'activity.empty': '暂无进行中的会话',
      'activity.emptyAll': '暂无最近活动',
      'activity.priorityEmpty': '暂无运行中或未读的会话',
      'activity.menu.show': '显示',
      'activity.menu.prioritySection': '优先级',
      'activity.menu.pinned': '已置顶',
      'activity.menu.scheduled': '定时任务',
      'activity.menu.unreadOnly': '仅未读与运行中',
      'activity.menu.markAllRead': '全部标为已读',
      'activity.menu.archiveChats': '查看归档会话',
      'activity.menu.backToNormal': '退出归档筛选',
      'pinSpace.empty': '暂无置顶会话',
      'pinSpace.options': '置顶区选项',
      'pinMode.label': '置顶展示方式',
      'pinMode.workspace': '工作区内置顶',
      'pinMode.space': '独立置顶区',
      'pinMode.hybrid': '按会话选择',
      'pinDefault.label': '快捷置顶位置',
      'pinDefault.space': '独立置顶区',
      'pinDefault.workspace': '工作区内',
      'pinOption.hideInWorkspace': '置顶后从原工作区隐藏',
      'pinOption.alwaysShowSpace': '没有置顶时仍显示置顶区',
      'appearance.accent.title': '侧栏主题色',
      'appearance.accent.description': '用于活动视图、置顶与未读高亮。默认跟随 DSH 品牌色，也可以直接填色号。',
      'appearance.accent.follow': '跟随 DSH',
      'appearance.accent.custom': '自定义颜色',
      'appearance.accent.hex': '色号',
      'appearance.accent.invalid': '请输入 #RGB 或 #RRGGBB 形式的色号',
      'appearance.more': '更多配色设置…',
      'appearance.accent.blue': '蓝色',
      'appearance.accent.indigo': '靛蓝',
      'appearance.accent.violet': '紫罗兰',
      'appearance.accent.purple': '亮紫',
      'appearance.accent.magenta': '品红',
      'appearance.accent.red': '红色',
      'appearance.accent.orange': '橙色',
      'appearance.accent.gold': '金色',
      'appearance.accent.olive': '橄榄绿',
      'appearance.accent.green': '绿色',
      'appearance.accent.teal': '青色',
      'appearance.accent.cyan': '天蓝',
      'appearance.accent.slate': '石板灰',
      'appearance.accent.brown': '棕色',
      'appearance.title': '外观与配色',
      'menu.appearance': '外观与配色…',
      'appearance.section.accent': '主题色',
      'appearance.section.states': '状态色',
      'appearance.section.details': '外观细节',
      'appearance.section.advanced': '高级自定义',
      'appearance.palette.classic': '经典',
      'appearance.palette.muted': '柔和',
      'appearance.palette.vivid': '高饱和',
      'appearance.palette.neutral': '中性',
      'appearance.preset': '颜色',
      'appearance.state.unread': '未读提醒',
      'appearance.state.pinned': '置顶高亮',
      'appearance.state.running': '运行中',
      'appearance.state.pending': '待处理',
      'appearance.state.auto': '自动',
      'appearance.states.hint': '不选「自动」时各用各的颜色：未读点、置顶图标、运行中转圈、待处理提醒。',
      'appearance.detail.intensity': '强调色浓度',
      'appearance.detail.density': '行高密度',
      'appearance.detail.tintPriority': '优先级卡片上色',
      'appearance.intensity.soft': '柔和',
      'appearance.intensity.standard': '标准',
      'appearance.intensity.strong': '浓郁',
      'appearance.density.compact': '紧凑',
      'appearance.density.standard': '标准',
      'appearance.density.comfortable': '舒适',
      'appearance.advanced.hint': '一行一个自定义属性，只接受 --dshAp- 开头的变量。比如：--dshAp-accent: #7C3AED;',
      'appearance.advanced.apply': '应用',
      'appearance.advanced.clear': '清空',
      'appearance.advanced.applied': '已生效 {n} 个变量',
      'appearance.advanced.invalid': '这些内容没有生效：{list}',
      'appearance.done': '完成',
      'menu.pinToSpace': '置顶到置顶区',
      'menu.unpinFromSpace': '从置顶区移除',
      'menu.moveToSpace': '移到置顶区',
      'menu.pinInWorkspace': '在工作区置顶',
      'menu.unpinInWorkspace': '取消工作区置顶',
      'menu.moveToWorkspacePin': '移到工作区',
      'menu.pinSession': '置顶会话',
      'menu.unpin': '取消置顶',
      'menu.markRead': '标为已读',
      'menu.markUnread': '标为未读',
      'menu.renameSession': '重命名',
      'menu.forkSession': '分叉会话',
      'menu.archiveSession': '归档会话',
      'menu.unarchiveSession': '取消归档',
      'menu.copySessionId': '复制 Session ID',
      'action.pinSpace': '置顶到置顶区',
      'action.pinWorkspace': '在工作区内置顶',
      'action.unpin': '取消置顶',
      'action.archive': '归档会话',
      'action.unarchive': '取消归档',
      'viewOptions.label': '视图、置顶与外观设置',
      'groupBy.label': '分组方式',
      'groupBy.workspace': '按工作区',
      'groupBy.workspaceTree': '按工作区树',
      'groupBy.flat': '单列表',
      'orderBy.label': '排序方式',
      'orderBy.updated': '最近更新',
      'orderBy.manual': '手动排序',
      'filterBy.label': '归档筛选',
      'filter.hideArchived': '隐藏已归档',
      'filter.showArchived': '全部会话',
      'filter.onlyArchived': '仅已归档',
      'search.label': '搜索会话',
      'search.placeholder': '搜索会话或工作区…',
      'search.clear': '清除搜索',
      'search.pending': '搜索历史消息…',
      'search.noMatches': '没有匹配的会话',
      'search.hasMore': '仅显示前 {n} 条结果',
      'sessions.expandCount': '再显示 {n} 条',
      'sessions.collapse': '收起',
      'sessions.more': '显示更多会话',
      'empty.workspace': '此工作区暂无会话',
      'empty.none': '暂无会话',
      'empty.noneArchived': '暂无已归档会话',
      'empty.viewOthers': '返回正常会话列表',
      'status.subagents': '{n} 个子任务运行中',
      'status.approval': '待审批',
      'status.planReview': '计划待审',
      'status.answer': '待回答',
      'status.unread': '运行完未查看',
      'status.scheduled': '含定时任务',
      'date.today': '今天',
      'date.yesterday': '昨天',
      'date.weekday.0': '星期日',
      'date.weekday.1': '星期一',
      'date.weekday.2': '星期二',
      'date.weekday.3': '星期三',
      'date.weekday.4': '星期四',
      'date.weekday.5': '星期五',
      'date.weekday.6': '星期六',
      'date.ymd': '{y}年{m}月{d}日',
      'date.md': '{m}月{d}日',
      'time.now': '刚刚',
      'time.minutes': '{n}分钟',
      'time.hours': '{n}小时',
      'time.days': '{n}天',
      'time.months': '{n}个月',
      'time.years': '{n}年',
      'workspace.actions': '工作区操作',
      'workspace.newSession': '在此工作区新建会话',
      'workspace.rename': '重命名工作区',
      'workspace.delete': '删除工作区',
      'workspace.deleteDesc': '“{name}”将从侧栏移除，文件夹与会话记录会保留。',
      'workspace.conflict': '已存在同名工作区',
      'workspace.browseTitle': '选择工作区文件夹',
      'workspace.selectThisFolder': '选择当前文件夹',
      'workspace.parentDir': '上级目录',
      'session.renameTitle': '重命名会话',
      'session.stopArchiveTitle': '停止并归档此会话？',
      'session.stopArchiveDesc': '“{name}”仍在运行，归档前会先停止。',
      'session.stopArchiveConfirm': '停止并归档',
      'session.actions': '会话操作',
      'session.unarchive': '取消归档',
      'modal.cancel': '取消',
      'modal.confirm': '确认',
      'toast.copied': 'Session ID 已复制',
      'toast.archived': '会话已归档',
      'toast.archivedNotOpenable': '已归档会话，取消归档后可打开',
      'toast.error': '操作失败：{message}',
    }

    const en = {
      'section.workspaces': 'Workspaces',
      'section.projects': 'Projects',
      'section.sessions': 'Sessions',
      'section.activity': 'Activity',
      'nav.sidebar': 'Session sidebar views',
      'nav.sessions': 'Sessions',
      'nav.activity': 'Activity',
      'nav.togglePin': 'Pin or unpin the current session',
      'activity.filter': 'Filter session activity',
      'activity.filter.all': 'All',
      'activity.filter.pending': 'Needs input',
      'activity.filter.running': 'Running',
      'activity.filter.unread': 'Unread',
      'activity.filter.empty': 'No sessions match this filter',
      'activity.more': 'Show more activity',
      'search.unavailable': 'Conversation content search is unavailable',
      'section.pinnedSpace': 'Pinned',
      'section.priority': 'Priority',
      'section.ungrouped': 'Ungrouped',
      'workspace.defaultName': 'Default workspace',
      'workspace.add': 'Add workspace',
      'session.new': 'New Session',
      'session.untitled': 'Untitled',
      'activity.open': 'Open activity view',
      'activity.close': 'Close activity view',
      'activity.backToWorkspaces': 'Back to workspaces',
      'activity.empty': 'No chats in progress',
      'activity.emptyAll': 'No recent activity',
      'activity.priorityEmpty': 'No running or unread chats',
      'activity.menu.show': 'Show',
      'activity.menu.prioritySection': 'Priority',
      'activity.menu.pinned': 'Pinned',
      'activity.menu.scheduled': 'Scheduled tasks',
      'activity.menu.unreadOnly': 'Unread & running only',
      'activity.menu.markAllRead': 'Mark all as read',
      'activity.menu.archiveChats': 'View archived sessions',
      'activity.menu.backToNormal': 'Exit archived filter',
      'pinSpace.empty': 'No pinned sessions yet',
      'pinSpace.options': 'Pinned list options',
      'pinMode.label': 'Pin display mode',
      'pinMode.workspace': 'Inside workspace',
      'pinMode.space': 'Pinned list',
      'pinMode.hybrid': 'Per session',
      'pinDefault.label': 'Quick-pin target',
      'pinDefault.space': 'Pinned list',
      'pinDefault.workspace': 'Inside workspace',
      'pinOption.hideInWorkspace': 'Hide pinned sessions from their workspace',
      'pinOption.alwaysShowSpace': 'Show the Pinned list when empty',
      'appearance.accent.title': 'Sidebar accent',
      'appearance.accent.description': 'Used by the activity view, pins and unread highlights. Follow the DSH brand color, or enter a hex value.',
      'appearance.accent.follow': 'Follow DSH',
      'appearance.accent.custom': 'Custom color',
      'appearance.accent.hex': 'Hex color',
      'appearance.accent.invalid': 'Enter a #RGB or #RRGGBB hex color',
      'appearance.more': 'More appearance settings…',
      'appearance.accent.blue': 'Blue',
      'appearance.accent.indigo': 'Indigo',
      'appearance.accent.violet': 'Violet',
      'appearance.accent.purple': 'Purple',
      'appearance.accent.magenta': 'Magenta',
      'appearance.accent.red': 'Red',
      'appearance.accent.orange': 'Orange',
      'appearance.accent.gold': 'Gold',
      'appearance.accent.olive': 'Olive',
      'appearance.accent.green': 'Green',
      'appearance.accent.teal': 'Teal',
      'appearance.accent.cyan': 'Cyan',
      'appearance.accent.slate': 'Slate',
      'appearance.accent.brown': 'Brown',
      'appearance.title': 'Appearance',
      'menu.appearance': 'Appearance & colors…',
      'appearance.section.accent': 'Accent',
      'appearance.section.states': 'State colors',
      'appearance.section.details': 'Details',
      'appearance.section.advanced': 'Advanced',
      'appearance.palette.classic': 'Classic',
      'appearance.palette.muted': 'Muted',
      'appearance.palette.vivid': 'Vivid',
      'appearance.palette.neutral': 'Neutral',
      'appearance.preset': 'Color',
      'appearance.state.unread': 'Unread',
      'appearance.state.pinned': 'Pinned',
      'appearance.state.running': 'Running',
      'appearance.state.pending': 'Needs attention',
      'appearance.state.auto': 'Auto',
      'appearance.states.hint': 'Leave a state on Auto to follow the accent, or give unread, pinned, running and pending their own colors.',
      'appearance.detail.intensity': 'Accent strength',
      'appearance.detail.density': 'Row density',
      'appearance.detail.tintPriority': 'Tint Priority cards',
      'appearance.intensity.soft': 'Soft',
      'appearance.intensity.standard': 'Standard',
      'appearance.intensity.strong': 'Strong',
      'appearance.density.compact': 'Compact',
      'appearance.density.standard': 'Standard',
      'appearance.density.comfortable': 'Comfortable',
      'appearance.advanced.hint': 'One custom property per line; only --dshAp-* names are applied. For example: --dshAp-accent: #7C3AED;',
      'appearance.advanced.apply': 'Apply',
      'appearance.advanced.clear': 'Clear',
      'appearance.advanced.applied': '{n} custom properties applied',
      'appearance.advanced.invalid': 'Not applied: {list}',
      'appearance.done': 'Done',
      'menu.pinToSpace': 'Pin to Pinned list',
      'menu.unpinFromSpace': 'Remove from Pinned list',
      'menu.moveToSpace': 'Move to Pinned list',
      'menu.pinInWorkspace': 'Pin in workspace',
      'menu.unpinInWorkspace': 'Unpin in workspace',
      'menu.moveToWorkspacePin': 'Move into workspace',
      'menu.pinSession': 'Pin session',
      'menu.unpin': 'Unpin session',
      'menu.markRead': 'Mark as read',
      'menu.markUnread': 'Mark as unread',
      'menu.renameSession': 'Rename',
      'menu.forkSession': 'Fork session',
      'menu.archiveSession': 'Archive session',
      'menu.unarchiveSession': 'Unarchive session',
      'menu.copySessionId': 'Copy Session ID',
      'action.pinSpace': 'Pin to Pinned list',
      'action.pinWorkspace': 'Pin in workspace',
      'action.unpin': 'Unpin',
      'action.archive': 'Archive session',
      'action.unarchive': 'Unarchive',
      'viewOptions.label': 'View, pin & appearance',
      'groupBy.label': 'Group by',
      'groupBy.workspace': 'Workspace',
      'groupBy.workspaceTree': 'Workspace tree',
      'groupBy.flat': 'Single list',
      'orderBy.label': 'Order by',
      'orderBy.updated': 'Last updated',
      'orderBy.manual': 'Manual',
      'filterBy.label': 'Archived filter',
      'filter.hideArchived': 'Hide archived',
      'filter.showArchived': 'All sessions',
      'filter.onlyArchived': 'Archived only',
      'search.label': 'Search sessions',
      'search.placeholder': 'Search sessions or workspaces…',
      'search.clear': 'Clear search',
      'search.pending': 'Searching history…',
      'search.noMatches': 'No matching sessions',
      'search.hasMore': 'Showing the first {n} matches',
      'sessions.expandCount': '{n} more',
      'sessions.collapse': 'Show less',
      'sessions.more': 'Show more sessions',
      'empty.workspace': 'No sessions in this workspace',
      'empty.none': 'No sessions yet',
      'empty.noneArchived': 'No archived sessions',
      'empty.viewOthers': 'Back to active sessions',
      'status.subagents': '{n} subagents running',
      'status.approval': 'Approval needed',
      'status.planReview': 'Plan review',
      'status.answer': 'Waiting for answer',
      'status.unread': 'Completed, unread',
      'status.scheduled': 'Scheduled',
      'date.today': 'Today',
      'date.yesterday': 'Yesterday',
      'date.weekday.0': 'Sunday',
      'date.weekday.1': 'Monday',
      'date.weekday.2': 'Tuesday',
      'date.weekday.3': 'Wednesday',
      'date.weekday.4': 'Thursday',
      'date.weekday.5': 'Friday',
      'date.weekday.6': 'Saturday',
      'date.ymd': '{y}-{m}-{d}',
      'date.md': '{m}/{d}',
      'time.now': 'now',
      'time.minutes': '{n}m',
      'time.hours': '{n}h',
      'time.days': '{n}d',
      'time.months': '{n}mo',
      'time.years': '{n}y',
      'workspace.actions': 'Workspace actions',
      'workspace.newSession': 'New session in workspace',
      'workspace.rename': 'Rename workspace',
      'workspace.delete': 'Delete workspace',
      'workspace.deleteDesc': 'Removes “{name}” from the sidebar. Files and session logs are kept.',
      'workspace.conflict': 'A workspace with that name already exists.',
      'workspace.browseTitle': 'Choose workspace folder',
      'workspace.selectThisFolder': 'Select this folder',
      'workspace.parentDir': 'Parent directory',
      'session.renameTitle': 'Rename session',
      'session.stopArchiveTitle': 'Stop and archive session?',
      'session.stopArchiveDesc': '“{name}” is still running. Archiving stops it first.',
      'session.stopArchiveConfirm': 'Stop and archive',
      'session.actions': 'Session actions',
      'session.unarchive': 'Unarchive',
      'modal.cancel': 'Cancel',
      'modal.confirm': 'Confirm',
      'toast.copied': 'Session ID copied',
      'toast.archived': 'Session archived',
      'toast.archivedNotOpenable': 'Archived session. Unarchive it to open.',
      'toast.error': 'Action failed: {message}',
    }

    // -------------------------------------------------------------------------
    // Stylesheet — strictly using ONLY Theme.listTokens
    // -------------------------------------------------------------------------
    const CSS = `
@keyframes dshApSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@keyframes dshApFadeIn {
  from { opacity: 0; transform: translateY(2px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes dshApSlideDown {
  from { opacity: 0; transform: translateY(-5px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes dshApPopoverIn {
  from {
    opacity: 0;
    transform: scale(0.96) translateY(-4px);
  }
  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

@keyframes dshApTooltipIn {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes dshApToastIn {
  from {
    opacity: 0;
    transform: translate(-50%, 8px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}

@keyframes dshApModalIn {
  from {
    opacity: 0;
    transform: scale(0.96) translateY(6px);
  }
  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

@keyframes dshApDropIndicator {
  from {
    opacity: 0;
    transform: scaleX(0.8);
  }
  to {
    opacity: 1;
    transform: scaleX(1);
  }
}

@keyframes dshApBackdropIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

/* A ring on its own layer: opacity + scale stay on the compositor, unlike a
   pulsing box-shadow, which would repaint the sidebar every frame. */
@keyframes dshApBadgeRing {
  0% {
    transform: scale(0.85);
    opacity: 0.8;
  }
  70%, 100% {
    transform: scale(2.2);
    opacity: 0;
  }
}

@keyframes dshApToastOut {
  from {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  to {
    opacity: 0;
    transform: translate(-50%, 6px);
  }
}

/* Appearance knobs resolve into these, so the panel only flips root attributes
   or CSS variables and the stylesheet never needs rebuilding. */
:root {
  --dshAp-tint-card: 7%;
  --dshAp-tint-border: 22%;
  --dshAp-tint-hover-card: 11%;
  --dshAp-tint-hover-border: 34%;
  --dshAp-tint-selected-card: 15%;
  --dshAp-tint-selected-border: 62%;
}

:root[data-dshap-intensity='soft'] {
  --dshAp-tint-card: 4%;
  --dshAp-tint-border: 14%;
  --dshAp-tint-hover-card: 7%;
  --dshAp-tint-hover-border: 24%;
  --dshAp-tint-selected-card: 9%;
  --dshAp-tint-selected-border: 44%;
}

:root[data-dshap-intensity='strong'] {
  --dshAp-tint-card: 12%;
  --dshAp-tint-border: 34%;
  --dshAp-tint-hover-card: 18%;
  --dshAp-tint-hover-border: 48%;
  --dshAp-tint-selected-card: 22%;
  --dshAp-tint-selected-border: 78%;
}

/* Row density: one root attribute, three heights. */
:root[data-dshap-density='compact'] .dshAp_row,
:root[data-dshap-density='compact'] .dshAp_wsRow {
  height: 28px;
}

:root[data-dshap-density='comfortable'] .dshAp_row,
:root[data-dshap-density='comfortable'] .dshAp_wsRow {
  height: 36px;
}

:root[data-dshap-density='compact'] .dshAp_actRow {
  padding-top: 4px;
  padding-bottom: 4px;
}

:root[data-dshap-density='comfortable'] .dshAp_actRow {
  padding-top: 9px;
  padding-bottom: 9px;
}

:root[data-dshap-density='compact'] .dshAp_priorityCard {
  padding: 6px 10px;
}

:root[data-dshap-density='comfortable'] .dshAp_priorityCard {
  padding: 10px 10px;
}

/* "Tint priority cards" off keeps the neutral surface for people who only want
   the header colored. */
:root[data-dshap-tint='off'] .dshAp_priorityCard {
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-border-l1);
}

:root[data-dshap-tint='off'] .dshAp_priorityCard:hover {
  background: var(--dsw-alias-interactive-bg-active);
  border-color: var(--dsw-alias-border-l2);
}

:root[data-dshap-tint='off'] .dshAp_priorityCardSelected {
  background: var(--dsw-alias-interactive-bg-active);
  border-color: var(--dsw-alias-border-l2);
}

.dshAp_root {
  box-sizing: border-box;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  color: var(--dsw-alias-label-primary);
  font-size: 13.5px;
  padding-right: 4px;
}

/* Expanding the rail into the full sidebar: one short fade, never on re-render. */
.dshAp_rootWide {
  animation: dshApFadeIn var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_rail {
  padding-right: 0;
  align-items: center;
  gap: 4px;
}

.dshAp_railBtn {
  position: relative;
  width: 36px;
  height: 36px;
  border-radius: var(--dsw-radius-sm);
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_railBtn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.dshAp_railBtnActive {
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 15%, transparent);
  color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_header {
  box-sizing: border-box;
  height: 32px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 4px 0 6px;
  margin-bottom: 2px;
  flex: none;
}

.dshAp_actHeader {
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  margin-bottom: 4px;
  animation: dshApSlideDown var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_headerTitle {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  margin-right: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dshAp_headerActions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.dshAp_iconBtn {
  position: relative;
  width: 26px;
  height: 26px;
  border-radius: var(--dsw-radius-sm);
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  flex: none;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_iconBtn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.dshAp_iconBtn:focus-visible,
.dshAp_row:focus-visible,
.dshAp_actRow:focus-visible,
.dshAp_menuItem:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}

.dshAp_bellBtnActive {
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 16%, transparent);
  color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_bellBtnActive:hover {
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 22%, transparent);
  color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_bellBadge {
  position: absolute;
  top: 3px;
  right: 3px;
  min-width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--dshAp-unread, var(--dshAp-accent, var(--dsw-alias-brand-primary)));
  box-shadow: 0 0 0 1.5px var(--dsw-specific-sidebar-fill);
  pointer-events: none;
}

.dshAp_bellBadgeWarn {
  background: var(--dshAp-pending, var(--dsw-alias-state-warn-primary));
}

.dshAp_bellBadgeWarn::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border: 1.5px solid var(--dshAp-pending, var(--dsw-alias-state-warn-primary));
  transform-origin: center;
  animation: dshApBadgeRing 2.4s var(--ds-ease-in-out) infinite;
  will-change: transform, opacity;
}

.dshAp_searchBar {
  flex: 1;
  min-width: 0;
  height: 28px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1);
  display: flex;
  align-items: center;
  padding: 0 6px;
  gap: 5px;
  animation: dshApSlideDown var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_searchBar:focus-within {
  border-color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_searchInput {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  line-height: 18px;
  padding: 0;
}

.dshAp_searchInput::placeholder {
  color: var(--dsw-alias-label-secondary);
  opacity: 0.72;
}

.dshAp_searchClear {
  width: 18px;
  height: 18px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  flex: none;
}

.dshAp_searchClear:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}

.dshAp_scrollArea {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-bottom: 14px;
  /* Same gutter the native session list reserves, so rows never shift. */
  scrollbar-gutter: stable;
}

.dshAp_toolbar, .dshAp_activityFilters {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 6px;
}

.dshAp_activityFilter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--dsw-radius-sm, 6px);
  white-space: nowrap;
}

.dshAp_activityFilters { flex-wrap: wrap; }
.dshAp_activityFilter { min-height: 25px; padding: 1px 6px; font-size: 11px; border-color: var(--dsw-alias-border-l1); }
.dshAp_activityFilter:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dshAp_activityFilter[aria-pressed=true] {
  color: var(--dsw-alias-label-primary);
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 13%, transparent);
  border-color: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 32%, var(--dsw-alias-border-l1));
}
.dshAp_activityFilter:focus-visible {
  outline: 2px solid var(--dshAp-accent, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.dshAp_filterCount { color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }

.dshAp_treeContainer {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dshAp_viewFadeIn {
  animation: dshApFadeIn var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_exits {
  contain: strict;
  pointer-events: none;
  position: absolute;
  inset: 0;
  overflow: clip;
}

/* Codex Pinned Header above Projects */
.dshAp_pinnedTopSection {
  display: flex;
  flex-direction: column;
  margin-bottom: 4px;
}

.dshAp_pinnedTopHeader {
  height: 28px;
  padding: 0 4px 0 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 500;
  user-select: none;
}

.dshAp_pinnedTopToggleBtn {
  border: none;
  background: transparent;
  padding: 2px 4px;
  border-radius: var(--dsw-radius-xs);
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dshAp_pinnedTopToggleBtn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.dshAp_pinnedTopTitle {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dshAp-pinned, var(--dshAp-accent, var(--dsw-alias-brand-primary)));
  letter-spacing: 0.01em;
}

.dshAp_subHeaderActions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  flex: none;
}

.dshAp_subHeaderCount {
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-interactive-bg-active);
  color: var(--dsw-alias-label-secondary);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 17px;
  text-align: center;
  flex: none;
  box-sizing: border-box;
}

/* Codex "项目 ⌄" Section Header */
.dshAp_projectsHeader {
  box-sizing: border-box;
  height: 30px;
  padding: 0 4px 0 8px;
  margin-top: 4px;
  margin-bottom: 2px;
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--dsw-alias-label-secondary);
  user-select: none;
}

.dshAp_projectsToggleBtn {
  border: none;
  background: transparent;
  padding: 2px 4px;
  border-radius: var(--dsw-radius-xs);
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dshAp_projectsToggleBtn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.dshAp_projectsHeaderActions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.dshAp_miniBtn {
  width: 22px;
  height: 22px;
  border-radius: var(--dsw-radius-xs);
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_miniBtn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

/* Workspace Group Row */
.dshAp_wsGroup {
  display: flex;
  flex-direction: column;
  position: relative;
}

.dshAp_dropBefore::before,
.dshAp_dropAfter::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  height: 2px;
  border-radius: 2px;
  background: var(--dshAp-accent, var(--dsw-alias-brand-primary));
  pointer-events: none;
  z-index: 3;
  animation: dshApDropIndicator var(--ds-transition-duration-fast) var(--ds-ease-in-out);
  transform-origin: center;
}

.dshAp_dropBefore::before { top: -1px; }
.dshAp_dropAfter::after { bottom: -1px; }

.dshAp_wsRow {
  height: 32px;
  padding: 0 6px 0 calc(8px + var(--dsh-ws-indent, 0px));
  border-radius: var(--dsw-radius-sm);
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
  color: var(--dsw-alias-label-primary);
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_wsRow:hover,
.dshAp_wsRowMenuOpen {
  background: var(--dsw-alias-interactive-bg-hover);
}

.dshAp_wsIconWrap {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-secondary);
  flex: none;
}

.dshAp_wsIconActive {
  color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_wsChevron {
  display: none;
}

.dshAp_wsRow:hover .dshAp_wsChevron,
.dshAp_wsRowMenuOpen .dshAp_wsChevron {
  display: inline-flex;
}

.dshAp_wsRow:hover .dshAp_wsFolder,
.dshAp_wsRowMenuOpen .dshAp_wsFolder {
  display: none;
}

.dshAp_wsTitle {
  flex: 1;
  min-width: 0;
  font-size: 13.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dshAp_wsHoverActions {
  display: none;
  align-items: center;
  gap: 1px;
  flex: none;
}

.dshAp_wsRow:hover .dshAp_wsHoverActions,
.dshAp_wsRowMenuOpen .dshAp_wsHoverActions {
  display: inline-flex;
}

/* Session Row (Workspace & Pinned Space) */
.dshAp_row {
  position: relative;
  height: 32px;
  padding: 0 6px 0 calc(8px + var(--dsh-ws-indent, 0px));
  border-radius: var(--dsw-radius-sm);
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  user-select: none;
  color: var(--dsw-alias-label-primary);
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_rowIndented {
  padding-left: calc(18px + var(--dsh-ws-indent, 0px));
}

.dshAp_row:hover,
.dshAp_rowMenuOpen {
  background: var(--dsw-alias-interactive-bg-hover);
}

.dshAp_rowSelected {
  background: var(--dsw-alias-interactive-bg-active);
  font-weight: 500;
}

.dshAp_rowSelected:hover {
  background: var(--dsw-alias-interactive-bg-active);
}

.dshAp_rowArchived {
  opacity: 0.62;
}

.dshAp_leadCell {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  color: var(--dsw-alias-label-secondary);
}

.dshAp_rowTitle {
  flex: 1;
  min-width: 0;
  font-size: 13.5px;
  line-height: 20px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (hover: hover) {
  .dshAp_row:hover .dshAp_rowTitle,
  .dshAp_rowMenuOpen .dshAp_rowTitle {
    text-overflow: clip;
  }
}

.dshAp_rowTitle[data-scrolled] {
  mask-image: linear-gradient(90deg, transparent, #000 12px);
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 12px);
}

.dshAp_rowTitle[data-clipped] {
  mask-image: linear-gradient(270deg, transparent, #000 12px);
  -webkit-mask-image: linear-gradient(270deg, transparent, #000 12px);
}

.dshAp_rowTitle[data-scrolled][data-clipped] {
  mask-image: linear-gradient(90deg, transparent, #000 12px calc(100% - 12px), transparent);
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 12px calc(100% - 12px), transparent);
}

.dshAp_rowTitleUnread {
  font-weight: 600;
}

.dshAp_wsSourceTag {
  max-width: 96px;
  padding: 1px 6px;
  border-radius: var(--dsw-radius-xs);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}

.dshAp_rowTail {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
}

.dshAp_rowHoverActions {
  display: none;
  align-items: center;
  gap: 1px;
  flex: none;
}

.dshAp_row:hover .dshAp_rowTailHideOnHover,
.dshAp_rowMenuOpen .dshAp_rowTailHideOnHover {
  display: none;
}

.dshAp_row:hover .dshAp_rowHoverActions,
.dshAp_rowMenuOpen .dshAp_rowHoverActions {
  display: inline-flex;
}

.dshAp_emptyHint {
  padding: 4px 10px 6px calc(24px + var(--dsh-ws-indent, 0px));
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary);
  opacity: 0.72;
  user-select: none;
}

.dshAp_overflowBtn {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 26px;
  height: 26px;
  padding: 0 10px 0 calc(26px + var(--dsh-ws-indent, 0px));
  text-align: left;
  cursor: pointer;
  border-radius: var(--dsw-radius-sm);
  opacity: 0.85;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_overflowBtn:hover {
  opacity: 1;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}

.dshAp_dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
}

.dshAp_dotUnread {
  background: var(--dshAp-unread, var(--dshAp-accent, var(--dsw-alias-brand-primary)));
}

.dshAp_dotWarn {
  background: var(--dshAp-pending, var(--dsw-alias-state-warn-primary));
}

.dshAp_spinner {
  animation: dshApSpin 0.95s linear infinite;
  color: var(--dsw-alias-label-secondary);
  flex: none;
  display: inline-flex;
}

.dshAp_spinnerAccent {
  color: var(--dshAp-running, var(--dshAp-accent, var(--dsw-alias-brand-primary)));
}

/* Pin glyphs (workspace-pinned rows and the Pinned header) follow the pinned
   state color, falling back to the accent. */
.dshAp_pinGlyph {
  color: var(--dshAp-pinned, var(--dshAp-accent, var(--dsw-alias-brand-primary)));
  display: inline-flex;
  align-items: center;
  flex: none;
}

/* Codex-Style Activity View */
.dshAp_actSection {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 10px;
}

.dshAp_actGroupTitle {
  height: 24px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
  user-select: none;
}

/* The Priority header is the one section label that carries the accent, so the
   triage area is identifiable at a glance instead of blending into the feed. */
.dshAp_actGroupTitleAccent {
  color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_priorityCard {
  position: relative;
  border-radius: var(--dsw-radius-md);
  padding: 8px 10px;
  margin: 0 2px;
  /* Tinted by the accent rather than sitting on a neutral layer, so a custom
     color actually shows up in the Priority area (not only when selected). */
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) var(--dshAp-tint-card), var(--dsw-alias-bg-layer-2));
  border: 1px solid color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) var(--dshAp-tint-border), var(--dsw-alias-border-l1));
  display: flex;
  flex-direction: column;
  gap: 3px;
  cursor: pointer;
  user-select: none;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_priorityCard:hover {
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) var(--dshAp-tint-hover-card), var(--dsw-alias-bg-layer-2));
  border-color: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) var(--dshAp-tint-hover-border), var(--dsw-alias-border-l1));
}

.dshAp_priorityCardSelected {
  border-color: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) var(--dshAp-tint-selected-border), var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) var(--dshAp-tint-selected-card), var(--dsw-alias-bg-layer-1));
}

.dshAp_actRow {
  position: relative;
  border-radius: var(--dsw-radius-sm);
  padding: 7px 8px;
  margin: 0 2px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  cursor: pointer;
  user-select: none;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_actRow:hover,
.dshAp_actRowMenuOpen {
  background: var(--dsw-alias-interactive-bg-hover);
}

.dshAp_actRowSelected {
  background: var(--dsw-alias-interactive-bg-active);
}

.dshAp_actTopLine {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dshAp_actTitle {
  flex: 1;
  min-width: 0;
  font-size: 13.5px;
  line-height: 19px;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dshAp_actTitleUnread {
  font-weight: 600;
}

.dshAp_actWsName {
  max-width: 38%;
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: none;
}

.dshAp_actSubLine {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary);
  min-width: 0;
}

.dshAp_actWorkspace {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dshAp_actStatus { flex: none; font-variant-numeric: tabular-nums; }

.dshAp_actSnippet {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  word-break: break-word;
}

.dshAp_actHoverMenuBtn {
  display: none;
}

.dshAp_actRow:hover .dshAp_actHoverMenuBtn,
.dshAp_actRow:focus-within .dshAp_actHoverMenuBtn,
.dshAp_actRowMenuOpen .dshAp_actHoverMenuBtn,
.dshAp_priorityCard:hover .dshAp_actHoverMenuBtn,
.dshAp_priorityCard:focus-within .dshAp_actHoverMenuBtn {
  display: inline-flex;
}

.dshAp_emptyBlock {
  padding: 28px 14px;
  text-align: center;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.dshAp_linkBtn {
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  border-radius: var(--dsw-radius-sm);
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}

.dshAp_linkBtn:hover {
  background: var(--dsw-alias-bg-layer-2);
}

.dshAp_popover {
  position: fixed;
  z-index: 9000;
  min-width: 208px;
  max-width: 286px;
  padding: 5px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-overlay);
  border: 1px solid var(--dsw-alias-border-l1);
  box-shadow: 0 10px 28px color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent);
  color: var(--dsw-alias-label-primary);
  display: flex;
  flex-direction: column;
  gap: 1px;
  box-sizing: border-box;
  transform-origin: top right;
  animation: dshApPopoverIn var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_menuSectionLabel {
  padding: 5px 10px 3px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  user-select: none;
}

.dshAp_menuSep {
  height: 1px;
  margin: 4px 6px;
  background: var(--dsw-alias-border-l1);
}

.dshAp_menuItem {
  width: 100%;
  min-height: 31px;
  padding: 4px 10px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 19px;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  box-sizing: border-box;
}

.dshAp_menuItem:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}

.dshAp_menuItem:disabled {
  opacity: 0.42;
  cursor: default;
}

.dshAp_menuItemDanger {
  color: var(--dsw-alias-state-error-primary);
}

.dshAp_menuItemIcon {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-secondary);
  flex: none;
}

.dshAp_menuItemDanger .dshAp_menuItemIcon {
  color: var(--dsw-alias-state-error-primary);
}

.dshAp_menuItemText {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dshAp_menuItemCheck {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-primary);
  flex: none;
}

.dshAp_tooltip {
  position: fixed;
  z-index: 9200;
  padding: 5px 9px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-base);
  font-size: 12px;
  line-height: 17px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  pointer-events: none;
  white-space: nowrap;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--dsw-alias-label-primary) 22%, transparent);
  animation: dshApTooltipIn var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_tooltipKbd {
  padding: 1px 5px;
  border-radius: var(--dsw-radius-xs);
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 18%, transparent);
  font-size: 11px;
  font-family: inherit;
}

.dshAp_toast {
  position: fixed;
  bottom: 22px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9600;
  padding: 8px 14px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-overlay);
  border: 1px solid var(--dsw-alias-border-l1);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  animation: dshApToastIn var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_toastLeaving {
  animation: dshApToastOut var(--ds-transition-duration-fast) var(--ds-ease-in-out) forwards;
}

.dshAp_modalBackdrop {
  position: fixed;
  inset: 0;
  z-index: 9500;
  background: var(--dsw-alias-bg-mask-1);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  animation: dshApBackdropIn var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_modalCard {
  width: 100%;
  max-width: 420px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-overlay);
  border: 1px solid var(--dsw-alias-border-l1);
  padding: 18px;
  box-shadow: 0 18px 42px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent);
  color: var(--dsw-alias-label-primary);
  display: flex;
  flex-direction: column;
  gap: 12px;
  animation: dshApModalIn var(--ds-transition-duration) var(--ds-ease-in-out);
}

.dshAp_modalTitle {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
}

.dshAp_modalDesc {
  font-size: 13px;
  line-height: 19px;
  color: var(--dsw-alias-label-secondary);
  margin: 0;
}

.dshAp_modalInput {
  width: 100%;
  box-sizing: border-box;
  height: 34px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  padding: 0 10px;
  font-size: 13.5px;
  outline: none;
}

.dshAp_modalInput:focus {
  border-color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_dirList {
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dshAp_modalError {
  font-size: 12px;
  color: var(--dsw-alias-state-error-primary);
}

.dshAp_modalFooter {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.dshAp_btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--dsw-radius-sm);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}

.dshAp_btn:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2);
}

.dshAp_btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.dshAp_btnPrimary {
  border-color: transparent;
  background: var(--dshAp-accent, var(--dsw-alias-brand-primary));
  color: var(--dshAp-accent-contrast, var(--dsw-alias-bg-base));
}

.dshAp_btnDanger {
  border-color: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-state-error-primary);
}

/* ---------------------------------------------------------------------------
   Appearance panel (opened from the sidebar's own settings menu). A wide,
   scrollable card that reuses the modal shell and the plugin's swatch styles.
   --------------------------------------------------------------------------- */
.dshAp_appearanceCard {
  max-width: 620px;
  padding: 0;
  gap: 0;
  max-height: min(760px, calc(100vh - 48px));
}

.dshAp_appearanceHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 10px;
}

.dshAp_appearanceBody {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 4px 20px 12px;
  overflow-y: auto;
  min-height: 0;
}

.dshAp_appearanceSection {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dshAp_appearanceSectionTitle {
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  letter-spacing: 0.02em;
  color: var(--dsw-alias-label-secondary);
}

.dshAp_appearanceHint {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}

.dshAp_paletteTabs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

/* The custom hex field rides on the palette-tab row, so the swatch row below
   stays a pure colour strip. */
.dshAp_paletteTabs .dshAp_accentHex {
  margin-left: auto;
}

.dshAp_paletteTab {
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}

.dshAp_paletteTab:hover {
  color: var(--dsw-alias-label-primary);
}

.dshAp_paletteTabActive {
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 14%, transparent);
  border-color: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 40%, transparent);
  color: var(--dsw-alias-label-primary);
}

.dshAp_segmented {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1);
  align-self: flex-start;
}

.dshAp_segment {
  border: none;
  background: transparent;
  border-radius: calc(var(--dsw-radius-sm) - 2px);
  padding: 4px 12px;
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}

.dshAp_segment:hover {
  color: var(--dsw-alias-label-primary);
}

.dshAp_segmentActive {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent);
}

.dshAp_optionRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dshAp_optionLabel {
  font-size: 13px;
  line-height: 20px;
}

.dshAp_stateRow {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dshAp_stateLabel {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  line-height: 20px;
}

.dshAp_chip {
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  flex: none;
}

.dshAp_chip:hover {
  color: var(--dsw-alias-label-primary);
}

.dshAp_chipActive {
  border-color: transparent;
  background: color-mix(in srgb, var(--dshAp-accent, var(--dsw-alias-brand-primary)) 16%, transparent);
  color: var(--dsw-alias-label-primary);
}

.dshAp_switch {
  position: relative;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-bg-layer-2);
  cursor: pointer;
  flex: none;
  padding: 0;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: var(--dsw-alias-switch-thumb, var(--dsw-alias-bg-base));
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent);
  transition: transform var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

.dshAp_switchOn {
  background: var(--dshAp-accent, var(--dsw-alias-brand-primary));
  border-color: transparent;
}

.dshAp_switchOn::after {
  transform: translateX(16px);
}

.dshAp_cssInput {
  width: 100%;
  min-height: 78px;
  resize: vertical;
  box-sizing: border-box;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  line-height: 18px;
  outline: none;
}

.dshAp_cssInput:focus {
  border-color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_advancedActions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dshAp_appearanceCard .dshAp_modalFooter {
  padding: 12px 20px 16px;
  margin-top: 0;
}

/* Single-list ("In one list") section header above every session row. */
.dshAp_flatHeader {
  box-sizing: border-box;
  height: 26px;
  padding: 0 4px 0 8px;
  margin: 2px 0 3px;
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 600;
  user-select: none;
}

/* DSH General-settings row (settings.general.item): sidebar accent color.
   Mirrors the shell's own rows — .5px hairline, 16px rhythm, 14/20 title and
   12/18 secondary description — so it reads as a built-in preference. */
.dshAp_accentRow {
  box-sizing: border-box;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
  padding: 16px 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dshAp_accentTitle {
  font-size: 14px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
}

.dshAp_accentDesc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}

.dshAp_accentControls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

/* Swatches wrap as one block, so the hex field keeps its place at the end of
   the row instead of drifting between two swatch lines. */
.dshAp_swatchRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.dshAp_swatch {
  position: relative;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  padding: 0;
  border: 0.5px solid var(--dsw-alias-border-l3);
  background: transparent;
  cursor: pointer;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-bg-base);
  transition: transform var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}

@media (hover: hover) {
  .dshAp_swatch:hover {
    transform: scale(1.08);
  }
}

.dshAp_swatch:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}

.dshAp_swatchActive {
  border-color: transparent;
  box-shadow: 0 0 0 1px var(--dsw-alias-border-l4);
}

.dshAp_swatchFollow {
  background: var(--dsw-alias-brand-primary);
}

/* The custom swatch is the native picker's trigger, so its fill is the palette
   wheel rather than a color: it reads as "anything else". */
.dshAp_swatchCustom {
  background: conic-gradient(from 210deg, #ff6b6b, #ffd166, #4ade80, #38bdf8, #a78bfa, #f472b6, #ff6b6b);
}

.dshAp_accentHex {
  box-sizing: border-box;
  width: 96px;
  height: 28px;
  padding: 0 8px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  line-height: 26px;
  outline: none;
}

.dshAp_accentHex::placeholder {
  color: var(--dsw-alias-label-secondary);
  opacity: 0.72;
}

.dshAp_accentHex:focus {
  border-color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
}

.dshAp_accentHexInvalid,
.dshAp_accentHexInvalid:focus {
  border-color: var(--dsw-alias-state-error-primary);
}

.dshAp_accentError {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-state-error-primary);
}

/* Text-button that opens the full appearance panel from the DSH settings row. */
.dshAp_linkBtn {
  align-self: flex-start;
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dshAp-accent, var(--dsw-alias-brand-primary));
  cursor: pointer;
}

.dshAp_linkBtn:hover {
  text-decoration: underline;
}

/* The native color input only exists as the picker's anchor: 1px, invisible,
   never focusable by tab so the swatch stays the single keyboard stop. */
.dshAp_colorInput {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
  border: none;
  padding: 0;
}

@media (prefers-reduced-motion: reduce) {
  .dshAp_popover,
  .dshAp_tooltip,
  .dshAp_toast,
  .dshAp_modalBackdrop,
  .dshAp_modalCard,
  .dshAp_toastLeaving,
  .dshAp_rootWide,
  .dshAp_viewFadeIn,
  .dshAp_header,
  .dshAp_actHeader,
  .dshAp_searchBar,
  .dshAp_bellBadgeWarn::after,
  .dshAp_dropBefore::before,
  .dshAp_dropAfter::after {
    animation: none;
  }

  .dshAp_row,
  .dshAp_wsRow,
  .dshAp_actRow,
  .dshAp_priorityCard,
  .dshAp_iconBtn,
  .dshAp_railBtn,
  .dshAp_miniBtn,
  .dshAp_searchClear,
  .dshAp_swatch {
    transition: none;
  }
}
`

    // -------------------------------------------------------------------------
    // Clean Inline SVG Icons
    // -------------------------------------------------------------------------
    function IconBell({ size = 16, filled = false }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M8 2.25C5.93 2.25 4.25 3.93 4.25 6v2.35c0 .62-.25 1.21-.68 1.65L2.75 10.8h10.5l-.82-.8a2.33 2.33 0 0 1-.68-1.65V6c0-2.07-1.68-3.75-3.75-3.75Z',
          stroke: 'currentColor',
          strokeWidth: '1.35',
          strokeLinejoin: 'round',
          fill: filled ? 'color-mix(in srgb, currentColor 18%, transparent)' : 'none',
        }),
        h('path', {
          d: 'M6.5 12.5a1.6 1.6 0 0 0 3 0',
          stroke: 'currentColor',
          strokeWidth: '1.35',
          strokeLinecap: 'round',
        }),
      )
    }

    function IconPin({ size = 14, filled = false }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M9.8 2.3 13.7 6.2l-1.5 1.5-.9-.3-2.5 2.5.4 2.1-1.1 1.1-2.5-2.5-2.9 2.9-.7-.7 2.9-2.9-2.5-2.5L3.5 6.3l2.1.4 2.5-2.5-.3-.9 2-1Z',
          stroke: 'currentColor',
          strokeWidth: '1.25',
          strokeLinejoin: 'round',
          fill: filled ? 'currentColor' : 'none',
        }),
      )
    }

    function IconFolder({ size = 15, open = false }) {
      return open
        ? h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', {
            d: 'M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.2 1.4h5.5A1.2 1.2 0 0 1 14 5.6v1.1H3.4L2 12V4.2Z',
            stroke: 'currentColor',
            strokeWidth: '1.3',
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M2 12.2 3.5 7h10.8l-1.4 5.2a1 1 0 0 1-.96.74H2.95A.95.95 0 0 1 2 12.2Z',
            stroke: 'currentColor',
            strokeWidth: '1.3',
            strokeLinejoin: 'round',
          }),
        )
        : h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', {
            d: 'M2.25 4.25A1.25 1.25 0 0 1 3.5 3h2.85l1.3 1.5h4.85a1.25 1.25 0 0 1 1.25 1.25v6a1.25 1.25 0 0 1-1.25 1.25h-9a1.25 1.25 0 0 1-1.25-1.25v-7.5Z',
            stroke: 'currentColor',
            strokeWidth: '1.3',
            strokeLinejoin: 'round',
          }),
        )
    }

    function IconChevron({ size = 12, expanded = false }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 12 12',
        fill: 'none',
        'aria-hidden': 'true',
        style: {
          transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
          transition: 'transform var(--ds-transition-duration) var(--ds-ease-in-out)',
        },
      }, h('path', {
        d: 'M4.25 2.5 7.75 6l-3.5 3.5',
        stroke: 'currentColor',
        strokeWidth: '1.4',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function IconArrowLeft({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M12.5 8H3.5M7 4.5 3.5 8 7 11.5', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function IconSearch({ size = 15 }) {
      if (NativeSearchIcon) return h(NativeSearchIcon, { size })
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: '7.1', cy: '7.1', r: '4.4', stroke: 'currentColor', strokeWidth: '1.35' }),
        h('path', { d: 'm10.5 10.5 3 3', stroke: 'currentColor', strokeWidth: '1.35', strokeLinecap: 'round' }),
      )
    }

    function IconPlus({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M8 3.25v9.5M3.25 8h9.5', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round' }),
      )
    }

    function IconDots({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: '3.5', cy: '8', r: '1.15', fill: 'currentColor' }),
        h('circle', { cx: '8', cy: '8', r: '1.15', fill: 'currentColor' }),
        h('circle', { cx: '12.5', cy: '8', r: '1.15', fill: 'currentColor' }),
      )
    }

    function IconSliders({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M2.5 5h11M2.5 11h11', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round' }),
        h('circle', { cx: '6', cy: '5', r: '1.7', fill: 'var(--dsw-alias-bg-base)', stroke: 'currentColor', strokeWidth: '1.3' }),
        h('circle', { cx: '10.2', cy: '11', r: '1.7', fill: 'var(--dsw-alias-bg-base)', stroke: 'currentColor', strokeWidth: '1.3' }),
      )
    }

    function IconCheck({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'm3.3 8.3 3 3 6.4-6.6', stroke: 'currentColor', strokeWidth: '1.55', strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function IconPalette({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M8 2.3a5.7 5.7 0 1 0 0 11.4c.86 0 1.35-.58 1.35-1.25 0-.38-.15-.66-.34-.89a1.5 1.5 0 0 1-.28-.83c0-.69.56-1.18 1.27-1.18h.87c1.17 0 2.03-.86 2.03-2A5.3 5.3 0 0 0 8 2.3Z',
          stroke: 'currentColor',
          strokeWidth: '1.15',
          strokeLinejoin: 'round',
        }),
        h('circle', { cx: '5.5', cy: '6.2', r: '0.85', fill: 'currentColor' }),
        h('circle', { cx: '8.4', cy: '4.9', r: '0.85', fill: 'currentColor' }),
        h('circle', { cx: '4.9', cy: '9.1', r: '0.85', fill: 'currentColor' }),
      )
    }

    function IconClose({ size = 12 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'm3 3 6 6M9 3l-6 6', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round' }),
      )
    }

    function IconSpinner({ size = 13.5, accent = true }) {
      return h('span', { className: `dshAp_spinner${accent ? ' dshAp_spinnerAccent' : ''}`, 'aria-hidden': 'true' },
        h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none' },
          h('circle', {
            cx: '8',
            cy: '8',
            r: '5.75',
            stroke: 'currentColor',
            strokeOpacity: '0.24',
            strokeWidth: '1.6',
          }),
          h('path', {
            d: 'M8 2.25a5.75 5.75 0 0 1 5.75 5.75',
            stroke: 'currentColor',
            strokeWidth: '1.6',
            strokeLinecap: 'round',
          }),
        ),
      )
    }

    function IconEdit({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M10.9 2.6a1.4 1.4 0 0 1 2 2l-7.2 7.2-2.7.7.7-2.7 7.2-7.2Z', stroke: 'currentColor', strokeWidth: '1.25', strokeLinejoin: 'round' }),
      )
    }

    function IconBranch({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: '4.5', cy: '4', r: '1.6', stroke: 'currentColor', strokeWidth: '1.25' }),
        h('circle', { cx: '11.5', cy: '5.5', r: '1.6', stroke: 'currentColor', strokeWidth: '1.25' }),
        h('circle', { cx: '4.5', cy: '12', r: '1.6', stroke: 'currentColor', strokeWidth: '1.25' }),
        h('path', { d: 'M4.5 5.6v4.8M11.5 7.1c0 2-1.8 2.4-4 2.4H4.5', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round' }),
      )
    }

    function IconArchive({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: '2.2', y: '2.8', width: '11.6', height: '2.8', rx: '0.8', stroke: 'currentColor', strokeWidth: '1.25' }),
        h('path', { d: 'M3.2 5.6v6.6c0 .6.5 1 1 1h7.6c.5 0 1-.4 1-1V5.6M6.5 8.5h3', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round' }),
      )
    }

    function IconCopy({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: '5.4', y: '5.4', width: '7.8', height: '7.8', rx: '1.4', stroke: 'currentColor', strokeWidth: '1.25' }),
        h('path', { d: 'M3.5 10.4H3a1.2 1.2 0 0 1-1.2-1.2V3A1.2 1.2 0 0 1 3 1.8h6.2A1.2 1.2 0 0 1 10.4 3v.5', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round' }),
      )
    }

    function IconTrash({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3 4.5h10M6.2 4.5V3.2c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.3M4.3 4.5l.6 8.3c0 .6.5 1 1.1 1h4c.6 0 1.1-.4 1.1-1l.6-8.3', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function IconClock({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: '8', cy: '8', r: '5.5', stroke: 'currentColor', strokeWidth: '1.25' }),
        h('path', { d: 'M8 5v3.2l2.2 1.4', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function IconMailDot({ size = 14, unread = false }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', {
          cx: '8',
          cy: '8',
          r: '4.5',
          stroke: 'currentColor',
          strokeWidth: '1.35',
          fill: unread ? 'currentColor' : 'none',
        }),
      )
    }

    // -------------------------------------------------------------------------
    // Native-matching FLIP AnimatedRows Component
    // -------------------------------------------------------------------------
    function sameRowKeys(prev, next) {
      if (prev.length !== next.length) return false
      for (let i = 0; i < prev.length; i++) {
        if (prev[i] !== next[i]) return false
      }
      return true
    }

    function rowIntersects(rect, viewport) {
      return rect.bottom > viewport.top && rect.top < viewport.bottom && rect.right > viewport.left && rect.left < viewport.right
    }

    class AnimatedRows extends Component {
      armed = false
      listRef = createRef()
      overlayRef = createRef()
      movements = new Map()
      exits = new Map()

      getSnapshotBeforeUpdate(prevProps) {
        const list = this.listRef.current
        if (
          !this.armed ||
          sameRowKeys(prevProps.rowKeys || [], this.props.rowKeys || []) ||
          prevProps.resetKey !== this.props.resetKey ||
          prevProps.ready === false ||
          this.props.ready === false ||
          list === null ||
          typeof list.animate !== 'function' ||
          (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        ) {
          return null
        }
        const viewport = list.getBoundingClientRect()
        const positions = this.readPositions()
        const nextKeys = new Set(this.props.rowKeys || [])
        const removed = new Map()
        for (const [key, row] of positions) {
          if (nextKeys.has(key) || !rowIntersects(row.rect, viewport)) continue
          const clone = row.element.cloneNode(true)
          clone.removeAttribute('data-row-key')
          clone.inert = true
          clone.style.setProperty('--dsh-ws-indent', getComputedStyle(row.element).getPropertyValue('--dsh-ws-indent'))
          removed.set(key, { ...row, element: clone })
        }
        return { positions, removed }
      }

      componentDidUpdate(prevProps, _prevState, snapshot) {
        if (snapshot === null) {
          if (
            !sameRowKeys(prevProps.rowKeys || [], this.props.rowKeys || []) ||
            prevProps.resetKey !== this.props.resetKey ||
            prevProps.ready !== this.props.ready
          ) {
            this.clear()
          }
          return
        }
        this.cancelMovements()
        const list = this.listRef.current
        const overlay = this.overlayRef.current
        if (!list || !overlay) return
        const viewport = list.getBoundingClientRect()
        const origin = overlay.getBoundingClientRect()
        const positions = this.readPositions()

        for (const [key, row] of positions) {
          this.removeExit(key)
          const prevRow = snapshot.positions.get(key)
          if (!rowIntersects(row.rect, viewport) && (prevRow === undefined || !rowIntersects(prevRow.rect, viewport))) continue
          if (prevRow === undefined) {
            this.move(row.element, [{ opacity: 0 }, { opacity: 1 }], ROW_FADE_MS)
            continue
          }
          const dx = prevRow.rect.left - row.rect.left
          const dy = prevRow.rect.top - row.rect.top
          if (dx === 0 && dy === 0 && prevRow.opacity === 1) continue
          this.move(row.element, [
            { transform: `translate(${dx}px, ${dy}px)`, opacity: prevRow.opacity },
            { transform: 'translate(0, 0)', opacity: 1 },
          ], ROW_GLIDE_MS)
        }

        for (const [key, row] of snapshot.removed) {
          const { element } = row
          this.removeExit(key)
          Object.assign(element.style, {
            position: 'absolute',
            margin: '0',
            transform: 'none',
            boxSizing: 'border-box',
            left: `${row.rect.left - origin.left}px`,
            top: `${row.rect.top - origin.top}px`,
            width: `${row.rect.width}px`,
            height: `${row.rect.height}px`,
          })
          element.style.willChange = 'opacity'
          overlay.append(element)
          const animation = element.animate([{ opacity: row.opacity }, { opacity: 0 }], {
            duration: ROW_FADE_MS,
            easing: ROW_EASING,
            fill: 'forwards',
          })
          this.exits.set(key, { element, animation })
          animation.onfinish = () => { this.removeExit(key) }
        }
      }

      componentWillUnmount() {
        this.clear()
      }

      readPositions() {
        const rows = this.listRef.current ? this.listRef.current.querySelectorAll('[data-row-key]') : []
        return new Map(Array.from(rows, (element) => [
          element.dataset.rowKey,
          {
            element,
            rect: element.getBoundingClientRect(),
            opacity: this.movements.has(element) ? Number(getComputedStyle(element).opacity) : 1,
          },
        ]))
      }

      move(element, keyframes, duration) {
        // Promote before the first frame so the row animates on its own layer
        // instead of repainting the list.
        element.style.willChange = 'transform, opacity'
        const animation = element.animate(keyframes, {
          duration,
          easing: ROW_EASING,
        })
        this.movements.set(element, animation)
        animation.onfinish = () => {
          element.style.willChange = ''
          this.movements.delete(element)
          animation.cancel()
        }
      }

      cancelMovements() {
        for (const [element, anim] of this.movements) {
          anim.onfinish = null
          anim.cancel()
          element.style.willChange = ''
        }
        this.movements.clear()
      }

      removeExit(key) {
        const exit = this.exits.get(key)
        if (!exit) return
        exit.animation.onfinish = null
        exit.animation.cancel()
        exit.element.remove()
        this.exits.delete(key)
      }

      clear() {
        this.cancelMovements()
        for (const key of this.exits.keys()) this.removeExit(key)
      }

      render() {
        return h(Fragment, null,
          h('div', {
            ref: this.listRef,
            className: this.props.className,
            role: 'tree',
            'aria-label': this.props.label,
            onPointerDownCapture: () => { this.armed = true },
            onKeyDownCapture: () => { this.armed = true },
          }, this.props.children),
          h('div', {
            ref: this.overlayRef,
            className: 'dshAp_exits',
            'aria-hidden': 'true',
          }),
        )
      }
    }

    // -------------------------------------------------------------------------
    // Title Marquee on Hover (native DSH feel)
    // -------------------------------------------------------------------------
    const raf = (cb) => (typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(cb)
      : setTimeout(() => cb(Date.now()), 16))
    const caf = (handle) => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
      else clearTimeout(handle)
    }

    /** Drive the fade masks the stylesheet keys off data-scrolled/data-clipped. */
    function markTitleEdges(el) {
      if (!el) return
      const max = el.scrollWidth - el.clientWidth
      if (el.scrollLeft > 1) el.dataset.scrolled = ''
      else delete el.dataset.scrolled
      if (max > 1 && el.scrollLeft < max - 1) el.dataset.clipped = ''
      else delete el.dataset.clipped
    }

    function useTitleMarquee(titleRef) {
      const frame = useRef(0)
      useEffect(() => () => {
        caf(frame.current)
        const el = titleRef.current
        if (el) {
          delete el.dataset.scrolled
          delete el.dataset.clipped
        }
      }, [titleRef])
      return useMemo(() => ({
        enter: () => {
          const el = titleRef.current
          if (!el) return
          const range = el.scrollWidth - el.clientWidth
          if (range <= 8) {
            markTitleEdges(el)
            return
          }
          markTitleEdges(el)
          if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            el.scrollLeft = range
            markTitleEdges(el)
            return
          }
          caf(frame.current)
          let prev
          let pos = 0
          const step = (time) => {
            pos += prev === undefined ? 0 : (time - prev) * 0.03
            prev = time
            el.scrollLeft = Math.min(pos, range)
            markTitleEdges(el)
            if (pos < range) frame.current = raf(step)
          }
          frame.current = raf(step)
        },
        leave: () => {
          caf(frame.current)
          const el = titleRef.current
          if (!el) return
          el.scrollLeft = 0
          delete el.dataset.scrolled
          delete el.dataset.clipped
        },
      }), [titleRef])
    }

    // -------------------------------------------------------------------------
    // Lightweight Observable Store Helper
    // -------------------------------------------------------------------------
    // Unvalidated on read so writes keep keys owned by other plugins.
    function loadNativeWorkspaceView() {
      if (typeof localStorage === 'undefined') return {}
      try {
        const raw = localStorage.getItem(DSH_NATIVE_VIEW_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
        }
      } catch (_err) {}
      return {}
    }

    function pickChoice(value, allowed, fallback) {
      return allowed.includes(value) ? value : fallback
    }

    function pickPlainObject(value, fallback) {
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? { ...value } : fallback
    }

    /** Mirror a group-expansion change into the native view record. */
    function writeNativeGroupExpansion(groupExpansion) {
      if (typeof localStorage === 'undefined') return
      try {
        const current = loadNativeWorkspaceView()
        localStorage.setItem(DSH_NATIVE_VIEW_KEY, JSON.stringify({ ...current, groupExpansion }))
      } catch (_err) {}
    }

    function createMiniStore(initialValue, storageKey) {
      let state = initialValue
      if (storageKey && typeof localStorage !== 'undefined') {
        try {
          const raw = localStorage.getItem(storageKey)
          if (raw) {
            const parsed = JSON.parse(raw)
            if (parsed !== null && typeof parsed === 'object') {
              state = {
                ...initialValue,
                projectsExpanded: parsed.projectsExpanded !== false,
                groupBy: pickChoice(parsed.groupBy, ['workspace', 'workspace-tree', 'flat'], initialValue.groupBy),
                orderBy: pickChoice(parsed.orderBy, ['updated', 'manual'], initialValue.orderBy),
                archivedFilter: pickChoice(parsed.archivedFilter, ['default', 'show', 'only'], initialValue.archivedFilter),
                groupExpansion: pickPlainObject(parsed.groupExpansion, initialValue.groupExpansion),
                sessionOrderByAccount: pickPlainObject(parsed.sessionOrderByAccount, initialValue.sessionOrderByAccount),
              }
            }
          }
        } catch (_err) {}
      }
      const listeners = new Set()
      return {
        getSnapshot: () => state,
        subscribe(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        set(updater) {
          const next = typeof updater === 'function' ? updater(state) : updater
          if (Object.is(next, state)) return
          state = next
          if (storageKey && typeof localStorage !== 'undefined') {
            try {
              const toSave = storageKey === VIEW_STORAGE_KEY ? { ...state, activityOpen: false } : state
              localStorage.setItem(storageKey, JSON.stringify(toSave))
            } catch (_err) {}
          }
          for (const fn of listeners) {
            try { fn() } catch (_err) {}
          }
        },
      }
    }

    function useMiniStore(store, selector = (s) => s) {
      return useSyncExternalStore(
        store.subscribe,
        () => selector(store.getSnapshot()),
        () => selector(store.getSnapshot()),
      )
    }

    /**
     * Parse the advanced `--dshAp-*` payload. Accepts either one `name: value;`
     * declaration per line or a JSON object. Names outside the plugin's own
     * `--dshAp-` namespace are rejected so a paste can never retheme the whole
     * DSH shell through `--dsw-alias-*`.
     */
    function parseCustomVars(text) {
      const entries = []
      const rejected = []
      const allowed = (name, value) => CUSTOM_VAR_NAME.test(name) && typeof value === 'string' &&
        value.trim() !== '' && !/[;{}"'\\]/.test(value) && !/\b(?:url|(?:-webkit-)?image-set)\s*\(/i.test(value)
      if (typeof text !== 'string' || text.trim() === '') return { entries, rejected }
      const body = text.trim()

      if (body.startsWith('{')) {
        let parsed = null
        try {
          parsed = JSON.parse(body)
        } catch (_err) {
          rejected.push(body.split('\n')[0])
          return { entries, rejected }
        }
        for (const [name, value] of Object.entries(parsed ?? {})) {
          if (allowed(name, value)) {
            entries.push([name, value.trim()])
          } else {
            rejected.push(name)
          }
        }
        return { entries, rejected }
      }

      for (const line of body.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '' || trimmed.startsWith('//')) continue
        const match = trimmed.match(/^(--[A-Za-z0-9-]+)\s*:\s*(.+?)\s*;?$/)
        if (!match) {
          rejected.push(trimmed)
          continue
        }
        if (!allowed(match[1], match[2])) {
          rejected.push(match[1])
          continue
        }
        entries.push([match[1], match[2]])
      }
      return { entries, rejected }
    }

    // Custom variable names currently published on the root, so the next apply
    // can clear the ones the user deleted from the textarea.
    let publishedCustomVars = []

    /**
     * Publish the whole appearance on the document root. Every property is read
     * by the plugin's own selectors only, so clearing them falls straight back
     * to the DSH tokens and the rest of the shell never repaints.
     */
    function applyAppearanceToDocument(appearance) {
      if (typeof document === 'undefined') return
      const root = document.documentElement
      if (!root || !root.style) return
      const next = { ...DEFAULT_APPEARANCE, ...(appearance ?? {}) }

      for (const key of APPEARANCE_COLOR_KEYS) {
        const value = normalizeAccent(next[key])
        if (value === '') root.style.removeProperty(APPEARANCE_VARS[key])
        else root.style.setProperty(APPEARANCE_VARS[key], value)
      }

      const accent = normalizeAccent(next.accent)
      if (accent === '') root.style.removeProperty(ACCENT_CONTRAST_VAR)
      else root.style.setProperty(ACCENT_CONTRAST_VAR, accentContrast(accent))

      root.dataset.dshapIntensity = APPEARANCE_INTENSITIES.includes(next.intensity) ? next.intensity : 'standard'
      root.dataset.dshapDensity = APPEARANCE_DENSITIES.includes(next.density) ? next.density : 'standard'
      root.dataset.dshapTint = next.tintPriority === false ? 'off' : 'on'

      for (const name of publishedCustomVars) root.style.removeProperty(name)
      publishedCustomVars = []
      const { entries } = parseCustomVars(next.cssVars)
      for (const [name, value] of entries) {
        root.style.setProperty(name, value)
        publishedCustomVars.push(name)
      }
    }

    /** CSS expression that renders a state color's *effective* value in a swatch. */
    function appearanceColorCss(key) {
      if (key === 'accent') return 'var(--dshAp-accent, var(--dsw-alias-brand-primary))'
      if (key === 'pending') return 'var(--dshAp-pending, var(--dsw-alias-state-warn-primary))'
      return `var(${APPEARANCE_VARS[key]}, var(--dshAp-accent, var(--dsw-alias-brand-primary)))`
    }

    /**
     * Hex input shared by the DSH settings row and the appearance panel. It keeps
     * its own draft so a half-typed value never reaches the Host; only a full six
     * digits, Enter or blur commit, and `''` resets the field to its default.
     */
    function HexField({ value, placeholder, ariaLabel, onCommit }) {
      const [draft, setDraft] = useState(value ?? '')
      const [invalid, setInvalid] = useState(false)

      useEffect(() => {
        setDraft(value ?? '')
        setInvalid(false)
      }, [value])

      return h('input', {
        type: 'text',
        className: `dshAp_accentHex${invalid ? ' dshAp_accentHexInvalid' : ''}`,
        value: draft,
        placeholder,
        spellCheck: false,
        autoComplete: 'off',
        maxLength: 7,
        'aria-label': ariaLabel,
        'aria-invalid': invalid ? 'true' : undefined,
        onChange: (e) => {
          const next = e.target.value
          setDraft(next)
          const raw = next.trim().replace(/^#/, '')
          if (raw === '') {
            setInvalid(false)
            onCommit('')
            return
          }
          if (!/^[0-9a-fA-F]{0,6}$/.test(raw)) {
            setInvalid(true)
            return
          }
          setInvalid(false)
          // Only a full six-digit value commits while typing: a three-digit
          // shorthand would otherwise expand mid-word and fight the caret.
          if (raw.length === 6) {
            const normalized = `#${raw}`.toUpperCase()
            setDraft(normalized)
            onCommit(normalized)
          }
        },
        onBlur: () => {
          const normalized = normalizeAccent(draft)
          if (normalized === '') {
            setDraft(value ?? '')
            setInvalid(false)
            return
          }
          setDraft(normalized)
          onCommit(normalized)
        },
        onKeyDown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
        },
      })
    }

    /** Resolved `--dsw-alias-brand-primary` as `#RRGGBB`, when the browser can compute it. */
    function readBrandColor() {
      if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return ''
      // DSH declares the palette on `body`, and custom properties inherit down,
      // so `documentElement` would read an empty value.
      const scope = document.body ?? document.documentElement
      if (!scope) return ''
      const raw = getComputedStyle(scope).getPropertyValue('--dsw-alias-brand-primary').trim()
      if (raw === '') return ''
      if (/^#[0-9a-fA-F]{3,8}$/.test(raw)) return normalizeAccent(raw)
      const rgb = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
      if (!rgb) return ''
      const hex = rgb.slice(1, 4)
        .map((part) => Math.max(0, Math.min(255, Math.round(Number(part)))).toString(16).padStart(2, '0'))
        .join('')
      return `#${hex}`.toUpperCase()
    }

    // -------------------------------------------------------------------------
    // Pure Time, Path & Ordering Helpers
    // -------------------------------------------------------------------------
    function formatRelativeTime(ts, now, t) {
      const diff = Math.max(0, now - (ts || 0))
      if (diff < 60_000) return t('time.now')
      if (diff < 3_600_000) return t('time.minutes', { n: Math.floor(diff / 60_000) })
      if (diff < 86_400_000) return t('time.hours', { n: Math.floor(diff / 3_600_000) })
      if (diff < 30 * 86_400_000) return t('time.days', { n: Math.floor(diff / 86_400_000) })
      if (diff < 365 * 86_400_000) return t('time.months', { n: Math.floor(diff / (30 * 86_400_000)) })
      return t('time.years', { n: Math.floor(diff / (365 * 86_400_000)) })
    }

    function startOfLocalDay(ms) {
      const d = new Date(ms)
      d.setHours(0, 0, 0, 0)
      return d.getTime()
    }

    function formatActivityDateBucket(ts, now, t) {
      const targetDay = startOfLocalDay(ts || now)
      const today = startOfLocalDay(now)
      const dayDiff = Math.round((today - targetDay) / 86_400_000)
      if (dayDiff <= 0) return { key: 'today', label: t('date.today') }
      if (dayDiff === 1) return { key: 'yesterday', label: t('date.yesterday') }
      const d = new Date(ts)
      if (dayDiff < 7) {
        const w = d.getDay()
        return { key: `weekday-${targetDay}`, label: t(`date.weekday.${w}`) }
      }
      const nowYear = new Date(now).getFullYear()
      if (d.getFullYear() === nowYear) {
        return {
          key: `md-${targetDay}`,
          label: t('date.md', { m: d.getMonth() + 1, d: d.getDate() }),
        }
      }
      return {
        key: `ymd-${targetDay}`,
        label: t('date.ymd', { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }),
      }
    }

    function basenameOfPath(p) {
      if (!p || typeof p !== 'string') return ''
      const trimmed = p.replace(/[/\\]+$/, '')
      const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
      return trimmed.slice(idx + 1) || p
    }

    function normalizeFolderPath(p) {
      if (!p) return ''
      const normalized = (/^[A-Za-z]:[/\\]/.test(p) || p.startsWith('\\\\'))
        ? p.replaceAll('\\', '/').toLowerCase()
        : p
      return normalized.replace(/\/+$/, '')
    }

    function resolvePinScope(sessionId, isHostPinned, hostState) {
      if (!isHostPinned) return null
      if (hostState.pinMode === 'workspace') return 'workspace'
      if (hostState.pinMode === 'space') return 'space'
      const explicit = hostState.pinScopes?.[sessionId]
      if (explicit === 'space' || explicit === 'workspace') return explicit
      return hostState.defaultPinTarget === 'workspace' ? 'workspace' : 'space'
    }

    function checkSessionUnread(info, hostState) {
      const { sessionId, running, completionUnread, lastTurnEndAt, updatedAt, isMain } = info
      if (running) return false
      if (hostState.forceUnread?.[sessionId] === true) return true
      if (isMain) return false
      const explicitSeenAt = Math.max(hostState.readAt?.[sessionId] ?? 0, hostState.allReadAt ?? 0)
      const seenAt = Math.max(explicitSeenAt, hostState.baselineAt ?? 0)
      if (completionUnread && explicitSeenAt < Math.max(lastTurnEndAt || 0, updatedAt || 0)) {
        return true
      }
      if ((lastTurnEndAt || 0) > seenAt) return true
      return false
    }

    function orderIdsByRecency(ids, byId) {
      return [...ids]
        .filter((id) => byId[id] !== undefined)
        .sort((a, b) => {
          const diff = (byId[b]?.updatedAt ?? 0) - (byId[a]?.updatedAt ?? 0)
          if (diff !== 0) return diff
          return a < b ? -1 : 1
        })
    }

    function reconcileAccountOrder(memberIds, savedOrder, byId) {
      const memberSet = new Set(memberIds.filter((id) => byId[id] !== undefined))
      const result = []
      const seen = new Set()
      for (const id of savedOrder ?? []) {
        if (memberSet.has(id) && !seen.has(id)) {
          result.push(id)
          seen.add(id)
        }
      }
      for (const id of orderIdsByRecency(memberIds, byId)) {
        if (!seen.has(id)) {
          result.push(id)
          seen.add(id)
        }
      }
      return result
    }

    function clampPopoverPosition(rect, width = 224, estimatedHeight = 260, align = 'end') {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1200
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800
      width = Math.max(0, Math.min(width, vw - 16))
      let left = align === 'end' ? rect.right - width : rect.left
      left = Math.max(8, Math.min(left, vw - width - 8))
      const below = Math.max(0, vh - rect.bottom - 13)
      const above = Math.max(0, rect.top - 13)
      const opensUp = below < estimatedHeight && above > below
      const maxHeight = opensUp ? above : below
      const vertical = opensUp ? { bottom: vh - rect.top + 5 } : { top: rect.bottom + 5 }
      return { left, width, maxHeight, ...vertical }
    }

    // -------------------------------------------------------------------------
    // Client Plugin Activation
    // -------------------------------------------------------------------------
    const inject = [
      'slots',
      'sessions',
      'workspaces',
      'uiWorkspace',
      'locale',
      'layout',
      'remote',
    ]

    function apply(ctx) {
      // Inject scoped CSS and clean up on plugin unload
      ctx.effect(() => {
        if (typeof document === 'undefined') return undefined
        const tag = document.createElement('style')
        tag.dataset.plugin = PLUGIN_ID
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => tag.remove()
      }, `${PLUGIN_ID}: styles`)

      // Register bilingual dictionaries using 3-argument plugin namespace overload
      ctx.effect(() => {
        const offZh = ctx.locale.register(LOCALE_NS, 'zh', zh)
        const offEn = ctx.locale.register(LOCALE_NS, 'en', en)
        return () => {
          offZh?.()
          offEn?.()
        }
      }, `${PLUGIN_ID}: locale`)

      // Shared Host state store
      const initialHostState = {
        revision: 0,
        baselineAt: Date.now(),
        allReadAt: 0,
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
        appearance: { ...DEFAULT_APPEARANCE },
      }
      const hostStore = createMiniStore(initialHostState)

      // Paint the cached appearance on first render, then follow the host state.
      ctx.effect(() => {
        let previous
        const sync = () => {
          const appearance = hostStore.getSnapshot().appearance
          if (appearance === previous) return
          previous = appearance
          applyAppearanceToDocument(appearance)
        }
        sync()
        const off = hostStore.subscribe(sync)
        return () => {
          off()
          applyAppearanceToDocument(null)
        }
      }, `${PLUGIN_ID}: appearance paint`)

      // Local UI store (initialized from native DSH workspace view for persistent groupExpansion & modes)
      const nativeDshView = loadNativeWorkspaceView()
      const initialUiState = {
        activityOpen: false,
        flatLimit: FLAT_PAGE_SIZE,
        projectsExpanded: true,
        groupBy: pickChoice(nativeDshView.groupBy, ['workspace', 'workspace-tree', 'flat'], 'workspace'),
        orderBy: pickChoice(nativeDshView.orderBy, ['updated', 'manual'], 'updated'),
        archivedFilter: pickChoice(nativeDshView.archivedFilter, ['default', 'show', 'only'], 'default'),
        groupExpansion: pickPlainObject(nativeDshView.groupExpansion, {}),
        sessionOrderByAccount: pickPlainObject(nativeDshView.sessionOrderByAccount, {}),
      }
      const uiStore = createMiniStore(initialUiState, VIEW_STORAGE_KEY)

      // Ephemeral overlay store (`shell.overlay`)
      const overlayStore = createMiniStore({
        popover: null,
        tooltip: null,
        modal: null,
        toast: null,
        toastLeaving: false,
      })

      const TOAST_VISIBLE_MS = 2600
      const TOAST_EXIT_MS = 160
      let toastTimer = null
      let toastExitTimer = null
      const showToast = (message) => {
        if (toastTimer) clearTimeout(toastTimer)
        if (toastExitTimer) clearTimeout(toastExitTimer)
        overlayStore.set((c) => ({ ...c, toast: message, toastLeaving: false }))
        toastTimer = setTimeout(() => {
          // Play the exit animation before dropping the toast.
          overlayStore.set((c) => (c.toast === null ? c : { ...c, toastLeaving: true }))
          toastExitTimer = setTimeout(() => {
            overlayStore.set((c) => ({ ...c, toast: null, toastLeaving: false }))
          }, TOAST_EXIT_MS)
        }, TOAST_VISIBLE_MS)
      }
      ctx.effect(() => () => {
        if (toastTimer) clearTimeout(toastTimer)
        if (toastExitTimer) clearTimeout(toastExitTimer)
      }, `${PLUGIN_ID}: toast timer`)

      const lifetime = new AbortController()
      let committedState = initialHostState
      let nextWrite = Promise.resolve()
      let hostRead = null
      let hostEpoch = 0
      const pendingWrites = new Set()

      function paintHostState() {
        let state = committedState
        for (const update of pendingWrites) state = update(state)
        hostStore.set(state)
      }

      function acceptHostState(state) {
        if (state && Number.isInteger(state.revision) && state.revision > committedState.revision) {
          committedState = state
        }
      }

      function syncFromHost() {
        if (hostRead !== null || lifetime.signal.aborted) return hostRead
        const epoch = hostEpoch
        const read = (async () => {
          const controller = new AbortController()
          let timeout
          let rejectCancelled
          const cancelled = new Promise((_, reject) => { rejectCancelled = reject })
          const onAbort = () => {
            controller.abort()
            rejectCancelled(new Error('Sidebar host read cancelled'))
          }
          lifetime.signal.addEventListener('abort', onAbort, { once: true })
          timeout = window.setTimeout(onAbort, HOST_READ_TIMEOUT_MS)
          try {
            const payload = await Promise.race([cancelled, (async () => {
              const res = await fetch(API_URL, {
                credentials: 'same-origin',
                headers: { Accept: 'application/json' },
                signal: controller.signal,
              })
              if (!res.ok) return null
              return res.json()
            })()])
            if (lifetime.signal.aborted || epoch !== hostEpoch || !payload?.ok) return
            const previous = committedState
            acceptHostState(payload.state)
            if (committedState !== previous) paintHostState()
          } catch (_err) {
          } finally {
            window.clearTimeout(timeout)
            lifetime.signal.removeEventListener('abort', onAbort)
          }
        })()
        hostRead = read
        void read.finally(() => { if (hostRead === read) hostRead = null })
        return read
      }

      function callHostAction(action, body, update, quiet = false) {
        const optimistic = (state) => update(state)
        pendingWrites.add(optimistic)
        paintHostState()
        const write = nextWrite.then(async () => {
          let result
          const epoch = hostEpoch
          try {
            if (lifetime.signal.aborted) return { ok: false }
            const res = await fetch(API_URL, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ ...body, action }),
              signal: lifetime.signal,
            })
            const payload = await res.json()
            result = res.ok && payload?.ok ? payload : { ok: false, error: payload?.error ?? `HTTP ${res.status}` }
            if (result.ok && epoch === hostEpoch && !lifetime.signal.aborted) acceptHostState(result.state)
          } catch (error) {
            result = { ok: false, error: error instanceof Error ? error.message : String(error) }
          } finally {
            pendingWrites.delete(optimistic)
            if (!lifetime.signal.aborted) paintHostState()
          }
          if (!result.ok && !lifetime.signal.aborted) {
            if (!quiet) showToast(ctx.locale.bind(LOCALE_NS)('toast.error', { message: result.error }))
            // A response may be lost after the Host committed the operation.
            await syncFromHost()
          }
          return result
        })
        nextWrite = write.catch(() => {})
        return write
      }

      ctx.effect(() => {
        syncFromHost()
        const offReset = ctx.on('connection/reset', () => {
          hostEpoch += 1
          committedState = { ...committedState, revision: 0 }
          hostRead = null
          syncFromHost()
        })
        let pinned = ctx.workspaces?.list?.getSnapshot?.()?.pinnedSessionIds
        const offWs = ctx.workspaces?.list?.subscribe?.(() => {
          const next = ctx.workspaces.list.getSnapshot().pinnedSessionIds
          if (next === pinned) return
          pinned = next
          syncFromHost()
        })
        // Host actions can also originate in another window or in the agent tool.
        // Plugin-state writes do not emit a client workspace event. Stop the
        // timer completely while hidden, and resync immediately on return.
        let syncTimer = null
        const tick = () => { if (document.visibilityState !== 'hidden') syncFromHost() }
        const startTimer = () => {
          if (syncTimer === null && document.visibilityState !== 'hidden') {
            syncTimer = window.setInterval(tick, HOST_SYNC_INTERVAL_MS)
          }
        }
        const stopTimer = () => {
          if (syncTimer !== null) window.clearInterval(syncTimer)
          syncTimer = null
        }
        const onVisibility = () => {
          if (document.visibilityState === 'hidden') stopTimer()
          else { syncFromHost(); startTimer() }
        }
        const onFocus = () => {
          if (document.visibilityState !== 'hidden') { syncFromHost(); startTimer() }
        }
        document.addEventListener('visibilitychange', onVisibility)
        window.addEventListener('focus', onFocus)
        startTimer()
        return () => {
          lifetime.abort()
          stopTimer()
          offReset?.()
          offWs?.()
          document.removeEventListener('visibilitychange', onVisibility)
          window.removeEventListener('focus', onFocus)
        }
      }, `${PLUGIN_ID}: host sync`)

      const scheduledSessionsStore = createMiniStore({ ids: [] })
      ctx.inject(['remote.schedule'], (scheduleCtx) => {
        scheduleCtx.effect(() => {
          let generation = 0
          const refresh = async () => {
            const request = ++generation
            try {
              const result = await scheduleCtx.remote.schedule.catalog()
              if (request !== generation || !result.ok) return
              const ids = [...new Set(result.value
                .filter((row) => row.status === 'active' && row.target?.kind === 'session')
                .map((row) => row.target.sessionId))]
              scheduledSessionsStore.set((previous) => (
                ids.length === previous.ids.length && ids.every((id, index) => id === previous.ids[index]) ? previous : { ids }
              ))
            } catch (_err) {}
          }
          refresh()
          const offSchedule = scheduleCtx.remote.$on('schedule/changed', refresh)
          const offReset = scheduleCtx.on('connection/reset', refresh)
          return () => {
            generation += 1
            offSchedule()
            offReset()
            scheduledSessionsStore.set({ ids: [] })
          }
        }, `${PLUGIN_ID}: scheduled chats`)
      })

      // Register Codex-style ⌥⌘U shortcut to toggle Activity View
      const searchRequests = createMiniStore(0)
      const shortcutsService = ctx.get('shortcuts')
      if (shortcutsService && typeof shortcutsService.register === 'function') {
        ctx.effect(() => {
          try {
            const t = ctx.locale.bind(LOCALE_NS)
            return shortcutsService.register({
              id: 'dsh-session-sidebar.toggle-activity',
              label: () => t('activity.open'),
              aliases: ['activity view', 'unread chats', 'codex', 'inbox', '活动视图', '未读对话'],
              defaults: {
                'desktop:macos': { code: 'KeyU', modifiers: ['primary', 'alt'] },
                'desktop:windows': { code: 'KeyU', modifiers: ['primary', 'alt'] },
                'desktop:linux': { code: 'KeyU', modifiers: ['primary', 'alt'] },
                'web:macos': { code: 'KeyU', modifiers: ['primary', 'alt'] },
                'web:windows': { code: 'KeyU', modifiers: ['primary', 'alt'] },
              },
              regions: ['page', 'editable'],
              modals: ['sidebar'],
              resolve: () => ({
                status: 'handled',
                run: () => {
                  uiStore.set((cur) => ({ ...cur, activityOpen: !cur.activityOpen }))
                },
              }),
            })
          } catch (_err) {
            return undefined
          }
        }, `${PLUGIN_ID}: shortcut`)
        ctx.effect(() => shortcutsService.register({
          id: 'dsh-session-sidebar.search',
          label: () => ctx.locale.bind(LOCALE_NS)('search.label'),
          aliases: ['find session', 'search conversations', '搜索会话'],
          defaults: Object.fromEntries(['desktop:macos', 'desktop:windows', 'desktop:linux', 'web:macos', 'web:windows']
            .map((target) => [target, { code: 'KeyK', modifiers: ['primary', 'shift'] }])),
          regions: ['page', 'editable'],
          modals: ['sidebar'],
          resolve: () => ({ status: 'handled', run: () => searchRequests.set((n) => n + 1) }),
        }), `${PLUGIN_ID}: search shortcut`)
        ctx.effect(() => shortcutsService.register({
          id: 'dsh-session-sidebar.toggle-pin',
          label: () => ctx.locale.bind(LOCALE_NS)('nav.togglePin'),
          aliases: ['pin chat', 'unpin chat', '置顶会话'],
          defaults: Object.fromEntries(['desktop:macos', 'desktop:windows', 'desktop:linux', 'web:macos', 'web:windows']
            .map((target) => [target, { code: 'KeyP', modifiers: ['primary', 'alt'] }])),
          regions: ['page', 'editable'],
          modals: ['sidebar'],
          resolve: () => {
            if (ctx.layout?.panelInfo?.getSnapshot()?.activePanelId) return { status: 'pass' }
            const summaries = ctx.sessions.list?.getSnapshot()?.byId ?? {}
            const row = Object.values(summaries).find((item) => (item.retainedBy?.mainView ?? 0) > 0 && !item.blank)
            const view = ctx.workspaces.list?.getSnapshot()
            if (!row || !view || view.archivedSessionIds.includes(row.id)) return { status: 'pass' }
            return { status: 'handled', run: () => {
              const { pinMode, defaultPinTarget } = hostStore.getSnapshot()
              if (view.pinnedSessionIds.includes(row.id)) operations.unpin(row.id)
              else if (pinMode === 'workspace' || (pinMode === 'hybrid' && defaultPinTarget === 'workspace')) operations.pinInWorkspace(row.id)
              else operations.pinToSpace(row.id)
            } }
          },
        }), `${PLUGIN_ID}: pin shortcut`)
      }

      const operations = {
        pinToSpace: (sessionId) => callHostAction('pin_space', { sessionId }, (state) => ({
          ...state,
          pinScopes: { ...state.pinScopes, [sessionId]: 'space' },
          spaceOrder: state.pinScopes[sessionId] === 'space'
            ? state.spaceOrder : [sessionId, ...state.spaceOrder.filter((id) => id !== sessionId)],
        })),
        pinInWorkspace: (sessionId) => callHostAction('pin_workspace', { sessionId }, (state) => ({
          ...state,
          pinScopes: { ...state.pinScopes, [sessionId]: 'workspace' },
          spaceOrder: state.spaceOrder.filter((id) => id !== sessionId),
        })),
        unpin: (sessionId) => callHostAction('unpin', { sessionId }, (state) => {
          const pinScopes = { ...state.pinScopes }
          delete pinScopes[sessionId]
          return { ...state, pinScopes, spaceOrder: state.spaceOrder.filter((id) => id !== sessionId) }
        }),
        reorderSpacePins: (sessionIds) => callHostAction('reorder_space_pins', { sessionIds },
          (state) => ({ ...state, spaceOrder: sessionIds })),
        setPinConfig: (patch) => callHostAction('set_pin_config', patch, (state) => ({ ...state, ...patch })),
        markRead: (sessionId, ts = Date.now(), quiet = false) => callHostAction('mark_read', { sessionId, timestamp: ts },
          (state) => {
            const forceUnread = { ...state.forceUnread }
            delete forceUnread[sessionId]
            return { ...state, readAt: { ...state.readAt, [sessionId]: Math.max(state.readAt[sessionId] ?? 0, ts) }, forceUnread }
          }, quiet),
        markUnread: (sessionId) => callHostAction('mark_unread', { sessionId },
          (state) => ({ ...state, forceUnread: { ...state.forceUnread, [sessionId]: true } })),
        markAllRead: () => {
          const at = Date.now()
          return callHostAction('mark_all_read', {}, (state) => ({ ...state, allReadAt: at, forceUnread: {} }))
        },
        setActivityPrefs: (patch) => callHostAction('set_activity_prefs', patch,
          (state) => ({ ...state, activityPrefs: { ...state.activityPrefs, ...patch } })),
        setAppearance: (patch) => {
          const clean = { ...patch }
          for (const key of APPEARANCE_COLOR_KEYS) {
            if (!Object.hasOwn(clean, key)) continue
            const color = normalizeAccent(clean[key])
            if (color || clean[key] === '' || clean[key] === null) clean[key] = color
            else delete clean[key]
          }
          return callHostAction('set_appearance', { appearance: clean }, (state) => ({
            ...state, appearance: { ...DEFAULT_APPEARANCE, ...state.appearance, ...clean },
          }))
        },
        setAccent: (accent) => operations.setAppearance({ accent }),
        archiveSessionWithConfirm: (sessionId, displayTitle, t) => {
          ctx.uiWorkspace.archiveSession(sessionId).then(() => {
            showToast(t('toast.archived'))
          }).catch((err) => {
            const code = err?.rpcError?.code
            if (code === 'workspace/session-active') {
              overlayStore.set((c) => ({
                ...c,
                modal: {
                  kind: 'stop-archive',
                  sessionId,
                  title: displayTitle,
                },
              }))
              return
            }
            showToast(t('toast.error', { message: err instanceof Error ? err.message : String(err) }))
          })
        },
      }

      const closePopover = () => {
        overlayStore.set((cur) => (cur.popover === null ? cur : { ...cur, popover: null }))
      }

      // The plugin's own settings surface: appearance lives here, while the accent
      // shortcut stays in DSH Settings → General for discoverability.
      const openAppearanceModal = () => {
        overlayStore.set((cur) => ({
          ...cur,
          popover: null,
          tooltip: null,
          modal: { kind: 'appearance' },
        }))
      }

      const openPopover = (id, anchorEl, render, align = 'end', width = 224) => {
        if (!anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return
        const rect = anchorEl.getBoundingClientRect()
        overlayStore.set((cur) => ({
          ...cur,
          tooltip: null,
          popover: cur.popover?.id === id ? null : { id, anchorEl, rect, align, width, render },
        }))
      }

      const showTooltip = (anchorEl, label, shortcut) => {
        if (!anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return
        const rect = anchorEl.getBoundingClientRect()
        overlayStore.set((cur) => (cur.popover ? cur : {
          ...cur,
          tooltip: { rect, label, shortcut },
        }))
      }

      const hideTooltip = () => {
        overlayStore.set((cur) => (cur.tooltip === null ? cur : { ...cur, tooltip: null }))
      }

      const triggerAddWorkspace = async (t) => {
        let picked
        try {
          picked = await ctx.uiWorkspace.pickDirectory()
        } catch (_err) {
          // No native picker: use the in-app browser.
          overlayStore.set((c) => ({ ...c, modal: { kind: 'browse-dir' } }))
          return
        }
        if (typeof picked !== 'string' || picked === '') return
        try {
          const ws = await ctx.workspaces.create({ path: picked })
          ctx.uiWorkspace.startSession(ws.workspaceId, { clearPreviousDraft: false })
        } catch (err) {
          showToast(t('toast.error', { message: err instanceof Error ? err.message : String(err) }))
        }
      }

      // -----------------------------------------------------------------------
      // Floating Overlay Component (`shell.overlay` registrant)
      // -----------------------------------------------------------------------
      function SessionSidebarOverlay({ t }) {
        const overlay = useMiniStore(overlayStore)
        const popoverRef = useRef(null)

        // Menus read host/view state at render time; repaint them when it changes.
        const hostRevision = useMiniStore(hostStore)
        const viewSignature = useMiniStore(
          uiStore,
          (s) => `${s.activityOpen}:${s.archivedFilter}:${s.groupBy}:${s.orderBy}`,
        )
        const popoverSignature = `${hostRevision}:${viewSignature}`

        useEffect(() => {
          if (!overlay.popover && !overlay.modal) return undefined
          const onKeyDown = (e) => {
            if (e.key === 'Escape' && !e.isComposing && (overlay.popover || overlay.modal)) {
              e.preventDefault()
              if (overlay.popover) {
                closePopover()
                overlay.popover.anchorEl?.focus()
              } else {
                overlayStore.set((c) => ({ ...c, modal: null }))
              }
            } else if (overlay.popover && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) &&
              popoverRef.current?.contains(document.activeElement)) {
              const items = [...popoverRef.current.querySelectorAll('[role="menuitem"]:not(:disabled)')]
              if (items.length === 0) return
              const current = items.indexOf(document.activeElement)
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
                : (current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
              e.preventDefault()
              items[next]?.focus()
            }
          }
          const onPointerDown = (e) => {
            if (!overlay.popover) return
            if (popoverRef.current && popoverRef.current.contains(e.target)) return
            if (overlay.popover.anchorEl && overlay.popover.anchorEl.contains(e.target)) return
            closePopover()
          }
          // A fixed-position menu would drift from its anchor on scroll.
          const onScroll = (e) => {
            if (!overlay.popover) return
            if (popoverRef.current && popoverRef.current.contains(e.target)) return
            closePopover()
          }
          document.addEventListener('keydown', onKeyDown)
          document.addEventListener('pointerdown', onPointerDown, true)
          document.addEventListener('scroll', onScroll, true)
          return () => {
            document.removeEventListener('keydown', onKeyDown)
            document.removeEventListener('pointerdown', onPointerDown, true)
            document.removeEventListener('scroll', onScroll, true)
          }
        }, [overlay.popover, overlay.modal])
        useLayoutEffect(() => {
          if (overlay.popover) popoverRef.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true })
        }, [overlay.popover])

        const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)

        return h(Fragment, null,
          overlay.popover && (() => {
            const pos = clampPopoverPosition(
              overlay.popover.rect,
              overlay.popover.width ?? 224,
              270,
              overlay.popover.align ?? 'end',
            )
            return h('div', {
              ref: popoverRef,
              role: 'menu',
              className: 'dshAp_popover',
              'data-sig': popoverSignature,
              style: { ...pos, overflowY: 'auto' },
              onClick: (e) => e.stopPropagation(),
            }, overlay.popover.render(closePopover))
          })(),
          overlay.tooltip && (() => {
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1200
            const left = Math.max(8, Math.min(vw - 190, overlay.tooltip.rect.left + overlay.tooltip.rect.width / 2 - 60))
            const top = overlay.tooltip.rect.bottom + 7
            return h('div', {
              className: 'dshAp_tooltip',
              role: 'tooltip',
              style: { left: `${left}px`, top: `${top}px` },
            },
              h('span', null, overlay.tooltip.label),
              overlay.tooltip.shortcut && h('kbd', { className: 'dshAp_tooltipKbd' },
                overlay.tooltip.shortcut === 'act-toggle' ? (isMac ? '⌥⌘U' : 'Ctrl+Alt+U') : overlay.tooltip.shortcut,
              ),
            )
          })(),
          overlay.modal && h(OverlayModalDialog, {
            modal: overlay.modal,
            onClose: () => overlayStore.set((c) => ({ ...c, modal: null })),
            t,
          }),
          overlay.toast && h('div', {
            className: `dshAp_toast${overlay.toastLeaving ? ' dshAp_toastLeaving' : ''}`,
            role: 'status',
          }, overlay.toast),
        )
      }

      // DirectoryListing exposes `crumbs` (not `breadcrumbs`); derive the parent from it.
      function toDirState(listing) {
        const payload = listing !== null && typeof listing === 'object' ? listing : {}
        const path = typeof payload.path === 'string' ? payload.path : ''
        const crumbs = Array.isArray(payload.crumbs) ? payload.crumbs : []
        let parent = crumbs.length >= 2 && typeof crumbs[crumbs.length - 2]?.path === 'string'
          ? crumbs[crumbs.length - 2].path
          : null
        if (parent === null) {
          const normalized = path.replace(/[/\\]+$/, '')
          const cut = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
          if (cut > 0) parent = normalized.slice(0, cut)
        }
        const entries = Array.isArray(payload.entries) ? payload.entries : []
        return {
          path,
          entries: entries
            .filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.name === 'string')
            .map((entry) => ({
              ...entry,
              path: typeof entry.path === 'string' && entry.path !== ''
                ? entry.path
                : `${path.replace(/[/\\]+$/, '')}/${entry.name}`,
            })),
          parent,
          loading: false,
        }
      }

      function OverlayModalDialog({ modal, onClose, t }) {
        const [draft, setDraft] = useState(modal.initialTitle ?? '')
        const [busy, setBusy] = useState(false)
        const [error, setError] = useState(null)
        const [dirState, setDirState] = useState({ path: undefined, entries: [], parent: null, loading: false })
        const inputRef = useRef(null)

        // Appearance panel state. Declared for every modal so the hook order never
        // depends on `modal.kind`.
        const appearance = useMiniStore(hostStore, (s) => s?.appearance ?? DEFAULT_APPEARANCE)
        const [paletteId, setPaletteId] = useState(ACCENT_PALETTES[0].id)
        const [cssDraft, setCssDraft] = useState('')
        const [cssNote, setCssNote] = useState(null)
        const colorInputRef = useRef(null)
        const pickerKeyRef = useRef('accent')
        const colorTimerRef = useRef(null)
        const pendingColorRef = useRef(null)

        useLayoutEffect(() => {
          setDraft(modal.initialTitle ?? '')
          setBusy(false)
          setError(null)
          if (modal.kind === 'appearance') {
            const current = hostStore.getSnapshot()?.appearance ?? DEFAULT_APPEARANCE
            setCssDraft(current.cssVars ?? '')
            setCssNote(null)
            setPaletteId(ACCENT_PALETTES[0].id)
          }
          if (modal.kind === 'rename-ws' || modal.kind === 'rename-session') {
            setTimeout(() => {
              inputRef.current?.focus()
              inputRef.current?.select()
            }, 20)
          }
        }, [modal])

        // A colour the picker already previewed must not be dropped when the panel
        // closes before the debounce fires.
        useEffect(() => () => {
          if (colorTimerRef.current) {
            clearTimeout(colorTimerRef.current)
            colorTimerRef.current = null
            const pending = pendingColorRef.current
            if (pending) operations.setAppearance({ [pending.key]: pending.value })
          }
        }, [])

        useEffect(() => {
          if (modal.kind !== 'browse-dir') return undefined
          let active = true
          const loadDir = (targetPath) => {
            setDirState((s) => ({ ...s, loading: true }))
            ctx.uiWorkspace.listDirectory(targetPath).then((listing) => {
              if (!active) return
              setDirState(toDirState(listing))
            }).catch((err) => {
              if (!active) return
              setError(err instanceof Error ? err.message : String(err))
              setDirState((s) => ({ ...s, loading: false }))
            })
          }
          loadDir(undefined)
          return () => { active = false }
        }, [modal])

        if (modal.kind === 'appearance') {
          const a = { ...DEFAULT_APPEARANCE, ...appearance }
          const palette = ACCENT_PALETTES.find((p) => p.id === paletteId) ?? ACCENT_PALETTES[0]
          const brandHex = readBrandColor() || '#4176E6'
          const activeAccent = a.accent.toUpperCase()
          const customAccent = a.accent !== '' && !ACCENT_PRESETS.some((preset) => preset.hex === activeAccent)

          const commit = (patch) => operations.setAppearance(patch)

          // The native picker reports every drag frame; debounce the write so one
          // gesture is one Host mutation, and flush on blur/unmount.
          const stagePickerColor = (value) => {
            const normalized = normalizeAccent(value)
            if (normalized === '') return
            pendingColorRef.current = { key: pickerKeyRef.current, value: normalized }
            if (colorTimerRef.current) clearTimeout(colorTimerRef.current)
            colorTimerRef.current = setTimeout(() => {
              colorTimerRef.current = null
              const pending = pendingColorRef.current
              if (pending) commit({ [pending.key]: pending.value })
            }, 320)
          }

          const flushPickerColor = () => {
            if (!colorTimerRef.current) return
            clearTimeout(colorTimerRef.current)
            colorTimerRef.current = null
            const pending = pendingColorRef.current
            if (pending) commit({ [pending.key]: pending.value })
          }

          const openPicker = (key) => {
            pickerKeyRef.current = key
            const input = colorInputRef.current
            if (!input) return
            const current = key === 'pending'
              ? (a.pending || '#F59E0B')
              : (a[key] || a.accent || brandHex)
            input.value = (current || '#4176E6').toLowerCase()
            input.click()
          }

          const segmented = (value, options, onPick) => h('div', { className: 'dshAp_segmented' },
            options.map((opt) => h('button', {
              key: opt.value,
              type: 'button',
              className: `dshAp_segment${value === opt.value ? ' dshAp_segmentActive' : ''}`,
              'aria-pressed': value === opt.value,
              onClick: () => onPick(opt.value),
            }, t(opt.labelKey))),
          )

          const stateRow = (key) => {
            const label = t(`appearance.state.${key}`)
            const auto = a[key] === ''
            return h('div', { className: 'dshAp_stateRow', key },
              h('span', { className: 'dshAp_stateLabel' }, label),
              h('button', {
                type: 'button',
                className: `dshAp_chip${auto ? ' dshAp_chipActive' : ''}`,
                'aria-pressed': auto,
                onClick: () => commit({ [key]: '' }),
              }, t('appearance.state.auto')),
              h('button', {
                type: 'button',
                className: 'dshAp_swatch',
                style: { background: appearanceColorCss(key) },
                title: label,
                'aria-label': label,
                onClick: () => openPicker(key),
              }),
              h(HexField, {
                value: a[key],
                placeholder: auto ? t('appearance.state.auto') : '#RRGGBB',
                ariaLabel: label,
                onCommit: (value) => commit({ [key]: value }),
              }),
            )
          }

          return h('div', { className: 'dshAp_modalBackdrop', onClick: onClose },
            h('div', {
              className: 'dshAp_modalCard dshAp_appearanceCard',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('appearance.title'),
              onClick: (e) => e.stopPropagation(),
            },
              h('div', { className: 'dshAp_appearanceHead' },
                h('h3', { className: 'dshAp_modalTitle' }, t('appearance.title')),
                h('button', {
                  type: 'button',
                  className: 'dshAp_iconBtn',
                  'aria-label': t('appearance.done'),
                  onClick: onClose,
                }, h(IconClose, { size: 13 })),
              ),
              h('div', { className: 'dshAp_appearanceBody' },
                h('section', { className: 'dshAp_appearanceSection' },
                  h('div', { className: 'dshAp_appearanceSectionTitle' }, t('appearance.section.accent')),
                  h('div', { className: 'dshAp_paletteTabs' },
                    ACCENT_PALETTES.map((entry) => h('button', {
                      key: entry.id,
                      type: 'button',
                      className: `dshAp_paletteTab${entry.id === palette.id ? ' dshAp_paletteTabActive' : ''}`,
                      'aria-pressed': entry.id === palette.id,
                      onClick: () => setPaletteId(entry.id),
                    }, t(entry.labelKey))),
                    h(HexField, {
                      value: a.accent,
                      placeholder: a.accent === '' ? t('appearance.accent.follow') : '#RRGGBB',
                      ariaLabel: t('appearance.accent.hex'),
                      onCommit: (value) => commit({ accent: value }),
                    }),
                  ),
                  h('div', { className: 'dshAp_swatchRow' },
                    h('button', {
                      type: 'button',
                      className: `dshAp_swatch dshAp_swatchFollow${a.accent === '' ? ' dshAp_swatchActive' : ''}`,
                      style: { background: 'var(--dsw-alias-brand-primary)' },
                      title: `${t('appearance.accent.follow')} · ${brandHex}`,
                      'aria-label': t('appearance.accent.follow'),
                      'aria-pressed': a.accent === '',
                      onClick: () => commit({ accent: '' }),
                    }, a.accent === ''
                      ? h('span', { style: { color: 'var(--dsw-alias-bg-base)', display: 'inline-flex' } }, h(IconCheck, { size: 13 }))
                      : null),
                    palette.colors.map((hex) => h('button', {
                      key: hex,
                      type: 'button',
                      className: `dshAp_swatch${activeAccent === hex ? ' dshAp_swatchActive' : ''}`,
                      style: { background: hex },
                      title: hex,
                      'aria-label': `${t('appearance.preset')} ${hex}`,
                      'aria-pressed': activeAccent === hex,
                      onClick: () => commit({ accent: hex }),
                    }, activeAccent === hex
                      ? h('span', { style: { color: accentContrast(hex), display: 'inline-flex' } }, h(IconCheck, { size: 13 }))
                      : null)),
                    h('button', {
                      type: 'button',
                      className: `dshAp_swatch dshAp_swatchCustom${customAccent ? ' dshAp_swatchActive' : ''}`,
                      title: t('appearance.accent.custom'),
                      'aria-label': t('appearance.accent.custom'),
                      'aria-pressed': customAccent,
                      onClick: () => openPicker('accent'),
                    }),
                  ),
                ),
                h('section', { className: 'dshAp_appearanceSection' },
                  h('div', { className: 'dshAp_appearanceSectionTitle' }, t('appearance.section.states')),
                  h('div', { className: 'dshAp_appearanceHint' }, t('appearance.states.hint')),
                  ['unread', 'pinned', 'running', 'pending'].map((key) => stateRow(key)),
                ),
                h('section', { className: 'dshAp_appearanceSection' },
                  h('div', { className: 'dshAp_appearanceSectionTitle' }, t('appearance.section.details')),
                  h('div', { className: 'dshAp_optionRow' },
                    h('span', { className: 'dshAp_optionLabel' }, t('appearance.detail.intensity')),
                    segmented(a.intensity, [
                      { value: 'soft', labelKey: 'appearance.intensity.soft' },
                      { value: 'standard', labelKey: 'appearance.intensity.standard' },
                      { value: 'strong', labelKey: 'appearance.intensity.strong' },
                    ], (value) => commit({ intensity: value })),
                  ),
                  h('div', { className: 'dshAp_optionRow' },
                    h('span', { className: 'dshAp_optionLabel' }, t('appearance.detail.density')),
                    segmented(a.density, [
                      { value: 'compact', labelKey: 'appearance.density.compact' },
                      { value: 'standard', labelKey: 'appearance.density.standard' },
                      { value: 'comfortable', labelKey: 'appearance.density.comfortable' },
                    ], (value) => commit({ density: value })),
                  ),
                  h('div', { className: 'dshAp_optionRow' },
                    h('span', { className: 'dshAp_optionLabel' }, t('appearance.detail.tintPriority')),
                    h('button', {
                      type: 'button',
                      role: 'switch',
                      className: `dshAp_switch${a.tintPriority ? ' dshAp_switchOn' : ''}`,
                      'aria-checked': a.tintPriority,
                      'aria-label': t('appearance.detail.tintPriority'),
                      onClick: () => commit({ tintPriority: !a.tintPriority }),
                    }),
                  ),
                ),
                h('section', { className: 'dshAp_appearanceSection' },
                  h('div', { className: 'dshAp_appearanceSectionTitle' }, t('appearance.section.advanced')),
                  h('div', { className: 'dshAp_appearanceHint' }, t('appearance.advanced.hint')),
                  h('textarea', {
                    className: 'dshAp_cssInput',
                    value: cssDraft,
                    spellCheck: false,
                    placeholder: '--dshAp-accent: #7C3AED;',
                    onChange: (e) => {
                      setCssDraft(e.target.value)
                      setCssNote(null)
                    },
                  }),
                  h('div', { className: 'dshAp_advancedActions' },
                    h('button', {
                      type: 'button',
                      className: 'dshAp_btn',
                      onClick: () => {
                        const { entries, rejected } = parseCustomVars(cssDraft)
                        commit({ cssVars: cssDraft })
                        setCssNote(rejected.length > 0
                          ? { kind: 'error', text: t('appearance.advanced.invalid', { list: rejected.slice(0, 3).join(' / ') }) }
                          : { kind: 'ok', text: t('appearance.advanced.applied', { n: entries.length }) })
                      },
                    }, t('appearance.advanced.apply')),
                    h('button', {
                      type: 'button',
                      className: 'dshAp_btn',
                      onClick: () => {
                        setCssDraft('')
                        setCssNote(null)
                        commit({ cssVars: '' })
                      },
                    }, t('appearance.advanced.clear')),
                  ),
                  cssNote && h('div', {
                    className: cssNote.kind === 'error' ? 'dshAp_modalError' : 'dshAp_appearanceHint',
                    role: cssNote.kind === 'error' ? 'alert' : undefined,
                  }, cssNote.text),
                ),
                h('input', {
                  ref: colorInputRef,
                  type: 'color',
                  className: 'dshAp_colorInput',
                  defaultValue: '#4176e6',
                  tabIndex: -1,
                  'aria-hidden': 'true',
                  onChange: (e) => stagePickerColor(e.target.value),
                  onBlur: flushPickerColor,
                }),
              ),
              h('div', { className: 'dshAp_modalFooter' },
                h('button', { type: 'button', className: 'dshAp_btn dshAp_btnPrimary', onClick: onClose }, t('appearance.done')),
              ),
            ),
          )
        }

        if (modal.kind === 'rename-ws' || modal.kind === 'rename-session') {
          const isWs = modal.kind === 'rename-ws'
          const trimmed = draft.trim()
          const duplicate = isWs && trimmed !== '' && (modal.existingTitles ?? []).some(
            (w) => w.workspaceId !== modal.workspaceId && w.title === trimmed,
          )
          const disabled = busy || trimmed === '' || (isWs && trimmed === modal.initialTitle) || duplicate
          const submit = () => {
            if (disabled) return
            setBusy(true)
            setError(null)
            const actionPromise = isWs
              ? ctx.workspaces.rename(modal.workspaceId, trimmed)
              : ctx.sessions.using(modal.sessionId, { source: 'controllerOperation' }, (ref) => ref.binding.session.rename(trimmed)).then((res) => {
                if (res && res.ok === false) throw new Error(res.error?.message || 'Rename failed')
              })
            actionPromise
              .then(() => onClose())
              .catch((err) => {
                setBusy(false)
                setError(err instanceof Error ? err.message : String(err))
              })
          }
          const titleLabel = isWs ? t('workspace.rename') : t('session.renameTitle')
          return h('div', { className: 'dshAp_modalBackdrop', onClick: () => !busy && onClose() },
            h('div', {
              className: 'dshAp_modalCard',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': titleLabel,
              onClick: (e) => e.stopPropagation(),
            },
              h('h3', { className: 'dshAp_modalTitle' }, titleLabel),
              h('input', {
                ref: inputRef,
                className: 'dshAp_modalInput',
                value: draft,
                disabled: busy,
                onChange: (e) => {
                  setDraft(e.target.value)
                  setError(null)
                },
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    submit()
                  }
                },
              }),
              duplicate && h('div', { className: 'dshAp_modalError' }, t('workspace.conflict', { name: trimmed })),
              error && h('div', { className: 'dshAp_modalError' }, error),
              h('div', { className: 'dshAp_modalFooter' },
                h('button', { type: 'button', className: 'dshAp_btn', disabled: busy, onClick: onClose }, t('modal.cancel')),
                h('button', { type: 'button', className: 'dshAp_btn dshAp_btnPrimary', disabled, onClick: submit }, t('modal.confirm')),
              ),
            ),
          )
        }

        if (modal.kind === 'delete-ws') {
          const confirmDelete = () => {
            if (busy) return
            setBusy(true)
            setError(null)
            ctx.workspaces.delete(modal.workspaceId)
              .then(() => onClose())
              .catch((err) => {
                setBusy(false)
                setError(err instanceof Error ? err.message : String(err))
              })
          }
          return h('div', { className: 'dshAp_modalBackdrop', onClick: () => !busy && onClose() },
            h('div', {
              className: 'dshAp_modalCard',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('workspace.delete'),
              onClick: (e) => e.stopPropagation(),
            },
              h('h3', { className: 'dshAp_modalTitle' }, t('workspace.delete')),
              h('p', { className: 'dshAp_modalDesc' }, t('workspace.deleteDesc', { name: modal.title })),
              error && h('div', { className: 'dshAp_modalError' }, error),
              h('div', { className: 'dshAp_modalFooter' },
                h('button', { type: 'button', className: 'dshAp_btn', disabled: busy, onClick: onClose }, t('modal.cancel')),
                h('button', { type: 'button', className: 'dshAp_btn dshAp_btnDanger', disabled: busy, onClick: confirmDelete }, t('workspace.delete')),
              ),
            ),
          )
        }

        if (modal.kind === 'stop-archive') {
          const confirmStopArchive = () => {
            if (busy) return
            setBusy(true)
            setError(null)
            ctx.uiWorkspace.archiveSession(modal.sessionId, { stopActivity: true })
              .then(() => {
                onClose()
                showToast(t('toast.archived'))
              })
              .catch((err) => {
                setBusy(false)
                setError(err instanceof Error ? err.message : String(err))
              })
          }
          return h('div', { className: 'dshAp_modalBackdrop', onClick: () => !busy && onClose() },
            h('div', {
              className: 'dshAp_modalCard',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('session.stopArchiveTitle'),
              onClick: (e) => e.stopPropagation(),
            },
              h('h3', { className: 'dshAp_modalTitle' }, t('session.stopArchiveTitle')),
              h('p', { className: 'dshAp_modalDesc' }, t('session.stopArchiveDesc', { name: modal.title })),
              error && h('div', { className: 'dshAp_modalError' }, error),
              h('div', { className: 'dshAp_modalFooter' },
                h('button', { type: 'button', className: 'dshAp_btn', disabled: busy, onClick: onClose }, t('modal.cancel')),
                h('button', { type: 'button', className: 'dshAp_btn dshAp_btnDanger', disabled: busy, onClick: confirmStopArchive }, t('session.stopArchiveConfirm')),
              ),
            ),
          )
        }

        if (modal.kind === 'browse-dir') {
          const navigateTo = (nextPath) => {
            setError(null)
            setDirState((s) => ({ ...s, loading: true }))
            ctx.uiWorkspace.listDirectory(nextPath).then((listing) => {
              setDirState(toDirState(listing))
            }).catch((err) => {
              setError(err instanceof Error ? err.message : String(err))
              setDirState((s) => ({ ...s, loading: false }))
            })
          }
          const chooseCurrent = () => {
            if (!dirState.path || busy) return
            setBusy(true)
            ctx.workspaces.create({ path: dirState.path }).then((ws) => {
              onClose()
              ctx.uiWorkspace.startSession(ws.workspaceId, { clearPreviousDraft: false })
            }).catch((err) => {
              setBusy(false)
              setError(err instanceof Error ? err.message : String(err))
            })
          }
          return h('div', { className: 'dshAp_modalBackdrop', onClick: () => !busy && onClose() },
            h('div', {
              className: 'dshAp_modalCard',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('workspace.browseTitle'),
              onClick: (e) => e.stopPropagation(),
            },
              h('h3', { className: 'dshAp_modalTitle' }, t('workspace.browseTitle')),
              dirState.path && h('div', { className: 'dshAp_modalDesc', style: { wordBreak: 'break-all' } }, dirState.path),
              h('div', { className: 'dshAp_dirList' },
                dirState.parent && h('button', {
                  type: 'button',
                  className: 'dshAp_menuItem',
                  onClick: () => navigateTo(dirState.parent),
                },
                  h('span', { className: 'dshAp_menuItemIcon' }, h(IconFolder, { size: 14 })),
                  h('span', { className: 'dshAp_menuItemText' }, t('workspace.parentDir')),
                ),
                dirState.entries.map((entry) => {
                  const full = entry.path ?? `${(dirState.path || '').replace(/\/+$/, '')}/${entry.name}`
                  return h('button', {
                    key: full,
                    type: 'button',
                    className: 'dshAp_menuItem',
                    onClick: () => navigateTo(full),
                  },
                    h('span', { className: 'dshAp_menuItemIcon' }, h(IconFolder, { size: 14 })),
                    h('span', { className: 'dshAp_menuItemText' }, entry.name),
                  )
                }),
              ),
              error && h('div', { className: 'dshAp_modalError' }, error),
              h('div', { className: 'dshAp_modalFooter' },
                h('button', { type: 'button', className: 'dshAp_btn', disabled: busy, onClick: onClose }, t('modal.cancel')),
                h('button', {
                  type: 'button',
                  className: 'dshAp_btn dshAp_btnPrimary',
                  disabled: busy || !dirState.path,
                  onClick: chooseCurrent,
                }, t('workspace.selectThisFolder')),
              ),
            ),
          )
        }

        return null
      }

      // -----------------------------------------------------------------------
      // One session row. A component, so each row owns its marquee hooks.
      // -----------------------------------------------------------------------
      function SessionRow(props) {
        const {
          node,
          contextKey,
          t,
          now,
          selected,
          menuOpen,
          indented,
          showWorkspaceBadge,
          quickPinTarget,
          canDrag,
          dropHalf,
          dragArmed,
          onOpen,
          onOpenMenu,
          onArchiveToggle,
          onPinToggle,
          onRename,
          onDragStart,
          onDragOver,
          onDrop,
          onDragEnd,
        } = props

        const titleRef = useRef(null)
        const marquee = useTitleMarquee(titleRef)

        // Strictly ONE spinner: ONLY on the right tail, NEVER on the left.
        let leadElement = null
        if (!node.archived && !node.blank) {
          if (node.pendingKind) {
            leadElement = h('span', {
              className: 'dshAp_dot dshAp_dotWarn',
              title: t(`status.${node.pendingKind === 'plan-review' ? 'planReview' : node.pendingKind === 'question' ? 'answer' : 'approval'}`),
            })
          } else if (node.unread && !node.activeRun) {
            leadElement = h('span', { className: 'dshAp_dot dshAp_dotUnread', title: t('status.unread') })
          } else if (node.scheduled && !node.activeRun) {
            leadElement = h('span', { title: t('status.scheduled') }, h(IconClock, { size: 12.5 }))
          }
        }

        return h('div', {
          'data-row-key': `session:${contextKey}:${node.id}`,
          className: [
            'dshAp_row',
            indented ? 'dshAp_rowIndented' : '',
            selected ? 'dshAp_rowSelected' : '',
            menuOpen ? 'dshAp_rowMenuOpen' : '',
            node.archived ? 'dshAp_rowArchived' : '',
            dropHalf === 'before' ? 'dshAp_dropBefore' : '',
            dropHalf === 'after' ? 'dshAp_dropAfter' : '',
          ].filter(Boolean).join(' '),
          role: 'treeitem',
          'aria-selected': selected,
          tabIndex: 0,
          draggable: canDrag,
          onDragStart: canDrag ? onDragStart : undefined,
          onDragOver: dragArmed ? onDragOver : undefined,
          onDrop: dragArmed ? onDrop : undefined,
          onDragEnd: canDrag ? onDragEnd : undefined,
          onDoubleClick: node.blank ? undefined : (e) => {
            e.stopPropagation()
            onRename()
          },
          onMouseEnter: marquee.enter,
          onMouseLeave: marquee.leave,
          onContextMenu: node.blank ? undefined : (e) => {
            e.preventDefault()
            onOpenMenu(e.currentTarget)
          },
          onKeyDown: (e) => {
            if (e.target !== e.currentTarget) return
            if (!node.blank && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
              e.preventDefault()
              onOpenMenu(e.currentTarget)
            } else if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onOpen()
            }
          },
          onClick: onOpen,
        },
          h('span', { className: 'dshAp_leadCell' }, leadElement),
          h('span', {
            ref: titleRef,
            className: `dshAp_rowTitle${node.unread ? ' dshAp_rowTitleUnread' : ''}`,
          }, node.title),
          showWorkspaceBadge && h('span', {
            className: 'dshAp_wsSourceTag',
            title: node.workspaceLabel,
          },
            h(IconFolder, { size: 11 }),
            node.workspaceLabel,
          ),
          !node.blank && h('span', { className: 'dshAp_rowTail dshAp_rowTailHideOnHover' },
            node.activeRun
              ? h(IconSpinner, { size: 13, accent: true })
              : h('span', null, formatRelativeTime(node.updatedAt, now, t)),
            node.pinScope === 'workspace' && !showWorkspaceBadge && !node.archived && h('span', { className: 'dshAp_pinGlyph' }, h(IconPin, { size: 12.5, filled: true })),
          ),
          !node.blank && h('span', {
            className: 'dshAp_rowHoverActions',
            onClick: (e) => e.stopPropagation(),
          },
            h('button', {
              type: 'button',
              className: 'dshAp_miniBtn',
              'aria-label': t('session.actions'),
              onClick: (e) => {
                e.stopPropagation()
                onOpenMenu(e.currentTarget)
              },
            }, h(IconDots, { size: 14 })),
            h('button', {
              type: 'button',
              className: 'dshAp_miniBtn',
              'aria-label': t(node.archived ? 'action.unarchive' : 'action.archive'),
              onMouseEnter: (e) => showTooltip(e.currentTarget, t(node.archived ? 'action.unarchive' : 'action.archive')),
              onMouseLeave: hideTooltip,
              onClick: (e) => {
                e.stopPropagation()
                hideTooltip()
                onArchiveToggle()
              },
            }, h(IconArchive, { size: 13.5 })),
            !node.archived && h('button', {
              type: 'button',
              className: 'dshAp_miniBtn',
              'aria-label': t(node.isHostPinned ? 'action.unpin' : (quickPinTarget === 'workspace' ? 'action.pinWorkspace' : 'action.pinSpace')),
              onMouseEnter: (e) => showTooltip(
                e.currentTarget,
                t(node.isHostPinned ? 'action.unpin' : (quickPinTarget === 'workspace' ? 'action.pinWorkspace' : 'action.pinSpace')),
              ),
              onMouseLeave: hideTooltip,
              onClick: (e) => {
                e.stopPropagation()
                hideTooltip()
                onPinToggle()
              },
            }, h(IconPin, { size: 13.5, filled: node.isHostPinned })),
          ),
        )
      }

      // -----------------------------------------------------------------------
      // Main Sidebar Browser (`sidebar.workspaces` winner at priority -10)
      // -----------------------------------------------------------------------
      function CodexWorkspaceSidebar(props) {
        const {
          wide,
          expandSidebar,
          useWorkspaces,
          useSessions,
          useSessionStatus,
          usePanelInfo,
          useSectionScroller,
          t,
        } = props

        const hostState = useMiniStore(hostStore)
        const ui = useMiniStore(uiStore)
        const activePopoverId = useMiniStore(overlayStore, (s) => s.popover?.id ?? null)
        const scheduledIds = useMiniStore(scheduledSessionsStore, (s) => s.ids)

        const scrollSection = useSectionScroller?.()
        const list = (useSessions ? useSessions((s) => s) : null) ?? EMPTY_LIST
        const statuses = (useSessionStatus ? useSessionStatus((s) => s) : null) ?? EMPTY_STATUS
        const panelActive = usePanelInfo ? usePanelInfo((info) => Boolean(info?.activePanelId)) : false
        const storedWorkspaces = (useWorkspaces ? useWorkspaces((s) => s?.items) : null) ?? EMPTY_ITEMS
        const archivedSessionIds = (useWorkspaces ? useWorkspaces((s) => s?.archivedSessionIds) : null) ?? EMPTY_ITEMS
        const pinnedSessionIds = (useWorkspaces ? useWorkspaces((s) => s?.pinnedSessionIds) : null) ?? EMPTY_ITEMS

        const [searchOpen, setSearchOpen] = useState(false)
        const [query, setQuery] = useState('')
        const [activityFilter, setActivityFilter] = useState('all')
        const [activityLimit, setActivityLimit] = useState(ACTIVITY_PAGE_SIZE)
        const [remoteSearch, setRemoteSearch] = useState({ query: '', status: 'idle', items: [], hasMore: false })
        const [watermarks, setWatermarks] = useState({})
        const [dragSession, setDragSession] = useState(null)
        const [dragWorkspace, setDragWorkspace] = useState(null)

        const searchInputRef = useRef(null)
        const searchTriggerRef = useRef(null)
        const searchResultsRef = useRef(null)
        const searchRequest = useMiniStore(searchRequests)
        const handledSearchRequest = useRef(0)
        const hydratedProjectionsRef = useRef(new Set())
        const hydrationTaskRef = useRef(Promise.resolve())
        const prevMainRef = useRef(null)
        const autoRead = useRef(null)
        const previousActivityOpen = useRef(false)

        const openSearch = useCallback((trigger) => {
          hideTooltip()
          searchTriggerRef.current = trigger ?? document.activeElement
          if (!wide) expandSidebar?.()
          setSearchOpen(true)
          searchInputRef.current?.focus()
        }, [wide, expandSidebar])

        const closeSearch = useCallback(() => {
          setQuery('')
          setSearchOpen(false)
          searchTriggerRef.current?.focus()
        }, [])
        const bindScrollArea = useCallback((node) => {
          searchResultsRef.current = node
          scrollSection?.bindScrollerRef(node)
        }, [scrollSection])

        useEffect(() => {
          if (searchRequest === handledSearchRequest.current) return
          handledSearchRequest.current = searchRequest
          openSearch()
        }, [searchRequest, openSearch])
        useEffect(() => {
          if (searchOpen && wide) searchInputRef.current?.focus()
        }, [searchOpen, wide])
        useEffect(() => {
          if (ui.activityOpen && !previousActivityOpen.current && !wide) expandSidebar?.()
          previousActivityOpen.current = ui.activityOpen
        }, [ui.activityOpen, wide, expandSidebar])

        // Keep relative timestamps fresh while idle.
        const [now, setNow] = useState(() => Date.now())
        useEffect(() => {
          const timer = window.setInterval(() => setNow(Date.now()), 60_000)
          return () => window.clearInterval(timer)
        }, [])

        const rawWsList = Array.isArray(storedWorkspaces)
          ? storedWorkspaces
          : (Array.isArray(storedWorkspaces?.items) ? storedWorkspaces.items : [])
        const rawArchived = Array.isArray(archivedSessionIds)
          ? archivedSessionIds
          : (Array.isArray(archivedSessionIds?.archivedSessionIds) ? archivedSessionIds.archivedSessionIds : [])
        const rawPinned = Array.isArray(pinnedSessionIds)
          ? pinnedSessionIds
          : (Array.isArray(pinnedSessionIds?.pinnedSessionIds) ? pinnedSessionIds.pinnedSessionIds : [])

        const defaultWsName = t('workspace.defaultName')
        const workspaces = useMemo(() => rawWsList.map((ws) => ({
          ...ws,
          displayTitle: ws.title === 'default-workspace' ? defaultWsName : ws.title,
        })), [rawWsList, defaultWsName])

        const archivedSet = useMemo(() => new Set(rawArchived), [rawArchived])
        const pinnedSet = useMemo(() => new Set(rawPinned), [rawPinned])
        const scheduledSet = useMemo(() => new Set(Array.isArray(scheduledIds) ? scheduledIds : []), [scheduledIds])

        const mainSessionSummary = useMemo(
          () => Object.values(list?.byId ?? {}).find((s) => (s?.retainedBy?.mainView ?? 0) > 0),
          [list?.byId],
        )
        const mainId = mainSessionSummary ? (mainSessionSummary.id ?? mainSessionSummary.sessionId) : undefined
        const selectedSessionId = panelActive ? undefined : mainId

        // Auto-mark main session as read when viewed or when a turn finishes while viewing it
        const mainProjEndAt = mainId ? (list?.projectionsBySession?.[mainId]?.values?.[PROJECTION_KEY]?.lastTurnEndAt ?? 0) : 0
        const mainUpdatedAt = mainSessionSummary?.updatedAt ?? 0
        const mainNativeUnread = statuses.get(selectedSessionId)?.completionUnread === true
        useEffect(() => {
          if (mainProjEndAt > 0) syncFromHost()
        }, [mainId, mainProjEndAt])
        useEffect(() => {
          if (!selectedSessionId) {
            prevMainRef.current = null
            autoRead.current = null
            return
          }
          const justSwitched = prevMainRef.current !== selectedSessionId
          prevMainRef.current = selectedSessionId
          const readMark = Math.max(hostState.readAt?.[selectedSessionId] ?? 0, hostState.allReadAt ?? 0)
          const forced = hostState.forceUnread?.[selectedSessionId] === true
          const targetTs = mainNativeUnread ? Math.max(mainUpdatedAt, mainProjEndAt) : mainProjEndAt
          if (forced ? !justSwitched : targetTs <= readMark) return
          if (autoRead.current?.id === selectedSessionId && autoRead.current.ts === targetTs && !justSwitched) return
          autoRead.current = { id: selectedSessionId, ts: targetTs }
          operations.markRead(selectedSessionId, Math.max(Date.now(), targetTs), true)
        }, [selectedSessionId, mainUpdatedAt, mainProjEndAt, mainNativeUnread, hostState.readAt, hostState.forceUnread, hostState.allReadAt])

        // Ensure currently active session's workspace is permanently recorded as expanded
        useEffect(() => {
          if (!selectedSessionId) return
          const owningWs = workspaces.find((w) => (w.sessionIds ?? []).includes(selectedSessionId))
          if (owningWs && ui.groupExpansion[owningWs.workspaceId] !== true) {
            const nextExpansion = { ...ui.groupExpansion, [owningWs.workspaceId]: true }
            uiStore.set((c) => ({ ...c, groupExpansion: nextExpansion }))
            writeNativeGroupExpansion(nextExpansion)
          }
        }, [selectedSessionId, workspaces])

        // Lazily hydrate cold-session snippet projections when Activity View opens
        useEffect(() => {
          if (!ui.activityOpen) return undefined
          syncFromHost()
          if (typeof ctx.sessions?.refreshProjections !== 'function') return undefined
          let cancelled = false
          // Serialize refreshes across close/reopen or list changes as well as
          // within a batch. An in-flight request must finish before the next
          // worker takes its snapshot, so failures remain eligible for retry.
          const task = hydrationTaskRef.current.then(async () => {
            if (cancelled) return
            const candidates = (list?.ids ?? [])
              .filter((id) => {
                const s = list?.byId?.[id]
                if (!s || s.blank || s.origin === 'subagent' || archivedSet.has(id)) return false
                if (hydratedProjectionsRef.current.has(id)) return false
                const existing = list?.projectionsBySession?.[id]?.values?.[PROJECTION_KEY]
                  ?? s.projectionValues?.[PROJECTION_KEY]
                return existing === undefined
              })
            for (const sid of candidates) {
              if (cancelled) break
              hydratedProjectionsRef.current.add(sid)
              try {
                const result = await ctx.sessions.refreshProjections(sid)
                if (result?.ok === false) hydratedProjectionsRef.current.delete(sid)
              } catch (_err) { hydratedProjectionsRef.current.delete(sid) }
            }
          })
          hydrationTaskRef.current = task
          return () => { cancelled = true }
        }, [ui.activityOpen, list?.ids])

        const workspaceBySession = useMemo(() => {
          const map = new Map()
          for (const ws of workspaces) {
            for (const sid of (ws.sessionIds ?? [])) {
              if (!map.has(sid)) {
                map.set(sid, ws)
              }
            }
          }
          return map
        }, [workspaces])

        const enrichedById = useMemo(() => {
          const out = new Map()
          for (const rawId of (list?.ids ?? [])) {
            const summary = list?.byId?.[rawId]
            if (!summary) continue
            const id = summary.id ?? summary.sessionId ?? rawId
            if (summary.origin === 'subagent') continue
            const status = statuses?.get ? statuses.get(id) : undefined
            const proj = list?.projectionsBySession?.[id]?.values?.[PROJECTION_KEY]
              ?? summary.projectionValues?.[PROJECTION_KEY]
              ?? {}
            const subCatalog = list?.projectionsBySession?.[id]?.values?.subagentCatalog
            const runningSubagents = Array.isArray(subCatalog)
              ? subCatalog.reduce((acc, child) => acc + (((((statuses?.get ? statuses.get(child.id)?.running : undefined) ?? list?.byId?.[child.id]?.running) === true) ? 1 : 0)), 0)
              : 0

            const running = (status?.running ?? summary.running) === true
            const pendingKind = ['approval', 'plan-review', 'question'].includes(status?.pendingInteraction?.kind)
              ? status.pendingInteraction.kind
              : undefined
            const archived = archivedSet.has(id)
            const isHostPinned = !archived && pinnedSet.has(id)
            const pinScope = resolvePinScope(id, isHostPinned, hostState)
            const ws = workspaceBySession.get(id)
            const wsLabel = ws ? ws.displayTitle : (basenameOfPath(summary.cwd) || t('section.ungrouped'))

            const unread = !archived && !summary.blank && checkSessionUnread({
              sessionId: id,
              running: running || runningSubagents > 0,
              completionUnread: status?.completionUnread === true,
              lastTurnEndAt: proj.lastTurnEndAt ?? 0,
              updatedAt: summary.updatedAt ?? 0,
              isMain: id === selectedSessionId,
            }, hostState)

            out.set(id, {
              id,
              rawTitle: summary.blank ? '' : (summary.title?.trim() ?? ''),
              title: summary.blank
                ? t('session.new')
                : (summary.title?.trim() || t('session.untitled')),
              blank: summary.blank === true,
              running,
              runningSubagents,
              activeRun: running || runningSubagents > 0,
              pendingKind,
              unread,
              archived,
              isHostPinned,
              pinScope,
              scheduled: scheduledSet.has(id),
              workspaceId: ws?.workspaceId,
              workspaceLabel: wsLabel,
              updatedAt: summary.updatedAt ?? 0,
              lastTurnEndAt: proj.lastTurnEndAt ?? 0,
              snippet: proj.lastAssistantSnippet ?? '',
            })
          }
          return out
        }, [
          list,
          statuses,
          archivedSet,
          pinnedSet,
          scheduledSet,
          hostState.pinMode,
          hostState.defaultPinTarget,
          hostState.pinScopes,
          hostState.readAt,
          hostState.forceUnread,
          hostState.baselineAt,
          hostState.allReadAt,
          workspaceBySession,
          selectedSessionId,
          t,
        ])

        const activityStats = useMemo(() => {
          let runningCount = 0
          let unreadCount = 0
          let pendingCount = 0
          let totalAttention = 0
          for (const node of enrichedById.values()) {
            if (node.blank || node.archived) continue
            if (node.pendingKind) pendingCount += 1
            if (node.activeRun) runningCount += 1
            if (node.unread) unreadCount += 1
            if (node.activeRun || node.unread || node.pendingKind) totalAttention += 1
          }
          return {
            runningCount,
            unreadCount,
            pendingCount,
            totalAttention,
          }
        }, [enrichedById])

        const handleOpenSession = useCallback((sessionId) => {
          const node = enrichedById.get(sessionId)
          if (node?.archived) {
            showToast(t('toast.archivedNotOpenable'))
            return false
          }
          if (node?.unread) {
            operations.markRead(sessionId, Math.max(Date.now(), node.updatedAt, node.lastTurnEndAt))
          }
          ctx.uiWorkspace.openSession(sessionId)
          return true
        }, [enrichedById, t])

        const recentActivity = useMemo(() => ui.activityOpen
          ? [...enrichedById.values()]
            .filter((node) => !node.blank && !node.archived)
            .sort((a, b) => Math.max(b.updatedAt, b.lastTurnEndAt) - Math.max(a.updatedAt, a.lastTurnEndAt))
          : EMPTY_ITEMS, [ui.activityOpen, enrichedById])
        // Menus, drag state and the minute clock repaint the view without
        // changing its data. Keep filtering and sorting out of those renders.
        const activityCollections = useMemo(() => {
          if (!ui.activityOpen) return { sortedPriority: EMPTY_ITEMS, feedCandidates: EMPTY_ITEMS }
          const prefs = hostState.activityPrefs
          const allNodes = recentActivity.filter((node) => {
            if (activityFilter === 'pending') return Boolean(node.pendingKind)
            if (activityFilter === 'running') return node.activeRun
            if (activityFilter === 'unread') return node.unread
            return !prefs.unreadOnly || node.activeRun || node.pendingKind !== undefined || node.unread
          })
          const sortedPriority = prefs.showPrioritySection
            ? allNodes.filter((n) => n.activeRun || n.pendingKind !== undefined || n.unread ||
              (prefs.includePinnedInPriority && n.pinScope !== null) ||
              (prefs.includeScheduledInPriority && n.scheduled)).sort((a, b) => {
              if ((a.pendingKind !== undefined) !== (b.pendingKind !== undefined)) {
                return a.pendingKind !== undefined ? -1 : 1
              }
              if (a.activeRun !== b.activeRun) return a.activeRun ? -1 : 1
              if (a.unread !== b.unread) return a.unread ? -1 : 1
              return Math.max(b.updatedAt, b.lastTurnEndAt) - Math.max(a.updatedAt, a.lastTurnEndAt)
            })
            : EMPTY_ITEMS
          const priorityIds = new Set(sortedPriority.map((n) => n.id))
          return { sortedPriority, feedCandidates: allNodes.filter((n) => !priorityIds.has(n.id)) }
        }, [ui.activityOpen, recentActivity, activityFilter, hostState.activityPrefs])
        const searchableByRecency = useMemo(() => searchOpen
          ? [...enrichedById.values()]
            .filter((node) => !node.blank &&
              (ui.archivedFilter === 'show' || (ui.archivedFilter === 'only' ? node.archived : !node.archived)))
            .sort((a, b) => b.updatedAt - a.updatedAt)
          : EMPTY_ITEMS, [searchOpen, enrichedById, ui.archivedFilter])
        const searchableIds = useMemo(() => new Set(searchableByRecency.map((node) => node.id)), [searchableByRecency])

        const trimmedQuery = query.replaceAll('\0', '').slice(0, SEARCH_MAX_CHARS).trim()
        useEffect(() => {
          if (!searchOpen || trimmedQuery === '') {
            setRemoteSearch({ query: '', status: 'idle', items: [], hasMore: false })
            return undefined
          }
          const controller = new AbortController()
          setRemoteSearch({ query: trimmedQuery, status: 'loading', items: [], hasMore: false })
          const timer = window.setTimeout(() => {
            ctx.sessions.search(trimmedQuery, controller.signal).then((res) => {
              if (controller.signal.aborted) return
              if (res.ok) {
                setRemoteSearch({
                  query: trimmedQuery,
                  status: 'ready',
                  items: res.value.items ?? [],
                  hasMore: Boolean(res.value.hasMore),
                })
              } else {
                setRemoteSearch({ query: trimmedQuery, status: 'error', items: [], hasMore: false })
              }
            }).catch(() => {
              if (!controller.signal.aborted) {
                setRemoteSearch({ query: trimmedQuery, status: 'error', items: [], hasMore: false })
              }
            })
          }, SEARCH_DEBOUNCE_MS)
          return () => {
            window.clearTimeout(timer)
            controller.abort()
          }
        }, [searchOpen, trimmedQuery])

        // Esc closes search unless a menu or dialog owns the key.
        useEffect(() => {
          if (!searchOpen) return undefined
          const onKeyDown = (e) => {
            if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
            const stage = overlayStore.getSnapshot()
            if (stage.modal !== null || stage.popover !== null) return
            closeSearch()
          }
          document.addEventListener('keydown', onKeyDown)
          return () => document.removeEventListener('keydown', onKeyDown)
        }, [searchOpen, closeSearch])

        const dragActive = dragSession !== null || dragWorkspace !== null
        useEffect(() => {
          if (!dragActive) return undefined
          const onDragOver = (e) => {
            e.preventDefault()
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
          }
          const onDrop = (e) => e.preventDefault()
          document.addEventListener('dragover', onDragOver)
          document.addEventListener('drop', onDrop)
          return () => {
            document.removeEventListener('dragover', onDragOver)
            document.removeEventListener('drop', onDrop)
          }
        }, [dragActive])

        // Session "..." Menu
        const openSessionActionsMenu = useCallback((node, anchorEl) => {
          const popId = `session-menu:${node.id}`
          openPopover(popId, anchorEl, (dismiss) => {
            const curHost = hostStore.getSnapshot()
            const effectiveScope = resolvePinScope(node.id, node.isHostPinned, curHost)
            const inSpace = effectiveScope === 'space'
            const inWs = effectiveScope === 'workspace'

            return h(Fragment, null,
              // Pin options depending on global pinMode
              !node.archived && curHost.pinMode === 'workspace' && h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  if (node.isHostPinned) operations.unpin(node.id)
                  else operations.pinInWorkspace(node.id)
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconPin, { filled: node.isHostPinned })),
                h('span', { className: 'dshAp_menuItemText' }, t(node.isHostPinned ? 'menu.unpin' : 'menu.pinSession')),
                node.isHostPinned && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              !node.archived && curHost.pinMode !== 'workspace' && h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  if (inSpace) operations.unpin(node.id)
                  else operations.pinToSpace(node.id)
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconPin, { filled: inSpace })),
                h('span', { className: 'dshAp_menuItemText' },
                  t(inSpace ? 'menu.unpinFromSpace' : (inWs ? 'menu.moveToSpace' : 'menu.pinToSpace')),
                ),
                inSpace && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              !node.archived && curHost.pinMode === 'hybrid' && h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  if (inWs) operations.unpin(node.id)
                  else operations.pinInWorkspace(node.id)
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconFolder, { size: 14 })),
                h('span', { className: 'dshAp_menuItemText' },
                  t(inWs ? 'menu.unpinInWorkspace' : (inSpace ? 'menu.moveToWorkspacePin' : 'menu.pinInWorkspace')),
                ),
                inWs && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              // Mark read/unread
              !node.archived && !node.activeRun && h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  if (node.unread) {
                    operations.markRead(node.id, Math.max(Date.now(), node.updatedAt, node.lastTurnEndAt))
                  } else {
                    operations.markUnread(node.id)
                  }
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconMailDot, { unread: !node.unread })),
                h('span', { className: 'dshAp_menuItemText' }, t(node.unread ? 'menu.markRead' : 'menu.markUnread')),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              // Rename
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  overlayStore.set((c) => ({
                    ...c,
                    modal: {
                      kind: 'rename-session',
                      sessionId: node.id,
                      initialTitle: node.rawTitle,
                    },
                  }))
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconEdit, {})),
                h('span', { className: 'dshAp_menuItemText' }, t('menu.renameSession')),
              ),
              // Fork
              !node.archived && h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  ctx.uiWorkspace.forkSession(node.id).catch((err) => {
                    showToast(t('toast.error', { message: err instanceof Error ? err.message : String(err) }))
                  })
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconBranch, {})),
                h('span', { className: 'dshAp_menuItemText' }, t('menu.forkSession')),
              ),
              // Archive / Unarchive
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  if (node.archived) {
                    ctx.uiWorkspace.unarchiveSession(node.id).catch(() => {})
                  } else {
                    operations.archiveSessionWithConfirm(node.id, node.title, t)
                  }
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconArchive, {})),
                h('span', { className: 'dshAp_menuItemText' }, t(node.archived ? 'menu.unarchiveSession' : 'menu.archiveSession')),
              ),
              // Copy Session ID
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(node.id).then(() => showToast(t('toast.copied'))).catch(() => {})
                  }
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconCopy, {})),
                h('span', { className: 'dshAp_menuItemText' }, t('menu.copySessionId')),
              ),
            )
          }, 'end', 236)
        }, [t])

        // Collapsed Rail Mode
        if (!wide) {
          return h('div', { className: 'dshAp_root dshAp_rail' },
            h('button', {
              type: 'button',
              className: `dshAp_railBtn${ui.activityOpen ? ' dshAp_railBtnActive' : ''}`,
              'aria-label': t(ui.activityOpen ? 'activity.close' : 'activity.open'),
              'aria-pressed': ui.activityOpen,
              onMouseEnter: (e) => showTooltip(e.currentTarget, t(ui.activityOpen ? 'activity.close' : 'activity.open'), 'act-toggle'),
              onMouseLeave: hideTooltip,
              onClick: () => {
                hideTooltip()
                uiStore.set((c) => {
                  const next = !c.activityOpen
                  return { ...c, activityOpen: next }
                })
              },
            },
              h(IconBell, { size: 18, filled: ui.activityOpen }),
              activityStats.totalAttention > 0 && h('span', {
                className: `dshAp_bellBadge${activityStats.pendingCount > 0 ? ' dshAp_bellBadgeWarn' : ''}`,
              }),
            ),
            h('button', {
              type: 'button',
              className: 'dshAp_railBtn',
              'aria-label': t('search.label'),
              onMouseEnter: (e) => showTooltip(e.currentTarget, t('search.label')),
              onMouseLeave: hideTooltip,
              onClick: (event) => openSearch(event.currentTarget),
            }, h(IconSearch, { size: 18 })),
            h('button', {
              type: 'button',
              className: 'dshAp_railBtn',
              'aria-label': t('workspace.add'),
              onMouseEnter: (e) => showTooltip(e.currentTarget, t('workspace.add')),
              onMouseLeave: hideTooltip,
              onClick: () => {
                hideTooltip()
                triggerAddWorkspace(t)
              },
            }, h(IconPlus, { size: 18 })),
            // Same `...` menu as the expanded header, so view, pin and
            // appearance settings stay reachable from the collapsed rail.
            h('button', {
              type: 'button',
              className: `dshAp_railBtn${activePopoverId === 'view-options' ? ' dshAp_railBtnActive' : ''}`,
              'aria-label': t('viewOptions.label'),
              onMouseEnter: (e) => showTooltip(e.currentTarget, t('viewOptions.label')),
              onMouseLeave: hideTooltip,
              onClick: (e) => {
                hideTooltip()
                openViewOptionsMenu(e.currentTarget)
              },
            }, h(IconDots, { size: 18 })),
          )
        }

        // View & Pinning Options Menu (Dropdown)
        // A hoisted declaration (not a `const`) so the collapsed rail, which
        // returns before this line runs, can still open the same menu.
        function openViewOptionsMenu(anchorEl) {
          openPopover('view-options', anchorEl, (dismiss) => {
            const curUi = uiStore.getSnapshot()
            const curHost = hostStore.getSnapshot()
            const pickGroup = (mode) => {
              uiStore.set((c) => ({ ...c, groupBy: mode }))
              try {
                const curNative = loadNativeWorkspaceView()
                localStorage.setItem(DSH_NATIVE_VIEW_KEY, JSON.stringify({ ...curNative, groupBy: mode }))
              } catch (_err) {}
              dismiss()
            }
            const pickOrder = (mode) => {
              uiStore.set((c) => ({ ...c, orderBy: mode }))
              try {
                const curNative = loadNativeWorkspaceView()
                localStorage.setItem(DSH_NATIVE_VIEW_KEY, JSON.stringify({ ...curNative, orderBy: mode }))
              } catch (_err) {}
              dismiss()
            }
            const pickArchive = (mode) => {
              uiStore.set((c) => ({ ...c, archivedFilter: mode }))
              try {
                const curNative = loadNativeWorkspaceView()
                localStorage.setItem(DSH_NATIVE_VIEW_KEY, JSON.stringify({ ...curNative, archivedFilter: mode }))
              } catch (_err) {}
              dismiss()
            }
            const pickPinMode = (mode) => {
              operations.setPinConfig({ pinMode: mode })
              dismiss()
            }
            return h(Fragment, null,
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  openAppearanceModal()
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconPalette, {})),
                h('span', { className: 'dshAp_menuItemText' }, t('menu.appearance')),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('div', { className: 'dshAp_menuSectionLabel' }, t('pinMode.label')),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickPinMode('workspace') },
                h('span', { className: 'dshAp_menuItemText' }, t('pinMode.workspace')),
                curHost.pinMode === 'workspace' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickPinMode('space') },
                h('span', { className: 'dshAp_menuItemText' }, t('pinMode.space')),
                curHost.pinMode === 'space' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickPinMode('hybrid') },
                h('span', { className: 'dshAp_menuItemText' }, t('pinMode.hybrid')),
                curHost.pinMode === 'hybrid' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('div', { className: 'dshAp_menuSectionLabel' }, t('groupBy.label')),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickGroup('workspace') },
                h('span', { className: 'dshAp_menuItemText' }, t('groupBy.workspace')),
                curUi.groupBy === 'workspace' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickGroup('workspace-tree') },
                h('span', { className: 'dshAp_menuItemText' }, t('groupBy.workspaceTree')),
                curUi.groupBy === 'workspace-tree' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickGroup('flat') },
                h('span', { className: 'dshAp_menuItemText' }, t('groupBy.flat')),
                curUi.groupBy === 'flat' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('div', { className: 'dshAp_menuSectionLabel' }, t('orderBy.label')),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickOrder('updated') },
                h('span', { className: 'dshAp_menuItemText' }, t('orderBy.updated')),
                curUi.orderBy === 'updated' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickOrder('manual') },
                h('span', { className: 'dshAp_menuItemText' }, t('orderBy.manual')),
                curUi.orderBy === 'manual' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('div', { className: 'dshAp_menuSectionLabel' }, t('filterBy.label')),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickArchive('default') },
                h('span', { className: 'dshAp_menuItemText' }, t('filter.hideArchived')),
                curUi.archivedFilter === 'default' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickArchive('show') },
                h('span', { className: 'dshAp_menuItemText' }, t('filter.showArchived')),
                curUi.archivedFilter === 'show' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', { type: 'button', role: 'menuitem', className: 'dshAp_menuItem', onClick: () => pickArchive('only') },
                h('span', { className: 'dshAp_menuItemText' }, t('filter.onlyArchived')),
                curUi.archivedFilter === 'only' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
            )
          }, 'end', 260)
        }

        // Pinned Space Options Menu
        const openPinSpaceOptionsMenu = (anchorEl) => {
          openPopover('pin-space-options', anchorEl, (dismiss) => {
            const curHost = hostStore.getSnapshot()
            const toggleHideInWs = () => {
              operations.setPinConfig({ hideSpacePinsInWorkspace: !curHost.hideSpacePinsInWorkspace })
              dismiss()
            }
            const toggleAlwaysShow = () => {
              operations.setPinConfig({ alwaysShowPinSpace: !curHost.alwaysShowPinSpace })
              dismiss()
            }
            const pickDefaultTarget = (target) => {
              operations.setPinConfig({ defaultPinTarget: target })
              dismiss()
            }
            const pickPinMode = (mode) => {
              operations.setPinConfig({ pinMode: mode })
              dismiss()
            }

            return h(Fragment, null,
              h('div', { className: 'dshAp_menuSectionLabel' }, t('pinSpace.options')),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: toggleHideInWs,
              },
                h('span', { className: 'dshAp_menuItemText' }, t('pinOption.hideInWorkspace')),
                curHost.hideSpacePinsInWorkspace && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: toggleAlwaysShow,
              },
                h('span', { className: 'dshAp_menuItemText' }, t('pinOption.alwaysShowSpace')),
                curHost.alwaysShowPinSpace && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('div', { className: 'dshAp_menuSectionLabel' }, t('pinDefault.label')),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => pickDefaultTarget('space'),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('pinDefault.space')),
                curHost.defaultPinTarget === 'space' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => pickDefaultTarget('workspace'),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('pinDefault.workspace')),
                curHost.defaultPinTarget === 'workspace' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('div', { className: 'dshAp_menuSectionLabel' }, t('pinMode.label')),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => pickPinMode('hybrid'),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('pinMode.hybrid')),
                curHost.pinMode === 'hybrid' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => pickPinMode('space'),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('pinMode.space')),
                curHost.pinMode === 'space' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => pickPinMode('workspace'),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('pinMode.workspace')),
                curHost.pinMode === 'workspace' && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
            )
          }, 'end', 260)
        }

        // Activity Options Menu
        const openActivityOptionsMenu = (anchorEl) => {
          openPopover('activity-options', anchorEl, (dismiss) => {
            const prefs = hostStore.getSnapshot().activityPrefs
            const curArchived = uiStore.getSnapshot().archivedFilter
            const hasUnread = activityStats.unreadCount > 0

            return h(Fragment, null,
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  openAppearanceModal()
                },
              },
                h('span', { className: 'dshAp_menuItemIcon' }, h(IconPalette, {})),
                h('span', { className: 'dshAp_menuItemText' }, t('menu.appearance')),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('div', { className: 'dshAp_menuSectionLabel' }, t('activity.menu.show')),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => operations.setActivityPrefs({ showPrioritySection: !prefs.showPrioritySection }),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('activity.menu.prioritySection')),
                prefs.showPrioritySection && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => operations.setActivityPrefs({ includePinnedInPriority: !prefs.includePinnedInPriority }),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('activity.menu.pinned')),
                prefs.includePinnedInPriority && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => operations.setActivityPrefs({ includeScheduledInPriority: !prefs.includeScheduledInPriority }),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('activity.menu.scheduled')),
                prefs.includeScheduledInPriority && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => operations.setActivityPrefs({ unreadOnly: !prefs.unreadOnly }),
              },
                h('span', { className: 'dshAp_menuItemText' }, t('activity.menu.unreadOnly')),
                prefs.unreadOnly && h('span', { className: 'dshAp_menuItemCheck' }, h(IconCheck, {})),
              ),
              h('div', { className: 'dshAp_menuSep' }),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                disabled: !hasUnread,
                onClick: () => {
                  dismiss()
                  operations.markAllRead()
                },
              },
                h('span', { className: 'dshAp_menuItemText' }, t('activity.menu.markAllRead')),
              ),
              h('button', {
                type: 'button',
                role: 'menuitem',
                className: 'dshAp_menuItem',
                onClick: () => {
                  dismiss()
                  uiStore.set((c) => ({
                    ...c,
                    activityOpen: false,
                    archivedFilter: curArchived === 'only' ? 'default' : 'only',
                  }))
                },
              },
                h('span', { className: 'dshAp_menuItemText' },
                  t(curArchived === 'only' ? 'activity.menu.backToNormal' : 'activity.menu.archiveChats'),
                ),
              ),
            )
          }, 'start', 216)
        }

        // ---------------------------------------------------------------------
        // Row element builder: no hooks here, SessionRow owns them.
        // ---------------------------------------------------------------------
        const renderSessionRow = (node, options = {}) => {
          const {
            contextKey = '',
            indented = false,
            showWorkspaceBadge = false,
            orderedIds = [],
            onReorder,
          } = options
          const canDrag = !node.blank && !node.archived && typeof onReorder === 'function'
          const sameDragContext = dragSession !== null && dragSession.contextKey === contextKey
          const dropHalf = sameDragContext && dragSession.overId === node.id ? dragSession.half : null
          const quickPinTarget = hostState.pinMode === 'workspace'
            ? 'workspace'
            : (hostState.pinMode === 'space' ? 'space' : hostState.defaultPinTarget)

          return h(SessionRow, {
            key: `${contextKey}:${node.id}`,
            contextKey,
            node,
            t,
            now,
            selected: node.id === selectedSessionId,
            menuOpen: activePopoverId === `session-menu:${node.id}`,
            indented,
            showWorkspaceBadge,
            quickPinTarget,
            canDrag,
            dragArmed: sameDragContext,
            dropHalf,
            onOpen: () => handleOpenSession(node.id),
            onOpenMenu: (anchorEl) => openSessionActionsMenu(node, anchorEl),
            onRename: () => overlayStore.set((c) => ({
              ...c,
              modal: { kind: 'rename-session', sessionId: node.id, initialTitle: node.rawTitle },
            })),
            onArchiveToggle: () => {
              if (node.archived) {
                ctx.uiWorkspace.unarchiveSession(node.id).catch(() => {})
                return
              }
              operations.archiveSessionWithConfirm(node.id, node.title, t)
            },
            onPinToggle: () => {
              if (node.isHostPinned) operations.unpin(node.id)
              else if (quickPinTarget === 'workspace') operations.pinInWorkspace(node.id)
              else operations.pinToSpace(node.id)
            },
            onDragStart: (e) => {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', node.id)
              setDragSession({ contextKey, sessionId: node.id, overId: null, half: null })
            },
            onDragOver: (e) => {
              if (!dragSession || dragSession.sessionId === node.id) return
              e.preventDefault()
              const rect = e.currentTarget.getBoundingClientRect()
              const half = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
              setDragSession((cur) => (cur ? { ...cur, overId: node.id, half: node.blank ? 'after' : half } : null))
            },
            onDrop: (e) => {
              e.preventDefault()
              if (!dragSession || dragSession.sessionId === node.id) {
                setDragSession(null)
                return
              }
              const rect = e.currentTarget.getBoundingClientRect()
              const half = node.blank ? 'after' : (e.clientY < rect.top + rect.height / 2 ? 'before' : 'after')
              const without = orderedIds.filter((id) => id !== dragSession.sessionId)
              const idx = without.indexOf(node.id)
              if (idx !== -1) {
                without.splice(idx + (half === 'after' ? 1 : 0), 0, dragSession.sessionId)
                onReorder(without)
              }
              setDragSession(null)
            },
            onDragEnd: () => setDragSession(null),
          })
        }

        // ---------------------------------------------------------------------
        // Render 1: Activity View
        // ---------------------------------------------------------------------
        const renderActivityView = () => {
          const prefs = hostState.activityPrefs
          const { sortedPriority, feedCandidates } = activityCollections
          const priorityNodes = sortedPriority.slice(0, activityLimit)
          const hasMore = sortedPriority.length > activityLimit || feedCandidates.length > activityLimit

          const dateGroups = []
          const groupMap = new Map()
          for (const node of feedCandidates.slice(0, activityLimit)) {
            const ts = Math.max(node.updatedAt, node.lastTurnEndAt)
            const bucket = formatActivityDateBucket(ts, now, t)
            let grp = groupMap.get(bucket.key)
            if (!grp) {
              grp = { key: bucket.key, label: bucket.label, items: [] }
              groupMap.set(bucket.key, grp)
              dateGroups.push(grp)
            }
            grp.items.push(node)
          }

          const rowKeys = []
          if (prefs.showPrioritySection) {
            rowKeys.push('act:priority:header')
            for (const p of priorityNodes) rowKeys.push(`act:priority:${p.id}`)
          }
          for (const dg of dateGroups) {
            rowKeys.push(`act:date:${dg.key}`)
            for (const item of dg.items) rowKeys.push(`act:item:${item.id}`)
          }
          if (dateGroups.length === 0 && priorityNodes.length === 0) rowKeys.push('act:empty')

          return h(AnimatedRows, {
            key: 'activity',
            className: 'dshAp_treeContainer dshAp_viewFadeIn',
            label: t('section.activity'),
            ready: list?.phase !== 'loading',
            rowKeys,
            resetKey: 'activity',
          },
            // Priority section
            prefs.showPrioritySection && h('div', { key: 'act:priority', className: 'dshAp_actSection' },
              h('div', {
                'data-row-key': 'act:priority:header',
                className: 'dshAp_actGroupTitle dshAp_actGroupTitleAccent',
              },
                h('span', null, t('section.priority')),
                h('button', {
                  type: 'button',
                  className: 'dshAp_miniBtn',
                  'aria-label': t('activity.menu.show'),
                  onClick: (e) => {
                    e.stopPropagation()
                    openActivityOptionsMenu(e.currentTarget)
                  },
                }, h(IconDots, { size: 14 })),
              ),
              priorityNodes.length === 0
                ? h('div', { className: 'dshAp_emptyHint', style: { paddingLeft: '10px' } }, t('activity.priorityEmpty'))
                : priorityNodes.map((node) => {
                  const selected = node.id === selectedSessionId
                  const statusBadge = node.pendingKind === 'approval'
                    ? t('status.approval')
                    : node.pendingKind === 'plan-review'
                      ? t('status.planReview')
                      : node.pendingKind === 'question'
                        ? t('status.answer')
                        : (node.runningSubagents > 0 && !node.running ? t('status.subagents', { n: node.runningSubagents }) : null)
                  return h('div', {
                    key: node.id,
                    'data-row-key': `act:priority:${node.id}`,
                    className: `dshAp_priorityCard${selected ? ' dshAp_priorityCardSelected' : ''}`,
                    role: 'button',
                    tabIndex: 0,
                    onClick: () => handleOpenSession(node.id),
                    onContextMenu: (e) => { e.preventDefault(); openSessionActionsMenu(node, e.currentTarget) },
                    onKeyDown: (e) => {
                      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
                      e.preventDefault()
                      handleOpenSession(node.id)
                    },
                  },
                    h('div', { className: 'dshAp_actTopLine' },
                      node.unread && !node.activeRun && h('span', { className: 'dshAp_dot dshAp_dotUnread' }),
                      node.pendingKind && h('span', { className: 'dshAp_dot dshAp_dotWarn' }),
                      h('span', { className: `dshAp_actTitle${node.unread ? ' dshAp_actTitleUnread' : ''}` }, node.title),
                      node.activeRun && h(IconSpinner, { size: 14, accent: true }),
                      h('button', {
                        type: 'button',
                        className: 'dshAp_miniBtn dshAp_actHoverMenuBtn',
                        'aria-label': t('session.actions'),
                        onClick: (e) => {
                          e.stopPropagation()
                          openSessionActionsMenu(node, e.currentTarget)
                        },
                      }, h(IconDots, { size: 14 })),
                    ),
                    h('div', { className: 'dshAp_actSubLine' },
                      h(IconFolder, { size: 12.5 }),
                      h('span', { className: 'dshAp_actWorkspace', title: node.workspaceLabel }, node.workspaceLabel),
                      statusBadge && h('span', { className: 'dshAp_actStatus' }, statusBadge),
                    ),
                    node.snippet && !node.activeRun && h('div', { className: 'dshAp_actSnippet' }, node.snippet),
                  )
                }),
            ),

            // Date groups
            dateGroups.length === 0 && priorityNodes.length === 0
              ? h('div', { key: 'act:empty', 'data-row-key': 'act:empty', className: 'dshAp_emptyBlock' },
                h(IconBell, { size: 22 }),
                h('div', null, t(activityFilter !== 'all' ? 'activity.filter.empty' : prefs.unreadOnly ? 'activity.empty' : 'activity.emptyAll')),
              )
              : dateGroups.map((grp) => h('div', { key: grp.key, className: 'dshAp_actSection' },
                h('div', {
                  'data-row-key': `act:date:${grp.key}`,
                  className: 'dshAp_actGroupTitle',
                },
                  h('span', null, grp.label),
                ),
                grp.items.map((node) => {
                  const selected = node.id === selectedSessionId
                  const menuOpen = activePopoverId === `session-menu:${node.id}`
                  return h('div', {
                    key: node.id,
                    'data-row-key': `act:item:${node.id}`,
                    className: `dshAp_actRow${selected ? ' dshAp_actRowSelected' : ''}${menuOpen ? ' dshAp_actRowMenuOpen' : ''}`,
                    role: 'button',
                    tabIndex: 0,
                    onClick: () => handleOpenSession(node.id),
                    onContextMenu: (e) => { e.preventDefault(); openSessionActionsMenu(node, e.currentTarget) },
                    onKeyDown: (e) => {
                      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
                      e.preventDefault()
                      handleOpenSession(node.id)
                    },
                  },
                    h('div', { className: 'dshAp_actTopLine' },
                      node.unread && !node.activeRun && h('span', { className: 'dshAp_dot dshAp_dotUnread' }),
                      h('span', { className: `dshAp_actTitle${node.unread ? ' dshAp_actTitleUnread' : ''}` }, node.title),
                      node.activeRun && h(IconSpinner, { size: 13.5, accent: true }),
                      h('button', {
                        type: 'button',
                        className: 'dshAp_miniBtn dshAp_actHoverMenuBtn',
                        'aria-label': t('session.actions'),
                        onClick: (e) => {
                          e.stopPropagation()
                          openSessionActionsMenu(node, e.currentTarget)
                        },
                      }, h(IconDots, { size: 14 })),
                    ),
                    h('div', { className: 'dshAp_actSubLine' },
                      h('span', { className: 'dshAp_actWorkspace', title: node.workspaceLabel }, node.workspaceLabel),
                      h('span', { className: 'dshAp_actStatus' }, formatRelativeTime(node.updatedAt, now, t))),
                    node.snippet && h('div', { className: 'dshAp_actSnippet' }, node.snippet),
                  )
                }),
              )),
            hasMore && h('button', {
              type: 'button', className: 'dshAp_overflowBtn',
              onClick: () => setActivityLimit((limit) => limit + ACTIVITY_PAGE_SIZE),
            }, t('activity.more')),
          )
        }

        // ---------------------------------------------------------------------
        // Render 2: Codex Normal View (置顶 strictly ABOVE 项目 ⌄)
        // ---------------------------------------------------------------------
        const renderNormalView = () => {
          const isSessionVisibleInFilter = (node) => {
            if (!node) return false
            if (node.blank && node.id !== selectedSessionId) return false
            if (ui.archivedFilter === 'default') return !node.archived
            if (ui.archivedFilter === 'only') return node.archived
            return true
          }

          // Standalone pinned area: shown above the project list unless pinMode is 'workspace'
          const showTopPinSpace = ui.archivedFilter !== 'only' && hostState.pinMode !== 'workspace'
          const rawSpacePinIds = showTopPinSpace
            ? rawPinned.filter((id) => {
              const node = enrichedById.get(id)
              return node && !node.blank && !node.archived && node.pinScope === 'space'
            })
            : []
          const orderRank = new Map((hostState.spaceOrder ?? []).map((id, i) => [id, i]))
          const spacePinNodes = [...rawSpacePinIds]
            .sort((a, b) => {
              const ra = orderRank.get(a)
              const rb = orderRank.get(b)
              if (ra !== undefined && rb !== undefined) return ra - rb
              if (ra !== undefined) return -1
              if (rb !== undefined) return 1
              return 0
            })
            .map((id) => enrichedById.get(id))
            .filter(Boolean)

          const renderTopPinSpace = showTopPinSpace && (spacePinNodes.length > 0 || hostState.alwaysShowPinSpace)
          const orderedSpaceIds = spacePinNodes.map((node) => node.id)
          const spacePinSet = new Set(orderedSpaceIds)

          const owningWsId = enrichedById.get(selectedSessionId)?.workspaceId
          const isGroupExpanded = (grp) => (Object.hasOwn(ui.groupExpansion, grp.key)
            ? Boolean(ui.groupExpansion[grp.key])
            : (grp.workspaceId !== undefined && grp.workspaceId === owningWsId) || workspaces.length <= 6)

          // One derivation feeds the FLIP row keys and the rows alike.
          const slicedGroups = new Map()
          const sliceVisible = (grp) => {
            if (slicedGroups.has(grp.key)) return slicedGroups.get(grp.key)
            let autoReq = SESSION_WATERMARK_BASE
            let nonBlankIdx = 0
            for (const s of grp.sessions) {
              if (s.blank) continue
              nonBlankIdx += 1
              if (nonBlankIdx <= SESSION_WATERMARK_AUTO_MAX && (s.activeRun || s.pendingKind || s.unread || s.id === selectedSessionId)) {
                autoReq = Math.max(autoReq, nonBlankIdx)
              }
            }
            const stored = watermarks[grp.key] ?? SESSION_WATERMARK_BASE
            const wm = Math.max(autoReq, stored)
            let count = 0
            const visibleSessions = grp.sessions.filter((s) => {
              if (s.blank) return true
              count += 1
              return count <= wm
            })
            const result = {
              wm,
              visibleSessions,
              hiddenCount: grp.sessions.length - visibleSessions.length,
              manuallyRaised: stored > autoReq,
            }
            slicedGroups.set(grp.key, result)
            return result
          }

          const orderSessions = (ids) => {
            const blanks = []
            const wsPins = []
            const ordinary = []
            for (const id of ids) {
              const node = enrichedById.get(id)
              if (!node) continue
              if (node.blank) blanks.push(node)
              else if (node.pinScope === 'workspace') wsPins.push(node)
              else ordinary.push(node)
            }
            // The blank the user is currently editing leads its list.
            blanks.sort((a, b) => (b.id === selectedSessionId ? 1 : 0) - (a.id === selectedSessionId ? 1 : 0))
            return [...blanks, ...wsPins, ...ordinary]
          }

          const collectMembers = (rawMemberIds) => {
            const visibleIds = (rawMemberIds ?? []).filter((id) => {
              const node = enrichedById.get(id)
              if (!isSessionVisibleInFilter(node)) return false
              if (hostState.hideSpacePinsInWorkspace && spacePinSet.has(id)) return false
              return true
            })
            const base = ui.orderBy === 'manual'
              ? reconcileAccountOrder(visibleIds, ui.sessionOrderByAccount[ui.groupBy === 'flat' ? FLAT_ORDER_KEY : ''], list.byId)
              : orderIdsByRecency(visibleIds, list.byId)
            return orderSessions(base)
          }

          const flatMode = ui.groupBy === 'flat'

          // Single list: every session is one top-level row with a workspace badge.
          const flatNodes = flatMode
            ? orderSessions(
              ui.orderBy === 'manual'
                ? reconcileAccountOrder(
                  list.ids.filter((id) => {
                    const node = enrichedById.get(id)
                    if (!isSessionVisibleInFilter(node)) return false
                    if (hostState.hideSpacePinsInWorkspace && spacePinSet.has(id)) return false
                    return true
                  }),
                  ui.sessionOrderByAccount[FLAT_ORDER_KEY],
                  list.byId,
                )
                : orderIdsByRecency(
                  list.ids.filter((id) => {
                    const node = enrichedById.get(id)
                    if (!isSessionVisibleInFilter(node)) return false
                    if (hostState.hideSpacePinsInWorkspace && spacePinSet.has(id)) return false
                    return true
                  }),
                  list.byId,
                ),
            )
            : []
          // Keep the complete order for search and drag operations while only
          // mounting one page of ordinary rows. The current row remains visible
          // even when it was opened from search beyond the current page.
          let nonBlankFlatCount = 0
          const visibleFlatNodes = flatNodes.filter((node) => {
            if (node.blank) return true
            nonBlankFlatCount += 1
            return nonBlankFlatCount <= ui.flatLimit || node.id === selectedSessionId
          })
          const hiddenFlatCount = flatNodes.length - visibleFlatNodes.length

          // Grouped workspace items
          const accountedSet = new Set(workspaces.flatMap((ws) => ws.sessionIds ?? []))
          const ungroupedIds = list.ids.filter((id) => !accountedSet.has(id) && enrichedById.has(id))
          const parentMap = buildParentWorkspaceMap(ui.groupBy === 'workspace-tree', workspaces)

          const groupEntries = []
          if (!flatMode) {
            for (const ws of workspaces) {
              const sessions = collectMembers(ws.sessionIds)
              if (ui.archivedFilter === 'only' && sessions.length === 0) continue
              groupEntries.push({
                key: ws.workspaceId,
                workspaceId: ws.workspaceId,
                label: ws.displayTitle,
                rawTitle: ws.title,
                path: ws.path,
                sessions,
              })
            }
            const straySessions = collectMembers(ungroupedIds)
            if (straySessions.length > 0) {
              groupEntries.push({
                key: '',
                workspaceId: undefined,
                label: t('section.ungrouped'),
                rawTitle: '',
                path: undefined,
                sessions: straySessions,
              })
            }
          }

          const renderedKeys = new Set(groupEntries.map((g) => g.key))
          const childrenByParent = new Map()
          for (const g of groupEntries) {
            let parent = parentMap.get(g.key)
            while (parent !== undefined && !renderedKeys.has(parent)) {
              parent = parentMap.get(parent)
            }
            const arr = childrenByParent.get(parent) ?? []
            arr.push(g)
            childrenByParent.set(parent, arr)
          }
          const rootGroups = childrenByParent.get(undefined) ?? []

          // Collect animated rowKeys for FLIP transition
          const rowKeys = []
          if (renderTopPinSpace) {
            rowKeys.push('pinned-space:header')
            if (hostState.pinSpaceExpanded) {
              for (const n of spacePinNodes) rowKeys.push(`session:space:${n.id}`)
            }
          }
          const collectGroupRowKeys = (grp) => {
            rowKeys.push(`ws:${grp.key}`)
            if (!isGroupExpanded(grp)) return
            const childGroups = childrenByParent.get(grp.key) ?? []
            for (const child of childGroups) collectGroupRowKeys(child)
            if (grp.sessions.length === 0 && childGroups.length === 0) {
              rowKeys.push(`empty:${grp.key}`)
              return
            }
            const { visibleSessions, hiddenCount, manuallyRaised } = sliceVisible(grp)
            for (const s of visibleSessions) rowKeys.push(`session:ws:${grp.key}:${s.id}`)
            if (hiddenCount > 0 || manuallyRaised) rowKeys.push(`overflow:${grp.key}`)
          }
          if (flatMode) {
            rowKeys.push('flat:header')
            if (ui.projectsExpanded) {
              for (const n of visibleFlatNodes) rowKeys.push(`session:flat:${n.id}`)
              if (hiddenFlatCount > 0 || ui.flatLimit > FLAT_PAGE_SIZE) rowKeys.push('overflow:flat')
              if (flatNodes.length === 0) rowKeys.push('empty:flat')
            }
          } else {
            rowKeys.push('projects:header')
            if (ui.projectsExpanded) {
              if (rootGroups.length === 0) {
                rowKeys.push('empty:all')
              } else {
                for (const rg of rootGroups) collectGroupRowKeys(rg)
              }
            }
          }

          const toggleProjects = () => {
            uiStore.set((c) => ({ ...c, projectsExpanded: !c.projectsExpanded }))
          }

          const headerActions = h('div', { className: 'dshAp_projectsHeaderActions' },
            // `...` Options Menu (Pin display mode, group/order, archive filter)
            h('button', {
              type: 'button',
              className: 'dshAp_iconBtn',
              'aria-label': t('viewOptions.label'),
              onMouseEnter: (e) => showTooltip(e.currentTarget, t('viewOptions.label')),
              onMouseLeave: hideTooltip,
              onClick: (e) => {
                hideTooltip()
                openViewOptionsMenu(e.currentTarget)
              },
            }, h(IconDots, { size: 15 })),
            // `+` Add Workspace Button
            h('button', {
              type: 'button',
              className: 'dshAp_iconBtn',
              'aria-label': t('workspace.add'),
              onMouseEnter: (e) => showTooltip(e.currentTarget, t('workspace.add')),
              onMouseLeave: hideTooltip,
              onClick: () => {
                hideTooltip()
                triggerAddWorkspace(t)
              },
            }, h(IconPlus, { size: 15 })),
          )

          // Top 置顶 Header
          const topPinnedSection = renderTopPinSpace && h('div', {
            key: 'pinned-space',
            'data-row-key': 'pinned-space:header',
            className: 'dshAp_pinnedTopSection',
          },
            h('div', { className: 'dshAp_pinnedTopHeader' },
              h('button', {
                type: 'button',
                className: 'dshAp_pinnedTopToggleBtn',
                'aria-expanded': hostState.pinSpaceExpanded,
                onClick: () => operations.setPinConfig({ pinSpaceExpanded: !hostState.pinSpaceExpanded }),
              },
                h('span', { className: 'dshAp_pinGlyph' }, h(IconPin, { size: 13, filled: true })),
                h('span', { className: 'dshAp_pinnedTopTitle' }, t('section.pinnedSpace')),
                spacePinNodes.length > 0 && h('span', { className: 'dshAp_subHeaderCount' }, spacePinNodes.length),
                h(IconChevron, { size: 11, expanded: hostState.pinSpaceExpanded }),
              ),
              h('div', { className: 'dshAp_subHeaderActions' },
                h('button', {
                  type: 'button',
                  className: 'dshAp_iconBtn',
                  'aria-label': t('pinSpace.options'),
                  onMouseEnter: (e) => showTooltip(e.currentTarget, t('pinSpace.options')),
                  onMouseLeave: hideTooltip,
                  onClick: (e) => {
                    hideTooltip()
                    openPinSpaceOptionsMenu(e.currentTarget)
                  },
                }, h(IconDots, { size: 14 })),
              ),
            ),
            hostState.pinSpaceExpanded && (
              spacePinNodes.length === 0
                ? h('div', { className: 'dshAp_emptyHint' }, t('pinSpace.empty'))
                : spacePinNodes.map((node) => renderSessionRow(node, {
                  contextKey: 'space',
                  indented: false,
                  showWorkspaceBadge: true,
                  orderedIds: orderedSpaceIds,
                  onReorder: (nextIds) => operations.reorderSpacePins(nextIds),
                }))
            ),
          )

          // Projects header: `项目 ⌄               ... +`
          const projectsHeader = h('div', {
            key: 'projects:header',
            'data-row-key': 'projects:header',
            className: 'dshAp_projectsHeader',
          },
            h('button', {
              type: 'button',
              className: 'dshAp_projectsToggleBtn',
              'aria-expanded': ui.projectsExpanded,
              onClick: toggleProjects,
            },
              h('span', null, t('section.projects')),
              h(IconChevron, { size: 11, expanded: ui.projectsExpanded }),
            ),
            headerActions,
          )

          // Single-list header: `会话 ... +`
          const flatHeader = h('div', {
            key: 'flat:header',
            'data-row-key': 'flat:header',
            className: 'dshAp_projectsHeader',
          },
            h('button', {
              type: 'button',
              className: 'dshAp_projectsToggleBtn',
              'aria-expanded': ui.projectsExpanded,
              onClick: toggleProjects,
            },
              h('span', null, t('section.sessions')),
              h(IconChevron, { size: 11, expanded: ui.projectsExpanded }),
            ),
            headerActions,
          )

          const emptyAllBlock = h('div', { key: 'empty:all', 'data-row-key': 'empty:all', className: 'dshAp_emptyBlock' },
            h('div', null, t(ui.archivedFilter === 'only' ? 'empty.noneArchived' : 'empty.none')),
            ui.archivedFilter === 'only' && h('button', {
              type: 'button',
              className: 'dshAp_linkBtn',
              onClick: () => uiStore.set((c) => ({ ...c, archivedFilter: 'default' })),
            }, t('empty.viewOthers')),
          )

          const renderFlatBody = () => {
            if (flatNodes.length === 0) {
              return h('div', { key: 'empty:flat', 'data-row-key': 'empty:flat', className: 'dshAp_emptyBlock' },
                h('div', null, t(ui.archivedFilter === 'only' ? 'empty.noneArchived' : 'empty.none')),
                ui.archivedFilter === 'only' && h('button', {
                  type: 'button',
                  className: 'dshAp_linkBtn',
                  onClick: () => uiStore.set((c) => ({ ...c, archivedFilter: 'default' })),
                }, t('empty.viewOthers')),
              )
            }
            const flatIds = flatNodes.map((n) => n.id)
            const rows = visibleFlatNodes.map((node) => renderSessionRow(node, {
              contextKey: 'flat',
              indented: false,
              showWorkspaceBadge: true,
              orderedIds: flatIds,
              onReorder: (nextIds) => {
                uiStore.set((c) => ({
                  ...c,
                  orderBy: 'manual',
                  sessionOrderByAccount: { ...c.sessionOrderByAccount, [FLAT_ORDER_KEY]: nextIds },
                }))
              },
            }))
            if (hiddenFlatCount > 0 || ui.flatLimit > FLAT_PAGE_SIZE) {
              rows.push(h('button', {
                type: 'button', key: 'overflow:flat', 'data-row-key': 'overflow:flat',
                className: 'dshAp_overflowBtn',
                onClick: () => uiStore.set((current) => ({
                  ...current,
                  flatLimit: hiddenFlatCount > 0 ? current.flatLimit + FLAT_PAGE_SIZE : FLAT_PAGE_SIZE,
                })),
              }, t(hiddenFlatCount > 0 ? 'sessions.more' : 'sessions.collapse')))
            }
            return rows
          }

          const renderWorkspaceGroup = (grp, depth) => {
            const expanded = isGroupExpanded(grp)
            const childGroups = childrenByParent.get(grp.key) ?? []
            const { wm, visibleSessions, hiddenCount, manuallyRaised } = sliceVisible(grp)

            const wsMenuId = `ws-menu:${grp.key}`
            const wsMenuOpen = activePopoverId === wsMenuId
            const wsDropMarker = grp.workspaceId !== undefined && dragWorkspace?.overId === grp.workspaceId
              ? dragWorkspace.half
              : null

            return h('div', {
              key: `ws:${grp.key}`,
              'data-row-key': `ws:${grp.key}`,
              className: [
                'dshAp_wsGroup',
                wsDropMarker === 'before' ? 'dshAp_dropBefore' : '',
                wsDropMarker === 'after' ? 'dshAp_dropAfter' : '',
              ].filter(Boolean).join(' '),
              style: { '--dsh-ws-indent': `${depth * 12}px` },
            },
              h('div', {
                className: `dshAp_wsRow${wsMenuOpen ? ' dshAp_wsRowMenuOpen' : ''}`,
                role: 'treeitem',
                'aria-expanded': expanded,
                tabIndex: 0,
                onKeyDown: (e) => {
                  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
                  e.preventDefault()
                  e.currentTarget.click()
                },
                draggable: grp.workspaceId !== undefined,
                onDragStart: grp.workspaceId === undefined ? undefined : (e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', grp.workspaceId)
                  setDragWorkspace({ workspaceId: grp.workspaceId, overId: null, half: null })
                },
                onDragOver: (dragWorkspace === null || grp.workspaceId === undefined) ? undefined : (e) => {
                  if (dragWorkspace.workspaceId === grp.workspaceId) return
                  e.preventDefault()
                  const rect = e.currentTarget.getBoundingClientRect()
                  const half = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                  setDragWorkspace((cur) => (cur ? { ...cur, overId: grp.workspaceId, half } : null))
                },
                onDrop: (dragWorkspace === null || grp.workspaceId === undefined) ? undefined : (e) => {
                  e.preventDefault()
                  const srcId = dragWorkspace?.workspaceId
                  setDragWorkspace(null)
                  if (!srcId || srcId === grp.workspaceId) return
                  const rect = e.currentTarget.getBoundingClientRect()
                  const half = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                  const siblings = workspaces.map((w) => w.workspaceId)
                  const targetIdx = siblings.indexOf(grp.workspaceId)
                  if (targetIdx === -1) return
                  const anchor = half === 'before' ? grp.workspaceId : siblings[targetIdx + 1]
                  if (anchor !== srcId && typeof ctx.workspaces.insertBefore === 'function') {
                    ctx.workspaces.insertBefore(srcId, anchor).catch(() => {})
                  }
                },
                onDragEnd: grp.workspaceId === undefined ? undefined : () => setDragWorkspace(null),
                onClick: () => {
                  const nextExpansion = { ...ui.groupExpansion, [grp.key]: !expanded }
                  uiStore.set((c) => ({ ...c, groupExpansion: nextExpansion }))
                  writeNativeGroupExpansion(nextExpansion)
                },
              },
                h('span', { className: `dshAp_wsIconWrap dshAp_wsFolder${grp.workspaceId === owningWsId ? ' dshAp_wsIconActive' : ''}` },
                  h(IconFolder, { size: 15, open: expanded }),
                ),
                h('span', { className: 'dshAp_wsIconWrap dshAp_wsChevron' },
                  h(IconChevron, { size: 12, expanded }),
                ),
                h('span', { className: 'dshAp_wsTitle', title: grp.path || grp.label }, grp.label),
                grp.workspaceId !== undefined && h('span', {
                  className: 'dshAp_wsHoverActions',
                  onClick: (e) => e.stopPropagation(),
                },
                  h('button', {
                    type: 'button',
                    className: 'dshAp_miniBtn',
                    'aria-label': t('workspace.actions'),
                    onClick: (e) => {
                      e.stopPropagation()
                      openPopover(wsMenuId, e.currentTarget, (dismiss) => h(Fragment, null,
                        h('button', {
                          type: 'button',
                          role: 'menuitem',
                          className: 'dshAp_menuItem',
                          onClick: () => {
                            dismiss()
                            overlayStore.set((c) => ({
                              ...c,
                              modal: {
                                kind: 'rename-ws',
                                workspaceId: grp.workspaceId,
                                initialTitle: grp.label,
                                existingTitles: workspaces.map((w) => ({ workspaceId: w.workspaceId, title: w.displayTitle })),
                              },
                            }))
                          },
                        },
                          h('span', { className: 'dshAp_menuItemIcon' }, h(IconEdit, {})),
                          h('span', { className: 'dshAp_menuItemText' }, t('workspace.rename')),
                        ),
                        h('button', {
                          type: 'button',
                          role: 'menuitem',
                          className: 'dshAp_menuItem dshAp_menuItemDanger',
                          onClick: () => {
                            dismiss()
                            overlayStore.set((c) => ({
                              ...c,
                              modal: {
                                kind: 'delete-ws',
                                workspaceId: grp.workspaceId,
                                title: grp.label,
                              },
                            }))
                          },
                        },
                          h('span', { className: 'dshAp_menuItemIcon' }, h(IconTrash, {})),
                          h('span', { className: 'dshAp_menuItemText' }, t('workspace.delete')),
                        ),
                      ), 'end', 184)
                    },
                  }, h(IconDots, { size: 14 })),
                  h('button', {
                    type: 'button',
                    className: 'dshAp_miniBtn',
                    'aria-label': t('workspace.newSession'),
                    onMouseEnter: (e) => showTooltip(e.currentTarget, t('workspace.newSession')),
                    onMouseLeave: hideTooltip,
                    onClick: (e) => {
                      e.stopPropagation()
                      hideTooltip()
                      const nextExpansion = { ...ui.groupExpansion, [grp.key]: true }
                      uiStore.set((c) => ({ ...c, groupExpansion: nextExpansion }))
                      writeNativeGroupExpansion(nextExpansion)
                      ctx.uiWorkspace.startSession(grp.workspaceId)
                    },
                  }, h(IconPlus, { size: 14.5 })),
                ),
              ),

              expanded && childGroups.map((child) => renderWorkspaceGroup(child, depth + 1)),

              expanded && (
                grp.sessions.length === 0 && childGroups.length === 0
                  ? h('div', { key: `empty:${grp.key}`, 'data-row-key': `empty:${grp.key}`, className: 'dshAp_emptyHint' }, t('empty.workspace'))
                  : visibleSessions.map((node) => renderSessionRow(node, {
                    contextKey: `ws:${grp.key}`,
                    indented: true,
                    showWorkspaceBadge: false,
                    orderedIds: grp.sessions.map((s) => s.id),
                    onReorder: (nextIds) => {
                      uiStore.set((c) => ({
                        ...c,
                        orderBy: 'manual',
                        sessionOrderByAccount: { ...c.sessionOrderByAccount, [grp.key]: nextIds },
                      }))
                    },
                  }))
              ),

              expanded && (hiddenCount > 0 || manuallyRaised) && h('button', {
                type: 'button',
                key: `overflow:${grp.key}`,
                'data-row-key': `overflow:${grp.key}`,
                className: 'dshAp_overflowBtn',
                onClick: () => {
                  if (hiddenCount === 0 && manuallyRaised) {
                    setWatermarks((m) => {
                      const next = { ...m }
                      delete next[grp.key]
                      return next
                    })
                  } else {
                    setWatermarks((m) => ({
                      ...m,
                      [grp.key]: hiddenCount <= SESSION_WATERMARK_BASE ? Number.MAX_SAFE_INTEGER : wm + SESSION_WATERMARK_BASE,
                    }))
                  }
                },
              }, hiddenCount > 0 ? t('sessions.expandCount', { n: hiddenCount }) : t('sessions.collapse')),
            )
          }

          return h(AnimatedRows, {
            key: 'normal',
            className: 'dshAp_treeContainer dshAp_viewFadeIn',
            label: t('section.projects'),
            ready: list?.phase !== 'loading',
            rowKeys,
            resetKey: `normal/${ui.groupBy}/${ui.orderBy}/${ui.archivedFilter}`,
          },
            topPinnedSection,
            flatMode ? flatHeader : projectsHeader,
            ui.projectsExpanded && (
              flatMode
                ? renderFlatBody()
                : (rootGroups.length === 0
                  ? emptyAllBlock
                  : rootGroups.map((grp) => renderWorkspaceGroup(grp, 0)))
            ),
          )
        }

        const renderSearchView = () => {
          const q = trimmedQuery.toLowerCase()
          const activeRemote = remoteSearch.query === trimmedQuery ? remoteSearch : null
          const snippetById = new Map()
          for (const hit of activeRemote?.items ?? []) {
            if (!snippetById.has(hit.sessionId)) snippetById.set(hit.sessionId, hit.snippet)
          }

          const matched = []
          const seen = new Set()
          for (const node of searchableByRecency) {
            if (node.title.toLowerCase().includes(q) || node.workspaceLabel.toLowerCase().includes(q)) {
              seen.add(node.id)
              matched.push(node)
            }
          }
          for (const hit of activeRemote?.items ?? []) {
            const node = enrichedById.get(hit.sessionId)
            if (node && searchableIds.has(node.id) && !seen.has(node.id)) {
              seen.add(node.id)
              matched.push(node)
            }
          }

          const limit = ctx.sessions.searchResultLimit || 50
          const shown = matched.slice(0, limit)
          const pending = activeRemote === null || activeRemote.status === 'loading'
          const failed = activeRemote?.status === 'error'
          const hasMore = activeRemote?.hasMore || matched.length > limit
          const rowKeys = shown.map((n) => `search:${n.id}`)
          if (shown.length === 0) rowKeys.push(pending ? 'search:pending' : 'search:none')
          if (hasMore) rowKeys.push('search:more')

          return h(AnimatedRows, {
            key: 'search',
            className: 'dshAp_treeContainer dshAp_viewFadeIn',
            label: t('search.label'),
            ready: list?.phase !== 'loading',
            rowKeys,
            resetKey: 'search',
          },
            shown.map((node, index) => {
              const selected = node.id === selectedSessionId
              const snippet = snippetById.get(node.id) || node.snippet
              return h('div', {
                key: `search:${node.id}`,
                'data-row-key': `search:${node.id}`,
                'data-dsh-ap-search-result': '',
                className: `dshAp_actRow${selected ? ' dshAp_actRowSelected' : ''}`,
                role: 'treeitem',
                tabIndex: 0,
                'aria-selected': selected,
                onClick: () => { if (handleOpenSession(node.id)) closeSearch() },
                onKeyDown: (e) => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    const next = index + (e.key === 'ArrowDown' ? 1 : -1)
                    if (next < 0) searchInputRef.current?.focus()
                    else searchResultsRef.current?.querySelectorAll('[data-dsh-ap-search-result]')[next]?.focus()
                  } else if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    if (handleOpenSession(node.id)) closeSearch()
                  }
                },
              },
                h('div', { className: 'dshAp_actTopLine' },
                  node.unread && !node.activeRun && h('span', { className: 'dshAp_dot dshAp_dotUnread' }),
                  h('span', { className: 'dshAp_actTitle' }, node.title),
                  h('span', { className: 'dshAp_actWsName' }, node.workspaceLabel),
                  node.activeRun && h(IconSpinner, { size: 13, accent: true }),
                  node.archived && h('button', {
                    type: 'button',
                    className: 'dshAp_linkBtn',
                    onClick: (e) => {
                      e.stopPropagation()
                      ctx.uiWorkspace.unarchiveSession(node.id)
                    },
                  }, t('session.unarchive')),
                ),
                snippet && h('div', { className: 'dshAp_actSnippet' }, snippet),
              )
            }),
            pending && shown.length === 0 && h('div', { key: 'search:pending', 'data-row-key': 'search:pending', className: 'dshAp_emptyBlock' }, t('search.pending')),
            !pending && shown.length === 0 && h('div', { key: 'search:none', 'data-row-key': 'search:none', className: 'dshAp_emptyBlock' },
              t(failed ? 'search.unavailable' : 'search.noMatches')),
            failed && shown.length > 0 && h('div', { className: 'dshAp_emptyHint', role: 'status' }, t('search.unavailable')),
            hasMore && h('div', { key: 'search:more', 'data-row-key': 'search:more', className: 'dshAp_emptyHint' },
              t('search.hasMore', { n: limit }),
            ),
          )
        }

        const ToolbarButton = NativeButton ?? 'button'
        const nativeButtonProps = NativeButton ? { variant: 'ghost', size: 'sm' } : {}
        const toolbarTooltip = (label, button) => NativeTooltip
          ? h(NativeTooltip, { label, side: 'bottom', delayMs: 500, portal: true }, button)
          : button
        const bellLabel = t(ui.activityOpen ? 'activity.close' : 'activity.open')
        return h('div', { className: 'dshAp_root dshAp_rootWide' },
          h('div', { className: 'dshAp_toolbar', 'data-sidebar-workspace-header': '' },
            h('span', { className: 'dshAp_headerTitle' }, t(ui.activityOpen ? 'nav.activity' : 'nav.sessions')),
            toolbarTooltip(bellLabel, h(ToolbarButton, {
              type: 'button',
              ...nativeButtonProps,
              className: `dshAp_iconBtn${ui.activityOpen ? ' dshAp_bellBtnActive' : ''}`,
              'aria-label': bellLabel,
              'aria-pressed': ui.activityOpen,
              onMouseEnter: NativeTooltip ? undefined : (event) => showTooltip(event.currentTarget, bellLabel, 'act-toggle'),
              onMouseLeave: NativeTooltip ? undefined : hideTooltip,
              onClick: () => {
                hideTooltip()
                if (searchOpen) closeSearch()
                uiStore.set((c) => ({ ...c, activityOpen: !c.activityOpen }))
              },
            }, h(IconBell, { size: 15, filled: ui.activityOpen }),
            activityStats.totalAttention > 0 && h('span', {
              className: `dshAp_bellBadge${activityStats.pendingCount > 0 ? ' dshAp_bellBadgeWarn' : ''}`,
              'aria-hidden': 'true',
            }))),
            toolbarTooltip(t('search.label'), h(ToolbarButton, {
              type: 'button', ...nativeButtonProps, className: 'dshAp_iconBtn', 'aria-label': t('search.label'),
              'aria-expanded': searchOpen,
              onMouseEnter: NativeTooltip ? undefined : (event) => showTooltip(event.currentTarget, t('search.label')),
              onMouseLeave: NativeTooltip ? undefined : hideTooltip,
              onClick: (event) => searchOpen ? closeSearch() : openSearch(event.currentTarget),
            }, h(IconSearch, { size: 15 }))),
            ui.activityOpen && h(ToolbarButton, {
              type: 'button', ...nativeButtonProps, className: 'dshAp_iconBtn', 'aria-label': t('activity.menu.show'),
              onClick: (event) => openActivityOptionsMenu(event.currentTarget),
            }, h(IconDots, { size: 14 }))),
          searchOpen && h('div', { className: 'dshAp_header' },
            h('div', { className: 'dshAp_searchBar' },
              h(IconSearch, { size: 13.5 }),
              h('input', {
                ref: searchInputRef, className: 'dshAp_searchInput', type: 'text',
                value: query, maxLength: SEARCH_MAX_CHARS, 'aria-label': t('search.label'),
                placeholder: t('search.placeholder'),
                onChange: (event) => setQuery(event.target.value),
                onKeyDown: (event) => {
                  if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return
                  if (event.key !== 'ArrowDown' && event.key !== 'Enter') return
                  const first = searchResultsRef.current?.querySelector('[data-dsh-ap-search-result]')
                  if (!first) return
                  event.preventDefault()
                  if (event.key === 'ArrowDown') first.focus()
                  else first.click()
                },
              }),
              h('button', {
                type: 'button', className: 'dshAp_searchClear', 'aria-label': t('search.clear'),
                onClick: closeSearch,
              }, h(IconClose, { size: 11 })))),
          ui.activityOpen && !searchOpen && h('div', {
            className: 'dshAp_activityFilters', role: 'group', 'aria-label': t('activity.filter'),
          }, [
            ['all', null], ['pending', activityStats.pendingCount],
            ['running', activityStats.runningCount], ['unread', activityStats.unreadCount],
          ].map(([filter, count]) => h('button', {
            key: filter, type: 'button', className: 'dshAp_activityFilter',
            'data-activity-filter': filter, 'aria-pressed': activityFilter === filter,
            onClick: () => { setActivityFilter(filter); setActivityLimit(ACTIVITY_PAGE_SIZE) },
          }, t(`activity.filter.${filter}`), count > 0 && h('span', {
            className: 'dshAp_filterCount', 'aria-hidden': 'true',
          }, count)))),

          // Main Scrollable Area with FLIP AnimatedRows
          h('div', {
            className: 'dshAp_scrollArea',
            'data-sidebar-list-area': '',
            ref: bindScrollArea,
          },
            trimmedQuery !== ''
              ? renderSearchView()
              : ui.activityOpen
                ? renderActivityView()
                : renderNormalView(),
          ),
        )
      }

      function buildParentWorkspaceMap(enabled, workspaces) {
        if (!enabled) return new Map()
        const byPath = new Map()
        for (const ws of workspaces) {
          if (typeof ws.path !== 'string' || ws.path === '') continue
          const path = normalizeFolderPath(ws.path)
          if (!byPath.has(path)) byPath.set(path, ws.workspaceId)
        }
        const out = new Map()
        for (const ws of workspaces) {
          let ancestor = normalizeFolderPath(ws.path)
          for (let slash = ancestor.lastIndexOf('/'); slash >= 0; slash = ancestor.lastIndexOf('/')) {
            ancestor = ancestor.slice(0, slash)
            if (!byPath.has(ancestor)) continue
            out.set(ws.workspaceId, byPath.get(ancestor))
            break
          }
        }
        return out
      }

      // -----------------------------------------------------------------------
      // DSH Settings → General: sidebar accent row
      // -----------------------------------------------------------------------
      // Registered into the shell's `settings.general.item` slot, so the control
      // lives where DSH keeps Appearance and typography and inherits its row
      // rhythm, tokens and dark palette instead of growing a second settings UI.
      function SidebarAccentRow({ t }) {
        const tr = typeof t === 'function' ? t : (key) => key
        const appearance = useMiniStore(hostStore, (s) => s?.appearance ?? DEFAULT_APPEARANCE)
        const accent = appearance.accent ?? ''
        const colorInputRef = useRef(null)
        const writeTimerRef = useRef(null)
        const pendingRef = useRef('')
        const brandColor = useMemo(() => readBrandColor(), [])

        useEffect(() => () => {
          // A preview applied straight to the document must not outlive the row:
          // flush the pending write instead of dropping it, or the sidebar would
          // keep showing a color the Host never stored.
          if (writeTimerRef.current) {
            clearTimeout(writeTimerRef.current)
            writeTimerRef.current = null
            operations.setAccent(pendingRef.current)
          }
        }, [])

        /** Write now: presets and the hex field. */
        const persist = (hex) => {
          if (writeTimerRef.current) {
            clearTimeout(writeTimerRef.current)
            writeTimerRef.current = null
          }
          operations.setAccent(normalizeAccent(hex))
        }

        /** Preview immediately, persist once the picker stops moving. */
        const stage = (hex) => {
          const normalized = normalizeAccent(hex)
          if (normalized === '') return
          pendingRef.current = normalized
          applyAppearanceToDocument({ ...appearance, accent: normalized })
          if (writeTimerRef.current) clearTimeout(writeTimerRef.current)
          writeTimerRef.current = setTimeout(() => {
            writeTimerRef.current = null
            operations.setAccent(normalized)
          }, 320)
        }

        const flush = () => {
          if (!writeTimerRef.current) return
          clearTimeout(writeTimerRef.current)
          writeTimerRef.current = null
          operations.setAccent(pendingRef.current)
        }

        const followActive = accent === ''
        const active = accent.toUpperCase()
        const brandValue = brandColor || '#4176E6'
        const customActive = !followActive && !ACCENT_PRESETS.some((preset) => preset.hex === active)

        const swatchButton = ({ key, hex, value, label, active: isActive, contrast, extraClass = '' }) => h('button', {
          key,
          type: 'button',
          className: `dshAp_swatch${extraClass ? ` ${extraClass}` : ''}${isActive ? ' dshAp_swatchActive' : ''}`,
          style: { background: hex },
          title: label,
          'aria-label': label,
          'aria-pressed': isActive,
          onClick: () => persist(value),
        }, isActive
          ? h('span', { style: { color: contrast, display: 'inline-flex' } }, h(IconCheck, { size: 13 }))
          : null)

        return h('div', { className: 'dshAp_accentRow' },
          h('div', null,
            h('div', { className: 'dshAp_accentTitle' }, tr('appearance.accent.title')),
            h('div', { className: 'dshAp_accentDesc' }, tr('appearance.accent.description')),
          ),
          h('div', { className: 'dshAp_accentControls' },
            h('div', { className: 'dshAp_swatchRow' },
              swatchButton({
                key: 'follow',
                hex: 'var(--dsw-alias-brand-primary)',
                value: '',
                label: `${tr('appearance.accent.follow')} · ${brandValue}`,
                active: followActive,
                // The brand token is the inverse of the page surface, so the page
                // surface color is the readable foreground in both palettes.
                contrast: 'var(--dsw-alias-bg-base)',
                extraClass: 'dshAp_swatchFollow',
              }),
              ACCENT_PRESETS.map((preset) => swatchButton({
                key: preset.hex,
                hex: preset.hex,
                value: preset.hex,
                label: `${tr(preset.labelKey)} · ${preset.hex}`,
                active: !followActive && active === preset.hex,
                contrast: accentContrast(preset.hex),
              })),
              h('button', {
                type: 'button',
                className: `dshAp_swatch dshAp_swatchCustom${customActive ? ' dshAp_swatchActive' : ''}`,
                title: tr('appearance.accent.custom'),
                'aria-label': tr('appearance.accent.custom'),
                'aria-pressed': customActive,
                onClick: () => colorInputRef.current?.click(),
              }),
            ),
            h(HexField, {
              value: accent,
              placeholder: followActive ? tr('appearance.accent.follow') : '#RRGGBB',
              ariaLabel: tr('appearance.accent.hex'),
              onCommit: persist,
            }),
          ),
          h('button', {
            type: 'button',
            className: 'dshAp_linkBtn',
            onClick: () => openAppearanceModal(),
          }, tr('appearance.more')),
          h('input', {
            ref: colorInputRef,
            type: 'color',
            className: 'dshAp_colorInput',
            value: (accent || brandValue).toLowerCase(),
            tabIndex: -1,
            'aria-hidden': 'true',
            onChange: (e) => stage(e.target.value),
            onBlur: flush,
          }),
        )
      }

      // -----------------------------------------------------------------------
      // Slot Registrations (shell.overlay + sidebar.workspaces at priority -10)
      // -----------------------------------------------------------------------
      ctx.slots.inject('settings.general.item', () => ctx.slots.register({
        name: 'settings.general.item',
        id: 'dsh-session-sidebar.accent',
        order: 12,
        locale: LOCALE_NS,
      }, SidebarAccentRow))

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'dsh-session-sidebar.overlay',
        order: 55,
        locale: LOCALE_NS,
      }, SessionSidebarOverlay))

      ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register({
        name: 'sidebar.workspaces',
        priority: -10,
        locale: LOCALE_NS,
      }, CodexWorkspaceSidebar))
    }

    return { name: PLUGIN_ID, inject, apply }
  },
})
