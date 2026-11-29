# DeepSeek Harness 两个插件的 20 轮回归审查

2026 年 11 月 29 日

> 后续复查更正：下文第 14、19、20 轮的验证没有覆盖侧栏插件状态在 Host 重启后的持久化，不能作为该场景已通过的证据。复查发现存储域名称不兼容，并已修正；在隔离的 DSH 0.2.2-rc.5 Host 中重新验证了写入与重启后的读取。另补充了冷会话加载、跨客户端同步、Combo 队列结算和子会话过滤的回归测试。

范围包括 `dsh-combo` 和 `dsh-session-sidebar`（Act & Pins）。插件开发契约以 DeepSeek Harness 官方的 Bundle、Cordis 生命周期、Slots、Config Forms、Session Projection 和 Connection 文档为准。侧栏交互参考 Codex 的项目分组、会话置顶和键盘操作。 [插件开发](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/packages/preset/agent-preset/skills/dsh-doc/references/plugin-development.md) · [官方开发实践](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/packages/preset/agent-preset/skills/dsh-doc/references/practices.md) · [Codex 快捷键](https://learn.chatgpt.com/docs/reference/commands#chats)

| 轮次 | 检查范围 | 修复与验证结果 |
| --- | --- | --- |
| 01 | 安装清单、标识、资源 | 修正 DSH 预发行版本范围和 Client 依赖，撤下侧栏的启动预加载标记。两个包的入口、语言资源、图标及打包清单均通过检查。 |
| 02 | Session Projection 与回放 | 等待投影注册完成，为行为变更提升检查点版本。投影定义、检查点恢复和事件回放通过测试。 |
| 03 | Cordis 生命周期与槽位 | 字典、配置订阅、HTTP 路由和音频资源随拥有它们的上下文释放。验证卸载、配置命名空间撤回及清理。 |
| 04 | Web 请求权限与输入 | 两个接口均使用 DSH 的鉴权契约，覆盖 RC.5 和 Alpha 的不同处理方式。验证所有者请求、匿名拒绝、方法、类型、非法 JSON 和请求体上限。 |
| 05 | Combo 配置规范 | 规范化排除工具名单、旧动效名称及数值范围。检查热更新、Schema 描述、计数及超出范围时的回退。 |
| 06 | 草稿、冲突与恢复 | 以一个带版本的原子请求保存多项草稿。拒写或冲突后保留草稿，恢复继承值只在写入成功后清除本地覆盖。 |
| 07 | 浏览器快捷调参 | 收起时不挂载分区控件。兼容旧预设记录，清除局部覆盖时保留其他字段。 |
| 08 | 模拟器及屏幕预览 | 真实 Web 中用草稿预览位置而不写入配置。保存后核对 Host 值，验证放弃、恢复和连击结束后继续使用已打开的调参面板。 |
| 09 | 自适应、主题与语言 | 检查英文宽屏和 390 像素中文深色页，确认文字、分区导航、保存反馈和横向尺寸。 |
| 10 | 键盘与焦点 | 真实 Web 验证当前会话的置顶快捷键及搜索结果的方向键和 Enter。菜单支持 Escape、焦点恢复及方向键导航。 |
| 11 | 实时事件与子智能体 | 合并 HUD 和屏幕光晕的会话订阅。验证流式输出、思考、切换会话、边界复位，以及已取消的子会话引用不再附加。 |
| 12 | 倒计时、保留连击与空闲 | 使用原活动时间计算剩余时间，预览和外观变更不补满原倒计时。验证跨回合保留及过期行为。 |
| 13 | 动效与声音 | 恢复独立动效关键帧，检查动画名称有界。验证减弱动态效果时不创建粒子、音频锁定及音效资源结束清理。 |
| 14 | 置顶一致性与并发 | 浏览器只提交一次 Host 操作。Host 按顺序更新原生置顶和持久状态，存储失败时回滚。客户端单项失败保留其他操作的状态。 |
| 15 | 已读语义与回复摘要 | 区分部分已读和全局已读。全局已读覆盖未载入会话，并压缩已被取代的时间戳。摘要过滤中断与历史替换并保护 emoji 边界。 |
| 16 | 活动筛选与定时任务 | 增加待处理、运行中、未读筛选。修正定时任务作用域与数据结构，验证分页和活动条数。 |
| 17 | 搜索及索引兼容 | 验证全文命中、键盘打开与无索引时的标题搜索。已取消或旧查询的结果不会覆盖当前查询。 |
| 18 | 性能与长列表 | 同输出的 12 万条合成事件回放，旧式每事件完整解析路径的中位耗时为 49.27 ms，新路径为 2.78 ms。活动历史首屏最多挂载 40 条，更多记录按批加载。 |
| 19 | 真实 Host 和 Client | DeepSeek Harness 0.2.2-rc.5 的 Web 和 macOS Desktop，以及 0.2.3-alpha.3 的 Web 均完成真实加载和交互检查。 |
| 20 | 完整回归与交付 | Combo 117 项、Act & Pins 29 项通过。两个工作区的语法、Git 空白检查和 npm 打包清单通过。 |

## 验证环境

- 实际运行使用隔离 profile。Web 的流式回答来自本地模拟模型，覆盖 Session Controller、投影、HUD、索引搜索及置顶持久化。macOS Desktop 复核了两个包的激活、侧栏入口、HUD 预览与配置保存。
- 计时是 Node 单进程热路径测试，按预热后的 5 次样本取中位数。对照保留旧实现逐事件解析配置和构建排除集合的工作，前后验证折叠结果一致。
- 全文搜索属于 DSH 的部署设置。默认关闭时即时匹配标题和工作区仍可用。测试另用隔离补丁开启 `openAt: first-search` 复核正文检索。 [官方全文索引文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/packages/session-query/session-query-sqlite/README.zh.md)
- 桌面验证覆盖 macOS。Windows 和 Linux 的原生按键传递未实机测试。

在两个仓库分别运行以下命令可以复跑自动化和打包检查。

```sh
npm run check
npm test
npm pack --dry-run
git diff --check
```
