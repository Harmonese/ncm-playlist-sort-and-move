# ncm-playlist CLI

与浏览器用户脚本共享排序、编辑、写回与恢复核心。CLI 通过命令和持久草稿提供同等业务操作；
不提供全屏终端编辑器。浏览器与 CLI 的本地状态分别保存，通过文件交换。

## 环境与安装

需要 Node.js >= 22.19.0。macOS 钥匙串首次使用需要 Xcode Command Line Tools。
凭据通过原生 Security API 存取，仅走子进程管道，不放进参数或日志。

    npm ci
    npm link
    ncm-playlist --help

也可直接使用 node src/cli/main.js，或者 npm run cli --。
只在首次登录或登录失效时需要浏览器；日常任务不打开浏览器。

## 登录与账号

    ncm-playlist auth login --browser brave
    ncm-playlist auth status --json
    ncm-playlist auth logout

使用 Brave 的独立临时会话手动登录；后台核对账号后存入钥匙串并关闭窗口。
不读取日常 Brave 配置。超时或提前关闭不替换已有凭据。logout 只删除 CLI 凭据。
若使用 Chromium，先执行 npx playwright install chromium，再指定 --browser chromium。

数据目录默认 ~/.local/share/ncm-playlist，可用 --data-dir 或 NCM_PLAYLIST_DATA_DIR 指定。
每目录保存一份登录会话；草稿、设置和历史按账号 ID 分开，换号不会使用旧账号状态。
macOS 默认钥匙串；--credential-store file 明确选择 0600 权限的明文文件，不能提交 Git 或同步到公开位置。
两种模式均使用 Cookie jar，并处理 Cookie 更新、CSRF 和账号校验。

## 查看和排序

    ncm-playlist playlist list
    ncm-playlist playlist show --playlist-id 123456789 --json
    ncm-playlist songs list --playlist-id 123456789 --query Artist --offset 0 --limit 100
    ncm-playlist sort --playlist-id 123456789 --by date --direction desc \
      --same-date album-track --missing-date last --dry-run
    ncm-playlist sort --playlist-id 123456789 --by title --select 1,3-8 --apply
    ncm-playlist sort --playlist-id 123456789 --by heat --metric comments --direction desc --dry-run
    ncm-playlist sort --playlist-id 123456789 --by random --seed example --dry-run

list 返回 more 字段，当前单次最多 1000 份歌单。songs list 的序号是整个歌单中的位置，搜索不重新编号。
所有 ID 使用字符串，避免长 ID 精度丢失。热度指标为 popularity、red、comments。
标题排序沿用 GUI 的文字规则；日期/热度方向可用 asc/desc。歌手可通过 --command 指定完整规则。
同输入 GUI/CLI 共用英文基础 locale、同版拼音模块和排序函数，中文笔画比较继续使用中文笔画 locale。

--select 指定从 1 开始的区间或非连续序号；--song-ids 使用逗号分隔的歌曲 ID。
选区排序仅替换原来选中的槽位，其他歌曲不动。移动保留所选歌曲的原相对顺序。
--config 读取完整排序设置，涵盖文字类别顺序、中文拼音/笔画/Unicode、直接比较、
歌手姓名/分组及组内日期、缺失日期、同日专辑和曲序等 GUI 设置。

## 预览、具体计划与周期任务

默认只预览。只有 --apply 授权本次写回；--dry-run 与 --apply 不能同时使用。

    ncm-playlist plan --playlist-id 123456789 --command "sort date desc album track" --output review.json
    ncm-playlist apply --file review.json --apply
    ncm-playlist edit --playlist-id 123456789 --command "move 2 5 0" --dry-run
    ncm-playlist script run --playlist-id 123456789 --file commands.nplc --apply

具体计划绑定账号、歌单和完整原始顺序。执行前再次读取；远端有变化则拒绝。
apply 命令本身也需要 --apply。无变化不写接口，也不创建历史备份。
每次写回必须先持久化并读回备份，再逐步写入并重新读取核验。

周期任务保存动态规则，每次基于当前歌单重新计算：

    ncm-playlist run --task examples/tasks/date-sort.json --dry-run
    ncm-playlist run --task examples/tasks/date-sort.json --apply

编辑示例文件，填写自己的账号 ID 和歌单 ID。任务文件不能自行授权写入，也不能指定凭据或状态目录。
已有 .nplc 重放会保存确定顺序，适合重建/重放，不应用作自动重新排序的周期规则。

## 持久草稿与编辑

    ncm-playlist draft create --playlist-id 123456789
    ncm-playlist draft edit --playlist-id 123456789 --command "album 456 0"
    ncm-playlist draft edit --playlist-id 123456789 --command "sort artist name date"
    ncm-playlist draft edit --playlist-id 123456789 --action move-selected --select 1,3 --target 5
    ncm-playlist draft edit --playlist-id 123456789 --action remove-selected --song-ids 123,456
    ncm-playlist draft show --playlist-id 123456789 --json
    ncm-playlist draft undo --playlist-id 123456789
    ncm-playlist draft redo --playlist-id 123456789
    ncm-playlist draft diff --playlist-id 123456789 --output review.json
    ncm-playlist draft apply --playlist-id 123456789 --apply

支持 GUI 的 song、album、clear、remove、move、swap、order 和全部 sort 命令语法。
区间从 1 开始并包含首尾；插入位置 0 表示最前，其余位置表示原序号之后。
命令未给插入位置时，显式单选 --song-ids 可设插入锚点，否则追加末尾；
每次调用不依赖上次残留的选择。--skip-duplicates 跳过已存在歌曲，默认拒绝重复。

草稿编辑只改变本地状态；apply 成功后更新其远端基线。
undo/redo 持久保存最近 100 步，跨终端调用可继续；这与恢复远端历史是两件事。
--expected-revision 可校验 show 返回的 revision，阻止覆盖过时草稿。
draft reload 从最新远端载入（可撤销）；draft refresh 刷新歌曲详情；draft discard 删除本地草稿。
draft diff 只预览，不允许附加 --apply。修改期间使用本地锁互斥。

## 文件导入导出与 GUI 互通

    ncm-playlist draft export --playlist-id 123456789 --kind snapshot --output snapshot.nplc
    ncm-playlist draft export --playlist-id 123456789 --kind replay --output replay.nplc
    ncm-playlist draft import --playlist-id 123456789 --file snapshot.nplc
    ncm-playlist config export --output settings.json
    ncm-playlist config import --file settings.json
    ncm-playlist history export --playlist-id 123456789 --output history.json
    ncm-playlist history import --file history.json

.nplc 兼容 v1/v2/无头文件，10 MB 上限，导入先验证全部语法，再原子修改草稿。
snapshot 保存完整结果；replay 保存初始列表和已经物化的实际操作，不重新随机或展开专辑。
损坏本地状态可用 draft export --raw 或 history export --raw 导出诊断原文，不自动修复或清除。

浏览器菜单新增“与 CLI 交换文件”：设置和历史使用同一版本化 JSON 协议，账号必须匹配。
跨歌单历史自动包含两边配对记录，导入拒绝缺少配对、编号冲突或覆盖本地未完成任务。
导入合并的是本地记录，不会执行远端写入。设置导入也只更新本地偏好。
旧菜单导出的无账号历史 JSON 仍保留诊断用途；跨端恢复请使用新的交换文件入口。
多个历史文件的合并逐文件保存；如本地存储在途中失败，应保留交换原文件并检查已导入记录后处理。

## 跨歌单复制和移动

    ncm-playlist transfer --source-id 123456789 --destination-id 987654321 \
      --mode move --select 1-5 --existing skip --dry-run

--mode 为 copy 或 move。目标已存在歌曲时：
skip 跳过，并保留源歌曲；include 在移动时仍移除源歌曲；reject 遇到重复立即停止。
先写入并核验目标，再删除源歌曲。两份歌单同时加锁并保存配对记录。
没有 --select / --song-ids 时选择源歌单全部歌曲；预览会显示完整方案。

## 历史与失败恢复

    ncm-playlist history list --playlist-id 123456789
    ncm-playlist history show --playlist-id 123456789 --record-id RECORD
    ncm-playlist resume --playlist-id 123456789 --record-id RECORD --dry-run
    ncm-playlist resume --playlist-id 123456789 --record-id RECORD --apply
    ncm-playlist restore --playlist-id 123456789 --record-id RECORD --apply
    ncm-playlist abandon --playlist-id 123456789 --record-id RECORD --apply

有未完成记录时，阻止受影响歌单的新任务，报告 recordId，不默认自动续跑。
resume 继续目标状态；restore 恢复操作前；abandon 保留远端现状并结束记录。
跨歌单恢复自动协调两份歌单，先恢复源歌曲，再移除目标新增歌曲。
外部改动不接受通用 --force；先导出新的恢复预览，再明确应用：

    ncm-playlist restore --playlist-id 123456789 --record-id RECORD --output recovery.json
    ncm-playlist apply --file recovery.json --apply

执行时检查恢复预览基线和历史记录都未变化。
写请求失败不代表没有写入；程序会独立读回，保留观察到的进度。
SIGINT/SIGTERM 尽力取消并核验在途请求；硬终止留下的记录由下次任务识别。
历史保留最近 50 条终态记录，未完成及关联任务不按数量清理。

## Dagu、代理与退出码

examples/dagu/ 提供预览和显式写入任务示例；默认没有周期调度。
修改节点路径、仓库路径、账号和歌单 ID 后，先运行预览再配置 schedule。
请使用绝对 Node 路径，避免依赖交互 shell。不要给变更任务配置整任务自动重试。

后台遵循 HTTP_PROXY/HTTPS_PROXY/NO_PROXY；--proxy http://127.0.0.1:9910 显式指定 HTTP(S) 代理。
不使用 ALL_PROXY 的 SOCKS 设置。显式代理同时用于登录浏览器；未显式指定时浏览器可能使用 macOS 系统代理。

stdout 输出人读结果，--json 输出单行 JSON；stderr 输出进度和诊断，不输出凭据。
日志可能包含歌单名称、歌曲 ID、标题和操作位置，应保存在自己的访问范围内。

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功、预览或无需变化 |
| 2 | 参数/文件格式错误 |
| 3 | 需要登录或重新登录、账号不匹配 |
| 4 | 存在未完成任务，需要明确处理 |
| 5 | 并发锁或远端基线冲突 |
| 8 | 网络、接口、存储、钥匙串或运行环境错误 |
| 130 | 被取消 |

CLI 文件锁只约束本工具进程，与浏览器 Web Locks 和其他设备不互通。
跨设备编辑仍依赖基线检查与读回核验，不承诺跨设备事务。
