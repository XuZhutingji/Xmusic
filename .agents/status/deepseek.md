# DeepSeek Harness 状态

- 状态：待验收（desktop 资源占用修复已提交，等 Claude 验收 / Muse 合并）
- 分支：deepseek/3.14-resource
- 最近更新：2026-12-16
- 做了什么：按 `.agents/AUDIT-RESOURCE.md` 只做可派活项——
  - R4：主窗 `backgroundThrottling` 改回 `true`；新增 `syncMainBackgroundThrottling()` 仅在壁纸样机/旧壁纸窗/桌面歌词窗可见或扫码会话在飞时临时 `setBackgroundThrottling(false)`，结束即恢复；配 `setWindowActivitySuspended()` 在样机覆盖主屏时显式挂起主窗装饰动画/频谱，防主窗偷跑 rAF。
  - R1：新增 `viz/budget.ts`（clean-room），像素比上限 1.5→1.25 + 单帧 2.8MP 预算（4K 自动降倍，下限 0.7），常规 30fps / 失焦 15fps 门控，`scene.ts`/`fallback2d.ts` 共用；不改视觉。
  - R2：`getSpectrum()` 复用 `Uint8Array` + `subarray`；`BandSmoother` 复用 raw 缓冲、缓存桶边界，每帧零分配。
  - R5：`perf.css` 将漏网的 `.viz-panel` 并入面板实底（去 blur(20px)）；盲盒全屏 `.bb-veil` blur 9→5px；清理 ControlPanel/CommandPalette/TopCapsule/PlayerBar/AddToPlaylist/App/VizSettingsPanel 已被覆盖的死声明。
  - R6：主进程封面 data URL LRU 缓存（32 条/16M 字符）+ 20s 失败退避 + 并发去重 + `nativeImage` 缩到最长边 768；渲染层 paletteCache 64 条 LRU、imageCache 24 条 LRU、取色失败 60s 退避不重下。
  - R7：`FogGlass.vue` 一行未动，只记录测量口径与真机测法。
- 验证情况：`npm run typecheck:electron`、`npm run typecheck:renderer` 均 0 错误；`git diff --check` 通过；`dsp.ts` 纯逻辑 smoke 通过；`test-stage4.mjs` 因沙箱禁止 esbuild spawn 报 EPERM 未跑完。未在真机运行 Electron，按铁律记「代码层已改，待真机验证」。
- 待 Muse/Claude：审查 diff 与 R5 两处轻微可见层改动（viz 面板实底、盲盒纱幕 9→5px）并真机截图并排核对；按 HANDOFF 每项测法采数据；不自行合 main、不 push。
- 备注：开工前先读 TEAM.md，只改本文件记录自己的进度。上一轮壁纸样机在 `deepseek/3.14-wallpaper` 分支已提交，本轮未动壁纸样机业务逻辑（仅在主进程加节流联动）。
