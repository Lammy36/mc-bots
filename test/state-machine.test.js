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

test('defends against a nearby hostile before continuing resource tasks', async () => {
  const bot = { entity: {}, health: 20, food: 20, pathfinder: { setGoal: () => {} } }
  let defended = 0
  let gathered = 0
  const logger = { setState: () => {}, error: assert.fail }
  const inventory = {
    logCount: () => 0,
    cobbleCount: () => 0,
    ensureTools: async () => {
      gathered++
      return true
    },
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
    { run: async () => false },
    {
      findTarget: () => ({}),
      run: async () => {
        defended++
        bot.entity = null
        return true
      }
    }
  )

  await machine.loop()

  assert.equal(defended, 1)
  assert.equal(gathered, 0)
  assert.equal(machine.state, STATES.DEFEND)
})

test('selects ore contracts before the default wood-stone ratio', () => {
  const inventory = {
    logCount: () => 10,
    cobbleCount: () => 10,
    count: () => 1
  }
  const machine = new StateMachine(
    {},
    { ratio: { logs: 2, stone: 3 }, contracts: { raw_iron: 5 }, ores: [] },
    { setState: () => {} },
    {},
    inventory,
    {},
    {},
    {}
  )

  assert.equal(machine.selectTask(), STATES.MINE_ORE)
})

test('counts mined ore drops toward block-name contracts', () => {
  const machine = new StateMachine(
    {},
    { ratio: { logs: 2, stone: 3 }, contracts: {}, ores: [] },
    { setState: () => {} },
    {},
    {
      count: predicate => [{ name: 'raw_iron' }, { name: 'coal' }]
        .filter(predicate).length
    },
    {},
    {},
    {}
  )

  assert.equal(machine.contractCount('iron_ore'), 1)
  assert.equal(machine.contractCount('raw_iron'), 1)
})
