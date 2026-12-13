/** 3.2.0 移动端风格包：五套完整搭配，与桌面同 id / 同名 / 同顺序。
 *  风格只换舞台母题+主页骨架，按钮位置与点击模型全套一致。
 *  桌面壁纸包已删除：旧存档 'desktop' / 'wallpaper' 一律迁移到斜切舞台。 */
export type StylePackId = 'slant' | 'misthand' | 'rhythm' | 'free' | 'bravais'
export interface StylePackDef { id: StylePackId; name: string; hint: string }
export const STYLE_PACKS: StylePackDef[] = [
  { id: 'slant', name: '斜切舞台', hint: '巨字压顶+对角封面带+编号索引 / 同斜面拆词叠压' },
  { id: 'misthand', name: '雾字跳动', hint: '拍立得+竖排歌手+横线本歌单 / 竖排逐字弹跳' },
  { id: 'rhythm', name: '律动海报', hint: '拼贴墙+中央膨胀小播放器 / 对角手写大字+悬浮封面卡' },
  { id: 'free', name: '雾中展柜', hint: '环形封面墙+取景框展柜 / 运镜海报空间' },
  { id: 'bravais', name: '无界拼贴', hint: '整面磁贴墙+中央膨胀格 / 拼贴溶解巨字' },
]
export function isStylePackId(v: string | null): v is StylePackId {
  return STYLE_PACKS.some(p => p.id === v)
}
export function migrateStylePackId(v: string | null): StylePackId {
  if (v === 'stardust') return 'rhythm'
  if (v === 'desktop' || v === 'wallpaper') return 'slant'
  return isStylePackId(v) ? v : 'slant'
}
