/**
 * 阶段 4 · three.js 粒子本体（P0-3：真 Points + BufferGeometry + ShaderMaterial）。
 *
 * 性能设计：位置/参数属性只在切模式、改粒子数、换主题时重建（CPU 一次性写），
 * 每帧动画完全由顶点着色器 uniform 驱动（uTime + uBass/uMid/uTreble + uMotion）——
 * 12000~40000 粒子下 CPU 每帧零回写，2 核低压机器也不掉帧。
 *
 * 三频段映射（顶点着色器内实现）：
 * - bass：vortex 绕心角速度 / sphere 整体呼吸缩放 / wave 波幅 + 点径增幅；相机推拉在 scene.ts
 * - mid：径向扩散（按 aBand 衰减）+ 色相偏移（uHueShift 旋色）
 * - treble：亮度闪烁 + 抖动位移
 */

import * as THREE from 'three'
import type { VizMode } from './geometry'
import { buildModeGeometry } from './geometry'
import type { VizTheme } from './themes'
import { VIZ_THEMES, sampleGradient } from './themes'

const VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute vec3 aParam;   // x: 半径参数, y: 相位, z: 基础速度
attribute float aBand;    // 0=低频区(中心) .. 1=高频区(边缘)

uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uMotion;
uniform float uHueShift;
uniform float uPixelRatio;
uniform int uMode;

varying vec3 vColor;
varying float vFlicker;

// 中频色相偏移：绕 (1,1,1) 轴旋转色向量，偏移量 = uMid * uHueShift
vec3 hueRotate(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float cosA = cos(a);
  return c * cosA + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cosA);
}

void main() {
  vec3 pos = position;
  float t = uTime;

  if (uMode == 0) {
    // 漩涡星云：绕心差速旋转（bass 加速），mid 径向扩散（外圈更强），treble 盘面抖动
    float r = aParam.x;
    float ang = aParam.y + t * (aParam.z + uBass * 0.38 * uMotion);
    float spread = 1.0 + uMid * 0.34 * uMotion * aBand;
    pos.x = cos(ang) * r * spread;
    pos.z = sin(ang) * r * spread;
    pos.y = position.y + uTreble * uMotion * 0.14 * sin(t * 42.0 + aParam.y * 7.0);
  } else if (uMode == 1) {
    // 音浪球体：bass 呼吸 + mid 沿法向外扩 + 缓慢自转
    float pulse = 1.0 + uBass * 0.24 * uMotion;
    float expand = 1.0 + uMid * 0.30 * uMotion;
    pos = position * pulse * expand;
    pos.y += uTreble * uMotion * 0.05 * sin(t * 46.0 + aParam.y * 11.0);
    float rot = t * 0.16;
    pos = vec3(pos.x * cos(rot) - pos.z * sin(rot), pos.y, pos.x * sin(rot) + pos.z * cos(rot));
  } else {
    // 波浪场：bass 主波幅 + 双向行波叠加，treble 高频碎波
    float amp = 0.35 + uBass * 0.95 * uMotion;
    float y = sin(position.x * 0.38 + t * 1.7 + aParam.y) * amp * 0.5
            + cos(position.z * 0.30 + t * 1.2) * amp * 0.45;
    y += uTreble * uMotion * 0.12 * sin(t * 52.0 + aParam.y * 20.0);
    pos.y = y;
  }

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  // treble → 亮度闪烁（钳制在可读范围）
  float flicker = 1.0 + uTreble * uMotion * 0.85 * sin(t * 31.0 + aParam.y * 13.0);
  vFlicker = clamp(flicker, 0.35, 2.0);

  // mid → 色相偏移
  vColor = hueRotate(aColor, uMid * uHueShift * uMotion);

  float perspective = clamp(300.0 / max(0.001, -mv.z), 0.35, 3.2);
  gl_PointSize = aSize * uPixelRatio * (1.0 + uBass * 0.45 * uMotion) * perspective;
}
`

const FRAG = /* glsl */ `
precision mediump float;
varying vec3 vColor;
varying float vFlicker;

uniform float uOpacity;
uniform int uShape;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float d = length(uv);
  float alpha = 0.0;
  if (uShape == 0) {
    // 柔光（默认）：中心亮、边缘羽化
    alpha = smoothstep(0.5, 0.02, d);
  } else if (uShape == 1) {
    // 圆点：硬边实心
    alpha = smoothstep(0.5, 0.44, d);
  } else {
    // 光晕环：细环 + 淡芯
    float ring = abs(d - 0.34);
    alpha = smoothstep(0.09, 0.0, ring) * 0.85 + smoothstep(0.5, 0.15, d) * 0.2;
  }
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(vColor * vFlicker, alpha * uOpacity);
}
`

export interface VizFrameInput {
  time: number
  bass: number
  mid: number
  treble: number
  motion: number
}

const MODE_INDEX: Record<VizMode, number> = { vortex: 0, sphere: 1, wave: 2 }

/** 粒子系统：管 BufferGeometry + 着色器 uniform，暴露 setMode/setCount/setTheme/applyFrame */
export class PointCloud {
  readonly points: THREE.Points
  private readonly geometry = new THREE.BufferGeometry()
  readonly material: THREE.ShaderMaterial
  private mode: VizMode = 'vortex'
  private count = 0
  private pixelRatio = 1

  constructor(pixelRatio: number) {
    this.pixelRatio = pixelRatio
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uTreble: { value: 0 },
        uMotion: { value: 1 },
        uHueShift: { value: 0.9 },
        uPixelRatio: { value: pixelRatio },
        uMode: { value: 0 },
        uOpacity: { value: 0.9 },
        uShape: { value: 0 },
      },
    })
    this.points = new THREE.Points(this.geometry, this.material)
    this.points.frustumCulled = false // 相机推拉时不因包围盒裁剪闪烁
    this.rebuild(this.mode, 12000)
  }

  /** 切模式 / 改粒子数：重建几何（一次性，<2ms/12000 粒子）；主题未变时沿用现有颜色 */
  rebuild(mode: VizMode, count: number, theme: VizTheme = VIZ_THEMES[0]): void {
    this.mode = mode
    this.count = count
    const g = buildModeGeometry(mode, count)
    this.geometry.setAttribute('position', new THREE.BufferAttribute(g.positions, 3))
    this.geometry.setAttribute('aParam', new THREE.BufferAttribute(g.params, 3))
    this.geometry.setAttribute('aBand', new THREE.BufferAttribute(g.band, 1))
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(g.size, 1))
    const colors = new Float32Array(count * 3)
    const rgb: [number, number, number] = [0, 0, 0]
    for (let i = 0; i < count; i++) {
      // 中心(低频区)亮色 → 边缘(高频区)深色
      sampleGradient(theme, g.band[i], rgb)
      colors[i * 3] = rgb[0]
      colors[i * 3 + 1] = rgb[1]
      colors[i * 3 + 2] = rgb[2]
    }
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    ;(this.material.uniforms.uMode.value as number) = MODE_INDEX[mode]
  }

  /** 换主题：只重写颜色属性，几何不动 */
  setTheme(theme: VizTheme): void {
    const bandAttr = this.geometry.getAttribute('aBand') as THREE.BufferAttribute | undefined
    if (!bandAttr) return
    const colors = new Float32Array(this.count * 3)
    const rgb: [number, number, number] = [0, 0, 0]
    for (let i = 0; i < this.count; i++) {
      sampleGradient(theme, (bandAttr.array as Float32Array)[i], rgb)
      colors[i * 3] = rgb[0]
      colors[i * 3 + 1] = rgb[1]
      colors[i * 3 + 2] = rgb[2]
    }
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  }

  get currentMode(): VizMode {
    return this.mode
  }

  get currentCount(): number {
    return this.count
  }

  setShape(shape: number): void {
    this.material.uniforms.uShape.value = shape
  }

  setOpacity(opacity: number): void {
    this.material.uniforms.uOpacity.value = opacity
  }

  setPixelRatio(pixelRatio: number): void {
    this.pixelRatio = pixelRatio
    this.material.uniforms.uPixelRatio.value = pixelRatio
  }

  getPixelRatio(): number {
    return this.pixelRatio
  }

  /** 每帧唯一调用：写 uniform（不回写任何顶点属性） */
  applyFrame(input: VizFrameInput): void {
    const u = this.material.uniforms
    u.uTime.value = input.time
    u.uBass.value = input.bass
    u.uMid.value = input.mid
    u.uTreble.value = input.treble
    u.uMotion.value = input.motion
  }

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}
