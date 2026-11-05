# dsh-session-sidebar

[![Listed on dsh-plugin.org](https://dsh-plugin.org/badges/listed.svg)](https://dsh-plugin.org/plugins/quentincrane/dsh-session-sidebar)
[![npm version](https://img.shields.io/npm/v/dsh-session-sidebar.svg?style=flat&color=38bdf8)](https://www.npmjs.com/package/dsh-session-sidebar)
[![license](https://img.shields.io/badge/license-MIT-10b981.svg?style=flat)](https://opensource.org/licenses/MIT)
[![DSH Compatibility](https://img.shields.io/badge/DSH-Web%20%7C%20Desktop-purple.svg)](https://github.com/deepseek-ai/deepseek-harness)

简体中文 | [English](README.en.md)

`dsh-session-sidebar` 是 DeepSeek Harness（DSH）的仿 Codex 风格会话侧边栏插件，同时适配 DSH Web 界面与 DSH Desktop 桌面端。提供实时聚合运行中、待审批/回答与运行完未读对话的**「活动视图」（Activity View）**，以及支持**顶层独立置顶区（附来源工作区徽章）与工作区内置顶**的双模式置顶体系，并内置同源的 `activity_pins` Agent 工具。

## 🎯 为什么需要它？

多会话并行是 AI 编码工具的日常：你可能同时开着十几个会话——有的在跑长任务，有的在等你审批工具、回答提问，有的已经跑完但你还没看。原生侧栏把它们平铺成一棵静态目录树，「谁在运行、谁在等你、谁刚完成」只能逐个点开确认。

这个插件把 Codex 桌面端的 **Activity / Inbox 多会话管理体验**带到 DSH：一个「收件箱」式的活动视图实时汇聚**运行中、待审批、未读**的会话，配合独立置顶区、工作区目录树、拖拽排序与全文搜索，让多会话调度从「翻列表」变成「看收件箱」。

<p align="center">
  <img src="./icon.svg" alt="dsh-session-sidebar" width="84" />
</p>

## 🎬 先看演示

**① 活动视图**：铃铛 → 优先级卡片 → 状态实时变化 → 一键全部标为已读

![活动视图交互演示](./docs/demo-activity.zh.gif)

*点击铃铛（或 `⌥⌘U` / `Ctrl+Alt+U`）切换活动视图；「优先级」区自动汇聚运行中、待审批/计划待审/待回答与运行完未读的会话；状态随回合推进实时变化，可在 `优先级` 右侧 `...` 菜单一键「全部标为已读」。*

**② 双模式置顶**：会话菜单 → 独立置顶区 → 切换置顶模式 → 拖拽排序

![双模式置顶交互演示](./docs/demo-pins.zh.gif)

*每条会话可选择「置顶到置顶区」或「在工作区置顶」；独立置顶区与工作区同级展示，并附带 `📁 来源工作区`；可在 🎛️ 中切换三种置顶模式，直接拖动会话行即可手动排序。*

> 📝 以上为**交互示意动画**（按插件真实界面文案绘制，非实机录屏），用于说明操作路径。若已有实机录屏，直接替换 `docs/` 下同名 GIF 即可；也可用 `docs/generate_demo_gifs.py` 重新生成（见下文「架构与开发校验」）。

## ⚡ 30 秒上手

```sh
# 1. 安装（Web 与 Desktop 的 profile 相互独立，按需分别安装）
dsh plugin --profile web add github:QuentinCrane/dsh-session-sidebar
```

2. 重启或刷新 DSH，侧栏即由插件接管（无需手写配置）。
3. 点侧栏顶部 🔔 或按 `⌥⌘U` / `Ctrl+Alt+U`，看哪些会话**正在跑、在等你、刚跑完没看**。
4. 在任意会话的 `...` 菜单里选「置顶到置顶区」或「在工作区置顶」。

> 所有偏好都能在侧栏里即时切换并自动持久化，开箱即用。

## ✨ 功能亮点

- **仿 Codex「活动视图」（Activity View）**：点击侧栏顶部通知铃铛（或按快捷键 `⌥⌘U` / `Ctrl+Alt+U`）即可一键切换活动视图。铃铛实时呈现未读蓝点与待人工介入的琥珀色告警角标；窄轨折叠模式（Rail Mode）下点击亦可自动展开侧栏并直达活动流。
- **「优先级」卡片区与按日活动流**：顶部 **「优先级」** 区域实时汇聚正在运行（含子任务并发计数）、等待介入（待审批 / 计划待审 / 待回答）以及刚完成回合但尚未查看的未读对话；下方按 `今天`、`昨天`、`星期X` 及具体日期分组展示跨工作区对话，并附带来源工作区名称与自动清洗 Markdown 后的两行最新助手回复预览。
- **双模式置顶与独立置顶区**：支持 `hybrid`（按会话单独双选）、`space`（全部归入顶层置顶区）、`workspace`（全部在工作区内置顶）三种展示模式。独立置顶区与工作区同级排布，直观展示每条对话的来源工作区（`📁 工作区名`），支持折叠、手动拖拽排序及「置顶后从原工作区隐藏」。
- **完整工作区与会话侧栏体验**：接管 `sidebar.workspaces` 与 `shell.overlay` 插槽，支持**按工作区 / 按工作区树（自动嵌套父子目录）/ 单列表**分组、**最近更新 / 手动拖拽排序**、跨会话标题与历史正文防抖搜索、归档筛选（运行中会话归档前安全确认停止）、会话分叉（Fork）、重命名、复制 Session ID 及内置目录选择器。
- **增量会话投影与持久化同步**：通过 `ctx.sessionProjections`（`dshSessionSidebar`）纯函数增量折叠回合结束时间戳与助手回复摘要，冷会话按需懒加载，无需全量读取历史记录；双置顶作用域与已读水位线持久化于 Host `storageDomain`，并与原生 `workspaceRegistry` 置顶状态双向实时同步。
- **UI 与 Agent 同源双端协同**：注册 `activity_pins` Agent 工具，与前端 `/dsh-session-sidebar/api` 共享同一套状态机，支持通过自然语言让模型直接查询未读/运行中对话、切换置顶位置或批量标记已读。

## 🚀 安装指南

通过官方 `dsh plugin` CLI 命令安装。Web 和 Desktop 使用不同 profile：

```sh
# DSH Web 界面
dsh plugin --profile web add github:QuentinCrane/dsh-session-sidebar

# DSH Desktop 桌面端
dsh plugin --profile desktop add github:QuentinCrane/dsh-session-sidebar
```

> **Desktop 提示**：首次使用 DSH Desktop 时，先启动一次应用以初始化 profile，退出后运行 Desktop 附带的 `dsh` 命令（若终端中未识别，可在应用的 **Manage dsh Command** 中启用）。详见 [官方 Desktop 指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md#bundled-command-runtime)。

如需安装本地开发源码目录，传入包含 `package.json` 的绝对路径（路径含特殊字符时请加引号）：

```sh
dsh plugin --profile <profile> add "link:/absolute/path/to/dsh-session-sidebar"
```

## ⚙️ 使用与配置方式

插件开箱即用，无需手动编写复杂配置文件，所有偏好均支持在侧栏可视化即时切换并自动持久化：

1. **快捷键与侧栏顶部工具栏**：
   - **活动视图开关（🔔 / `⌥⌘U` 或 `Ctrl+Alt+U`）**：随时打开/关闭活动视图；也可在 DSH 全局快捷键设置中搜索 `活动视图` 自定义键位。
   - **全文搜索（🔍）**：即时检索会话标题与工作区名，并异步防抖检索历史消息内容（按 `Esc` 快速退出）。
   - **视图与置顶设置（🎛️）**：在常规侧栏下一键切换**置顶展示方式**、**分组方式**（按工作区 / 按工作区树 / 单列表）、**排序方式**（最近更新 / 手动排序）与**归档筛选**。
2. **独立置顶区与单会话菜单（`...`）**：
   - 点击顶层 **置顶区** 右侧的 `...` 按钮，可设置快捷置顶位置、开启/关闭 **「置顶后从原工作区隐藏」** 与 **「没有置顶时仍显示置顶区」**。
   - 在任意会话行的悬停按钮或 `...` 菜单中，可选择 **「置顶到置顶区」** 或 **「在工作区置顶」**（支持一键互转位置），以及 **标为已读 / 标为未读**、重命名、分叉会话、归档会话与复制 Session ID。
3. **活动视图筛选菜单（`优先级` 右侧 `...`）**：
   - 支持按需开关 **优先级**、将 **已置顶** 或 **定时任务** 会话纳入优先级卡片区、开启 **仅未读与运行中** 过滤、一键 **「全部标为已读」**，或直接跳转到归档会话列表。
4. **Profile 补丁声明 (`cordis.patch.yml`)**：
   插件包内置默认补丁文件，全局置顶与已读状态由 Host `storageDomain`（`dsh-session-sidebar`）持久化存储，本地视图折叠与分组偏好保存在浏览器 `localStorage`：

```yaml
- insert:
    - id: dsh-session-sidebar
      name: 'dsh-session-sidebar'
      config: {}
```

### 常用操作速查

| 我想…… | 怎么操作 |
|---|---|
| 看哪些会话在跑 / 等我 / 刚跑完 | 点 🔔 或按 `⌥⌘U` / `Ctrl+Alt+U` |
| 只保留需要处理的会话 | `优先级` 右侧 `...` → **仅未读与运行中** |
| 清空所有未读提示 | `优先级` 右侧 `...` → **全部标为已读** |
| 把会话放到顶层置顶区 | 会话 `...` → **置顶到置顶区** |
| 只在所属工作区置顶 | 会话 `...` → **在工作区置顶** |
| 让所有置顶统一去一个地方 | 🎛️ → **置顶展示方式** 选 `space` / `workspace` |
| 置顶后不想在原工作区重复看到 | 置顶区 `...` → **置顶后从原工作区隐藏** |
| 按自己的习惯排列会话 | 直接**按住会话行上下拖拽** |
| 搜标题之外的历史正文 | 🔍 输入关键词（`Esc` 退出） |
| 让 Agent 代劳 | 直接说，例如「列出还没看过的会话」 |

> 💡 **小技巧**：在置顶区、各工作区内或单列表视图下，直接拖拽即可自动切换为手动排序并记住排列顺序。

## 📌 双模式置顶与活动状态一览

### 三种置顶展示模式 (`pinMode`)

| 模式值 | 界面名称 | 展示与交互行为 |
|---|---|---|
| **`hybrid`** *(默认)* | `按会话选择`（每条会话可双选） | 每条会话可独立选择放入顶层 **置顶区** 或在所属工作区置顶；快捷置顶按钮遵循 `defaultPinTarget`（默认 `space`）。 |
| **`space`** | `独立置顶区` | 所有已置顶会话统一归入与工作区同级的顶层 **置顶区**，显示 `📁 来源工作区` 徽章并支持自由拖拽排序。 |
| **`workspace`** | `工作区内置顶` | 隐藏顶层置顶区，所有已置顶会话固定展示在各自所属工作区列表的最上方。 |

### 活动视图与注意力状态指示

| 状态类型 | 视觉指示 | 触发与消隐规则 |
|---|---|---|
| **运行中 (`Running`)** | 品牌色旋转加载环 + 子任务并发数 | 主会话或子代理正在执行时实时展示，自动置入活动视图 **「优先级」** 卡片区首位。 |
| **待人工介入 (`Pending`)** | 琥珀色圆点 + `待审批` / `计划待审` / `待回答` 胶囊 | 会话阻塞等待工具审批、Plan 审核或提问回答时高亮提示，侧栏顶部铃铛同步亮起琥珀色告警点。 |
| **运行完未查看 (`Unread`)** | 品牌蓝实心圆点 + `运行完未查看` 提示 | 后台回合完成时间晚于已读水位线（或手动点击「标为未读」）时标记；点击打开该会话即自动标为已读。 |
| **含定时任务 (`Scheduled`)** | 时钟徽标（联动 `schedule` 目录） | 会话存在活跃定时提醒时自动识别，可在活动视图菜单中勾选 **「定时任务」** 将其常驻于优先级区域。 |

状态如何流转、什么时候进入「优先级」区：

```mermaid
stateDiagram-v2
    [*] --> 空闲
    空闲 --> 运行中: 发起新回合
    运行中 --> 待人工介入: 工具审批 / 计划待审 / 等待回答
    待人工介入 --> 运行中: 用户批准后继续
    运行中 --> 运行完未查看: 回合结束且晚于已读水位线
    运行完未查看 --> 已查看: 打开会话 / 标为已读 / 全部标为已读
    已查看 --> 运行中: 新回合开始
```

> 「运行中」「待人工介入」「运行完未查看」三类会话会实时进入 **优先级** 卡片区；「已查看」的会话则回落到下方按日期分组的活动流。

## 🤖 Agent 工具支持 (`activity_pins`)

插件向模型注册了并发安全的 `activity_pins` 工具，使当前会话中的 Agent 也能协助检视后台任务进度或整理侧栏置顶：

| `action` 参数 | 作用说明 | 主要可选参数 |
|---|---|---|
| **`list_activity`** | 列出跨工作区会话的运行状态、未读标记与最新助手回复摘要 | — |
| **`list_pins`** | 按当前排序列出所有已置顶会话及其有效作用域（`space` / `workspace`） | — |
| **`status`** | 读取当前双置顶模式、默认目标、已读水位线与活动视图偏好 | — |
| **`pin_space`** / **`pin_workspace`** | 将指定会话置顶到独立置顶区或所属工作区内 | `session_id` |
| **`unpin`** | 取消指定会话的置顶状态（同步更新 `workspaceRegistry`） | `session_id` |
| **`set_pin_mode`** | 修改全局置顶模式与置顶区显示选项 | `pin_mode`, `default_pin_target`, `hide_space_pins_in_workspace`, `always_show_pin_space` |
| **`mark_read`** / **`mark_unread`** | 将指定会话手动标为已读或强制标为未读 | `session_id` |
| **`mark_all_read`** | 一键将所有未读完成会话标为已读并推进全局基线时间戳 | — |
| **`set_activity_prefs`** | 更新活动视图筛选偏好（优先级开关、包含已置顶/定时任务、仅未读） | `show_priority_section`, `include_pinned_in_priority`, `include_scheduled_in_priority`, `unread_only` |

直接用自然语言即可调用，例如：

- 「列出现在还在运行或我没看过的会话」
- 「把当前会话置顶到置顶区，并从原工作区隐藏」
- 「把所有未读标为已读，再把置顶模式改成全部归入独立置顶区」

## 🛠️ 架构与开发校验

一句话理解数据流：**Host 投影**增量折叠每个会话的回合状态 → `storageDomain` 持久化置顶/已读 → **Web UI 与 Agent 工具**共用同一套操作分发器（`/dsh-session-sidebar/api` 与 `activity_pins`），因此界面点击和模型调用始终一致。

| 文件 | 职责 |
|---|---|
| `src/state.js` | 零 DOM / 零网络依赖的纯函数状态层：Markdown 摘要清洗、会话投影折叠器（`foldSessionActivity`）、双置顶作用域解析与未读水位线 Reducers |
| `index.js` | Host 插件入口：注册 `dshSessionSidebar` 会话投影、`storageDomain` 持久化、鉴权 Web 接口与 `activity_pins` Agent 工具 |
| `client.js` | 浏览器端 UI：`sidebar.workspaces`（完整侧栏与窄轨模式）与 `shell.overlay`（弹出菜单、目录选择弹窗、Tooltip、Toast），复用 `--dsw-*` 主题变量适配亮/暗色 |
| `cordis.patch.yml` / `locale/*.json` | Profile 补丁声明与中英文案 |
| `test/*.mjs` | 纯状态机、投影折叠与 Host 集成单测 |
| `docs/*.gif` | README 演示动画 |
| `docs/generate_demo_gifs.py` | 演示动画生成脚本（按真实界面文案绘制示意图） |

本地校验：

```sh
# 静态语法检查
npm run check

# 运行纯状态机、投影折叠与 Host 集成单测
npm test
```

重新生成演示动画（**用 conda 管理 Python 环境**，不要污染系统 Python）：

```sh
conda create -n dsh-docs python=3.12 pillow
conda activate dsh-docs
python docs/generate_demo_gifs.py   # 可选：安装 ffmpeg 可获得更小的 GIF 体积
```

脚本会同时产出中/英双语的 `demo-activity.*.gif` 与 `demo-pins.*.gif`；如已有实机录屏，直接覆盖同名文件即可。

## ❓ 常见问题

| 现象 | 排查方向 |
|---|---|
| 铃铛没有未读蓝点 | 未读依赖会话投影里的回合完成时间戳与已读水位线比较；确认 DSH 版本支持 `ctx.sessionProjections`，且插件已通过 `cordis.patch.yml` 启用。也可手动「标为未读」验证链路。 |
| 置顶 / 已读状态重启后丢失 | 状态默认存于 Host `storageDomain`（`dsh-session-sidebar`）；若该域打开失败会回退到内存存储。检查安装时使用的 profile 是否与当前运行的 DSH 一致。 |
| Web 装了，Desktop 里没有 | 两个 profile 相互独立，需要用 `--profile desktop` 再装一次；Desktop 首次需先启动一次应用初始化 profile。 |
| 置顶区与原工作区出现同一会话 | 这是 `hybrid` 模式的预期行为；在置顶区 `...` 开启 **「置顶后从原工作区隐藏」**，或改用 `space` 模式。 |
| 快捷键与其他插件冲突 | 在 DSH 全局快捷键设置中搜索 `活动视图` 重新绑定。 |
| 想换成真实录屏 / 改演示文案 | 替换 `docs/` 下同名 GIF；或修改 `docs/generate_demo_gifs.py` 中的文案后重新运行。 |

## 🗑️ 停用与卸载

在对应 profile 的插件列表中移除 `dsh-session-sidebar`（或删除该 profile 配置里由 `cordis.patch.yml` 注入的插件条目），重启 DSH 即恢复原生侧栏。Web 与 Desktop profile 需分别处理；已持久化的置顶与已读状态保留在 Host 存储域中，重新启用插件后可继续使用。

## 📄 开源许可

MIT © [Quentin Crane](https://github.com/QuentinCrane)
