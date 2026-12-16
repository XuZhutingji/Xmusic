# Codex 状态

- 状态：音频分离「下了就能去」代码层已改，等待 Claude/Muse 验收合并
- 分支：codex/3.14-separation
- 最近更新：2026-12-16
- 备注：模型首下走主进程后台流式下载（进度/SHA-256/可取消），推理进渲染层 Web Worker；切歌/恢复原曲/卸载统一 generation+取消；滑杆只控制模型双轨，模型未就绪时保留原曲，不回声道法。已跑 typecheck:electron / typecheck:renderer / test:audit-pure；真机未验，不写已修好。