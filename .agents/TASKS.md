# 任务看板

状态只用：待领取 / 进行中 / 待合并 / 待验收 / 已完成。领任务前先读仓库根目录 TEAM.md。
**当前大版本任务书：.agents/TASKBOOK-3.14.md（序 2026-12-14 发布），所有新任务以它为准。**

## 进行中
- [ ] 3.14 参考学习：逐条学任务书 8 条抖音参考，学习笔记写 HANDOFF.md，Muse 确认后再改 UI（负责人：DeepSeek lead 汇总，三家分看）
- [ ] PC 定版核查与 p2 起雾玻璃质感重做（负责人：Muse，分支：muse/*）

## 待领取
- [ ] 整体 UI 去繁重设计（学习笔记确认后启动）
- [ ] 手机端优化（Windows 定版后源代码同步：iOS/安卓性能与真机问题逐项过）
- [ ] 改进讨论清单 → DECISIONS.md，确认可行性后推进 3.14b

## 待合并

## 待验收
- [ ] desktop 资源占用修复（R4 后台节流按可见性动态开关、R1 粒子像素比上限+30fps 门控、R2 getSpectrum 复用缓冲、R5 backdrop-filter 残留收敛、R6 封面解码缓存与尺寸上限；R7 雾玻璃只测量未动形状）——负责：DeepSeek，分支：deepseek/3.14-resource；已跑 typecheck:electron / typecheck:renderer；代码层已改，待真机验证，不合并 main
- [ ] 人声/伴奏分离「下了就能去」：模型不进 git，首下走主进程后台下载+进度/取消，推理进渲染层 Web Worker；切歌/返回 generation 取消；滑杆只控制模型双轨并淡切恢复原曲——代码层已改，待真机验证（负责人：Codex，分支：codex/3.14-separation；模型体积/许可证与下载通道写入 DECISIONS.md 待确认，不合并 main）
- [ ] desktop UI 去繁与资源占用（Windows 先行）：顶胶囊搜索文字收进 hover、频谱/背景动画隐藏停帧+失焦降帧、运镜/粒子地形/圆环光标同规则——代码层已改，待真机验证（负责人：Codex，分支：codex/3.14-uideclutter）
- [ ] 壁纸播放器机制核实与样机（负责人：DeepSeek，分支：deepseek/3.14-wallpaper；机制结论写 DECISIONS.md 待 Claude/Muse 确认；样机默认关、设置里开，透明全屏近似桌面融合 + 封面取色歌词 + 极简控件 + 播放自动隐藏 + 隐藏/最小化停动画与频谱；已跑 typecheck:electron / typecheck:renderer；代码层已改，待真机验证，不合并 main）
- [ ] 手机端同步批量（stylePacks 定义层对齐 PC：补 home/playing/themeId/homeView/lyricsMode/lyricsPool 并由 homeView/lyricsMode/lyricsPool 驱动整套切换；横屏 CSS !important 叠写收口到 App.vue 唯一权威；p4/p5 竖屏、p1 字重叠、p3 排太满逐项修；p2 只修动画流畅与 UI 乱、起雾玻璃与字搭配方向原样；返回/点击/自动隐藏统一）——负责：DeepSeek，分支：deepseek/3.14-mobile-sync；已跑 vue-tsc --noEmit + SFC/CSS/postcss + 两端 stylePacks 逐字段比对；代码层已改，待真机验证，不合并 main
- [ ] desktop 审计修复：搜索权益透传 / 超时取消 / 扫码会话与 UX 加固 / 纯函数断言——代码层已改，待真机验收（负责人：Codex，分支：codex/3.14-audit-fix）
- [ ] Windows 性能优化：搜索慢/QQ 0 首修复——代码层已改，待真机验收（负责人：Codex，分支：codex/3.14-search-fix）
- [ ] PC UI 硬编码颜色收口为变量 + 低风险去繁（负责人：DeepSeek，分支：deepseek/3.14-batch；代码层已改、待真机验证，待 Muse 验收，不合并 main）

## 已完成
- [x] 建立 TEAM.md 协作规则与 .agents 共享区（Muse，2026-12-13）
- [x] PC 源码脱敏推入 desktop/（Muse，2026-12-14，be06e7d）
- [x] Codex 只读审计：搜索慢/QQ 0 首定位（2026-12-14）
