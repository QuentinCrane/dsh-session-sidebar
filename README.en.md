# dsh-session-sidebar

[![Listed on dsh-plugin.org](https://dsh-plugin.org/badges/listed.svg)](https://dsh-plugin.org/plugins/quentincrane/dsh-session-sidebar)
[![npm version](https://img.shields.io/npm/v/dsh-session-sidebar.svg?style=flat&color=38bdf8)](https://www.npmjs.com/package/dsh-session-sidebar)
[![license](https://img.shields.io/badge/license-MIT-10b981.svg?style=flat)](https://opensource.org/licenses/MIT)
[![DSH Compatibility](https://img.shields.io/badge/DSH-Web%20%7C%20Desktop-purple.svg)](https://github.com/deepseek-ai/deepseek-harness)

[简体中文](README.md) | English

A Codex-style session sidebar plugin for DeepSeek Harness (DSH), supporting both DSH Web and DSH Desktop. Features a real-time **Activity View** for running, pending-action, and unread completed chats, a **Dual Session Pinning** system with a standalone top-level **Pinned** space (with source workspace badges), and a unified `activity_pins` Agent tool.

## 🎯 Why this plugin?

Running many AI coding sessions in parallel is the norm: some are executing long tasks, some are waiting on your tool approval or an answer, and others finished while you were away. The native sidebar lays them out as a static tree — which chat is running, waiting on you, or freshly finished is something you discover by clicking each one.

This plugin brings the **Codex desktop Activity / Inbox experience** to DSH: an inbox-style **Activity View** that triages **running, pending-approval, and unread** chats in real time, plus a standalone Pinned space, a workspace tree, drag-and-drop ordering, and full-text session search — so multi-session management becomes "check the inbox", not "walk the tree".

<p align="center">
  <img src="./icon.svg" alt="dsh-session-sidebar" width="84" />
</p>

## 🎬 See it in action

**1. Activity View**: bell → Priority cards → live status changes → mark all as read

![Activity View walkthrough](./docs/demo-activity.en.gif)

*Click the bell (or press `⌥⌘U` / `Ctrl+Alt+U`) to toggle Activity View. The **Priority** section surfaces running, approval/plan/question-blocked, and completed-unread chats; states update as turns progress, and the `...` menu can mark everything as read in one click.*

**2. Dual pinning**: session menu → standalone Pinned list → switch pin mode → drag to reorder

![Dual pinning walkthrough](./docs/demo-pins.en.gif)

*Each chat can be pinned to the standalone **Pinned** list or inside its own workspace. The Pinned list sits alongside Workspaces and shows a `📁 source workspace` badge; 🎛️ switches between the three pin modes, and dragging a row switches to manual ordering.*

> 📝 These are **schematic animations** drawn with the plugin's real UI labels, not screen recordings. If you have real captures, replace the matching files under `docs/`, or regenerate them with `docs/generate_demo_gifs.py` (see **Architecture & Development** below).

## ⚡ Get started in 30 seconds

```sh
# 1. Install (Web and Desktop profiles are independent — install for each one you use)
dsh plugin --profile web add github:QuentinCrane/dsh-session-sidebar
```

2. Restart or refresh DSH; the sidebar is now provided by the plugin (no config files needed).
3. Click 🔔 or press `⌥⌘U` / `Ctrl+Alt+U` to see what's **running, waiting on you, or finished while you were away**.
4. Open any chat's `...` menu and choose **Pin to Pinned list** or **Pin in workspace**.

> Every preference can be changed live from the sidebar and is persisted automatically.

## ✨ Features

- **Codex-Style Activity View**: Click the notification bell in the sidebar header (or press `⌥⌘U` / `Ctrl+Alt+U`) to toggle Activity View. The bell displays live unread indicators and amber pending-action badges, and expands directly into the activity feed even from collapsed Rail Mode.
- **Priority Card Section & Date-Grouped Feed**: The top **Priority** section surfaces actively running chats (with subagent counts), chats awaiting approval/plan review/answers, and newly completed unread chats. Below, conversations across workspaces are grouped by `Today`, `Yesterday`, weekday, and date with source workspace labels and clean 2-line assistant reply previews.
- **Dual Pinning & Standalone "Pinned" Space**: Choose between `hybrid` (per-session choice), `space` (all pins in a top-level **Pinned** space), and `workspace` (all pins inside their own workspace). The standalone **Pinned** space sits alongside Workspaces, displays each chat's source workspace (`📁 Workspace`), and supports collapsing, drag-and-drop ordering, and hiding space-pinned chats in their origin workspace.
- **Full-Featured Workspace & Session Sidebar**: Occupies `sidebar.workspaces` and `shell.overlay` with **Workspace / Workspace Tree / Single List** grouping, **Last Updated / Manual** drag ordering, debounced full-text message history search, archive filtering (with safe stop-and-archive confirmation for running chats), session forking, renaming, Session ID copying, and a built-in folder picker modal.
- **Incremental Session Projections & Durable Sync**: Folds turn completion timestamps and markdown-stripped reply snippets incrementally via `ctx.sessionProjections` (`dshSessionSidebar`) with lazy cold-session hydration. Pin scopes and read watermarks persist in Host `storageDomain` while staying synchronized with native `workspaceRegistry` pins.
- **Shared UI & Agent Surface (`activity_pins`)**: Exposes the `activity_pins` tool backed by the exact same Host state machine as `/dsh-session-sidebar/api`, letting agents inspect unread/running sessions, organize pins, or mark chats read on your behalf.

## 🚀 Installation

Install using the official DSH CLI. Web and Desktop have separate profiles:

```sh
# For DSH Web
dsh plugin --profile web add github:QuentinCrane/dsh-session-sidebar

# For DSH Desktop
dsh plugin --profile desktop add github:QuentinCrane/dsh-session-sidebar
```

> **Desktop Note**: Launch DSH Desktop once to initialize its profile, fully quit it, and run Desktop's bundled `dsh` CLI (enable it via **Manage dsh Command** in the app if not on your PATH). See the [Desktop guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md#bundled-command-runtime).

To install from a local repository checkout (quote the argument if the path contains special characters):

```sh
dsh plugin --profile <profile> add "link:/absolute/path/to/dsh-session-sidebar"
```

## ⚙️ Usage & Configuration

`dsh-session-sidebar` works out of the box with zero manual YAML configuration—every option can be adjusted live from the sidebar UI:

1. **Keyboard Shortcut & Top Toolbar**:
   - **Toggle Activity View (🔔 / `⌥⌘U` or `Ctrl+Alt+U`)**: Switch between Activity View and Workspace Browser anytime (customizable in DSH Shortcuts by searching `activity view`).
   - **Search Sessions (🔍)**: Filter by session title or workspace name immediately, with debounced full-text message history search (`Esc` to clear).
   - **View & Pin Options (🎛️)**: Switch **Pin display mode**, **Group by** (`Workspace` / `Workspace tree` / `Single list`), **Order by** (`Last updated` / `Manual`), and **Archived filter**.
2. **Pinned Space & Per-Session Menus (`...`)**:
   - Click `...` on the top-level **Pinned** header to configure quick-pin target defaults, **Hide pinned sessions from their workspace**, and **Show Pinned list when empty**.
   - Use any session row's hover pin button or `...` menu to **Pin to Pinned list**, **Pin in workspace**, switch between the two, **Mark as read / unread**, rename, fork, archive, or copy Session ID.
3. **Activity View Filter Menu (`...` next to `Priority`)**:
   - Toggle the **Priority**, include **Pinned** or **Scheduled tasks** in Priority, filter to **Unread & running only**, **Mark all as read**, or jump to **Archived sessions**.
4. **Profile Patch (`cordis.patch.yml`)**:
   Included out of the box. Global pin scopes and read watermarks persist in Host `storageDomain` (`dsh-session-sidebar`), while view expansion and grouping preferences persist per browser in `localStorage`:

```yaml
- insert:
    - id: dsh-session-sidebar
      name: 'dsh-session-sidebar'
      config: {}
```

### Quick reference

| I want to… | Do this |
|---|---|
| See what's running / waiting on me / just finished | Click 🔔 or press `⌥⌘U` / `Ctrl+Alt+U` |
| Keep only actionable chats | `...` next to `Priority` → **Unread & running only** |
| Clear every unread indicator | `...` next to `Priority` → **Mark all as read** |
| Put a chat in the top-level Pinned list | Chat `...` → **Pin to Pinned list** |
| Pin it inside its own workspace | Chat `...` → **Pin in workspace** |
| Send all pins to one place | 🎛️ → **Pin display mode** → `space` / `workspace` |
| Avoid seeing a pinned chat twice | `...` on Pinned header → **Hide pinned sessions from their workspace** |
| Arrange chats my own way | **Drag a session row up or down** |
| Search message bodies, not just titles | Type in 🔍 (`Esc` to exit) |
| Let the agent handle it | Just ask, e.g. "list the chats I haven't read" |

> 💡 **Tip**: Dragging any row inside the **Pinned** list, a workspace folder, or Single List view automatically switches to manual ordering and remembers it.

## 📌 Dual Pinning & Activity Modes

### Pin Display Modes (`pinMode`)

| Mode | Label | Behavior |
|---|---|---|
| **`hybrid`** *(default)* | `Per session` (per-chat Space or Workspace) | Each session can be pinned either into the top-level **Pinned** list or inside its own workspace; quick-pin uses `defaultPinTarget` (`space` by default). |
| **`space`** | `Pinned list` | All pinned chats appear in the top-level **Pinned** list with `📁 Workspace` badges and custom drag-and-drop ordering. |
| **`workspace`** | `Inside workspace` | Hides the standalone **Pinned** list and keeps pinned chats at the top of their respective workspace folders. |

### Activity & Attention Indicators

| State | Visual Indicator | Trigger & Clearing Behavior |
|---|---|---|
| **Running** | Brand-colored spinner + subagent count | Active main turn or running subagents; prioritized at the top of the **Priority** section. |
| **Pending Action** | Amber dot + `Approval needed` / `Plan review` / `Waiting answer` pill | Session is waiting on user approval, plan review, or question input; lights up the amber badge on the header bell. |
| **Unread** | Solid brand-blue dot + `Completed, unread` | Turn finished after the session's last read watermark (or manually marked unread); automatically clears upon opening the chat. |
| **Scheduled** | Clock indicator (synced with `schedule` catalog) | Session has active scheduled reminders; optionally surfaced inside the **Priority** section. |

How states flow, and when a chat enters **Priority**:

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Running: new turn starts
    Running --> Pending: approval / plan review / answer needed
    Pending --> Running: user responds
    Running --> Unread: turn ends after read watermark
    Unread --> Seen: open chat / mark read / mark all read
    Seen --> Running: another turn starts
```

> **Running**, **Pending Action**, and **Unread** chats enter the **Priority** cards in real time; **Seen** chats fall back to the date-grouped activity feed below.

## 🤖 Agent Tool (`activity_pins`)

`dsh-session-sidebar` registers a concurrency-safe `activity_pins` tool so agents in your session can inspect background activity and manage sidebar pins directly:

| `action` | Description | Key Optional Parameters |
|---|---|---|
| **`list_activity`** | List running status, unread state, and latest assistant snippet across workspaces | — |
| **`list_pins`** | List all pinned sessions with their effective pin scope (`space` / `workspace`) | — |
| **`status`** | Read current pin mode, default target, read watermarks, and activity preferences | — |
| **`pin_space`** / **`pin_workspace`** | Pin a session to the standalone **Pinned** space or inside its workspace | `session_id` |
| **`unpin`** | Unpin a session (synchronized with `workspaceRegistry`) | `session_id` |
| **`set_pin_mode`** | Configure global pin display mode and **Pinned** space visibility options | `pin_mode`, `default_pin_target`, `hide_space_pins_in_workspace`, `always_show_pin_space` |
| **`mark_read`** / **`mark_unread`** | Mark a specific session as read or unread | `session_id` |
| **`mark_all_read`** | Mark all completed sessions as read and advance the baseline timestamp | — |
| **`set_activity_prefs`** | Update activity view filters (Priority, pinned/scheduled inclusion, unread only) | `show_priority_section`, `include_pinned_in_priority`, `include_scheduled_in_priority`, `unread_only` |

Just ask in natural language, for example:

- "List the chats that are still running or that I haven't read"
- "Pin this chat to the Pinned list and hide it from its workspace"
- "Mark everything as read and switch pin mode to the standalone Pinned list"

## 🛠️ Architecture & Development

In one sentence: **Host projections** incrementally fold per-session turn state → `storageDomain` persists pins and read watermarks → the **Web UI and Agent tool** share a single operation dispatcher (`/dsh-session-sidebar/api` and `activity_pins`), so clicks and model calls never diverge.

| File | Responsibility |
|---|---|
| `src/state.js` | Pure, DOM-free state layer: markdown snippet sanitizer, `foldSessionActivity` projection fold, pin/unread reducers |
| `index.js` | Host entry registering the `dshSessionSidebar` session projection, `storageDomain` store, authenticated `/dsh-session-sidebar/api` route, and `activity_pins` tool |
| `client.js` | Browser bundle for `sidebar.workspaces` (full & rail modes) and `shell.overlay` (popovers, modals, tooltips, toasts), styled exclusively with `--dsw-*` theme tokens for automatic light/dark adaptation |
| `cordis.patch.yml` / `locale/*.json` | Profile patch declaration and zh/en UI labels |
| `test/*.mjs` | Pure state machine, projection fold, and Host integration tests |
| `docs/*.gif` | README demo animations |
| `docs/generate_demo_gifs.py` | Generator for the schematic demo animations |

Run syntax checks and unit tests locally:

```sh
# Syntax validation
npm run check

# Unit & Host integration tests
npm test
```

Regenerate the demo animations (**use a conda-managed Python**, never the system Python):

```sh
conda create -n dsh-docs python=3.12 pillow
conda activate dsh-docs
python docs/generate_demo_gifs.py   # optional: install ffmpeg for smaller GIFs
```

The script produces `demo-activity.*.gif` and `demo-pins.*.gif` in both languages; overwrite those files directly if you have real screen recordings.

## ❓ Troubleshooting

| Symptom | What to check |
|---|---|
| No unread dot on the bell | Unread state compares the projected turn-completion timestamp with the read watermark. Make sure your DSH version supports `ctx.sessionProjections` and the plugin is enabled through `cordis.patch.yml`. Try **Mark as unread** manually to verify the chain. |
| Pins / read state lost after restart | State lives in Host `storageDomain` (`dsh-session-sidebar`); if that domain fails to open, the plugin falls back to in-memory storage. Verify the install profile matches the running DSH profile. |
| Installed on Web but missing in Desktop | Profiles are independent — install once more with `--profile desktop`; launch Desktop once first to initialize its profile. |
| The same chat appears in Pinned and its workspace | Expected in `hybrid` mode. Enable **Hide pinned sessions from their workspace** on the Pinned header menu, or switch to `space` mode. |
| Shortcut conflicts with another plugin | Rebind it in DSH Shortcuts by searching `activity view`. |
| Want real recordings or different demo labels | Replace the matching GIFs under `docs/`, or edit the labels in `docs/generate_demo_gifs.py` and rerun it. |

## 🗑️ Disable & Uninstall

Remove `dsh-session-sidebar` from the plugin list of the corresponding profile (or delete the plugin entry injected by `cordis.patch.yml` from that profile's config), then restart DSH to restore the native sidebar. Handle Web and Desktop profiles separately; persisted pins and read watermarks stay in the Host storage domain and are reused when the plugin is enabled again.

## 📄 License

MIT © [Quentin Crane](https://github.com/QuentinCrane)
