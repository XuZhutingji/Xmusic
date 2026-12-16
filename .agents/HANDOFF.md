# 交接记录

最新在最上面。格式见 TEAM.md「交接」一节。

## 2026-12-16 CodeBuddy PC 验收清单可执行版 + desktop 搜索/扫码审计
- 改了什么：把上一轮（merrow 工作区，2026-12-14）PC 真机验收清单按最新 `desktop/` 与 3.14 任务书重锚定成可执行手册；搜索判定线完整歌名 6 秒 / 部分词 8 秒按 DECISIONS.md 标「待用户确认」。新增 desktop/ 搜索与扫码只读审计问题清单。
- 动了哪些文件：`.agents/ACCEPTANCE-PC.md`（新）、`.agents/AUDIT-DESKTOP-SEARCH-QR.md`（新）、`.agents/status/workbuddy.md`、`.agents/HANDOFF.md`。未改任何业务代码。
- 怎么测的 / 结果：重读 TEAM.md / TASKBOOK-3.14.md / REFERENCES-3.14.md / TASKS.md；逐文件静态审计 `desktop/electron/api/sources/{qq,netease,validate}.ts`、`api/http.ts`、`services/{musicSource,qrLogin}.ts`、`main.ts`、`renderer/stores/{search,settings}.ts`、`components/{SearchPanel,SettingsPanel}.vue`、`shared/ipc.ts`；文档写完后回读核对。审计结论：搜索 5 项问题（P1 结果无 VIP/权益标记影响 A5；P2 超时不取消底层请求；P3 QQ guid 不稳定待真机；P4 文档仍写酷我；P5 核心纯函数缺单测），扫码 4 项（Q1 expired/error 态关面板未取消主进程会话；Q2 success 无 cookie 假成功；Q3 旧二维码残留；Q4 同步 >50 歌单静默截断）；合规通过项 3 项（诊断脱敏、竞态守卫、音源合规）。
- 没验证的：全部结论均为静态审计，未在真机/模拟器运行；按 TEAM.md:37 一律记「代码层已改，待验证」。PC 验收清单本身尚未执行。
- 风险与下一步：P1/P3/Q1/Q4 会影响 A5/C2/B2/B5 判定，建议 Codex 先修或 Muse 确认按现状验收；6s/8s 判定线待 Muse/用户定稿。分支 `workbuddy/3.14-acceptance` 待 Claude 验收后由 Muse 合并，不自行合 main。
## 2026-12-16 Codex PC 搜索慢/QQ 0 首修复
- 改了什么：聚合搜索不再在返回前做直链预校验扇出（相关性排序直接返回，完整直链校验留给起播 resolveAudio）；QQ 搜索保持 legacy-first 竞速，并为 legacy/desktop/smartbox 通道补齐结果/失败诊断日志；忽略本地 .cache。
- 动了哪些文件：desktop/electron/services/musicSource.ts、desktop/electron/api/sources/qq.ts、desktop/.gitignore、.agents/TASKS.md、.agents/status/codex.md。
- 怎么测的 / 结果：Windows 侧 typecheck electron+renderer 通过；build:electron 通过；test:stage3 6/6 通过（QQ 解析、代理拉音频字节、Range、VIP 分类、白名单/404）。真实搜索复测「虚拟」「晴天 周杰伦」：QQ legacy 251–527ms 返回 15/30 首，聚合 276/392ms 返回 3/4 首；每条 QQ 通道 result/elapsed 日志可见。test-audio-source.mjs 有既有失败（QQ 本人歌单解析 1!==2，改动前同样失败）。
- 没验证的：Electron 真机 UI 搜索、搜索入库、点歌起播/VIP Cookie 直链、原版过滤在用户网络/账号下的完整链路；QQ 通道不同地区/登录态组合。另外，build:renderer 完整打包受仓库缺失 bunny-icon.png 阻塞，stage2 受 better-sqlite3 native 绑定缺失阻塞（均为改动前环境/仓库问题，未在本次顺手修）。
- 风险与下一步：搜索结果里可能有暂不可播的原唱，起播时会明确报错或聚合匹配；Muse 真机验收后再合并，不要由 Codex 自并。

## 2026-12-13 Muse 建立协作规则
- 改了什么：新增 TEAM.md 与 .agents 共享区（任务看板、已定决定、交接记录、四份状态文件）。
- 动了哪些文件：TEAM.md、.agents/*
- 怎么测的 / 结果：提交后回读仓库确认文件存在。
- 没验证的：Orca 在用户电脑上的实际接入（Codex / DeepSeek Harness / CodeBuddy 登录与工作区）。
- 风险与下一步：用户在天选2装 Orca 并打开本仓库后，第一次派活验证全流程。
