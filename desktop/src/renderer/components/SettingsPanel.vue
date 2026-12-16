<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import type { AccountProfile, AuthPlatform } from '../../shared/ipc'
import bunnyIcon from '../assets/bunny-icon.png'
import { usePlayerStore } from '../stores/player'
const playerStore = usePlayerStore()

const settingsStore = useSettingsStore()
const uiStore = useUiStore()

/** 主进程扫码成功先落的占位账号（与 main.ts PLACEHOLDER_NICK 同名） */
function isPlaceholderProfile(profile: AccountProfile): boolean {
  return profile.nickname === 'QQ 音乐账号' || profile.nickname === '网易云账号'
}

const cards = computed(() =>
  (['qq', 'netease'] as AuthPlatform[]).map((platform) => ({
    platform,
    name: platform === 'qq' ? 'QQ 音乐' : '网易云音乐',
    scanHint: platform === 'qq' ? '手机 QQ 扫一扫' : '网易云音乐 App 扫一扫',
    profile: settingsStore.profiles[platform],
    hasCookie: settingsStore.hasCookie[platform],
    qr: settingsStore.qr[platform],
  })),
)
</script>

<template>
  <Transition name="panel">
  <div v-if="settingsStore.open" class="modal-mask" @click.self="settingsStore.closePanel()">
    <div class="modal settings-panel" role="dialog" aria-label="会员账号设置">
      <img v-if="playerStore.currentTrack?.coverUrl || uiStore.ambientCoverUrl" class="auth-ambient"
        :src="playerStore.currentTrack?.coverUrl || uiStore.ambientCoverUrl" alt="" aria-hidden="true" referrerpolicy="no-referrer" />
      <div class="auth-hero">
        <span class="auth-bunny"><img :src="bunnyIcon" alt="" /></span>
        <div class="auth-hero-text">
          <h2 class="modal-title">会员账号</h2>
          <p class="modal-hint">扫码登录本人会员 · VIP 原版完整版 · 歌单自动同步 · 凭据只存本机</p>
        </div>
      </div>

      <div class="auth-cards">
        <section v-for="card in cards" :key="card.platform" class="auth-card" :class="`is-${card.platform}`">
          <header class="auth-card-head">
            <span class="auth-brand"><span class="auth-mark" aria-hidden="true">{{ card.platform === 'qq' ? 'Q' : '云' }}</span><span class="auth-platform">{{ card.name }}</span></span>
            <span v-if="card.profile?.isVip" class="auth-vip">{{ card.profile.vipLabel }}</span>
          </header>

          <!-- 已登录：头像 / 昵称 / 退出 -->
          <div v-if="card.profile" class="auth-profile">
            <img
              v-if="card.profile.avatarUrl"
              class="auth-avatar"
              :src="card.profile.avatarUrl"
              alt=""
              referrerpolicy="no-referrer"
            />
            <div v-else class="auth-avatar auth-avatar-fallback">{{ card.profile.nickname.slice(0, 1) }}</div>
            <div class="auth-profile-text">
              <div class="auth-nickname">{{ card.profile.nickname }}</div>
              <!-- 扫码成功先落占位账号、真实资料后台刷新：核实完之前
                   不能显示「非会员」，真会员会以为又没认出来 -->
              <div class="auth-status-line">{{ card.profile.isVip ? '会员已生效' : isPlaceholderProfile(card.profile) ? '已登录，正在核实会员状态…' : '已登录（非会员）' }}</div>
            </div>
            <div class="auth-profile-actions">
              <button type="button" class="btn btn-small btn-primary"
                :disabled="settingsStore.syncPicker.loading"
                @click="settingsStore.openSyncPicker(card.platform)">
                同步歌单
              </button>
              <button type="button" class="btn btn-small" @click="settingsStore.logout(card.platform)">
                退出登录
              </button>
            </div>
          </div>

          <!-- 未登录：扫码区 -->
          <div v-else class="auth-qr-zone">
            <div class="auth-qr-frame"><i class="auth-corner tl" /><i class="auth-corner tr" /><i class="auth-corner bl" /><i class="auth-corner br" /><div class="auth-qr-box" :class="`is-${card.qr.phase}`">
              <img v-if="card.qr.qrImage" class="auth-qr-img" :src="card.qr.qrImage" alt="登录二维码" />
              <div v-else class="auth-qr-placeholder">
                <span v-if="card.qr.phase === 'loading'" class="auth-spinner" aria-hidden="true" />
                <span v-else>扫码登录</span>
              </div>
              <div
                v-if="card.qr.phase === 'scanned' || card.qr.phase === 'expired' || card.qr.phase === 'error' || card.qr.phase === 'success'"
                class="auth-qr-overlay"
              >
                <span v-if="card.qr.phase === 'scanned'" class="auth-overlay-check is-scanned">✓<small>已扫码<br />请在手机确认</small></span>
                <span v-else-if="card.qr.phase === 'success'" class="auth-overlay-check">✓</span>
                <button
                  v-if="card.qr.phase === 'expired' || card.qr.phase === 'error'"
                  type="button"
                  class="btn btn-small btn-primary"
                  @click="settingsStore.startQr(card.platform)"
                >
                  刷新二维码
                </button>
              </div>
            </div></div>
            <p class="auth-qr-message" role="status">
              {{
                card.qr.message ||
                (card.hasCookie
                  ? '已保存登录凭据但未能验证，可能已过期，扫码重新登录'
                  : card.scanHint)
              }}
            </p>
            <p v-if="card.qr.diagnostic" class="auth-qr-diagnostic" title="脱敏诊断：只含阶段/状态码/Cookie 名，不含任何凭据">
              诊断 {{ card.qr.diagnostic }}
            </p>
            <button
              v-if="card.qr.phase === 'idle'"
              type="button"
              class="btn btn-primary"
              @click="settingsStore.startQr(card.platform)"
            >
              扫码登录
            </button>
            <button
              v-else-if="card.qr.phase === 'waiting' || card.qr.phase === 'scanned'"
              type="button"
              class="btn btn-small"
              @click="settingsStore.stopQr(card.platform)"
            >
              取消
            </button>
            <button
              v-if="card.hasCookie && card.qr.phase === 'idle'"
              type="button"
              class="btn btn-small auth-logout-saved"
              @click="settingsStore.logout(card.platform)"
            >
              清除已保存凭据
            </button>
          </div>
        </section>
      </div>

      <!-- 扫码同步勾选：拉到本人歌单后勾选导入（扫码成功自动打开） -->
      <section v-if="settingsStore.syncPicker.platform" class="sync-picker" aria-label="选择要导入的歌单">
        <header class="sync-picker-head">
          <h3>选择要导入的歌单</h3>
          <span class="sync-picker-platform">
            {{ settingsStore.syncPicker.platform === 'qq' ? 'QQ 音乐' : '网易云音乐' }}
            · 已选 {{ settingsStore.syncPicker.selected.length }} / {{ settingsStore.syncPicker.items.length }}
          </span>
        </header>
        <p v-if="settingsStore.syncPicker.loading" class="sync-picker-state" role="status">
          <span class="auth-spinner sync-spinner" aria-hidden="true" /> 正在拉取你的歌单…
        </p>
        <p v-else-if="settingsStore.syncPicker.error" class="import-error" role="alert">
          {{ settingsStore.syncPicker.error }}
          <button type="button" class="btn btn-small sync-retry"
            @click="settingsStore.openSyncPicker(settingsStore.syncPicker.platform!)">重试</button>
        </p>
        <template v-else>
          <ul class="sync-list">
            <li v-for="item in settingsStore.syncPicker.items" :key="item.id"
              class="sync-item"
              :class="{ 'is-checked': settingsStore.syncPicker.selected.includes(item.id) }"
              @click="settingsStore.toggleSyncItem(item.id)">
              <input type="checkbox"
                :checked="settingsStore.syncPicker.selected.includes(item.id)"
                @click.stop="settingsStore.toggleSyncItem(item.id)" />
              <img v-if="item.coverUrl" class="sync-cover" :src="item.coverUrl" alt="" loading="lazy" referrerpolicy="no-referrer" />
              <span v-else class="sync-cover sync-cover--empty">{{ item.name.slice(0, 1) }}</span>
              <span class="sync-main">
                <span class="sync-name" :title="item.name">{{ item.name }}</span>
                <span class="sync-sub">{{ item.trackCount }} 首</span>
              </span>
              <span v-if="item.alreadyImported" class="sync-badge">已导入 · 勾选覆盖更新</span>
            </li>
          </ul>
          <div class="sync-picker-foot">
            <button type="button" class="btn btn-small" @click="settingsStore.setSyncAll(true)">全选</button>
            <button type="button" class="btn btn-small" @click="settingsStore.setSyncAll(false)">全不选</button>
            <span class="sync-foot-spacer" />
            <button type="button" class="btn btn-small" :disabled="settingsStore.syncPicker.importing"
              @click="settingsStore.closeSyncPicker()">取消</button>
            <button type="button" class="btn btn-small btn-primary"
              :disabled="settingsStore.syncPicker.importing || settingsStore.syncPicker.selected.length === 0"
              @click="settingsStore.confirmSyncImport()">
              {{ settingsStore.syncPicker.importing ? '导入中…' : `导入所选 ${settingsStore.syncPicker.selected.length} 个` }}
            </button>
          </div>
        </template>
      </section>


      <!-- 粘贴 Cookie 备选（折叠） -->
      <button
        type="button"
        class="auth-paste-toggle"
        :aria-expanded="settingsStore.pasteOpen"
        @click="settingsStore.pasteOpen = !settingsStore.pasteOpen"
      >
        扫码不行？手动粘贴 Cookie
        <span class="auth-paste-arrow" :class="{ open: settingsStore.pasteOpen }">▾</span>
      </button>
      <Transition name="paste">
        <div v-if="settingsStore.pasteOpen" class="auth-paste">
          <label class="settings-field">
            <span class="settings-label">QQ 音乐 Cookie</span>
            <textarea
              v-model="settingsStore.qqCookie"
              class="settings-input"
              rows="3"
              spellcheck="false"
              placeholder="在 y.qq.com 登录后，F12 → Network → 任一请求的 Cookie 头整段粘贴进来（含 uin=o... 与 qm_keyst=...）"
            />
          </label>
          <label class="settings-field">
            <span class="settings-label">网易云音乐 Cookie</span>
            <textarea
              v-model="settingsStore.neteaseCookie"
              class="settings-input"
              rows="3"
              spellcheck="false"
              placeholder="在 music.163.com 登录后，F12 → Network → 任一请求的 Cookie 头整段粘贴进来（含 MUSIC_U=...）"
            />
          </label>
          <div class="settings-row">
        <span>桌面歌词小窗（置顶 / 可拖动 / 锁定穿透）</span>
        <button type="button" class="btn btn-small" @click="uiStore.toggleDesktopLyrics()">
          {{ uiStore.desktopLyricsOn ? '关闭' : '开启' }}
        </button>
      </div>
      <div class="modal-actions">
            <button
              type="button"
              class="btn btn-primary"
              :disabled="settingsStore.saving"
              @click="settingsStore.save()"
            >
              {{ settingsStore.saving ? '保存中…' : '保存 Cookie' }}
            </button>
          </div>
        </div>
      </Transition>

      <p v-if="settingsStore.error" class="import-error" role="alert">{{ settingsStore.error }}</p>
      <p v-else-if="settingsStore.info" class="search-info">{{ settingsStore.info }}</p>

      <div class="modal-actions">
        <button type="button" class="btn" @click="settingsStore.closePanel()">关闭</button>
      </div>
    </div>
  </div>
  </Transition>
</template>

<style scoped>
.settings-panel {
  width: 680px;
  max-width: calc(100vw - 48px);
}

.auth-cards {
  display: grid;
  grid-template-columns: 1fr 1fr;

}

.auth-card {
  border: 1px solid var(--ui-line, rgba(255, 255, 255, 0.09));

  
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.auth-card-head {
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.auth-platform {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ui-ink, var(--text-0));
}

.auth-vip {
  font-size: 10.5px;
  letter-spacing: 0.08em;
  color: var(--cover-accent, var(--pink-strong));
  border: 1px solid color-mix(in srgb, var(--cover-accent, #e879c6) 55%, transparent);
  background: var(--cover-soft, var(--pink-weak));
  border-radius: 999px;
  padding: 2px 8px;
}

.auth-profile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 18px 0 8px;
  animation: auth-fade-up 360ms var(--ease-soft);
}

.auth-avatar {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  object-fit: cover;
  border: 2px solid var(--cover-accent, var(--pink-glow));
  box-shadow: 0 0 24px var(--cover-soft, var(--pink-weak));
}

.auth-avatar-fallback {
  display: grid;
  place-items: center;
  font-size: 24px;
  color: var(--ui-ink, var(--text-0));
  background: linear-gradient(140deg,
    color-mix(in srgb, var(--cover-accent, #e879c6) 35%, transparent),
    color-mix(in srgb, var(--cover-deep, #505a8c) 60%, transparent));
}

.auth-nickname {
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-ink, var(--text-0));
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.auth-status-line {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--ui-sub, var(--text-2));
}

.auth-qr-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.auth-qr-box {
  position: relative;
  width: 168px;
  height: 168px;
  border-radius: 14px;
  /* 二维码静区必须近白才扫得动，不随主题；真码出现时由 global 强制近白。 */
  background: #f4f6f5;
  display: grid;
  place-items: center;
  overflow: hidden;
  transition: box-shadow 360ms var(--ease-soft);
}

.auth-qr-box.is-waiting {
  box-shadow: 0 0 0 1px var(--ui-line, rgba(255, 255, 255, 0.14)), 0 8px 32px rgba(0, 0, 0, 0.35);
  animation: auth-qr-breathe 2.4s var(--ease-soft) infinite;
}

.auth-qr-box.is-scanned,
.auth-qr-box.is-success {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--cover-accent, #e879c6) 55%, transparent),
    0 0 32px var(--cover-soft, var(--pink-weak));
}

.auth-qr-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  image-rendering: pixelated;
  transition: opacity 300ms var(--ease-soft);
}

.auth-qr-box.is-expired .auth-qr-img,
.auth-qr-box.is-error .auth-qr-img {
  opacity: 0.25;
  filter: blur(2px) grayscale(0.6);
}

.auth-qr-placeholder {
  color: var(--ui-sub, #5a6470);
  font-size: 13px;
  letter-spacing: 0.1em;
}

.auth-spinner {
  display: block;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 3px solid color-mix(in srgb, var(--ui-ink, #5a6470) 25%, transparent);
  border-top-color: var(--cover-accent, var(--pink));
  animation: auth-spin 0.8s linear infinite;
}

.auth-qr-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--cover-deep, #0a0e14) 45%, transparent);
  animation: auth-fade-in 300ms var(--ease-soft);
}

.auth-overlay-check {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 26px;
  color: var(--cover-on-accent, #fff);
  background: var(--cover-accent, var(--pink));
  box-shadow: 0 0 28px var(--cover-glow, var(--pink-glow));
  animation: auth-pop 420ms var(--ease-soft);
}

.auth-qr-message {
  margin: 0;
  min-height: 17px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-sub, var(--text-1));
}
.auth-qr-diagnostic {
  margin: 2px 0 8px;
  font-size: 11px;
  line-height: 1.5;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  opacity: 0.62;
  word-break: break-all;
  user-select: text;
  text-align: center;
}

.auth-logout-saved {
  margin-top: -4px;
}

.auth-paste-toggle {
  
  background: none;
  border: none;
  padding: 4px 0;
  
  color: var(--ui-sub, var(--text-2));
  cursor: pointer;
  transition: color 220ms var(--ease-soft);
}

.auth-paste-toggle:hover {
  color: var(--ui-ink, var(--text-0));
}

.auth-paste-arrow {
  display: inline-block;
  margin-left: 4px;
  transition: transform 300ms var(--ease-soft);
}

.auth-paste-arrow.open {
  transform: rotate(180deg);
}

.paste-enter-active,
.paste-leave-active {
  transition: opacity 300ms var(--ease-soft), transform 300ms var(--ease-soft);
}

.paste-enter-from,
.paste-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

.settings-field {
  display: block;
  margin-top: 14px;
  text-align: left;
}

.settings-label {
  display: block;
  margin-bottom: 8px;
  font-size: 11.5px;
  letter-spacing: 0.12em;
  color: var(--ui-sub, var(--text-2));
}

.settings-input {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
}

@keyframes auth-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes auth-qr-breathe {
  0%,
  100% {
    box-shadow: 0 0 0 1px var(--ui-line, rgba(255, 255, 255, 0.14)), 0 8px 32px rgba(0, 0, 0, 0.35);
  }
  50% {
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--cover-accent, #e879c6) 55%, transparent),
      0 8px 36px var(--cover-soft, var(--pink-weak));
  }
}

@keyframes auth-fade-in {
  from {
    opacity: 0;
  }
}

@keyframes auth-fade-up {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}

@keyframes auth-pop {
  from {
    opacity: 0;
    transform: scale(0.6);
  }
}

@media (prefers-reduced-motion: reduce) {
  .auth-qr-box.is-waiting,
  .auth-spinner,
  .auth-profile,
  .auth-qr-overlay,
  .auth-overlay-check {
    animation: none;
  }
}

.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--ui-line, var(--line));
  
  color: var(--ui-ink, var(--text-1));
}

/* 2.9.0 已扫待确认：明确视觉——勾选脉冲环 + 文字，不与成功态混淆 */
.auth-overlay-check.is-scanned{display:flex;flex-direction:column;align-items:center;gap:6px;
  animation:auth-scanned-pulse 1.6s var(--ease-soft) infinite}
.auth-overlay-check.is-scanned small{font-size:11px;line-height:1.5;letter-spacing:.14em;text-align:center}
.auth-qr-box.is-scanned{box-shadow:0 0 0 2px color-mix(in srgb,var(--cover-accent,#e879c6) 70%,transparent),0 18px 48px rgba(0,0,0,.5)}
@keyframes auth-scanned-pulse{0%,100%{transform:scale(1);opacity:.92}50%{transform:scale(1.07);opacity:1}}
@media (prefers-reduced-motion:reduce){.auth-overlay-check.is-scanned{animation:none}}

.auth-profile-actions{display:flex;gap:8px}
.sync-picker{margin-top:18px;border:1px solid var(--ui-line,rgba(255,255,255,.1));
  animation:auth-fade-up 360ms var(--ease-soft)}
.sync-picker-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:10px}
.sync-picker-head h3{margin:0;font-size:14px;font-weight:600;color:var(--ui-ink,var(--text-0))}
.sync-picker-platform{font-size:11.5px;color:var(--ui-sub,var(--text-2));font-variant-numeric:tabular-nums}
.sync-picker-state{display:flex;align-items:center;gap:10px;color:var(--ui-sub,var(--text-1));font-size:12.5px;padding:14px 2px}
.sync-spinner{width:18px;height:18px;border-width:2px}
.sync-retry{margin-left:10px}
.sync-list{list-style:none;margin:0;padding:0;max-height:300px;overflow-y:auto;scrollbar-gutter:stable}
.sync-item{display:grid;grid-template-columns:20px 40px minmax(0,1fr) auto;align-items:center;gap:12px;
  padding:0 10px;border-bottom:1px solid color-mix(in srgb,var(--ui-ink,#f4f6f5) 5%,transparent);border-radius:10px;cursor:pointer;
  transition:background var(--dur-press) var(--ease-soft)}
.sync-item:hover{background:color-mix(in srgb,var(--cover-accent,#e879c6) 10%,transparent)}

.sync-item input[type="checkbox"]{accent-color:var(--accent)}
.sync-cover{width:40px;height:40px;border-radius:8px;object-fit:cover;background:var(--ui-card,var(--bg-2))}
.sync-cover--empty{display:grid;place-items:center;font-family:var(--font-serif);color:var(--ui-faint,var(--text-3))}
.sync-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.sync-name{font-size:13px;color:var(--ui-ink,var(--text-0));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sync-sub{font-size:11.5px;color:var(--ui-sub,var(--text-2));font-variant-numeric:tabular-nums}
.sync-badge{font-size:10.5px;color:var(--cover-accent,var(--accent-strong));border:1px solid color-mix(in srgb,var(--cover-accent,#e879c6) 40%,transparent);
  border-radius:999px;padding:2px 8px;white-space:nowrap}
.sync-picker-foot{display:flex;align-items:center;gap:8px;margin-top:12px}
.sync-foot-spacer{flex:1}

/* ===== 设置重排：实底 / 分组卡 / 勾选重绘 ===== */
.settings-panel { border-radius: 26px; padding: 30px 30px 24px; }
.modal-title { font-size: 19px; font-weight: 600; letter-spacing: .06em; }

.auth-cards { gap: 14px; margin-top: 14px; }
.auth-card { border-radius: 20px; padding: 20px 18px; background: var(--ui-card, rgba(255,255,255,.045));
  border-color: var(--ui-line, rgba(255,255,255,.1)); }
.sync-picker { border-radius: 20px; padding: 18px; background: var(--ui-card, rgba(255,255,255,.04));
  border-color: var(--ui-line, rgba(255,255,255,.1)); }
.sync-item { height: 58px; border-bottom-color: color-mix(in srgb, var(--ui-ink, #f4f6f5) 6%, transparent); }
.sync-item.is-checked { background: color-mix(in srgb, var(--cover-accent, #e879c6) 16%, transparent);
  box-shadow: inset 3px 0 0 var(--cover-accent, var(--accent-strong)); }
.sync-item input[type="checkbox"] {
  appearance: none; -webkit-appearance: none; width: 21px; height: 21px; border-radius: 7px; margin: 0;
  border: 1.5px solid color-mix(in srgb, var(--ui-ink, #f4f6f5) 35%, transparent);
  background: color-mix(in srgb, var(--ui-ink, #f4f6f5) 6%, transparent); cursor: pointer;
  display: grid; place-items: center; transition: background .25s, border-color .25s;
}
.sync-item input[type="checkbox"]::after { content: '✓'; font-size: 13px; font-weight: 700; color: var(--cover-on-accent, var(--ui-invert-ink, #14181d));
  opacity: 0; transform: scale(.5); transition: opacity .2s, transform .25s var(--ease-out); }
.sync-item input[type="checkbox"]:checked { background: var(--cover-accent, var(--ui-invert-bg, #f2f5f3)); border-color: transparent; }
.sync-item input[type="checkbox"]:checked::after { opacity: 1; transform: scale(1); }
.settings-row { padding: 16px 4px 2px; font-size: 13px; }
.auth-paste-toggle { margin-top: 22px; font-size: 13px; }
</style>
