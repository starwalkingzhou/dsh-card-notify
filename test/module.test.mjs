import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Keep the suite silent: drawCard logs instead of spawning a real window.
process.env.DSH_CARD_NOTIFY_DRY_RUN = '1'
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-card-notify-test-'))

const logFile = join(process.env.DSH_HOME, 'dsh-card-notify.log')
const clearLog = () => writeFileSync(logFile, '')
const readLog = () => readFileSync(logFile, 'utf8')

const mod = await import('../index.js')

/** Minimal Cordis-like context: records listeners, no services. */
function fakeCtx() {
  const listeners = new Map()
  return {
    listeners,
    on(event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
      return () => {}
    },
    get() {
      return undefined
    },
    effect(fn) {
      return fn()
    },
  }
}

test('exports the loader contract', () => {
  assert.equal(mod.name, 'dsh-card-notify')
  assert.equal(typeof mod.apply, 'function')
  assert.equal(typeof mod.notifyTest, 'function')
})

test('registers the four reminder events plus session activity', () => {
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, {})
  const events = [...ctx.listeners.keys()].sort()
  assert.deepEqual(events, [
    'agent/error',
    'agent/status',
    'api-session/activity',
    'approval/request',
    'user-questions/request',
  ])
  assert.equal(typeof dispose, 'function')
  dispose()
})

test('the question listener delegates down the waterfall and draws a card', () => {
  const ctx = fakeCtx()
  mod.apply(ctx, { sound: false, durationMs: 2000 })
  const [listener] = ctx.listeners.get('user-questions/request')

  let called = false
  const answer = listener(
    { questions: [{ header: '标题', question: '问题正文' }], agent: { id: 'session-1' } },
    () => {
      called = true
      return 'next-answer'
    },
  )

  assert.equal(called, true, 'next() must always be called')
  assert.equal(answer, 'next-answer', 'the waterfall answer must pass through unchanged')
})

test('a disabled plugin draws nothing', async () => {
  const { drawCard } = await import('../impl.js')
  assert.equal(drawCard({ enabled: false }, 'title', 'body'), 'disabled')
})

test('the self-test helper reports its delivery decision', () => {
  assert.equal(mod.notifyTest('标题', '正文'), 'dry-run')
})

test('approval reminders can be switched off', () => {
  const ctx = fakeCtx()
  mod.apply(ctx, { showOnApproval: false })
  const [listener] = ctx.listeners.get('approval/request')
  let called = false
  listener({ toolName: 'pwsh' }, () => {
    called = true
  })
  assert.equal(called, true, 'next() must still run when the reminder is off')
})

test('approval cards persist and close when the request resolves', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { sound: false })
  const [listener] = ctx.listeners.get('approval/request')

  let resolveRequest
  const pending = new Promise((resolve) => { resolveRequest = resolve })
  const returned = listener(
    { toolName: 'pwsh', agent: { id: 'session-1' } },
    () => pending,
  )

  assert.equal(returned, pending, 'the waterfall promise must pass through unchanged')
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /dry-run :: .* :: index=\d+ :: persistent=true/)
  assert.doesNotMatch(readLog(), /resolved :: approval\/request/)

  resolveRequest('allowed-once')
  await new Promise((resolve) => setTimeout(resolve, 25))
  const log = readLog()
  assert.match(log, /resolved :: approval\/request/)
  assert.match(log, /card close :: dry-run/)
  dispose()
})

test('approval persistence can be disabled per event', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { persistOnApproval: false, durationMs: 2000 })
  const [listener] = ctx.listeners.get('approval/request')

  let resolveRequest
  const pending = new Promise((resolve) => { resolveRequest = resolve })
  listener({ toolName: 'pwsh' }, () => pending)

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /dry-run :: .* :: persistent=false/)

  resolveRequest('rejected')
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /resolved :: approval\/request/)
  dispose()
})

test('question cards also stay until the answer resolves', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { persistOnQuestion: true })
  const [listener] = ctx.listeners.get('user-questions/request')

  let resolveRequest
  const pending = new Promise((resolve) => { resolveRequest = resolve })
  listener(
    { questions: [{ header: '标题', question: '问题正文' }], agent: { id: 'session-2' } },
    () => pending,
  )

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /dry-run :: .* :: persistent=true/)
  assert.match(readLog(), /正在等待你的选择/)

  resolveRequest({ answers: [] })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /resolved :: user-questions\/request/)
  dispose()
})

test('completion reminders use background-only mode by default', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { idleGraceMs: 0 })
  const [statusListener] = ctx.listeners.get('agent/status')

  statusListener({ agent: { id: 'session-3' }, status: 'running' })
  statusListener({ agent: { id: 'session-3' }, status: 'idle' })

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /dry-run :: .* :: onlyWhenBackground=true/)
  dispose()
})

test('completion reminders can be shown even while DSH is focused', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { idleGraceMs: 0, completeOnlyWhenBackground: false })
  const [statusListener] = ctx.listeners.get('agent/status')

  statusListener({ agent: { id: 'session-4' }, status: 'running' })
  statusListener({ agent: { id: 'session-4' }, status: 'idle' })

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /dry-run :: .* :: onlyWhenBackground=false/)
  dispose()
})

test('approval cards prefer the localized displayReason', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { sound: false })
  const [listener] = ctx.listeners.get('approval/request')
  let resolveRequest
  const pending = new Promise((resolve) => { resolveRequest = resolve })

  listener(
    {
      toolName: 'pwsh',
      reason: 'fallback reason',
      displayReason: { en: 'English reason', 'zh-CN': '需要访问网络' },
      agent: { id: 'session-reason' },
    },
    () => pending,
  )

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /需要你确认权限 · PowerShell 命令 \| 原因：需要访问网络/)
  resolveRequest('allowed-once')
  await new Promise((resolve) => setTimeout(resolve, 10))
  dispose()
})

test('client half polls the open route and opens the delivered session', async () => {
  const savedWindow = globalThis.window
  const savedDocument = globalThis.document
  const savedFetch = globalThis.fetch
  let captured
  let cleanup = () => {}
  const opened = []

  globalThis.window = {
    __ModuleLoader__: {
      load(spec) { captured = spec },
    },
  }
  globalThis.document = { baseURI: 'http://127.0.0.1:50161/' }
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'http://127.0.0.1:50161/dsh-card-notify/open')
    return {
      ok: true,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => ({ sessionId: 'session-clicked' }),
    }
  }

  try {
    await import('../client.js?client-test')
    assert.equal(captured?.id, 'dsh-card-notify')
    const plugin = captured.factory()
    assert.ok(plugin.inject.includes('uiWorkspace'))
    plugin.apply({
      uiWorkspace: { openSession: (sessionId) => { opened.push(sessionId) } },
      effect: (fn) => { cleanup = fn() },
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual(opened, ['session-clicked'])
  } finally {
    cleanup()
    if (savedWindow === undefined) delete globalThis.window
    else globalThis.window = savedWindow
    if (savedDocument === undefined) delete globalThis.document
    else globalThis.document = savedDocument
    if (savedFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = savedFetch
  }
})

test('approval cards fall back to the raw reason', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { sound: false })
  const [listener] = ctx.listeners.get('approval/request')
  let resolveRequest
  const pending = new Promise((resolve) => { resolveRequest = resolve })

  listener(
    {
      toolName: 'apply_patch',
      reason: '需要写入工作区外的文件',
      displayReason: { en: 'Write a file outside the workspace' },
      agent: { id: 'session-reason-2' },
    },
    () => pending,
  )

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /需要你确认权限 · 修改文件 \| 原因：需要写入工作区外的文件/)
  resolveRequest('rejected')
  await new Promise((resolve) => setTimeout(resolve, 10))
  dispose()
})

test('approval cards fall back to English displayReason when reason is missing', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { sound: false })
  const [listener] = ctx.listeners.get('approval/request')
  let resolveRequest
  const pending = new Promise((resolve) => { resolveRequest = resolve })

  listener(
    {
      toolName: 'pwsh',
      displayReason: { en: 'Run a command outside the sandbox' },
      agent: { id: 'session-reason-3' },
    },
    () => pending,
  )

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /需要你确认权限 · PowerShell 命令 \| 原因：Run a command outside the sandbox/)
  resolveRequest('allowed-once')
  await new Promise((resolve) => setTimeout(resolve, 10))
  dispose()
})

test('unknown approval tool names are shown unchanged', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { sound: false })
  const [listener] = ctx.listeners.get('approval/request')
  let resolveRequest
  const pending = new Promise((resolve) => { resolveRequest = resolve })

  listener(
    {
      toolName: 'custom_tool',
      displayReason: { en: 'Custom approval' },
      agent: { id: 'session-unknown-tool' },
    },
    () => pending,
  )

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /需要你确认权限 · custom_tool \| 原因：Custom approval/)
  resolveRequest('allowed-once')
  await new Promise((resolve) => setTimeout(resolve, 10))
  dispose()
})

test('card bottom offset and colors are validated', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, {
    idleGraceMs: 0,
    bottomOffsetPx: 140,
    backgroundColor: '#112233',
    accentColor: 'not-a-color',
    titleColor: '#AABBCC',
  })
  const [statusListener] = ctx.listeners.get('agent/status')

  statusListener({ agent: { id: 'session-settings' }, status: 'running' })
  statusListener({ agent: { id: 'session-settings' }, status: 'idle' })

  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /bottomOffsetPx=140/)
  assert.match(readLog(), /card=#112233\/#4D6BFE\/#AABBCC\/#A0A8B8\/#828A98/)
  dispose()
})

test('an agent error suppresses the following completion reminder', async () => {
  clearLog()
  const ctx = fakeCtx()
  const dispose = mod.apply(ctx, { idleGraceMs: 0, sound: false })
  const [statusListener] = ctx.listeners.get('agent/status')
  const [errorListener] = ctx.listeners.get('agent/error')

  statusListener({ agent: { id: 'session-error' }, status: 'running' })
  errorListener({ agent: { id: 'session-error' }, error: { message: 'boom' } })
  statusListener({ agent: { id: 'session-error' }, status: 'idle' })

  await new Promise((resolve) => setTimeout(resolve, 25))
  const log = readLog()
  assert.match(log, /执行出错 · boom/)
  assert.doesNotMatch(log, /任务完成/)
  assert.match(log, /completion suppressed :: error/)

  clearLog()
  statusListener({ agent: { id: 'session-error' }, status: 'running' })
  statusListener({ agent: { id: 'session-error' }, status: 'idle' })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(readLog(), /任务完成/)
  dispose()
})

test('a disposed plugin ignores a late card after a delayed title lookup', async () => {
  clearLog()
  const listeners = new Map()
  let resolveTitle
  const titlePromise = new Promise((resolve) => { resolveTitle = resolve })
  const ctx = {
    listeners,
    on(event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
      return () => {}
    },
    get(name) {
      return name === 'sessionQuery' ? { readTitle: () => titlePromise } : undefined
    },
    effect(fn) { return fn() },
  }
  const dispose = mod.apply(ctx, { sound: false })
  const [approval] = listeners.get('approval/request')

  approval({ toolName: 'pwsh', agent: { id: 'session-late' } }, () => new Promise(() => {}))
  dispose()
  resolveTitle({ title: '迟到的标题' })

  await new Promise((resolve) => setTimeout(resolve, 25))
  const log = readLog()
  assert.match(log, /disposed/)
  assert.doesNotMatch(log, /dry-run :: 迟到的标题/)
})
