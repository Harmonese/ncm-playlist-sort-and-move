# GUI 与 CLI 功能对照

| GUI 能力 | CLI 入口 | 验证 |
| --- | --- | --- |
| 标题、日期、歌手、热度、随机排序 | sort / --command / --config | 共用比较器、GUI 单元测试、Chromium 与 CLI 多语言对照 |
| 文字类别、拼音/笔画/Unicode、直接比较 | settings JSON 的 title | 共用 normalizeTitleSortConfig 与配置文件交换 |
| 日期缺失位置、同日专辑与碟号/曲号 | --missing-date / --same-date | 日期排序与选区测试 |
| 搜索、可见序号、分页与跳转 | songs list / draft show --query --offset --limit | 草稿搜索保留绝对位置测试 |
| 手动拖动、键盘与跨页移动 | move / swap / order 命令 | 编辑模型原测试和 CLI 集成测试 |
| 连续或非连续选择、选区排序与移动 | --select / --song-ids / draft edit --action | 固定槽位排序、移动相对顺序测试 |
| 歌曲与专辑插入、清空、删除 | edit / script run / draft edit | 原命令协议与原子导入测试 |
| 草稿保存、载入远端、刷新详情、丢弃 | draft create / reload / refresh / discard | 文件状态、版本与 undo/redo 测试 |
| 撤销、重做 | draft undo / redo | 100 步模型约定与跨调用持久化测试 |
| 完整结果、确定性重放、导入文件 | draft import / export --kind snapshot / replay | .nplc 往返与版本验证 |
| 排序设置与历史跨端交换 | config / history import、export；GUI 新菜单 | 真实 SweetAlert 文件导入导出与账号拒绝测试 |
| 变更预览、写前检查、备份、读回核验 | plan / apply / --dry-run / --apply | 无变化、状态漂移、损坏存储及失败恢复测试 |
| 跨歌单复制/移动与重复歌曲策略 | transfer --mode --existing | 共用传送管理器与目标失败不删源测试 |
| 操作历史、恢复、继续、保留当前 | history / restore / resume / abandon | 未完成任务阻塞、外部变化预览及历史恢复新备份测试 |
| 导出损坏状态原文 | draft export --raw / history export --raw | 损坏文件不重写测试 |
| 取消与进度 | SIGINT / SIGTERM，stderr 进度 | 写后独立核验、请求取消与 GUI 取消回归 |

真实账户验证已覆盖浏览器登录、关闭登录窗口后后台账号和歌单读取、只读排序预览及 Dagu 调用。
在用户指定歌单完成了 48 首歌曲的真实标题排序、写后核验和恢复，并逐项确认恢复后的完整 ID 顺序与原始快照一致。
跨歌单及增删操作已通过模拟故障测试，尚未在两个真实测试歌单进行端到端验收。
