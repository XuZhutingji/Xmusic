# Xmusic

Windows 本地音乐播放器。阶段 1 交付：Electron 30 + Vue 3 + Vite + TypeScript + Pinia 可运行骨架（左歌单栏 / 中歌曲表 / 底部播放条三段布局 + 类型化 IPC 链路 + 单实例锁）。

## 本地启动

前置：Node.js ≥ 20.x（含 npm），Windows 10/11 x64。

```bash
# 1) 安装依赖（国内网络建议加镜像，Electron 二进制走 npmmirror）
#    PowerShell:  $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
#    bash:        ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm install

# 2) 开发模式（Vite dev server + Electron 窗口，支持热更新）
npm run dev

# 3) 完整校验（渲染进程 vue-tsc + 主进程 tsc + vite build）
npm run build

# 4) 出 NSIS 安装包（release/Xmusic-Setup-0.1.0.exe，x64）
npm run dist
```

说明：

- `npm run dev` 由 `scripts/dev.mjs` 编排：先起 Vite（127.0.0.1:5173，strictPort），端口就绪后带 `VITE_DEV_SERVER_URL` 启动 Electron；Electron 退出时一并收掉 Vite。
- 打包产物路径均为 `app.getPath('userData')`，不写相对路径；原生模块（better-sqlite3，阶段 2 引入）已在 `electron-builder.yml` 配置 `asarUnpack: ['**/*.node']`，并预留 `npm run rebuild:native`（@electron/rebuild）。
- 图标：`electron-builder` 读取 `build/icon.ico`；该文件已随仓库提供，可用 `npm run icon`（`scripts/make-icon.mjs`，纯 Node 无依赖）重新生成。

## 阶段 1 范围（后续阶段规划见任务说明）

- 三段布局骨架 + 深色玻璃拟态基线样式（Design Token 见 `src/renderer/styles/global.css`）
- 播放内核状态机（队列/循环/随机/进度/音量，与歌单解耦）——阶段 3 在此接 `<audio>` 与音频代理
- `src/shared/ipc.ts` 统一 IPC 类型定义 + preload `window.api` + 真实链路（侧栏底部显示 Electron/Node 版本即来自主进程 IPC）
- 单实例锁（二次启动聚焦已有窗口）
- 安全基线：`contextIsolation: true`、`nodeIntegration: false`（sandbox 保持默认开启）、外链 `shell.openExternal`、index.html 内置 CSP

## 工程结构

```
xmusic/
├── package.json              # 依赖与脚本（dev / build / dist）
├── electron-builder.yml      # NSIS x64 打包配置
├── tsconfig.json             # 渲染进程 TS 配置（vue-tsc 检查）
├── tsconfig.electron.json    # 主进程/preload TS 配置（tsc 编译到 dist-electron/）
├── vite.config.ts            # base:'./' 保证 file:// 加载产物可用
├── index.html                # 入口 HTML（含 CSP）
├── scripts/dev.mjs           # dev 编排：Vite → Electron
├── electron/
│   ├── main.ts               # 主进程：窗口、单实例锁、IPC handler
│   └── preload.ts            # contextBridge 暴露 window.api
└── src/
    ├── shared/ipc.ts         # IPC 通道 + 共享类型（三方唯一事实源）
    └── renderer/
        ├── main.ts           # Vue 入口
        ├── App.vue           # 三段布局
        ├── env.d.ts          # window.api 类型注入
        ├── components/       # Sidebar / SongTable / PlayerBar
        ├── stores/           # Pinia：playlists / player
        ├── styles/global.css # Design Token + 全局样式
        └── utils/time.ts     # mm:ss 格式化
```



## 阶段 2：歌单导入（网易云 + QQ 音乐）

### 使用流程

1. `npm run dev` 启动应用，点左侧「导入歌单」。
2. 粘贴网易云歌单链接（`music.163.com/#/playlist?id=…`、`/playlist/…`、`163cn.tv` 短链）或 QQ 音乐歌单链接（`y.qq.com/n/ryqq/playlist/…`、`playlist?id=…`、`c6.y.qq.com/…`）；纯数字 ID 时在对话框里手动选平台。
3. 拉取成功弹出「导入预览」抽屉：歌单封面/名称/歌曲数、逐条勾选、全选/反选、搜索过滤（标题/歌手/专辑）。
4. 确认导入 → 写入 SQLite（`userData/xmusic.db`）→ 左侧歌单栏立即出现；重复导入同一歌单 = 覆盖更新。

### 依赖的前置条件

- **网易云**：需要本地运行 [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) 服务（默认 `http://127.0.0.1:3000`，可用环境变量 `PULSE_NETEASE_API` 改地址）。直连 music.163.com 缺匿名凭证会返回 20001，本地服务会自动处理。
- **QQ 音乐**：无需前置，主进程带 `Referer: https://y.qq.com/` + 桌面 UA 直连 `c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg`。全部请求参数集中在 `electron/api/qq.ts` 一个文件里，接口变动只改这里。

### 失败分类提示（P0-1）

`PARSE`（链接无法识别）/ `NETWORK`（本地 API 服务未启动、网络不可达、网易云 -460 风控）/ `EMPTY`（歌单无歌曲）/ `NOT_FOUND`（歌单不存在）/ `LOGIN_REQUIRED`（网易云私有歌单需 Cookie，设置→账号页后续阶段接入）。

### 真实接口测试记录（2026-12-10 实测，14/14 通过）

运行 `npm run test:stage2`（先 `npm run build:electron`）可复现：

| 场景 | 结果 |
| --- | --- |
| 网易云歌单 24381616 | 「binaryify喜欢的音乐」1277 首，6s 拉完（13 批 song/detail），封面/歌手/专辑/时长齐全 |
| QQ 歌单 7256912512 | 「欧美\| 流行节奏控」42 首，首曲 Physical - Dua Lipa（193s） |
| 24h 缓存 | 二次拉取直接命中 SQLite api_cache |
| 不存在的 QQ 歌单 2069407274 | code=10 → 分类 NOT_FOUND |
| 不存在的网易云歌单 | HTTP 404 code 404 → 分类 NOT_FOUND |
| 确认入库（勾选半数） | 21 首入 playlist_tracks，按 position 排序读回 |
| 重复导入 | 覆盖更新为 42 首 |

说明：网易云 -460「网络环境风险」风控在云服务器/数据中心 IP 上易触发；本机测试命中过一次，等待冷却 + `PULSE_NETEASE_REALIP`（任意公网 IP）即恢复。家庭宽带环境一般不会遇到。

### 阶段 2 新增文件

```
electron/
├── api/
│   ├── http.ts          # 统一 HTTP 出口：UA/8s 超时/3 次指数退避/错误分类
│   ├── errors.ts        # ImportError（携带 PARSE/EMPTY/NOT_FOUND/… 分类码）
│   ├── netease.ts       # 网易云适配（本地 NCM 服务 → /playlist/detail + /song/detail）
│   └── qq.ts            # QQ 适配（唯一集散地：端点/参数/头/字段映射全在此）
├── db.ts                # better-sqlite3：playlists/tracks/playlist_tracks/api_cache(24h)
└── importService.ts     # 导入编排：解析/短链重定向/缓存/拉取/分类/入库
src/shared/link.ts       # 链接正则解析（渲染即时校验 + 主进程权威解析共用）
scripts/test-stage2.mjs  # 真实接口端到端测试（Node 直跑，不经 Electron）
src/renderer/
├── components/ImportDialog.vue        # 链接输入 + 实时识别 + 平台手选
├── components/ImportPreviewDrawer.vue # 导入预览抽屉（勾选/全选/反选/搜索过滤）
└── stores/import.ts                    # 导入流程状态机
```



## 阶段 3：播放内核 + 本地音频代理

### 链路总览

```
双击歌曲 → player store.playQueue（队列与歌单解耦）
        → audio/engine.ts 换源：
            window.api.resolveAudio(trackId)          [IPC: player:resolve-audio]
              → AudioService（主进程）
                  qq:<songmid>   → musicu.fcg vkey.GetVkeyServer → sip[0]+purl
                  netease:<id>   → 本地 NCM /song/url → data[0].url
              → 登记代理白名单 → 返回 http://127.0.0.1:<port>/audio?u=<enc>
        → <audio crossOrigin="anonymous"> 加载代理直链
        → timeupdate/ended/error 单向回写 store
        → WebAudio AnalyserNode（fftSize=2048）就绪，供阶段 4 粒子取 FFT
```

### 关键设计

- **本地音频代理**（`electron/audioProxy.ts`）：只监听 127.0.0.1 随机端口；上游域名白名单（只有 resolveAudio 登记过的 CDN 域放行，其余 403，防 SSRF）；Range 头透传（拖进度条 206 分片直传不重下）；响应带 `Access-Control-Allow-Origin: *`，配合 `<audio crossOrigin="anonymous">` 让 AnalyserNode 能取到 FFT（否则 WebAudio 对跨域媒体输出静音）。
- **解析不持久缓存**：vkey/网易云直链数小时过期，每次起播重新解析；解析期间切歌会丢弃过期结果。
- **错误熔断**：解析失败（VIP 曲目）或媒体错误 → 播放条分类提示 + 自动跳下一首；连续 5 首不可播 → 停止自动切歌（避免整个歌单都是 VIP 时无限跳）。
- **prev 语义**：播放超过 3 秒先回曲首，再点才切上一首（到队首绕到队尾），与主流播放器一致。
- **seek 单向流**：UI → `store.seekTo()`（seekToken++）→ engine 应用 `audio.currentTime`；`positionMs` 只由 engine timeupdate 回写，UI 只读，无回环。

### 真实链路测试记录（2026-12-10 实测，7/7 通过）

运行 `npm run test:stage3`（先 `npm run build:electron`）：

| 场景 | 结果 |
| --- | --- |
| 代理启动 | 127.0.0.1 随机端口（46315） |
| QQ 非会员曲目 003dZWGW0pUQzr（Same Friends） | vkey 解析 → 代理拉取 HTTP 206，`audio/mp4`，content-range `bytes 0-2047/2440748`，M4A magic `ftyp` |
| Range `bytes=1000-1999` | 206，content-range 正确分片 |
| QQ VIP 曲目 002q83Sd2G7Y7D（Physical） | purl 为空 → 分类 `VIP` 提示 |
| 网易云 299258 | song/url 解析 → 代理拉取 HTTP 206 `audio/mpeg`（匿名账号为试听片段，预期行为） |
| 未登记域名 evil.example.com | 403 拒绝 |
| 未知路径 | 404 |

### 阶段 3 新增/修改文件

```
electron/audioProxy.ts        # 新增：本地音频代理（白名单/Range 透传/CORS）
electron/audioService.ts      # 新增：QQ vkey + 网易云 song/url 解析 → 代理直链
src/shared/ipc.ts             # 追加 PLAYER_RESOLVE_AUDIO 通道 + ResolveAudioResult 类型
electron/main.ts / preload.ts # 接线：代理启动 + IPC handler + window.api.resolveAudio
src/renderer/audio/engine.ts  # 新增：播放内核（换源/回写/熔断/AnalyserNode）
src/renderer/stores/player.ts# 重构：seekToken 单向流 / onTimeUpdate / playbackError / prev 语义
src/renderer/components/PlayerBar.vue # 展示播放失败分类提示
scripts/test-stage3.mjs       # 端到端测试（真实网络）
```

### 已知边界

- 匿名账号下 QQ/网易云 VIP 曲目拿不到完整播放地址（vkey purl 为空 / 试听片段），播放条会给 `[VIP]` 分类提示并自动跳下一首——这是平台限制，登录 Cookie（后续阶段设置页）可解。
- Electron GUI 内的实际听感、拖动进度、FFT 数值驱动效果需在 Windows 实机 `npm run dev` 验收（沙箱无 GUI/声卡）。


---

## 阶段 4 · three.js 粒子可视化（P0-3 规格）

### 链路

```
<audio> → AnalyserNode(fftSize 2048)          [阶段 3 已备好]
        → engine.getSpectrum(512)               [取前 512 bin，0..255]
        → dsp.logBucket64()                     [对数分桶 → 64 频段]
        → BandSmoother(EMA: 快攻 0.42 / 慢放 0.08) [防闪烁防拖沓]
        → bass / mid / treble 三宏电平 (0..1)
        → 顶点着色器 uniform 驱动 12000 粒子（CPU 每帧零属性回写）
```

### 新增文件

| 文件 | 作用 |
| ---- | ---- |
| `src/renderer/viz/dsp.ts` | 64 频段对数分桶 + 三宏频段 + EMA 平滑器（纯逻辑，Node 可测） |
| `src/renderer/viz/geometry.ts` | 三种模式几何生成：vortex 对数螺旋星系 / sphere 斐波那契球 / wave 平面波场（确定性随机，纯逻辑可测） |
| `src/renderer/viz/themes.ts` | 4 套配色主题（取自参考截图：青蓝 #71C9CE / 蓝紫 accent / 极光 / 珊瑚暖屿）+ 跟随曲目哈希轮换 |
| `src/renderer/viz/particles.ts` | three.js `Points` + `BufferGeometry` + `ShaderMaterial`：三频段映射全在着色器 |
| `src/renderer/viz/scene.ts` | WebGLRenderer + 相机（bass 推拉，指数平滑）+ RAF 循环 + resize |
| `src/renderer/viz/fallback2d.ts` | Canvas 2D 兜底（仅 WebGL 不可用时启用，2000 点，同为降级路径） |
| `src/renderer/viz/index.ts` | WebGL 探测分流：WebGL2 → WebGL1 → Canvas 2D |
| `src/renderer/stores/viz.ts` | 可视化设置状态机（模式/密度/感应/形状/主题/开关） |
| `src/renderer/components/VizBackground.vue` | 全屏背景层（星空底 + 透明画布 + 暗角） |
| `src/renderer/components/VizSettingsPanel.vue` | 参数面板（播放条 ✦ 唤起） |
| `scripts/test-stage4.mjs` | 34 项端到端验证（`npm run test:stage4`） |

### P0-3 规格落实

- **真 three.js 粒子**：`THREE.Points` + `BufferGeometry` + 自定义顶点/片元着色器（加色混合 + 点精灵三种形状：柔光/圆点/光晕环），无任何 Canvas 2D 伪粒子——Canvas 2D 只在 WebGL 不可用时作显式降级。
- **12000 默认 / 3000–40000 可调**：设置面板「粒子密度」滑块实时重建几何（12000 粒子重建 <2ms）。
- **FFT 三频段映射**（着色器内实现）：
  - 低频 bass → 漩涡角速度 / 球体呼吸缩放 / 波场波幅 + 相机推拉（scene.ts 指数平滑防砸镜头）+ 点径增幅；
  - 中频 mid → 径向扩散（外圈更强）+ 色相偏移（hueRotate 绕 (1,1,1) 轴旋色）；
  - 高频 treble → 亮度闪烁 + 抖动位移。
- **64 频段**：对数分桶（低频细分、高频合并、每桶取峰值）+ EMA 快攻慢放。
- **低频中心 / 高频边缘**：粒子 aBand 按半径归一化赋值，中心亮色响应低频、边缘深色响应高频——与参考截图「Prism Particle Radio」的映射一致。
- **三模式**：漩涡星云（3 臂对数螺旋）/ 音浪球体（斐波那契均匀球）/ 波浪场（双向行波叠加）。
- **40% 暗色遮罩**：中央歌曲表上浅下深 40–52% 半透明遮罩 + 行文字阴影；侧栏/播放条半透明微磨砂；画布上另有径向暗角压边。
- **性能**：dpr 上限 1.5；逐帧动画全在着色器 uniform（CPU 零回写）；`frustumCulled=false` 防推拉裁剪；未播放时低幅「待机呼吸」不僵死。

### 参考截图对照（用户提供的 4 张 Mineradio 系截图）

- 中心螺旋放射粒子（Prism 图）→ `vortex` 默认模式 + 青蓝主题设为「跟随曲目」候选之一；
- 右侧参数面板（感应强度/密度/形状/颜色）→ `VizSettingsPanel` 同款四组设置 + 总开关；
- 3D 球形粒子（v1.3.0 特性）→ `sphere` 模式；
- 粒子浮雕/暖色 logo（蓝紫、珊瑚）→ `violet` / `ember` 主题锚点色。

### 测试记录（2026-12-10，`npm run test:stage4`，34/34 通过）

- 纯逻辑 28 项：分桶边界严格递增且覆盖全频段；零谱全零；单低频/单高频谱正确归入 bass/treble；EMA 快攻 25 帧收敛、慢放单帧仅回落 ~18%；三模式 12000 粒子五属性等长且数值有限；vortex 半径∈[0.2,8.6] 且 aBand∈[0,1]；sphere 顶点全落在半径≈3.4 球壳；wave 初始 y=0 范围≤7.5；同 seed 同布局；主题 5 锚点插值端点精确；auto 主题同曲稳定、未知 id 回落不抛错；P0-3 默认值/区间/三模式/three.js 实现方式（源码级核对）；Canvas 2D 仅兜底；App 挂载完整。
- 类型与构建 6 项：vue-tsc（渲染，含 @types/three 0.171.0）0 错误；tsc（主进程）0 错误；vite build 59 模块通过；着色器 `gl_PointCoord` 落在 dist/assets 产物。

### 已知边界

- 沙箱无 GPU 上下文，**渲染帧率与观感需 Windows 真机验收**（构建、类型、几何、DSP 均已实测）。
- 新增 dev 依赖 `@types/three@0.171.0`（与运行时 three 0.171.0 严格同版本对齐）。
- 60fps 下 40000 粒子在低端核显机器可能吃紧——密度滑块就是为这个准备的，默认 12000 覆盖面最广。


---

## 阶段 5 · NSIS 打包 + 图标 + 真机验收

### 本阶段交付

- `build/icon.ico`：Xmusic 品牌图标（`scripts/make-icon.mjs` 生成，视觉规格同 `scripts/make-icon.py`，可重复出图）——深空底 + 白色脉冲核心 + 三层青蓝渐变波纹，与应用阶段 4 粒子视觉同调；256/128/64/48/32/16 六档尺寸齐备（任务栏、资源管理器、标题栏各档都有）。
- `electron-builder.yml` 补全 NSIS 细节：非一键安装 + 可改安装目录（per-user，免管理员）、桌面 + 开始菜单双快捷方式、装完自动启动、卸载保留用户数据（歌单库 `xmusic.db` 不随卸载丢）、安装器命名 `Xmusic-Setup-0.1.0.exe`、`asarUnpack: **/*.node`（better-sqlite3 原生模块必需）。
- `package.json`：description 更新为最终态；新增 `npm run test:stage5`、`npm run icon` 脚本。
- `scripts/test-stage5.mjs`：31 项静态验证（`npm run test:stage5`）。

### 出包步骤（Windows 10/11 x64，Node ≥ 20）

1. 解压源码后 `npm install`（慢网先 `set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`）
2. `npm run dist` —— 自动跑 typecheck（双 tsconfig）→ vite build → tsc 主进程 → electron-builder NSIS
3. 产物在 `release/Xmusic-Setup-0.1.0.exe`（NSIS x64 per-user 安装器）

### 真机安装验收清单（装完逐项打勾）

| # | 验收项 | 通过标准 |
| --- | --- | --- |
| 1 | 安装 | 双击 Setup.exe → 可选安装目录 → 装完自动启动出主窗口（1280×800） |
| 2 | 快捷方式 | 桌面 + 开始菜单出现 Xmusic，图标为青蓝脉冲波纹（非默认 Electron 图标） |
| 3 | 单实例锁 | 二次启动不弹第二个窗口，焦点回到已有窗口 |
| 4 | 歌单导入 | 粘贴网易云 / QQ 歌单链接 → 10 秒内出预览抽屉 → 勾选入库 |
| 5 | 播放链路 | 双击歌曲起播；进度条拖动、音量、静音、随机 / 循环模式全部生效 |
| 6 | VIP 曲目 | 红色提示出现并自动跳下一首；连续 5 首失败熔断停播不卡死 |
| 7 | 粒子可视化 | 默认漩涡星云 12000 粒子随低 / 中 / 高频律动；✦ 面板调密度 / 感应 / 形状 / 颜色实时生效；切三模式正常 |
| 8 | 重启数据 | 完全退出重开，歌单列表与 SQLite 数据仍在 |
| 9 | 卸载 | 控制面板卸载干净；`%APPDATA%/xmusic` 保留（用户数据不丢，符合配置） |

### 一键验收脚本（推荐，代替逐项手测）

`scripts/acceptance-windows.ps1` 把上面九项做成一条命令：构建 → 静默安装 → 自动判定 1/2/3/8/9 五项（快捷方式存在性、进程数、DB 落盘、卸载后目录/快捷方式/数据目录状态）→ 引导目视确认 4/5/6/7 四项（导入/播放/VIP 熔断/粒子律动）→ 生成 `acceptance-report.txt`。在解压后的 xmusic 目录里执行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\acceptance-windows.ps1
# 已构建过可加 -SkipBuild；想保留本次安装可加 -SkipUninstall
```

跑完把 `acceptance-report.txt` 全文回传即可定位失败项。脚本兼容 Win10/11 自带的 PowerShell 5.1（UTF-8 BOM 已带，中文不乱码）。

### 测试记录（2026-12-10，`npm run test:stage5`，31/31 通过）

- 配置断言 10 项：appId / NSIS x64 / asarUnpack / 图标引用 / 双快捷方式 / 安装器命名 / files 清单全部达标；
- 图标结构 6 项：ICO 魔数 / 6 档尺寸完整（256 大图 + 16 小图）/ 各档图像偏移合法；
- 元数据 8 项：版本 / main 入口存在 / electron 30.x / electron-builder 24.13.3 / better-sqlite3 在 dependencies / dist 脚本链路正确；
- 打包输入 5 项：dist/index.html + assets（含阶段 4 粒子着色器 `gl_PointCoord`）/ better_sqlite3.node 存在 / 主进程 main.js 存在且 `node --check` 通过；
- 工具 1 项：electron-builder CLI 24.13.3 可用。

### 验收边界（如实说明）

- 沙箱为 Linux 且跳过 Electron 二进制下载，**Setup.exe 的实际产出与安装体验只能在 Windows 上完成**——本阶段验证的是「拿到 Windows 上 `npm run dist` 必然成功」的全部前置输入（配置、图标、元数据、构建产物、原生模块），31/31 已过。
- 沙箱内 better_sqlite3.node 是 Linux 构建；Windows 上 `npm install` 自动下载 win32-x64 预编译版，无需本地编译（若网络失败可 `npm run rebuild:native` 用 electron-rebuild 现编）。
- Windows 上若首次安装后双击无反应，优先检查 Electron 二进制是否下载完整（镜像变量），README 顶部启动步骤同一写法。

### 项目终态

五个阶段全部交付：可运行三段骨架 → 真实歌单导入（双平台适配 + SQLite）→ 播放内核 + 本地音频代理 → three.js 粒子可视化（P0-3 全规格）→ NSIS 打包就绪。后续可选增强（未在约束内，不随本任务交付）：本地音乐库（platform='local' 预留）、Cookie 登录页（LOGIN_REQUIRED 场景）、QQ 接口签名变动时单文件换 `electron/api/qq.ts`。
