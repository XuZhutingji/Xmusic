# 交接记录

最新在最上面。格式见 TEAM.md「交接」一节。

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
