import { defineStore } from 'pinia'
import type { VizMode } from '../viz/geometry'
import type { VizThemeId } from '../viz/themes'

/** 粒子形状（片元着色器三种点精灵形态） */
export type VizShape = 'glow' | 'dot' | 'ring'

export const VIZ_SHAPE_INDEX: Record<VizShape, number> = { glow: 0, dot: 1, ring: 2 }

export const VIZ_SHAPES: { id: VizShape; name: string }[] = [
  { id: 'glow', name: '柔光' },
  { id: 'dot', name: '圆点' },
  { id: 'ring', name: '光晕环' },
]

/** P0-3 规格约束：默认 12000，可调 3000–40000 */
export const PARTICLE_MIN = 3000
export const PARTICLE_MAX = 40000
export const PARTICLE_DEFAULT = 12000

/** 感应强度（MOTION）：0–200%，默认 100% —— 参考截图右侧参数面板同款设置 */
export const MOTION_MAX = 2

/**
 * 可视化状态机（阶段 4）：只管设置项与面板开关，不动渲染对象——
 * VizBackground 组件 watch 本 store，把变更应用到 VizHandle。
 * 'auto' 主题 = 跟随当前曲目 id 哈希轮换（换歌换色，无需用户手选）。
 */
export const useVizStore = defineStore('viz', {
  state: () => ({
    /** 总开关：关掉时背景层隐藏 + 停 RAF */
    enabled: true,
    /** 设置面板开关（播放条「粒子」按钮唤起） */
    panelOpen: false,
    mode: 'vortex' as VizMode,
    /** 粒子密度（P0-3：12000 默认，3000–40000 可调） */
    particleCount: PARTICLE_DEFAULT,
    /** 随乐感应强度（0..2，1=100%） */
    motion: 1,
    shape: 'glow' as VizShape,
    themeId: 'auto' as VizThemeId,
    /** 兜底提示：WebGL 不可用时由 VizBackground 写入，面板顶部展示 */
    usingFallback: false,
  }),
  actions: {
    cycleMode() {
      const order: VizMode[] = ['vortex', 'sphere', 'wave']
      this.mode = order[(order.indexOf(this.mode) + 1) % order.length]
    },
  },
})
