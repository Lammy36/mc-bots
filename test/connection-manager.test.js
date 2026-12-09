const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { mergeDefaults } = require('../src/config')
const {
  ConnectionManager,
  classifyConnectionIssue,
  cleanupBotConnection,
  componentText
} = require('../src/connection-manager')

class FakeClock {
  constructor () {
    this.now = 0
    this.nextId = 0
    this.timers = new Map()
  }

  setTimeout (callback, delay) {
    const id = ++this.nextId
    this.timers.set(id, { callback, at: this.now + delay })
    return id
  }

  clearTimeout (id) {
    this.timers.delete(id)
  }

  async tick (duration) {
    const target = this.now + duration
    for (let count = 0; count < 1000; count++) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      const [id, timer] = next
      this.timers.delete(id)
      this.now = timer.at
      timer.callback()
      for (let i = 0; i < 10; i++) await Promise.resolve()
    }
    this.now = target
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
}

function createManager (clock, options = {}) {
  const attempts = []
  const bots = []
  const log = { info () {}, warn () {}, error () {} }
  const reconnect = mergeDefaults({
    reconnect: { staggerMs: 3000, maximumMs: 9000 }
  }).reconnect
  const manager = new ConnectionManager(reconnect, {
    now: () => clock.now,
    setTimeout: clock.setTimeout.bind(clock),
    clearTimeout: clock.clearTimeout.bind(clock),
    random: options.random || (() => 0),
    probe: options.probe || (async () => ({ version: { name: 'test' } })),
    connect: async username => {
      const bot = { username, sequence: bots.length }
      bots.push(bot)
      attempts.push({ username, at: clock.now, bot })
      return bot
    },
    log
  })
  return { manager, attempts, bots }
}

test('serializes initial connections and simultaneous reconnects; ignores stale end events', async () => {
  const clock = new FakeClock()
  const { manager, attempts } = createManager(clock)
  manager.register('one')
  manager.register('two')
  assert.equal(manager.register('one'), false)

  await clock.tick(0)
  await clock.tick(3000)
  assert.deepEqual(attempts.map(({ username, at }) => [username, at]), [
    ['one', 0],
    ['two', 3000]
  ])

  const one = attempts[0].bot
  const two = attempts[1].bot
  assert.equal(manager.disconnected('one', one, 'Timed out'), true)
  assert.equal(manager.disconnected('two', two, 'socketClosed'), true)
  assert.equal(manager.disconnected('one', one, 'duplicate end'), false)
  assert.equal(manager.accounts.get('one').bot, null)

  await clock.tick(5000)
  await clock.tick(3000)
  assert.deepEqual(attempts.slice(2).map(({ username, at }) => [username, at]), [
    ['one', 8000],
    ['two', 11000]
  ])
  assert.notEqual(attempts[2].bot, one)
})

test('keeps the initial connection timer referenced so Node stays alive', () => {
  let unrefCalls = 0
  const timer = { unref: () => { unrefCalls++ } }
  const manager = new ConnectionManager(mergeDefaults({}).reconnect, {
    connect: async () => null,
    probe: async () => true,
    setTimeout: () => timer,
    clearTimeout: () => {},
    log: { info () {}, warn () {}, error () {} }
  })

  manager.register('one')
  assert.equal(unrefCalls, 0)
  manager.stop()
})

test('waits for Minecraft status availability and reconnects after recovery', async () => {
  const clock = new FakeClock()
  let probes = 0
  const { manager, attempts } = createManager(clock, {
    probe: async () => ++probes > 1 ? { players: { online: 0 } } : null
  })
  manager.register('one')

  await clock.tick(0)
  assert.equal(attempts.length, 0)
  await clock.tick(5000)
  assert.equal(attempts.length, 1)
  assert.equal(probes, 2)
})

test('applies a shared cooldown on throttling', async () => {
  const clock = new FakeClock()
  const { manager, attempts } = createManager(clock)
  manager.register('one')
  await clock.tick(0)
  const oldBot = attempts[0].bot
  manager.disconnected('one', oldBot, 'Connection throttled! Please wait before reconnecting.')

  await clock.tick(29999)
  assert.equal(attempts.length, 1)
  await clock.tick(1)
  assert.equal(attempts.length, 2)
  assert.equal(attempts[1].at, 30000)
})

test('uses exponential backoff and adds bounded reconnect jitter', async () => {
  const clock = new FakeClock()
  const { manager, attempts } = createManager(clock, { random: () => 0.5 })
  manager.register('one')
  await clock.tick(0)
  manager.disconnected('one', attempts[0].bot, new Error('Timed out'))

  await clock.tick(3499)
  assert.equal(attempts.length, 1)
  await clock.tick(1)
  assert.equal(attempts.length, 2)
  assert.equal(attempts[1].at, 3500)
  manager.disconnected('one', attempts[1].bot, 'Timed out')

  await clock.tick(6499)
  assert.equal(attempts.length, 2)
  await clock.tick(1)
  assert.equal(attempts.length, 3)
  assert.equal(attempts[2].at, 10000)
})

test('parses structured localized kick messages and classifies connection failures', () => {
  const kick = {
    text: '',
    extra: [{ text: '월드를 불러오고 있어요. 잠시 후 접속해 주세요.' }]
  }
  assert.match(componentText(JSON.stringify(kick)), /월드를 불러오고 있어요/)
  assert.equal(classifyConnectionIssue(kick), 'startup')
  assert.equal(classifyConnectionIssue('Connection throttled!'), 'throttled')
  assert.equal(classifyConnectionIssue('Failed to verify username'), 'authentication')
  assert.equal(classifyConnectionIssue('You are banned from this server'), 'permanent')
  assert.equal(classifyConnectionIssue('Connection closed before the server sent a status response'), 'unavailable')
})

test('cleans navigation, polling timers, and listeners from a disconnected bot', async () => {
  const bot = new EventEmitter()
  const calls = []
  bot.pathfinder = { setGoal: goal => calls.push(['goal', goal]) }
  const listeners = [['error', () => {}], ['end', () => {}]]
  for (const [event, listener] of listeners) bot.on(event, listener)
  const chatListener = () => {}
  bot.on('chat', chatListener)
  const controller = { stopAndWait: async () => calls.push(['controller']) }
  const logger = { stop: () => calls.push(['logger']) }
  const safety = { stop: () => calls.push(['safety']) }
  const playerInteractor = { stop: () => calls.push(['playerInteractor']) }

  const errors = await cleanupBotConnection({
    bot,
    controller,
    logger,
    safety,
    playerInteractor,
    listeners,
    chatListener
  })

  assert.deepEqual(errors, [])
  assert.deepEqual(calls, [
    ['controller'],
    ['logger'],
    ['safety'],
    ['playerInteractor'],
    ['goal', null]
  ])
  assert.deepEqual(bot.eventNames(), [])
})
