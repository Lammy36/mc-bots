const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { PlayerInteractor } = require('../src/player-interactor')

function makeBot (cursorTarget) {
  const botPosition = new Vec3(0, 0, 0)
  return {
    username: 'bot',
    entity: { position: botPosition },
    players: {},
    pathfinder: {
      goal: null,
      isMoving: () => false,
      isMining: () => false,
      isBuilding: () => false
    },
    lookAt: async () => {},
    entityAtCursor: () => cursorTarget,
    activateEntity: async () => {}
  }
}

test('right-clicks a visible player and applies the per-player cooldown', async t => {
  const target = {
    id: 2,
    type: 'player',
    position: new Vec3(0, 0, 2),
    height: 1.8
  }
  const bot = makeBot(target)
  bot.players.alex = { username: 'alex', entity: target }
  let activations = 0
  bot.activateEntity = async entity => {
    assert.equal(entity, target)
    activations++
  }
  const interactor = new PlayerInteractor(bot, { error: assert.fail }, {
    enabled: true, allowlist: [], range: 3.5, cooldownMs: 5000
  })
  t.after(() => interactor.stop())

  await interactor.interact()
  await interactor.interact()

  assert.equal(activations, 1)
})

test('does not activate a player blocked from the cursor', async t => {
  const target = {
    id: 2,
    type: 'player',
    position: new Vec3(0, 0, 2),
    height: 1.8
  }
  const bot = makeBot(null)
  bot.players.alex = { username: 'alex', entity: target }
  let activations = 0
  bot.activateEntity = async () => { activations++ }
  const interactor = new PlayerInteractor(bot, { error: assert.fail }, {
    enabled: true, allowlist: [], range: 3.5, cooldownMs: 5000
  })
  t.after(() => interactor.stop())

  await interactor.interact()

  assert.equal(activations, 0)
})

test('activates with an empty hotbar slot and restores the selected slot', async t => {
  const target = {
    id: 2,
    type: 'player',
    position: new Vec3(0, 0, 2),
    height: 1.8
  }
  const bot = makeBot(target)
  bot.quickBarSlot = 0
  bot.inventory = { slots: Array(45).fill(null) }
  bot.inventory.slots[36] = { name: 'diamond_sword' }
  Object.defineProperty(bot, 'heldItem', {
    get: () => bot.inventory.slots[36 + bot.quickBarSlot]
  })
  bot.setQuickBarSlot = slot => { bot.quickBarSlot = slot }
  bot.players.alex = { username: 'alex', entity: target }
  let activations = 0
  bot.activateEntity = async () => {
    assert.equal(bot.heldItem, null)
    activations++
  }
  const interactor = new PlayerInteractor(bot, { error: assert.fail }, {
    enabled: true, allowlist: [], range: 3.5, cooldownMs: 5000
  })
  t.after(() => interactor.stop())

  await interactor.interact()

  assert.equal(activations, 1)
  assert.equal(bot.quickBarSlot, 0)
})

test('does not activate when the hotbar has no empty slot', async t => {
  const target = {
    id: 2,
    type: 'player',
    position: new Vec3(0, 0, 2),
    height: 1.8
  }
  const bot = makeBot(target)
  bot.quickBarSlot = 0
  bot.inventory = { slots: Array.from({ length: 45 }, () => ({ name: 'item' })) }
  bot.heldItem = { name: 'held item' }
  bot.setQuickBarSlot = slot => { bot.quickBarSlot = slot }
  bot.players.alex = { username: 'alex', entity: target }
  let activations = 0
  bot.activateEntity = async () => { activations++ }
  const interactor = new PlayerInteractor(bot, { error: assert.fail }, {
    enabled: true, allowlist: [], range: 3.5, cooldownMs: 5000
  })
  t.after(() => interactor.stop())

  await interactor.interact()

  assert.equal(activations, 0)
  assert.equal(bot.quickBarSlot, 0)
})

test('only interacts with players on the configured allowlist', async t => {
  const target = {
    id: 2,
    type: 'player',
    position: new Vec3(0, 0, 2),
    height: 1.8
  }
  const bot = makeBot(target)
  bot.players.blocked = { username: 'blocked', entity: target }
  let activations = 0
  bot.activateEntity = async () => { activations++ }
  const interactor = new PlayerInteractor(bot, { error: assert.fail }, {
    enabled: true,
    allowlist: ['approved'],
    range: 3.5,
    cooldownMs: 5000
  })
  t.after(() => interactor.stop())

  await interactor.interact()

  assert.equal(activations, 0)
})

test('does not interact while an inventory transaction is active', async t => {
  const target = {
    id: 2,
    type: 'player',
    position: new Vec3(0, 0, 2),
    height: 1.8
  }
  const bot = makeBot(target)
  bot.inventoryBusy = true
  bot.players.alex = { username: 'alex', entity: target }
  let activations = 0
  bot.activateEntity = async () => { activations++ }
  const interactor = new PlayerInteractor(bot, { error: assert.fail }, {
    enabled: true, allowlist: [], range: 3.5, cooldownMs: 5000
  })
  t.after(() => interactor.stop())

  await interactor.interact()

  assert.equal(activations, 0)
})

test('starts and stops interaction polling when enabled through runtime config', t => {
  const interactor = new PlayerInteractor(
    makeBot(null),
    { error: assert.fail },
    { enabled: false, allowlist: [], range: 3.5, cooldownMs: 5000 }
  )
  t.after(() => interactor.stop())

  assert.equal(interactor.timer, null)
  interactor.setEnabled(true)
  assert.notEqual(interactor.timer, null)
  interactor.setEnabled(false)
  assert.equal(interactor.timer, null)
})
