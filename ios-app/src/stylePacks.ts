/** 3.1.0 移动端风格包：四套完整搭配（主界面+播放界面整套切换，与桌面同方向）。
 *  壁纸融合已删除：旧存档 'wallpaper' 自动迁移到雾中展柜；星尘选框早已删除。 */
export type StylePackId = 'slant' | 'misthand' | 'rhythm' | 'free'
export interface StylePackDef { id: StylePackId; name: string; hint: string }
export const STYLE_PACKS: StylePackDef[] = [
  { id: 'slant', name: '斜切舞台', hint: '豪组合一 · 巨字压顶+对角封面带+编号索引 / 同斜面拆词叠压' },
  { id: 'misthand', name: '雾字跳动', hint: '友人A · 拍立得+竖排歌手+横线本歌单 / 竖排逐字弹跳' },
  { id: 'rhythm', name: '律动海报', hint: '研蛋黄组合二 · 整幅海报+胶片条选歌 / 巨字律动' },
  { id: 'free', name: '雾中展柜', hint: 'fuyutsik Folia · 环形封面墙+取景框展柜 / 辉光巨字' },
]
export function isStylePackId(v: string | null): v is StylePackId {
  return STYLE_PACKS.some(p => p.id === v)
}
export function migrateStylePackId(v: string | null): StylePackId {
  if (v === 'stardust') return 'rhythm'
  if (v === 'wallpaper') return 'free'
  return isStylePackId(v) ? v : 'free'
}
