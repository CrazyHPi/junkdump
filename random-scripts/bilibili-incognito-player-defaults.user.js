// ==UserScript==
// @name         B站无痕播放器默认（关自动开播 / 关自动连播 / 护耳 / 弹幕设置）
// @namespace    https://github.com/the1812/Bilibili-Evolved
// @version      0.3.1
// @description  无痕/默认设置下，强制关闭播放器自动开播与自动连播；音量到 100% 降到 50%；并把弹幕默认设置改成自定义值
// @author       you
// @license      MIT
// @match        *://www.bilibili.com/video/*
// @match        *://www.bilibili.com/bangumi/play/*
// @match        *://www.bilibili.com/list/*
// @match        *://www.bilibili.com/medialist/play/*
// @match        *://www.bilibili.com/cheese/play/*
// @run-at       document-start
// @grant        unsafeWindow
// @noframes
// ==/UserScript==

(function () {
  'use strict'

  // ===== 可调参数 =====
  const TARGET_VOLUME = 0.5 // 护耳目标音量（0~1），默认 50%
  const EAR_THRESHOLD = 0.995 // 触发护耳的音量阈值（约 100%）
  const GESTURE_WINDOW = 1200 // 毫秒；播放前该时间内有播放器内手势则视为“用户主动播放”

  // 弹幕设置（B 站默认值 -> 我想要的值）
  // 只有当前值仍等于“默认值”时才会改成目标值；用户自己改过的（≠默认）保留不变
  const DM_DEFAULTS = {
    fullscreensync: true, // 弹幕随屏幕缩放（默认开）
    dmask: true, // 智能防挡弹幕（默认开）
    dmarea: 50, // 显示区域 50%
    opacity: 0.8, // 不透明度 80%
    fontsize: 1.0, // 弹幕字号 100%
  }
  const DM_TARGETS = {
    fullscreensync: false, // 关闭弹幕随屏幕缩放
    dmask: false, // 关闭智能防挡弹幕
    dmarea: 25, // 显示区域 25%
    opacity: 0.6, // 不透明度 60%
    fontsize: 0.85, // 弹幕字号 85%
  }

  // B 站默认 dmSetting（用于本机还没有 profile 时构造完整对象）
  const BASE_DM_SETTING = {
    status: true,
    dmSwitch: true,
    aiSwitch: true,
    aiLevel: 5,
    preventshade: false,
    dmask: true,
    typeScroll: true,
    typeTopBottom: true,
    typeColor: true,
    typeSpecial: true,
    opacity: 0.8,
    dmarea: 50,
    speedplus: 1,
    fontsize: 1,
    fullscreensync: true,
    speedsync: false,
    fontfamily: "SimHei, 'Microsoft JhengHei'",
    bold: true,
    fontborder: 0,
    seniorModeSwitch: 0,
    dmdensity: 1,
    dmSwitchState: 1,
    typeTop: true,
    typeBottom: true,
    subtitleProof: false,
  }
  // ====================

  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window
  const PROFILE_KEY = 'bpx_player_profile'

  const logged = new Set()
  function logOnce(key, message) {
    if (logged.has(key)) {
      return
    }
    logged.add(key)
    console.log('[B站无痕播放器默认] ' + message)
  }

  // ---------- 1. 配置持久化：写回 bpx_player_profile（让下次打开也生效） ----------
  function clampProfile(raw) {
    if (typeof raw !== 'string') {
      return raw
    }
    let obj
    try {
      obj = JSON.parse(raw)
    } catch (e) {
      return raw
    }
    if (!obj || typeof obj !== 'object') {
      return raw
    }
    let changed = false
    for (const key of ['media', 'video_status']) {
      const node = obj[key]
      if (node && typeof node === 'object' && node.autoplay !== false) {
        node.autoplay = false
        changed = true
      }
    }
    if (!obj.dmSetting || typeof obj.dmSetting !== 'object') {
      obj.dmSetting = {}
      changed = true
    }
    for (const key of Object.keys(DM_TARGETS)) {
      const current = obj.dmSetting[key]
      if (current === undefined || current === null || current === DM_DEFAULTS[key]) {
        if (obj.dmSetting[key] !== DM_TARGETS[key]) {
          obj.dmSetting[key] = DM_TARGETS[key]
          changed = true
        }
      }
    }
    return changed ? JSON.stringify(obj) : raw
  }

  const StorageProto = W.Storage && W.Storage.prototype
  const originSetItem = StorageProto ? StorageProto.setItem : null

  function forceProfileNow() {
    if (!originSetItem) {
      return
    }
    try {
      const raw = W.localStorage.getItem(PROFILE_KEY)
      if (!raw) {
        return
      }
      const next = clampProfile(raw)
      if (next !== raw) {
        originSetItem.call(W.localStorage, PROFILE_KEY, next)
      }
    } catch (e) {
      /* ignore */
    }
  }

  if (StorageProto && originSetItem) {
    StorageProto.setItem = function (key, value) {
      if (key === PROFILE_KEY) {
        value = clampProfile(value)
      }
      return originSetItem.call(this, key, value)
    }
  }
  forceProfileNow()

  // ---------- 2. 手势跟踪 ----------
  const PLAYER_AREA =
    '.bpx-player-container, #bilibili-player, .bpx-player-primary-area, .bilibili-player-video'
  let lastGestureAt = 0
  window.addEventListener(
    'pointerdown',
    function (e) {
      const t = e.target
      if (t && t.closest && t.closest(PLAYER_AREA)) {
        lastGestureAt = Date.now()
      }
    },
    true,
  )
  window.addEventListener(
    'keydown',
    function (e) {
      const isPlayKey = e.code === 'Space' || e.key === 'k' || e.key === 'K'
      // 播放键不限制焦点区域，避免用空格/K 播放时被误判为“自动开播”而暂停
      if (isPlayKey) {
        lastGestureAt = Date.now()
      }
    },
    true,
  )

  const VOLUME_AREA =
    '.bpx-player-ctrl-volume, .bpx-player-ctrl-volume-icon, .bpx-player-ctrl-volume-box, .bpx-player-volume, .bui-slider'
  let lastVolumeGestureAt = 0
  window.addEventListener(
    'pointerdown',
    function (e) {
      const t = e.target
      if (t && t.closest && t.closest(VOLUME_AREA)) {
        lastVolumeGestureAt = Date.now()
      }
    },
    true,
  )
  window.addEventListener(
    'keydown',
    function (e) {
      const t = e.target
      if (
        (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
        t &&
        t.closest &&
        t.closest(PLAYER_AREA)
      ) {
        lastVolumeGestureAt = Date.now()
      }
    },
    true,
  )

  // ---------- 3. 播放器 API 封装 ----------
  function getPlayer() {
    return W.player || W.playerRaw || null
  }
  function getAbortKind() {
    const nano = W.nano
    const v = nano && nano.HandoffKind ? nano.HandoffKind.Abort : undefined
    // 实测 HandoffKind.Abort = 2；nano 不可用时用固定值兜底
    return typeof v === 'number' ? v : 2
  }
  function readProfile() {
    try {
      const raw = W.localStorage.getItem(PROFILE_KEY)
      return raw ? JSON.parse(raw) : null
    } catch (e) {
      return null
    }
  }
  function getPersistedVolume() {
    const profile = readProfile()
    if (profile && profile.media && typeof profile.media.volume === 'number') {
      return profile.media.volume
    }
    return null
  }

  /** 合并弹幕设置：默认值/缺失/已是目标值 -> 目标值；用户自定义值保留 */
  function buildDmSetting() {
    const profile = readProfile()
    const base = Object.assign(
      {},
      BASE_DM_SETTING,
      (profile && profile.dmSetting) || {},
    )
    const merged = Object.assign({}, base)
    for (const key of Object.keys(DM_TARGETS)) {
      const current = merged[key]
      if (
        current === undefined ||
        current === null ||
        current === DM_DEFAULTS[key] ||
        current === DM_TARGETS[key]
      ) {
        merged[key] = DM_TARGETS[key]
      }
    }
    return merged
  }

  function applyDanmaku(player) {
    if (!player || typeof player.setDanmakuSetting !== 'function') {
      return false
    }
    try {
      player.setDanmakuSetting(buildDmSetting())
      return true
    } catch (e) {
      return false
    }
  }

  function setHandoffAbort(player) {
    const abort = getAbortKind()
    if (abort === undefined || typeof player.setHandoff !== 'function') {
      return false
    }
    try {
      if (typeof player.getHandoff === 'function' && player.getHandoff() === abort) {
        return true
      }
      player.setHandoff(abort)
      return true
    } catch (e) {
      return false
    }
  }

  /** 关闭右上角“自动连播”开关（Vue 的 continuousPlay） */
  function disableContinuousPlay() {
    try {
      const app = document.getElementById('app')
      const vm = app && (app.__vue__ || (app.__vue_app__ && app.__vue_app__._instance))
      if (vm && typeof vm.setContinuousPlay === 'function') {
        if (vm.continuousPlay !== false) {
          vm.setContinuousPlay(false)
        }
        return true
      }
    } catch (e) {
      /* ignore */
    }
    return false
  }

  function capVolume(player, video) {
    try {
      if (player && typeof player.setVolume === 'function') {
        player.setVolume(TARGET_VOLUME)
      }
    } catch (e) {
      /* ignore */
    }
    try {
      if (video && typeof video.volume === 'number' && video.volume > TARGET_VOLUME + 0.001) {
        video.volume = TARGET_VOLUME
      }
    } catch (e) {
      /* ignore */
    }
  }

  function earShouldCap() {
    const saved = getPersistedVolume()
    return saved === null || saved >= EAR_THRESHOLD - 0.005
  }

  function getVideoKey(player) {
    try {
      if (player && typeof player.getManifest === 'function') {
        const m = player.getManifest()
        if (m) {
          return String(m.aid || '') + ':' + String(m.cid || '') + ':' + String(m.bvid || '')
        }
      }
    } catch (e) {
      /* ignore */
    }
    return location.href
  }

  // ---------- 4. 视频元素监听 ----------
  const VIDEO_SELECTOR =
    '.bpx-player-video-wrap video, #bilibili-player video, .bilibili-player-video video, bwp-video'
  const attachedVideos = new WeakSet()
  let currentVideo = null

  function safePause(video) {
    try {
      if (video && typeof video.pause === 'function') {
        video.pause()
      }
    } catch (e) {
      /* ignore */
    }
    try {
      const player = getPlayer()
      if (player && typeof player.pause === 'function') {
        player.pause()
      }
    } catch (e) {
      /* ignore */
    }
  }

  function attachVideo(video) {
    if (!video || attachedVideos.has(video)) {
      return
    }
    attachedVideos.add(video)

    video.addEventListener(
      'volumechange',
      function () {
        const v = video.volume
        if (typeof v !== 'number' || v < EAR_THRESHOLD) {
          return
        }
        const userDriven = Date.now() - lastVolumeGestureAt < 2000
        if (userDriven || earShouldCap()) {
          capVolume(getPlayer(), video)
          logOnce('volume', '音量到 100% 已降到 ' + Math.round(TARGET_VOLUME * 100) + '%')
        }
      },
      true,
    )

    video.addEventListener(
      'play',
      function () {
        if (Date.now() - lastGestureAt > GESTURE_WINDOW) {
          safePause(video)
          logOnce('autoplay-play', '已阻止自动开播')
        }
      },
      true,
    )

    // 视频结束时再兜底一次，防止 B 站自动切下一个
    video.addEventListener(
      'ended',
      function () {
        const player = getPlayer()
        if (player) {
          try {
            player.setHandoff(getAbortKind())
          } catch (err) {
            /* ignore */
          }
        }
        disableContinuousPlay()
      },
      true,
    )
  }

  // ---------- 5. 主循环 ----------
  let lastDmKey = ''
  let lastDmAppliedAt = 0

  function applyDanmakuWithRetry(player, key) {
    const attempt = function () {
      const p = getPlayer()
      if (!p || getVideoKey(p) !== key) {
        return
      }
      if (applyDanmaku(p)) {
        logOnce('dm:' + key, '已应用弹幕设置（显示区域 25% / 不透明度 60% / 字号 85% / 关随屏幕缩放 / 关智能防挡）')
      }
    }
    attempt()
    setTimeout(attempt, 1200)
    setTimeout(attempt, 3000)
  }

  function tick() {
    const video = document.querySelector(VIDEO_SELECTOR)
    if (video) {
      currentVideo = video
      attachVideo(video)
    }
    const player = getPlayer()
    if (!player) {
      return
    }

    // 关自动开播
    try {
      if (
        typeof player.getAutoplay === 'function' &&
        typeof player.setAutoplay === 'function' &&
        player.getAutoplay() !== false
      ) {
        player.setAutoplay(false)
        logOnce('autoplay', '已关闭自动开播')
      }
    } catch (e) {
      /* ignore */
    }

    // 关自动连播（播放方式=播完暂停）
    if (setHandoffAbort(player)) {
      logOnce('handoff', '已关闭自动连播')
    }
    // 关自动连播（右上角连播开关）
    if (disableContinuousPlay()) {
      logOnce('continuous', '已关闭自动连播开关')
    }

    // 护耳：只有“已保存音量本来就是 100% 或没有保存值”时才压到 50%
    try {
      const vol =
        typeof player.getVolume === 'function'
          ? player.getVolume()
          : video
            ? video.volume
            : null
      if (typeof vol === 'number' && vol >= EAR_THRESHOLD && earShouldCap()) {
        capVolume(player, video)
        logOnce('volume', '音量到 100% 已降到 ' + Math.round(TARGET_VOLUME * 100) + '%')
      }
    } catch (e) {
      /* ignore */
    }

    // 弹幕设置：每个视频应用一次（换视频时重新应用）
    const key = getVideoKey(player)
    if (key !== lastDmKey) {
      lastDmKey = key
      lastDmAppliedAt = Date.now()
      applyDanmakuWithRetry(player, key)
    }
    void lastDmAppliedAt
  }

  function start() {
    tick()
    setInterval(tick, 800)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  } else {
    start()
  }
})()
