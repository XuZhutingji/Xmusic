# 音源正确性修复说明（VIP / 非 VIP）

目标：导入的歌曲放的是同版完整原曲；拿不到就明确报错。绝不放
cover / DJ / 现场 / 伴奏 / 试听片段，绝不假装播放。
VIP 曲只走用户自己的 QQ / 网易云会员 Cookie，或其他官方源上
严格同版且合法可播的完整原曲，不绕付费墙、不破 DRM。

## 发现的根因

1. **酷我搜索字段丢版本标记**：原解析用 `NAME`，酷我会把
   「海阔天空 (伴奏|DJ Yuslee版)」的 `NAME` 剥成「海阔天空」，
   完整标记只在 `SONGNAME` 里。于是 DJ/伴奏版可能被误判为原版。
2. **直链不校验完整性**：酷我匿名 VIP 曲 `anti.s` 只回试听片段，
   网易云无版权曲回 0 字节 HTML，原代码拿到 URL 就当能播。
3. **网易云 Range 校验无效**：只看 `Content-Length`（Range 时只是
   分片长度），不解析 `Content-Range` 总字节数，试听片段能蒙混过关。
4. **兜底匹配太宽**：标题归一化剥掉括号后 Live 目标能配上录音室版；
   歌手任一片段相等即可，「翻唱歌手 feat. 原唱」能通过；时长差 12s 放行。
5. **聚合搜索不验可播性**：搜到的歌入库后可能放不了、只有试听，
   或是标题蹭原唱名字的翻唱；跨源重复也不去重。
6. **代理白名单过宽且不验内容**：按域名放行任意路径，上游回 HTML
   错误页也以 200 喂给 `<audio>`，界面看起来在放、实际没声。

## 改动

- `electron/api/sources/validate.ts`（新）：Range 首分片校验。
  解析 `Content-Range` 总字节数 / `Content-Length`，按期望时长与
  最低码率（约 48kbps）判定完整音轨；HTML/JSON、试听片段、未知
  总长度（已知时长时）一律拒绝。只读首块即断开，不下载整首。
- `electron/api/sources/kuwo.ts`：改用 `SONGNAME`（+`SUBTITLE`），
  解析 `PAY`/`feeType` 付费标记与 `listen_fragment`/`svip_preview`
  试听标记；`kuwoPlayUrl(rid, expectedDurationSec)` 校验后才返回。
- `electron/api/sources/netease.ts`：解析 `fee`/`status`；
  `neteasePlayUrl(id, cookie, expectedDurationSec)` 走统一校验，
  返回跟随重定向的最终 CDN 地址，代理播放不再依赖 Cookie。
- `electron/api/sources/qq.ts`（新）：QQ 官方搜索 + vkey 直链。
  先默认请求，purl 为空或校验不过再按 M800/M500/C400 音质文件名
  逐档回退，每档校验完整性；会员 Cookie 按真实 uin/loginflag 走。
- `electron/services/musicSource.ts`：
  - 版本标记分类（live/remix/cover/instrumental/acoustic/sped/
    demo/bgm/medley），目标与候选标记集合必须完全一致；
    「Live Forever」这类歌名本身含 Live 的录音室曲不误伤。
  - 主唱口径：候选第一歌手须在目标集合内且目标第一歌手须在候选
    集合内；跨语种歌手名只在时长差 ≤3s 且专辑同名时放行。
  - 时长差 ≤5s（专辑对上放宽到 ≤8s）；目标时长未知且无专辑佐证
    时不做兜底匹配。
  - 聚合搜索接入酷我 + 网易云 + QQ 三源；过滤非原版/试听/下架，
    关键词含歌名时结果限定在该歌名内、含歌手名时主唱必须对上，
    逐条校验直链完整性后跨源去重，只返回入库真能完整播放的原版。
  - 兜底排除曲目自身 id，避免酷我曲目原地打转。
- `electron/audioService.ts`：QQ/网易云/酷我三路都带期望时长校验；
  本地 NCM 服务拒绝 `trialInfo`/`freeTrialInfo` 试听并带用户 Cookie；
  兜底缓存复用前重新校验；错误信息区分「未配 Cookie」与
  「已配但可能过期/无权益」，并说明已跳过哪些版本。
- `electron/audioProxy.ts`：精确 URL 白名单（2 小时过期，带专属
  Referer）；上游回 HTML/JSON/text 时返回 502，不喂错误页假播。
- `electron/main.ts`：聚合搜索传入用户已保存的 QQ/网易云会员 Cookie，
  使 VIP 曲在搜索阶段就能按合法权益校验可播性。
- `scripts/test-audio-source.mjs`（新）：匹配与直链校验回归测试，
  `--live` 额外跑少量真实接口（只做 Range 校验）。

未改：`src/shared/ipc.ts` 契约、渲染层、数据库结构。

## 验证

- `npm run typecheck:electron`：0 错误。
- `npm run build:electron && node scripts/test-audio-source.mjs`：
  17 项通过（同版判定、主唱口径、时长闸门、完整/试听/HTML 直链）。
- `--live` 实测（本机出口地区）：酷我搜索确认 `SONGNAME` 带
  「(伴奏)」「(片段)」标记且试听直链被拦截；聚合搜索
  「海阔天空 Beyond」「晴天 周杰伦」等不再返回翻唱/伴奏/同歌手
  其他歌曲凑数，无合法完整原版时诚实返回空。

## 已知限制

- 本机出口地区网易云 outer url 返回 404 HTML、QQ 搜索返回空，
  因此 live 聚合结果偏少；在用户国内网络下网易云/QQ 源应更完整。
  无论地区如何，校验逻辑保证不放错版，代价是可能返回空并提示
  配会员 Cookie。
- 无会员且各平台均收费/无版权的曲目，无法合法保证「全部能听」；
  此时明确报错并提示粘贴会员 Cookie 或换源，不绕付费墙。
- 搜索逐条校验直链会增加搜索延迟（并发 4 路、上限约 24 条候选），
  换来的是入库即可完整播放。

## 0.3.0（2026-12-10）QQ + 网易云双源、导入曲聚合播放、封面与歌词

用户反馈：QQ 导入歌单全部听不了（无 Cookie）、搜索「come back to me」
只给翻唱不给宇多田光原唱、搜索结果无封面。据此改版：

### 系统性根因（实测确认）

- QQ 匿名 vkey 在本机地区对所有歌返回 `req_0.code=1000`、purl 为空、
  无 sip（地区/登录限制）；用户未配 Cookie 时，QQ 免费歌也可能因
  平台登录要求拿不到 purl，不能只靠原平台。
- 0.2.0 的 QQ 音质档回退用 songmid 拼文件名是错的：filename 里是
  media_mid（与 songmid 不同，如晴天 media_mid=003Qui1q2u1Zho），
  回退档必然无效。
- QQ desktop 搜索在部分地区/未登录时恒返回空，兜底候选只剩网易云；
  网易云旧搜索接口不带封面、原唱常被标 unavailable（地区无版权）
  后被过滤，可播的翻唱反而通过。
- 聚合搜索关键词拆词子串匹配：英文歌名里的 to/me 被误判为歌手名，
  把原唱候选全部过滤（come back to me 实测复现）。
- 网易云直链只走 outer url，未优先用带 Cookie 的官方 song/url 接口；
  过期 Cookie 会连累免费歌（两平台均已加匿名重试）。

### 改动

- 彻底移除酷我（删除 `electron/api/sources/kuwo.ts` 及全部引用）；
  聚合只用 QQ + 网易云。库里旧 `kuwo:` 曲目按元数据走双源聚合匹配。
- 导入曲原平台拿不到直链（VIP/区域受限）时自动聚合匹配同版原唱
  播放；多轮关键词（歌名+歌手、歌名+专辑、裸歌名）、候选上限 30、
  逐个验链；歌名+歌手+专辑全对上时时长闸门放宽到 10s，
  仍绝不放翻唱/DJ/Live/试听顶替。
- QQ 搜索带 Cookie、封面由 albummid 拼图；desktop 搜索为空时
  smartbox 建议接口 + 歌曲详情兜底补齐元数据。
- QQ vkey：Cookie 失败匿名重试；音质档用响应 filename 的 media_mid。
- 网易云搜索换 cloudsearch（al.picUrl 封面 + privilege 权益），
  旧接口兜底；直链优先 enhance song/url（带 Cookie、拒试听），
  outer url 备选，Cookie 失败匿名重试。
- 搜索只保留原唱：同名候选按跨平台一致性/出现次数/原始排名/官方
  专辑判定原唱歌手，翻唱过滤；原唱暂时需会员也返回原唱（播放时
  聚合匹配或提示 Cookie）。关键词为完整歌名时只留同名曲；
  氛围版/倍速/Radio Edit 计入非原版标记。搜索入库带封面，
  歌单封面取第一首有封面的曲目。
- 新增歌词服务 `electron/services/lyrics.ts`：QQ/网易云官方歌词
  接口、LRC 解析、翻译行对齐、原平台无歌词时用聚合匹配曲目歌词；
  注册 `PLAYER_LYRICS` handler，preload 补 `getLyrics`。
  无歌词返回 ok 空数组。
- 错误文案改短说人话，不带 songmid 等技术细节；双平台均需会员时
  明说「在 QQ 与网易云都需会员，粘贴会员 Cookie 后可听」。
- 直链校验：Range 不回总长度时 HEAD 兜底确认，避免误杀正常 CDN。

### 验证

- `npm run typecheck:electron` 0 错误；`node scripts/test-audio-source.mjs`
  25 项通过（新增原唱过滤、氛围/倍速标记、封面映射、歌词解析/翻译对齐）。
- live 实测（本机地区）：搜索「come back to me」只返回宇多田ヒカル
  原唱（带封面）；「晴天 周杰伦」返回 QQ 原唱带封面；
  findMatchedSong 对海阔天空/成都/平凡之路/光年之外/晴天均匹配到
  QQ 原唱候选；QQ 歌词接口解析 63 行。
- 本机地区 QQ vkey 恒 code=1000、网易云原唱多为地区无版权，
  直链端到端无法在本机验证；用户国内网络下 QQ 免费歌匿名 purl、
  网易云免费同版直链应可播，双平台均 VIP 时需本人会员 Cookie。

## 0.6.0 扫码登录（2026-12-10）

- 新增 `electron/services/qrLogin.ts`：QQ / 网易云扫码登录本人账号，
  Cookie 自动落盘现有 settings，供搜索/直链/歌单导入使用；
  粘贴 Cookie 保留备选。新增依赖 `qrcode`（生成网易云二维码图）。
- 网易云用新版桌面接口 `interface.music.163.com/api/login/qrcode/*`
  （type=3，无需 weapi 加密；旧 weapi/type=1 已被风控 -462/8821，
  轮询遇风控码给人话提示）。状态 800 过期/801 等待/802 已扫/803 成功。
- QQ 用互联 ptlogin2 链：ptqrshow（appid=716027609）→ ptqrlogin 轮询
  （65 过期/66 等待/67 已扫/0 成功）→ check_sig 换 p_skey →
  graph.qq.com authorize 换 code → QQConnectLogin.LoginServer/QQLogin
  换 musickey，组装 `uin=o..; qm_keyst=..; qqmusic_key=..`；
  换票失败退回 check_sig Cookie jar。取码重试 3 次，ptlogin2 走 fetch 通道。
- 登录成功立即拉账号信息验证并缓存（settings 的 qq_account/netease_account），
  退出登录清 Cookie 与账号信息；Cookie 不进日志、不回传渲染层。
- musicdl 多平台聚合思路此前已实现（QQ+网易云）；用户只要双平台，
  本次不扩源，musicdl 本体（PolyForm Noncommercial）不打包不抄代码。
- 验证：typecheck 双过；单测 34 项（新增扫码状态机/ptuiCB/jar 合并）；
  云端实测双平台出码成功、轮询停在等待态（网易云 801 / QQ 66）。
  扫码成功全链路（尤其 QQ 换 musickey 与会员标识）需用户真机验证。
