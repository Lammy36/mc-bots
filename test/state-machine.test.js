const test = require('node:test')
const assert = require('node:assert/strict')
const { StateMachine, STATES } = require('../src/state-machine')

test('explores when initial wood search finds no logs and no pickaxe exists', async () => {
  const bot = {
    entity: {},
    health: 20,
    food: 20,
    pathfinder: { setGoal: () => {} }
  }
  let explored = 0
  const logger = { setState: () => {}, error: assert.fail }
  const inventory = {
    ensureTools: async () => false,
    items: () => [],
    eatIfNeeded: async () => false
  }
  const machine = new StateMachine(
    bot,
    { lowHealthThreshold: 8, foodThreshold: 14, baseChest: null },
    logger,
    { recoverHealth: async () => {} },
    inventory,
    { run: async () => false },
    { run: async () => false },
    {
      run: async () => {
        explored++
        bot.entity = null
        return true
      }
    }
  )

  await machine.loop()

  assert.equal(explored, 1)
  assert.equal(machine.state, STATES.EXPLORE)
})
