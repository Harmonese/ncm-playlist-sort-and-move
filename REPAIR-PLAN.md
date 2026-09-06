# Reliability and editor repair plan

Scope: all findings and requested additions in the repository audit. Existing user edits are preserved.

Completion requires implementation and appropriate unit, operation/fault, browser and build verification. A checked item records evidence, not intent. Real account mutations are not used for automated tests.

- [x] Deterministic date sorting, unknown-date policy, current-plan stable ordering, category-setting preservation, strict numeric input.
- [x] Unified operation executor: per-playlist locking, fresh snapshot check, no-op detection, mandatory durable pre-write journal, post-write verification, uncertain-result reconciliation.
- [x] Per-playlist versioned backups including empty playlists; resumable recovery after partial apply and partial restore; backup export.
- [x] Request timeout/cancellation/error classification; bounded read retries and concurrency; shared chunked metadata access; expiring caches and refresh; metadata quality reporting.
- [x] Editor model separate from DOM; fixed click/Enter execution; validation and busy gates; explicit selection independent of scrolling; lifecycle cleanup.
- [x] Undo/redo, automatic drafts, real return-to-editor flow, current-playlist reload with draft preservation.
- [x] Full result export and deterministic versioned command replay; atomic import preview and rollback on invalid files.
- [x] Specific added/removed/moved-song preview for all changes, including deletions and recovery.
- [x] Visible row numbers, search/jump, multiselect, selected-range sorting and movement; bounded rendering for large lists.
- [x] Cross-playlist copy/move with destination verification before source deletion and recoverable multi-playlist journal; duplicate handling.
- [x] Separate data access, operation execution, editor model/commands and presentation; shared menu dispatch; retain structured artist identities.
- [x] Real SweetAlert browser lifecycle tests, click/keyboard paths, fault/retry/concurrency tests, comparator invariants and file round trips.
- [x] CI includes PR and test-only changes and browser tests; complete documentation and generated userscript refresh.
- [x] Final requirement-by-requirement completion audit and all verification gates pass.

## Evidence and progress

Initial worktree: 68 unit tests and 8 browser tests passed despite reproduced audit defects. The generated userscript matched the source. No repair items are complete at baseline.


## 2026-09-06 最终本地验收

“已实现”表示源码中存在对应能力；“已验收”表示下面列出的本地模拟与检查已通过，不代表真实账户或所有浏览器兼容性已经验证。原始基线为 68 个单元测试、8 个浏览器测试；本次承接时已有 122 / 18 个测试。新增 2 个单元／故障测试及 13 个浏览器测试。

| 原审计要求 | 实现证据 | 验收证据 | 状态／边界 |
|---|---|---|---|
| 日期一致性、缺失日期、当前顺序稳定性、隐藏类别、严格输入 | `src/sort/date.js`、`src/data/playlist-plan.js`、`src/utils/input.js`、设置对话框 | `date-sort`、`playlist-script`、`input` 测试；浏览器真实删除表单及类别设置确认 | 已实现、已本地验收 |
| 统一执行器、锁、快照、无变化跳过、写前日志、写后核验 | `src/services/playlist-executor.js`、`locks.js`、`playlist-writer.js` | `playlist-executor.test.mjs`：部分成功、响应丢失、虚假成功、备份失败、外部变化；真实双页面 Web Locks 互斥、失败后释放、无锁拒绝 | 已实现、已本地验收；锁仅约束同源本工具 |
| 分歌单多版本备份、空歌单、续接及恢复、导出 | `src/settings/operation-history.js`、`src/operations/restore-order.js` | `history`、`playlist-executor` 测试；浏览器历史版本恢复会备份当前列表，预览后变化拒绝，保留现状结束 | 已实现、已本地验收 |
| 请求、取消、重试、并发、缓存及质量说明 | `src/ncm/transport.js`、`src/data/tasks.js`、`song-details.js`、`heat.js`、`publish-time.js` | `transport`、`data-access` 测试；浏览器刷新元数据及取消命令／载入后的迟到响应；写回取消保留读回状态并可继续 | 已实现、已本地验收；写入不盲目重试 |
| 独立编辑器状态、点击／Enter、验证、选择及清理 | `src/editor/model.js`、`src/ui/editor-dialog.js`、`sortable-list.js` | 真实 SweetAlert 点击与键盘、错误及忙碌拦截、滚动不选歌、拖动取消；初始化前禁用命令输入 | 已实现、已本地验收 |
| 撤销重做、草稿、返回编辑、重新载入 | 编辑器模型、`src/settings/playlist-script.js`、`src/operations/playlist-script.js` | 模型事务测试；浏览器返回编辑、重新载入可撤销；真实双页面旧版本保存被拦截且结果可导出 | 已实现、已本地验收；返回编辑开启新撤销／重放会话，保留歌曲结果 |
| 草稿损坏的可处理出口 | `exportRawPlaylistScript`、编辑入口的异常导出对话框 | 单元验证原始对象无损导出；浏览器验证结构损坏和语法损坏均可下载，原存储不改写、账户无写入 | 已实现、已本地验收；原始 JSON 是诊断文件，不是 `.nplc` |
| 完整结果、确定性重放、版本及原子导入 | `src/editor/model.js`、命令协议 | `editor-model` 测试含随机、专辑、隐式位置重放、版本、大列表及失败原子性；浏览器下载导入往返 | 已实现、已本地验收 |
| 所有修改的具体差异预览 | `src/ui/change-preview.js`、公共提交和恢复流程 | 编辑器、普通排序、跨歌单、单歌单恢复与历史恢复的浏览器流程 | 已实现、已本地验收；无详情时以 ID 展示 |
| 序号、搜索、多选、选区排序／移动、有界渲染 | 编辑器及手动排序 UI、模型 | 浏览器搜索、多选排序、5,000 首分页／跳转、跨页键盘移动和鼠标拖动；模型选区操作 | 已实现、已本地验收 |
| 跨歌单复制／移动、重复策略、目标先核验、双边日志 | `src/services/playlist-transfer.js`、`src/operations/transfer.js` | `transfer.test.mjs`：目标失败、源失败、恢复失败、双日志持久化、外部变化；浏览器从源恢复、从目标继续及保留现状 | 已实现、已本地验收；无跨设备事务 |
| 模块职责、公共菜单、结构化歌手 | `src/services/`、`src/editor/`、`src/ui/menu.js`、歌曲归一化与歌手排序 | 写入调用链静态审查（见下）；`artist-sort` 测试身份分组；菜单到操作模块源码检查 | 已实现、已审查并有关键路径测试 |
| 真实弹窗及故障测试 | `test/browser/playlist-script.browser.mjs`、各故障测试 | 124 个单元／故障测试、31 个 Chromium 浏览器测试 | 已本地验收；使用模拟账户 |
| CI、文档及生成脚本 | `.github/workflows/build.yml`、README、CHANGELOG、生成脚本 | PR／测试路径触发及 main 更新条件静态检查；本地 `npm run verify`；内存构建逐字节对比及 `git diff --check` | 已本地验收；未触发远端 CI、未提交／发布 |

### 写入入口核查

- 标题、日期、歌手、热度、随机、手动排序以及区间移动／删除均进入 `applyOrder → reviewAndCommitChange → commitPlaylistChange → playlistWriter`。
- 编辑器确认进入 `commitPlaylistChange`；恢复进入同一执行器的 `recover`、`keepCurrent`，或为旧版本恢复建立新的公共提交。
- 跨歌单传送和恢复由 `transferWriter` 持有两份歌单的锁，内部复用同一个执行器；“保留现状”只写历史，不写账户。
- 添加、删除、排序的底层 API 仅由 `playlist-repository.js` 暴露给服务层，各操作模块没有绕过保护直接调用写入 API。

### 验收边界与交付

- 没有未完成的本计划实现项。撤销和命令历史的弹窗会话边界已写入 README 并通过浏览器测试固定。
- `npm run verify` 包含单元／故障测试、浏览器测试、生成构建和语法检查；生成的用户脚本版本为 `0.10.0`，必须与同参数内存构建完全一致。
- 保留原有未提交改动。本轮没有 Git 提交、发布、登录或真实歌单操作。
- 真实网易云接口、Tampermonkey／Violentmonkey 存储隔离差异及其他浏览器仍属于外部兼容性验证；本地双页面测试使用同源共享存储与原生 Web Locks。
- 服务器没有可用的跨设备事务，取消不能撤回服务器已经执行的请求；工具会读回并保留恢复依据。下架歌曲或权限变化可能阻止恢复，历史不会因此清空。

## 后续：日期偏好与 GUI 严查

用户要求缺失日期位置可选，并严查新增功能 GUI。已实现共享的“放最前／放最后”设置及对应提示。用户随后要求暂缓“相等项顺序”选项，因此保持当前行为，未实现该选项。

新增 GUI 检查、发现项和修复证据见 [GUI-AUDIT.md](GUI-AUDIT.md)。本轮在此前验收基础上增加日期方向与缺失位置组合、设置迁移、跨界面排序、空／错误／选择状态、20 个桌面／窄屏页面状态、取消生命周期与复制／移动文案验证。

续接最终结果：126 项单元／故障测试、37 项 Chromium 浏览器测试全部通过；构建、语法与差异检查通过，`0.10.0` 生成脚本与同参数内存构建逐字节一致。修正了原生下拉选项禁用状态的测试断言。相等项顺序选项仍按用户要求暂缓；未操作真实账户、提交或发布。
