# PulsePlayer 交接文档

> 面向接手 UI 设计的一方（豆包工作）。你只需要动**渲染层视觉**，播放链路与主进程能力已经跑通，别碰。

---

## 1. 项目是什么

Windows 桌面音乐播放器（Electron）。核心能力：**导入 QQ 音乐 / 网易云的歌单，直接播放；播放页有粒子律动效果**。

- 技术栈：Electron 30.5.1 + Vue 3 + TypeScript + Pinia + better-sqlite3 + Canvas 2D 粒子
- 安装位置：`C:\Users\<user>\AppData\Local\Programs\PulsePlayer\`（当前用户级安装，免管理员）
- 源码位置：本仓库根目录（`pulse-player/`）
- 数据库：`%APPDATA%\PulsePlayer\pulse-player.db`（SQLite，WAL）

---

## 2. 目录结构（只列你需要的）

```
pulse-player/
├─ electron/                    # 主进程（不要改，改了要重打包）
│  ├─ main.ts                   # 窗口 + 全部 IPC handler
│  ├─ preload.ts                # window.api 的唯一出口
│  ├─ db.ts                     # SQLite（playlists / tracks / playlist_tracks / api_cache / settings）
│  ├─ audioService.ts           # 播放地址解析（QQ vkey / 网易云 / 酷我 / 外部兜底）
│  ├─ audioProxy.ts             # 本地音频代理（绕过 CORS/Referer）
│  ├─ importService.ts          # 歌单导入落库
│  ├─ api/sources/{qq,netease,kuwo}.ts
│  └─ services/musicSource.ts   # 多源聚合搜索 + 原版判定（改了会直接影响"能不能播原版"）
├─ src/
│  ├─ shared/ipc.ts             # ⚠️ IPC 契约，渲染层与主进程共用，改这里要同步 preload+main
│  └─ renderer/                 # ✅ 你的战场
│     ├─ App.vue                # 三栏骨架：Sidebar / SongTable / PlayerBar + 弹层
│     ├─ components/            # Sidebar、SongTable、PlayerBar、ImportDialog、
│     │                         #  ImportPreviewDrawer、SearchPanel、SettingsPanel、
│     │                         #  VizBackground（粒子）、VizSettingsPanel
│     ├─ stores/                # playlists / player / import / search / settings / viz
│     ├─ audio/engine.ts        # 播放引擎（单例 Audio + 解析失败处理），不要改行为
│     └─ styles/                # 全局样式与设计令牌
└─ docs/                        # 截图与设计参考
```

---

## 3. 已经跑通、不许改坏的东西

| 能力 | 入口 | 说明 |
|---|---|---|
| 导入歌单 | `window.api.fetchPlaylistImport(rawText, platformHint)` → `confirmImport(playlist)` | 支持网易云/QQ 链接、`163cn.tv` 短链、`c6.y.qq.com/u?__=` 短链、纯数字 ID + 平台选择 |
| 多源搜索 | `searchSongs(keyword)` → `importSearchSongs(name, songs)` | 聚合酷我 + 网易云，搜到的歌可入库直接播 |
| 播放解析 | `resolveAudio(trackId)` | 返回本地代理地址；解析失败返回 `{status:'error', code, message}` |
| 会员凭据 | `getSettings()` / `saveSettings({qqCookie, neteaseCookie})` | 配了会员 Cookie，VIP 曲才能拿原版直链 |
| 歌单列表 | `listPlaylists()` | 已落库的所有歌单及其曲目 |

**规矩**：`src/shared/ipc.ts` 与 `electron/` 下的任何文件都别动。你要改视觉，改 `src/renderer/**` 的 `.vue` 与 `styles/`，必要时加组件、加 store 读取现有数据，**不要新增 IPC**。

---

## 4. 播放链路（理解这个才知道界面上该显示什么）

```
点击某首 → playerStore.playTrack(track)
        → engine.loadAndPlay(track)
            → window.api.resolveAudio(trackId)
                → 主进程：平台自身解析
                    · QQ   : musicu.fcg vkey → purl 有值即得直链
                    · 网易云: song/media/outer/url 或本地 NCM 服务
                    · 酷我  : anti.s convert_url
                → 拿不到时兜底：按「标题 + 歌手 + 专辑 + 时长」去酷我/网易云找同版原曲
                    · 五道闸：标题归一化相等 / 无版本标记 / 时长差 ≤12s / 歌手严格相等 / 专辑佐证
                → 仍拿不到：返回 error，并在 message 里说明「需配会员 Cookie」
            → 成功：经本地代理 http://127.0.0.1:<port>/audio?u=<远程直链> 播放
            → 失败：engine 立即 stopAudio() 并显示「无法播放《X》：原因」，不会静默跳歌
```

**UI 要做的**：把 `playerStore.error` / `controller` 上的错误原因**显著地**展示出来（当前在 PlayerBar 左下角，字号偏小）。用户抱怨过"点 VIP 曲好像放了但其实放的是上一首"，现在已修好，界面上要让"没出声"这件事一眼可见。

---

## 5. 构建 / 打包 / 部署（改完 UI 必须走这条链）

```powershell
cd pulse-player
$env:TMP = "$PWD\.cache\tmp"; $env:TEMP = $env:TMP

# 1) 类型检查（必须 0 错误）
npm run typecheck:renderer
npm run typecheck:electron

# 2) 构建渲染层 + 主进程
npm run build:renderer
npm run build:electron

# 3) 重新打包 app.asar（内置 better-sqlite3 原生模块解包）
node scripts/repack-asar.cjs

# 4) 部署到已安装目录
$dst = "$env:LOCALAPPDATA\Programs\PulsePlayer\resources"
Get-Process PulsePlayer -EA SilentlyContinue | Stop-Process -Force -EA SilentlyContinue
Start-Sleep 3
Copy-Item ".cache\app-new.asar" "$dst\app.asar" -Force
Remove-Item "$dst\app.asar.unpacked" -Recurse -Force -EA SilentlyContinue
Copy-Item ".cache\app-new.asar.unpacked" "$dst\app.asar.unpacked" -Recurse -Force

# 5) 启动（必须用 explorer 启动，否则继承 ELECTRON_RUN_AS_NODE 会当 Node 跑并报错）
Start-Process explorer.exe -ArgumentList "`"$env:LOCALAPPDATA\Programs\PulsePlayer\PulsePlayer.exe`""
```

**不要**用 `PulsePlayer-Setup-0.1.0.exe` 重装：NSIS 安装器会误报「PulsePlayer 无法关闭」并卡死（系统里其实没有进程）。要给别人用，请打绿色版 zip。

---

## 6. 调试手段（改 UI 时很有用）

```powershell
# 带 CDP 启动，可以连 DevTools / 跑脚本
Start-Process -FilePath "$env:LOCALAPPDATA\Programs\PulsePlayer\PulsePlayer.exe" -ArgumentList '--remote-debugging-port=9222'
```

- 页面列表：`http://127.0.0.1:9222/json`
- 已有脚本：`.cache/cdp-resolve-all.mjs`（整库可播率统计）、`.cache/cdp-search-play.mjs`（搜索→入库→播放全链路）
- 取 Pinia store（页面里）：
  ```js
  document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('playlists')
  ```
- `<audio>` 元素不在 DOM 里（engine 用 `new Audio()`），要观测媒体状态得 hook `HTMLMediaElement.prototype.play`

---

## 7. 当前已知限制（如实告知，别在 UI 上撒谎）

1. **VIP / 独家曲免登录拿不到原版直链**。QQ vkey 对 VIP 曲 `purl` 为空，网易云 outer url 对无版权曲返回 0 字节。
   - 现状：这类曲目会去酷我 / 网易云兜底找同版原曲，命中才播；不命中就明确报错。
   - 提升办法：用户在「会员账号」里贴自己的会员 Cookie，VIP 原版就能直出。
2. 兜底只接受**严格同版**（跳过 cover / DJ / 现场 / 试听片段）。宁可提示不可播，也不放错版——这是用户明确要求。
3. 试听片段（<50s）在搜索与兜底里都被过滤掉了。

---

## 8. 交付边界

你负责：视觉、布局、动效、字体、配色、播放页、空状态、错误态的美观呈现。
你不动：`electron/**`、`src/shared/**`、`src/renderer/audio/engine.ts` 的行为逻辑、`stores/` 里的数据结构（可以读，不要改字段语义）。

验收标准见 `docs/DOUBAO-UI-PROMPT.md`。
