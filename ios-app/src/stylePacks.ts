/** 2.0 移动端风格包：五套整套切换主界面+播放界面（竖屏减法：每屏一个焦点）。 */
export type StylePackId = 'slant' | 'misthand' | 'stardust' | 'wallpaper' | 'free'
export interface StylePackDef { id: StylePackId; name: string; hint: string }
export const STYLE_PACKS: StylePackDef[] = [
  { id: 'slant', name: '斜切墙', hint: '斜切大封面+斜体巨字 / 拆词叠压' },
  { id: 'misthand', name: '雾面手写', hint: '浅雾相框+竖排歌手 / 手写歌词' },
  { id: 'stardust', name: '星尘选框', hint: '深蓝菱形选框 / 菱形歌词' },
  { id: 'wallpaper', name: '壁纸画布', hint: '封面即壁纸+锁屏时钟 / 居中歌词' },
  { id: 'free', name: '雾中展柜', hint: '雾中展柜+倒影 / 取景框·辉光' },
]
export function isStylePackId(v: string | null): v is StylePackId {
  return STYLE_PACKS.some(p => p.id === v)
}
