# desktop/ 搜索与扫码代码审计问题清单

审计人：CodeBuddy（WorkBuddy），日期：2026-12-16，分支：`workbuddy/3.14-acceptance`。
范围：`desktop/electron/api/sources/{qq,netease,validate}.ts`、`electron/api/http.ts`、`electron/services/{musicSource,qrLogin}.ts`、`electron/main.ts`（搜索/扫码 IPC）、`src/renderer/stores/{search,settings}.ts`、`src/renderer/components/{SearchPanel,SettingsPanel}.vue`、`src/shared/ipc.ts`。
性质：**只读静态审计**，未改任何业务代码、未做真机验证。下列「待验证」项不得写成「已修好」（`TEAM.md:37`）。

## 结论摘要

搜索与扫码的状态机/竞态守卫总体完整（generation 守卫、主进程单飞轮询、诊断串脱敏均到位），但发现 **5 项搜索侧问题**（2 项影响验收判定、1 项资源占用、1 项待真机、1 项文档漂移）与 **4 项扫码侧问题**（1 项会话清理、3 项 UX/健壮性），另记录 1 项合规通过项。按影响排序如下，建议分派 Codex 修复后再进入 PC 验收。

---

## 一、搜索侧

### P1【中·影响 A5 验收】搜索结果不携带 VIP / 下架权益标记
- 证据：`UnionSong` 有 `isPaid` / `unavailable`（`electron/services/musicSource.ts:31-33`），但 `hitsFromOriginals()` 构造 `SearchHit` 时未透传（`:690-725`，只写 id/src/title/artist/album/durationSec/coverUrl）；`SearchSong`（`src/shared/ipc.ts:332-343`）无 `isPaid` / `unavailable` 字段；`SearchPanel.vue:137,147` 只显示封面、歌名、平台徽标、时长。
- `collectOriginals()` 也不因 `isPaid`/`unavailable` 排除候选（`:618-656`），`verifyWithinBudget()` 只在验证阶段过滤 unavailable（`:739`），最终 `hitsFromOriginals()` 仍把它们放回列表。
- 影响：VIP / 已下架曲与免费原唱在结果列表里**外观完全相同**，用户只能点播后才知道不可播；旧验收清单 A5 的「结果行带 `· VIP`」在桌面端无法实现。与铁律「不假播、明确原因」不冲突，但缺前置提示。
- 建议方向：`UnionSong → SearchHit → SearchSong → IPC 契约 → SearchPanel` 全链路透传权益字段，结果行加 `VIP` / `下架` 徽标；不得因此把 VIP 曲从搜索中静默删除（会员用户仍应能搜到并播放）。**本轮不改代码，请 Codex 处理。**

### P2【中·资源占用/性能】超时后底层请求不取消，单次搜索留下大量后台连接
- 证据：`withDeadline()`（`musicSource.ts:131-148`）只用 `Promise.race` 返回 fallback，注释明说「底层请求继续跑，结果丢弃」；`searchAll()` 用 6s 截止包装两平台搜索（`:352-363`），但 `searchNetease()`（`electron/api/sources/netease.ts:80-139`）用 `axios.get(timeout:12000)` 且**不接收 AbortSignal**，cloud 失败还要串行 legacy 再 12s；`verifyWithinBudget()` 1.5s 预算后（`:740-756`，8 并发 `:81`）最多 8 条 `playUrlOf()` 链继续在后台跑，每条 QQ 含 cookie+匿名两轮、每轮 vkey + M800/M500/C400 回退 + `probeAudioUrl`（`qq.ts:504-528,456-497`），网易含 standard/exhigh + outer（`netease.ts:148-199`），探针本身 12s（`validate.ts:82`）+ HEAD 8s（`:96`）+ 首块 4s 定时器（`:127`，且该定时器未在 `done()` 时清除）。
- 影响：与任务书二「Windows 减少资源占用」相悖；慢平台/失败曲的后台请求可能持续数十秒，叠加多次搜索易触发平台风控（网易云 -460 等），反过来加重「QQ 0 首 / 搜索慢」。
- 建议方向：把 `AbortSignal` 从 `searchAll`/`verifyWithinBudget` 一直透传到 `searchNetease`、`searchQq`、各 `playUrlOf` 与 `probeAudioUrl`，截止/预算到期时真正 abort；探针超时按场景压短；清理 `validate.ts:127` 定时器。**待真机性能数据验证**，先记为风险。

### P3【低·待真机验证】QQ guid 不稳定可能导致本人会员被判非会员 / VIP 曲拿不到 purl
- 证据：QQ vkey 的 `GUID` 是进程启动时 `Math.random()` 生成且不持久化（`electron/api/sources/qq.ts:93-95`）；VIP 探针每次请求又生成一个全新随机 guid（`electron/services/qrLogin.ts:818`），而 Cookie 里的 `qm_keyst`/`qqmusic_key` 可能是按某一 guid 签发的。
- 影响：若 QQ 侧把票据与 guid 绑定，带本人会员 Cookie 的 vkey 请求可能返回空 purl → VIP 曲不可播（`qq.ts:527`）、探针判非会员（`qrLogin.ts:841-849`）。这正是验收项 C2/D2 的风险点，**当前无真机证据，不能断言是 bug**。
- 建议方向：真机用本人会员按 C2/D2 复测；若复现，改为本机持久化稳定 guid 并在扫码/粘贴 Cookie 时保持一致。

### P4【低·文档漂移】`desktop/HANDOFF.md` 仍写「酷我」音源，与铁律和现状不符
- 证据：`desktop/HANDOFF.md:26,51,70,134` 写有「酷我」「聚合酷我 + 网易云」「去酷我/网易云找同版原曲」；实际代码只有 QQ + 网易云（`musicSource.ts:1-2,343-363`），兜底时长差是 ≤5s / ≤10s（`:303-312`），并非该文档写的 ≤12s。
- 影响：接手方可能误以为仍可用第三音源，违反任务书/铁律「音源只 QQ + 网易云」（`TEAM.md:34`）。
- 建议方向：由该文档 owner 更正；本审计不改他人交付文档。

### P5【中·测试覆盖】搜索与扫码核心纯函数缺单测
- 证据：`scripts/test-stage3.mjs:100-103` 只做一次 live `searchQq` 免费曲检查；`test-audio-source.mjs` 是 live 探针；`qrLogin.ts` 导出的 `formatQrDiagnostic`、`mapQqQrCode`/`mapNeteaseQrCode`、`qqVipValueFromInfo`、`qqVkeyHasPurl` 与 `musicSource.ts` 导出的 `collectOriginals`、`recallVariants`、`shouldNarrowToExactTitle`、`artistMatches` 等均无对应断言。
- 影响：3.14 搜索优化/扫码加固改动后，权益脱敏、过期码映射、原唱闸门、时长兜底等 regressions 只能靠真机人工发现。
- 建议方向：补一组不联网的 node 断言脚本（走 `dist-electron`，与现有 stage 脚本同口径），重点覆盖脱敏串不含票据值、过期码映射、过期会员 `vip_end_time>0` 不判会员、变体召回与原唱闸门。

---

## 二、扫码 / 歌单同步侧

### Q1【中·影响 B2 验收】expired/error 态关面板或切平台时不通知主进程取消会话
- 证据：渲染层 `stopQr()`（`src/renderer/stores/settings.ts:138-145`）仅在 phase 为 `waiting` / `scanned` / `loading` 时调用 `window.api.cancelQrLogin(platform)`；phase 为 `expired` / `error` 时只清前端卡片。主进程会话 `qrSessions` 只在 start 覆盖、poll 成功/过期/错误、cancel、logout 时清理（`electron/main.ts:392,424-425,448,460-463,467-474`），否则要等 10 分钟本地防泄漏（`:413`）；QQ 长轮询单次可达 40s（`qrLogin.ts:102`）。
- 影响：在 expired/error 状态关面板或切平台后，主进程仍持有旧会话/在飞轮询，占用连接；极端时序下旧授权结果可能在用户已离开后落盘。generation/`qrStartSeq` 守卫能挡住**界面串写**，但挡不住连接残留。
- 建议方向：无论 phase 都发 `cancelQrLogin`；或主进程在 `AUTH_QR_START` 时无条件清旧会话。真机按 B2 最后一步复现后打回。

### Q2【低·健壮性】主进程 success 但无 cookie 时会返回「假成功」
- 证据：`AUTH_QR_POLL` 成功分支条件是 `outcome.state === 'success' && outcome.cookie`（`main.ts:424`）；若 poller 返回 success 但 cookie 为空，不删会话、不报错，直接走到 `:449` 返回 `{ state: 'success', message }`。渲染层 `pollOnce()` 收到 success 即置 `hasCookie=true`、打开同步面板（`settings.ts:189-202`），但 Cookie 从未落盘。
- 当前两个 poller 都在无凭据时返回 error（`qrLogin.ts:431-433`、`:740`），故难触发；属防御缺口。
- 建议方向：主进程对 `success && !cookie` 返回 error 并保留会话供重试。

### Q3【低·UX】loading/expired/error 态仍展示上一张二维码图片
- 证据：`startQr()` 进入 loading 时保留旧 `qrImage`（`settings.ts:153`），过期/错误分支也保留（`:209,226`）；`SettingsPanel.vue:381-382` 仅用 CSS 把旧图压暗。
- 影响：自动刷新期间用户可能扫到**已作废的旧码**，主进程会话已换/已删，得到「二维码已刷新/已过期」而非登录成功，感知为「扫了没反应」。
- 建议方向：loading 态清空 `qrImage`，只显示加载指示；真机按 B2 复现后确认。

### Q4【中·影响 B5 验收】同步导入勾选 >50 个歌单会被静默截断
- 证据：主进程 `AUTH_SYNC_IMPORT` 对 ids 做 `[...new Set(ids)].slice(0, 50)`（`main.ts:499`），但 UI 勾选无上限、成功提示只显示「已导入 N 个歌单」（`settings.ts:317-322`）。
- 影响：用户勾 60 个歌单，只导前 50，其余无任何提示，且 `info` 文案会让用户以为全导了。
- 建议方向：UI 限制勾选 50 并在接近上限时提示；或主进程返回被截断数量并在成功文案里说明。不属于铁律问题，但影响数据完整性感知。

---

## 三、合规通过项（记录，非问题）

- **诊断串脱敏合格**：`formatQrDiagnostic()` 只保留阶段/状态码/耗时/布尔/Cookie 名，value 经 `[^\w.,:/-] → _` 并截断 160 字符（`qrLogin.ts:67-79`）；`jarNames()` 只报罐内字段名；`qrLog()` 输出的是脱敏后的 fields（`:169-173`）。截图/录屏可按 `SettingsPanel.vue:111-112` 安全留存。
- **竞态守卫合格**：渲染层 generation 守卫（`settings.ts:152,157,185,188`）+ 主进程 `qrStartSeq` / `qrPollInFlight` / 会话身份比对（`main.ts:384-392,405-408,421-423,451-456`）覆盖了改词重搜、连点刷新、切平台、关面板、取消等竞态；轮询为单飞（`:134`），不会叠请求。
- **音源合规**：搜索与兜底仅调用 QQ / 网易云官方接口（`qq.ts`、`netease.ts`），VIP 只走本人 Cookie（`main.ts:426`、`qq.ts:509-526`、`netease.ts:186-197`），未发现灰色插件或绕过付费墙代码。

---

## 四、给验收方的提示

- P1、P3、Q1、Q4 会直接影响 A5 / C2 / B2 / B5 的判定，建议先由 Codex 修复或 Muse 确认「暂不修、按现状验收」后再判过。
- P2 为性能风险，需真机性能数据支撑；本审计**未**在真机或模拟器验证任何结论，所有项状态均为「代码层已改，待验证」。
- 本轮仅新增 `.agents/ACCEPTANCE-PC.md` 与本文件，并更新自身状态/交接；未改任何 `desktop/` 业务代码。
