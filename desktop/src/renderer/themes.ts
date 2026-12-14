/**
 * 1.0.0 命名主题系统（clean-room 原创）：主题管「情绪空间」——背景形态/配色/质感，
 * 与歌词模式（排版）解耦可任意组合。五主题：
 * 流光=封面溶解雾面+光斑；浮名=歌词建筑巨字+蓝图网格；心象=纵深轮播染满；
 * 群唱=海报卡；浅雾=日间奶白雾蓝。
 */
export type ThemeId = 'liuguang' | 'fuming' | 'xinxiang' | 'qunchang' | 'qianwu'
export interface ThemeDef { id: ThemeId; name: string; hint: string; light?: boolean }
export const THEMES: ThemeDef[] = [
  { id: 'liuguang', name: '流光', hint: '封面溶解 · 水彩雾面 · 光斑墨点' },
  { id: 'fuming', name: '浮名', hint: '歌词建筑 · 巨字裁切 · 蓝图细线' },
  { id: 'xinxiang', name: '心象', hint: '纵深轮播 · 整屏取色 · 雾中展柜' },
  { id: 'qunchang', name: '群唱', hint: '歌词海报卡 · 可保存分享' },
  { id: 'qianwu', name: '浅雾', hint: '日间浅色 · 奶白雾蓝 · 丝绸纹', light: true },
]
export function themeDef(id: ThemeId): ThemeDef { return THEMES.find(t => t.id === id) ?? THEMES[0]! }
export function nextTheme(id: ThemeId): ThemeId {
  const i = THEMES.findIndex(t => t.id === id)
  return THEMES[(i + 1) % THEMES.length]!.id
}
