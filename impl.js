/**
 * dsh-card-notify - reminder cards drawn by the plugin itself.
 *
 * Why not a toast: on Windows an unpackaged app's toast can be accepted by the
 * platform (it even lands in the notification database) and still never show a
 * banner — focus assist, hardened notification settings, or an ACL-locked
 * PushNotifications key all do that silently. A self-drawn always-on-top window
 * is not subject to any of it.
 *
 * @module dsh-card-notify/impl
 */

import { spawn } from 'node:child_process'
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(new URL('./popup.ps1', import.meta.url))

const LOG_PATH = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-card-notify.log')

const DEFAULTS = {
  enabled: true,
  durationMs: 8000,
  idleGraceMs: 3000,
  sound: true,
  showOnComplete: true,
  completeOnlyWhenBackground: true,
  showOnError: true,
  showOnQuestion: true,
  persistOnQuestion: true,
  showOnApproval: true,
  persistOnApproval: true,
  bottomOffsetPx: 120,
  backgroundColor: '#1E2129',
  accentColor: '#4D6BFE',
  titleColor: '#EBEEF5',
  bodyColor: '#A0A8B8',
  closeColor: '#828A98',
}

/** Diagnostics land here; a reminder must never throw because logging failed. */
export function log(message) {
  try {
    appendFileSync(LOG_PATH, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // ignore
  }
}

function resolveConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const resolved = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS)) {
    const value = source[key]
    if (value === undefined || value === null) continue
    if (typeof DEFAULTS[key] === 'boolean') {
      if (typeof value === 'boolean') resolved[key] = value
      continue
    }
    if (typeof DEFAULTS[key] === 'string') {
      if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) resolved[key] = value.trim()
      continue
    }
    if (typeof value === 'number' && Number.isFinite(value)) resolved[key] = value
  }
  return resolved
}

/** Best-effort session title through the optional sessionQuery service. */
async function sessionTitle(ctx, sessionId) {
  try {
    const query = ctx.get('sessionQuery')
    if (query === undefined || typeof query.readTitle !== 'function' || typeof sessionId !== 'string') return ''
    const snapshot = await query.readTitle(sessionId)
    const candidates = [snapshot?.title, snapshot?.record?.title, snapshot?.folded?.title]
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim()
    }
  } catch {
    // Fall through to the generic heading.
  }
  return ''
}

function formatDuration(ms) {
  const total = Math.max(1, Math.round(ms / 1000))
  if (total < 60) return `${total} 秒`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return seconds === 0 ? `${minutes} 分钟` : `${minutes} 分 ${seconds} 秒`
  const hours = Math.floor(minutes / 60)
  return `${hours} 小时 ${minutes % 60} 分`
}

function nonEmptyText(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * Localized approval reason from displayReason, falling back to reason and
 * then English displayReason. Prefer Chinese locales, then any zh-* key.
 */
function approvalReason(request) {
  const display = request?.displayReason
  if (display && typeof display === 'object') {
    const preferred = ['zh-CN', 'zh-Hans', 'zh', 'zh_CN', 'zh-Hans-CN', 'zh-TW', 'zh-Hant', 'zh_Hans']
    for (const key of preferred) {
      if (nonEmptyText(display[key])) return display[key].trim()
    }
    for (const [key, value] of Object.entries(display)) {
      if (key.toLowerCase().startsWith('zh') && nonEmptyText(value)) return value.trim()
    }
  }
  if (nonEmptyText(request?.reason)) return request.reason.trim()
  if (display && typeof display === 'object' && nonEmptyText(display.en)) return display.en.trim()
  if (display && typeof display === 'object') {
    for (const value of Object.values(display)) {
      if (nonEmptyText(value)) return value.trim()
    }
  }
  return ''
}

function summarizeReason(text) {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  const chars = Array.from(collapsed)
  const limit = 50
  return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : collapsed
}

const TOOL_LABELS = {
  pwsh: 'PowerShell 命令',
  powershell: 'PowerShell 命令',
  bash: '终端命令',
  shell: '终端命令',
  apply_patch: '修改文件',
  write: '写入文件',
  edit: '编辑文件',
  read: '读取文件',
  glob: '查找文件',
  grep: '搜索文件内容',
  web_search: '搜索网页',
  web_fetch: '获取网页',
  read_image: '读取图片',
  todo_write: '更新任务清单',
  plugin_manager: '管理插件',
  subagent: '子代理任务',
  subagent_fork: '子代理任务',
  workflow: '工作流',
  skill: '加载技能',
  present: '展示文件',
}

function toolLabel(toolName) {
  if (typeof toolName !== 'string') return '未知工具'
  const name = toolName.trim()
  if (name === '') return '未知工具'
  return TOOL_LABELS[name] ?? TOOL_LABELS[name.toLowerCase()] ?? name
}

/**
 * Draw one card. Returns the spawn decision as a string for logging and tests.
 * Set DSH_CARD_NOTIFY_DRY_RUN=1 to log without drawing (used by the test suite).
 * options.clickFile + options.sessionId let a body click open that Session in the UI.
 */
export function drawCard(config, title, body, stackIndex = 0, options = {}) {
  const resolved = resolveConfig(config)
  if (!resolved.enabled) return 'disabled'

  if (process.platform !== 'win32') {
    log('skip :: not Windows')
    return 'unsupported-platform'
  }

  const opts = options && typeof options === 'object' ? options : {}
  const persistent = opts.persistent === true
  const onlyWhenBackground = opts.onlyWhenBackground === true
  const clickFile = typeof opts.clickFile === 'string' ? opts.clickFile : ''
  const sessionId = typeof opts.sessionId === 'string' ? opts.sessionId : ''
  const logBody = String(body).replace(/\r?\n/g, ' | ')

  if (process.env.DSH_CARD_NOTIFY_DRY_RUN === '1') {
    log(`dry-run :: ${title} :: ${logBody} :: index=${stackIndex} :: persistent=${persistent} :: onlyWhenBackground=${onlyWhenBackground} :: bottomOffsetPx=${resolved.bottomOffsetPx} :: card=${resolved.backgroundColor}/${resolved.accentColor}/${resolved.titleColor}/${resolved.bodyColor}/${resolved.closeColor}`)
    return 'dry-run'
  }

  const env = {
    ...process.env,
    CARD_TITLE: title,
    CARD_BODY: body,
    CARD_DURATION: persistent ? '0' : String(resolved.durationMs),
    CARD_SOUND: resolved.sound ? '1' : '0',
    CARD_INDEX: String(stackIndex),
    CARD_ONLY_WHEN_BACKGROUND: onlyWhenBackground ? '1' : '0',
    CARD_BOTTOM_OFFSET_PX: String(resolved.bottomOffsetPx),
    CARD_BACKGROUND: resolved.backgroundColor,
    CARD_ACCENT: resolved.accentColor,
    CARD_TITLE_COLOR: resolved.titleColor,
    CARD_BODY_COLOR: resolved.bodyColor,
    CARD_CLOSE_COLOR: resolved.closeColor,
  }
  if (clickFile !== '') {
    env.CARD_CLICK_FILE = clickFile
    env.CARD_SESSION_ID = sessionId
  }

  log(`spawn :: ${title} :: ${logBody} :: index=${stackIndex} :: persistent=${persistent} :: onlyWhenBackground=${onlyWhenBackground} :: bottomOffsetPx=${resolved.bottomOffsetPx} :: card=${resolved.backgroundColor}/${resolved.accentColor}/${resolved.titleColor}/${resolved.bodyColor}/${resolved.closeColor}`)

  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    try {
      if (typeof opts.onExit === 'function') opts.onExit()
    } catch {
      // ignore
    }
  }

  try {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', SCRIPT_PATH],
      { env, stdio: 'ignore', windowsHide: true, detached: false },
    )
    child.on('error', (error) => {
      log(`spawn error :: ${String(error?.message ?? error)}`)
      finish()
    })
    child.on('exit', (code) => {
      if (code === 3) log('spawn skipped :: DSH in foreground')
      else log(`spawn exit :: code=${code}`)
      finish()
    })
    child.unref()
    try {
      if (typeof opts.onSpawn === 'function') opts.onSpawn(child)
    } catch {
      // ignore
    }
    return 'spawned'
  } catch (error) {
    log(`spawn threw :: ${String(error?.message ?? error)}`)
    finish()
    return 'failed'
  }
}

/** Self-test helper: draw one card immediately, no event needed. */
export function notifyTest(title = 'DSH 卡片自检', body = '看到这张卡片说明提醒通道正常。', overrides = {}) {
  return drawCard(overrides, title, body, 0)
}

export function apply(ctx, config) {
  const baseConfig = resolveConfig(config)

  if (process.platform !== 'win32') {
    log('non-Windows platform: cards stay disabled')
    return () => {}
  }

  log(`apply start :: ${SCRIPT_PATH}`)

  try {
    /** sessionId -> when its current turn started running. */
    const turnStarted = new Map()
    /** sessionId -> pending idle timer. */
    const idleTimers = new Map()
    /** sessionId -> its current running interval ended in an error. */
    const failedSessions = new Set()
    /** id -> { index, child, exited, killRequested } for live card processes. */
    const liveCards = new Map()
    let nextCardId = 1
    /** The session touched most recently, for events that carry no agent. */
    let lastActiveSessionId = ''
    /** Latest Session a clicked card asked the Web client to open. */
    let pendingOpenSessionId = ''
    let sessionRouteReady = false
    let clickDirReady = false
    let disposeOpenRoute = null
    let clickDir = ''
    let clickPoll = null
    let disposed = false

    const stopSessionNavigation = () => {
      if (clickPoll !== null) {
        clearInterval(clickPoll)
        clickPoll = null
      }
      if (disposeOpenRoute !== null) {
        try { disposeOpenRoute() } catch { /* ignore */ }
        disposeOpenRoute = null
      }
      if (clickDir !== '') {
        try { rmSync(clickDir, { recursive: true, force: true }) } catch { /* ignore */ }
        clickDir = ''
      }
      pendingOpenSessionId = ''
      sessionRouteReady = false
      clickDirReady = false
    }

    /** Read a session id written by a card body click and hand it to the Web client. */
    const pollClickDir = () => {
      if (disposed || clickDir === '') return
      let entries
      try {
        entries = readdirSync(clickDir)
      } catch {
        return
      }
      for (const entry of entries) {
        if (!entry.endsWith('.click')) continue
        const file = join(clickDir, entry)
        try {
          const sessionId = readFileSync(file, 'utf8').trim()
          if (sessionId === '') continue
          rmSync(file, { force: true })
          pendingOpenSessionId = sessionId
          log(`open requested :: session=${sessionId}`)
        } catch {
          // The card may still be writing the file; retry on the next tick.
        }
      }
    }

    /**
     * Register the Web GUI route and click-signal directory. The browser half
     * polls GET /dsh-card-notify/open and calls ctx.uiWorkspace.openSession.
     */
    const ensureSessionNavigation = () => {
      if (disposed) return
      if (process.env.DSH_CARD_NOTIFY_DRY_RUN === '1') return
      if (typeof ctx.get !== 'function') return
      const webServer = ctx.get('webServer')
      if (webServer === undefined || typeof webServer.register !== 'function') return
      if (!sessionRouteReady) {
        try {
          disposeOpenRoute = webServer.register({
            kind: 'exact',
            path: '/dsh-card-notify/open',
            handler: (request, response) => {
              if (request.method !== 'GET') {
                response.statusCode = 405
                response.setHeader('Allow', 'GET')
                response.end()
                return
              }
              const sessionId = pendingOpenSessionId
              pendingOpenSessionId = ''
              response.statusCode = 200
              response.setHeader('Content-Type', 'application/json; charset=utf-8')
              response.setHeader('Cache-Control', 'no-store')
              response.end(JSON.stringify({ sessionId }))
            },
          })
          sessionRouteReady = true
        } catch (error) {
          log(`session route failed :: ${String(error?.message ?? error)}`)
          return
        }
      }
      if (!clickDirReady) {
        try {
          clickDir = mkdtempSync(join(tmpdir(), 'dsh-card-notify-'))
          clickPoll = setInterval(pollClickDir, 150)
          if (typeof clickPoll.unref === 'function') clickPoll.unref()
          clickDirReady = true
          log('session navigation ready')
        } catch (error) {
          log(`click dir failed :: ${String(error?.message ?? error)}`)
          clickDir = ''
          return
        }
      }
    }

    const reserveStackIndex = () => {
      const used = new Set()
      for (const card of liveCards.values()) used.add(card.index)
      for (let i = 0; i <= 4; i += 1) if (!used.has(i)) return i
      return 4
    }

    const closeCardRecord = (record, id) => {
      if (record.exited || record.killRequested) return
      record.killRequested = true
      if (record.child === null) return
      try {
        log(`close requested :: id=${id} index=${record.index}`)
        record.child.kill()
      } catch (error) {
        log(`close failed :: id=${id} :: ${String(error?.message ?? error)}`)
      }
    }

    const closeAllCards = (reason) => {
      let closed = 0
      for (const [id, record] of liveCards) {
        if (record.exited || record.killRequested) continue
        if (record.child === null) continue
        closeCardRecord(record, id)
        closed += 1
      }
      liveCards.clear()
      if (closed > 0) log(`closed cards :: ${reason} :: count=${closed}`)
    }

    /** Draw one card and keep its process reachable so a resolved request can close it. */
    const spawnManagedCard = (runtimeConfig, title, body, persistent, onlyWhenBackground, sessionId) => {
      if (disposed) return null
      const id = nextCardId
      nextCardId += 1
      const index = reserveStackIndex()
      const record = { index, child: null, exited: false, killRequested: false }
      liveCards.set(id, record)
      const targetSession = typeof sessionId === 'string' ? sessionId : ''
      if (targetSession !== '') ensureSessionNavigation()
      const clickFile = clickDir !== '' && targetSession !== '' ? join(clickDir, `card-${id}.click`) : ''

      const finish = () => {
        if (record.exited) return
        record.exited = true
        liveCards.delete(id)
      }

      const result = drawCard(runtimeConfig, title, body, index, {
        persistent,
        onlyWhenBackground,
        sessionId: clickFile === '' ? '' : targetSession,
        clickFile,
        onSpawn: (child) => { record.child = child },
        onExit: finish,
      })

      if (result === 'spawned') {
        return { id, close: () => closeCardRecord(record, id) }
      }

      liveCards.delete(id)
      if (result === 'dry-run') {
        return {
          id,
          close: () => {
            if (record.exited) return
            record.exited = true
            log(`card close :: dry-run :: ${title}`)
          },
        }
      }
      return null
    }

    const clearIdleTimer = (sessionId) => {
      const timer = idleTimers.get(sessionId)
      if (timer === undefined) return
      clearTimeout(timer)
      idleTimers.delete(sessionId)
    }

    const fire = async (runtimeConfig, sessionId, message, fallbackTitle, cardOptions = {}) => {
      if (disposed || !runtimeConfig.enabled) return null
      try {
        const title = (await sessionTitle(ctx, sessionId)) || fallbackTitle
        if (disposed) return null
        if (typeof cardOptions.shouldSkip === 'function' && cardOptions.shouldSkip()) return null
        return spawnManagedCard(
          runtimeConfig,
          title,
          message,
          cardOptions.persistent === true,
          cardOptions.onlyWhenBackground === true,
          sessionId,
        )
      } catch (error) {
        log(`card error :: ${String(error?.message ?? error)}`)
        return null
      }
    }

    ctx.on('api-session/activity', (sessionId) => {
      if (typeof sessionId === 'string' && sessionId !== '') lastActiveSessionId = sessionId
    })
    log('registered :: api-session/activity')

    ctx.on('agent/status', (payload) => {
      const sessionId = payload?.agent?.id
      if (typeof sessionId !== 'string' || sessionId === '') return
      const status = payload?.status

      if (status === 'running') {
        clearIdleTimer(sessionId)
        failedSessions.delete(sessionId)
        turnStarted.set(sessionId, Date.now())
        lastActiveSessionId = sessionId
        return
      }

      if (status !== 'idle') return
      lastActiveSessionId = sessionId

      clearIdleTimer(sessionId)
      const timer = setTimeout(() => {
        idleTimers.delete(sessionId)
        const started = turnStarted.get(sessionId)
        turnStarted.delete(sessionId)
        if (failedSessions.delete(sessionId)) {
          log(`completion suppressed :: error :: session=${sessionId}`)
          return
        }
        if (!baseConfig.showOnComplete) return
        const elapsed = typeof started === 'number' ? ` · 用时 ${formatDuration(Date.now() - started)}` : ''
        void fire(baseConfig, sessionId, `任务完成${elapsed}，可以回来查看结果了。`, 'DeepSeek Harness', {
          onlyWhenBackground: baseConfig.completeOnlyWhenBackground,
        })
      }, baseConfig.idleGraceMs)
      if (typeof timer.unref === 'function') timer.unref()
      idleTimers.set(sessionId, timer)
    })
    log('registered :: agent/status')

    ctx.on('agent/error', (payload) => {
      const sessionId = typeof payload?.agent?.id === 'string' && payload.agent.id !== ''
        ? payload.agent.id
        : lastActiveSessionId
      if (sessionId !== '') failedSessions.add(sessionId)
      if (!baseConfig.showOnError) return
      const raw = payload?.error
      const message = typeof raw?.message === 'string' && raw.message !== ''
        ? raw.message.slice(0, 120)
        : '有一轮执行失败，请查看会话详情。'
      void fire(
        baseConfig,
        sessionId,
        `执行出错 · ${message}`,
        'DeepSeek Harness',
      )
    })
    log('registered :: agent/error')

    const onWaiting = (event, enabled, heading, describe, persistKey) => {
      const listener = (request, next) => {
        let onResolved = null
        let resolvedState = null
        try {
          if (enabled(baseConfig)) {
            const sessionId = request?.agent?.id
            const text = describe(request)
            const persistent = baseConfig[persistKey] === true
            log(`event :: ${event}`)

            resolvedState = { resolved: false, handle: null }
            onResolved = () => {
              if (resolvedState.resolved) return
              resolvedState.resolved = true
              log(`resolved :: ${event}`)
              if (resolvedState.handle !== null) resolvedState.handle.close()
            }

            const signal = request?.signal
            if (signal && typeof signal.addEventListener === 'function') {
              signal.addEventListener('abort', onResolved, { once: true })
            }

            const cardPromise = fire(
              baseConfig,
              typeof sessionId === 'string' ? sessionId : lastActiveSessionId,
              `${heading} · ${text}`,
              'DeepSeek Harness',
              { persistent, shouldSkip: () => resolvedState.resolved },
            )
            Promise.resolve(cardPromise)
              .then((handle) => {
                resolvedState.handle = handle
                if (resolvedState.resolved && handle !== null) handle.close()
              })
              .catch((error) => log(`card error :: ${event} :: ${String(error?.message ?? error)}`))
          }
        } catch (error) {
          log(`listener error :: ${event} :: ${String(error?.message ?? error)}`)
        }

        let outcome
        try {
          outcome = typeof next === 'function' ? next() : undefined
        } catch (error) {
          if (onResolved !== null) onResolved()
          throw error
        }

        if (onResolved !== null && outcome && typeof outcome.then === 'function') {
          outcome.then(onResolved, onResolved)
        }
        return outcome
      }

      try {
        ctx.on(event, listener, { prepend: true })
        log(`registered :: ${event}`)
        return
      } catch {
        // Older loader signature takes a boolean instead of an options object.
      }
      try {
        ctx.on(event, listener, true)
        log(`registered legacy-boolean :: ${event}`)
      } catch (error) {
        log(`legacy boolean rejected :: ${event} :: ${String(error?.message ?? error)}`)
        ctx.on(event, listener)
        log(`registered plain :: ${event}`)
      }
    }

    onWaiting(
      'approval/request',
      (cfg) => cfg.showOnApproval,
      '需要你确认权限',
      (request) => {
        const tool = toolLabel(request?.toolName)
        const reason = summarizeReason(approvalReason(request))
        return reason === '' ? tool : `${tool}\n原因：${reason}`
      },
      'persistOnApproval',
    )

    onWaiting(
      'user-questions/request',
      (cfg) => cfg.showOnQuestion,
      '正在等待你的选择',
      (request) => {
        const questions = Array.isArray(request?.questions) ? request.questions : []
        const first = questions[0]
        if (first === undefined) return '有一条待回答的问题'
        const head = typeof first.header === 'string' && first.header !== '' ? `${first.header}：` : ''
        const text = typeof first.question === 'string' ? first.question : ''
        const more = questions.length > 1 ? `（共 ${questions.length} 项）` : ''
        return `${head}${text}${more}`.slice(0, 120)
      },
      'persistOnQuestion',
    )

    ensureSessionNavigation()

    const onProcessExit = () => {
      disposed = true
      stopSessionNavigation()
      closeAllCards('process-exit')
    }
    process.once('exit', onProcessExit)

    log('apply done')

    return () => {
      disposed = true
      process.off('exit', onProcessExit)
      stopSessionNavigation()
      for (const timer of idleTimers.values()) clearTimeout(timer)
      idleTimers.clear()
      turnStarted.clear()
      failedSessions.clear()
      closeAllCards('plugin-dispose')
      log('disposed')
    }
  } catch (error) {
    log(`apply FAILED :: ${String(error?.stack ?? error)}`)
    throw error
  }
}

/**
 * Settings document for the row form. The peer is optional: when it cannot be
 * resolved the plugin still runs from the profile config and simply offers no
 * form. Forwarded by the stable entry as `Config`.
 */
export let Config

try {
  const schemastery = (await import('@deepseek-ai/schemastery')).default
  Config = schemastery.object({
    enabled: schemastery.boolean().default(true).description('总开关'),
    durationMs: schemastery.number().default(8000).min(1200).max(60000).description('完成/错误卡片停留时长（毫秒）'),
    idleGraceMs: schemastery.number().default(3000).min(0).max(60000).description('空闲多久才算“完成”（毫秒）'),
    sound: schemastery.boolean().default(true).description('播放提示音'),
    showOnComplete: schemastery.boolean().default(true).description('任务完成时提醒'),
    completeOnlyWhenBackground: schemastery.boolean().default(true).description('仅在 DSH 不在前台时弹完成提醒'),
    showOnError: schemastery.boolean().default(true).description('执行出错时提醒'),
    showOnQuestion: schemastery.boolean().default(true).description('等待你作答时提醒'),
    persistOnQuestion: schemastery.boolean().default(true).description('提问卡片常驻到回答完成或手动关闭'),
    showOnApproval: schemastery.boolean().default(true).description('等待你批准时提醒'),
    persistOnApproval: schemastery.boolean().default(true).description('审批卡片常驻到处理完成或手动关闭'),
    bottomOffsetPx: schemastery.number().default(120).min(0).max(600).description('卡片底边距屏幕底部的像素'),
    backgroundColor: schemastery.string().default('#1E2129').description('卡片背景色（#RRGGBB）'),
    accentColor: schemastery.string().default('#4D6BFE').description('左侧强调条颜色（#RRGGBB）'),
    titleColor: schemastery.string().default('#EBEEF5').description('标题文字颜色（#RRGGBB）'),
    bodyColor: schemastery.string().default('#A0A8B8').description('正文文字颜色（#RRGGBB）'),
    closeColor: schemastery.string().default('#828A98').description('关闭按钮颜色（#RRGGBB）'),
  })
} catch {
  Config = undefined
}
