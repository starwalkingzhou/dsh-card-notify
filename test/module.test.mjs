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
