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
  const interactor = new PlayerInteractor(bot, { error: assert.fail })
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
  const interactor = new PlayerInteractor(bot, { error: assert.fail })
  t.after(() => interactor.stop())

  await interactor.interact()

  assert.equal(activations, 0)
})
