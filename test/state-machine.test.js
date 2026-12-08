const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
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

test('wanders periodically even while gathering targets remain available', async () => {
  const { Vec3 } = require('vec3')
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    health: 20,
    food: 20,
    pathfinder: { setGoal: () => {} }
  }
  let explored = 0
  const machine = new StateMachine(
    bot,
    {
      explorationIntervalMs: 1000,
      lowHealthThreshold: 8,
      foodThreshold: 14,
      food: { reserve: 0 },
      baseChest: null,
      contracts: {},
      ratio: { logs: 2, stone: 3 }
    },
    { setState: () => {}, error: assert.fail },
    { recoverHealth: async () => {} },
    {
      items: () => [],
      foodCount: () => 10,
      restockIfNeeded: async () => false,
      eatIfNeeded: async () => false,
      ensureTools: async () => {
        assert.fail('periodic exploration should happen before another gathering cycle')
      }
    },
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
  machine.lastExplorationAt = 0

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

test('interrupts active pathing and digging immediately when a hostile spawns nearby', () => {
  const bot = new EventEmitter()
  let goal = {}
  let stoppedDigging = 0
  Object.assign(bot, {
    entity: { position: new (require('vec3').Vec3)(0, 0, 0) },
    health: 20,
    time: { isDay: true },
    targetDigBlock: {},
    pathfinder: {
      get goal () { return goal },
      setGoal: value => { goal = value }
    },
    stopDigging: () => { stoppedDigging++ }
  })
  const machine = new StateMachine(
    bot,
    { hostileRange: 16 },
    { setState: () => {}, error: assert.fail },
    {},
    {},
    {},
    {},
    {}
  )
  machine.running = true
  machine.state = STATES.GATHER_STONE
  machine.start()
  const hostile = {
    kind: 'Hostile mobs',
    position: new (require('vec3').Vec3)(2, 0, 0)
  }

  bot.emit('entitySpawn', hostile)

  assert.equal(machine.threatInterruptPending, true)
  assert.equal(bot.taskCancellationVersion, 1)
  assert.equal(goal, null)
  assert.equal(stoppedDigging, 1)
  machine.stop()
  assert.equal(bot.listenerCount('entitySpawn'), 0)
})

test('selects ore contracts before the default wood-stone ratio', () => {
  const inventory = {
    logCount: () => 10,
    cobbleCount: () => 10,
    count: () => 1
  }
  const machine = new StateMachine(
    {},
    { ratio: { logs: 2, stone: 3 }, contracts: { raw_iron: 5 }, ores: ['iron_ore'] },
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
    { ratio: { logs: 2, stone: 3 }, contracts: {}, ores: ['iron_ore'] },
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

test('falls back to food search and exploration when home supplies have no food', async () => {
  const { Vec3 } = require('vec3')
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    health: 2,
    food: 0,
    pathfinder: { setGoal: () => {} }
  }
  let foodAttempts = 0
  let explored = 0
  const machine = new StateMachine(
    bot,
    {
      home: [0, 64, 0],
      homeRecallHealth: 4,
      homeRecallFood: 2,
      supplyRetryMs: 10000,
      survivalRetryMs: 1,
      lowHealthThreshold: 8,
      foodThreshold: 14,
      contracts: {},
      ratio: { logs: 2, stone: 3 }
    },
    { setState: () => {}, error: assert.fail },
    { recoverHealth: async () => {} },
    {
      foodCount: () => 0,
      depositIfNeeded: async () => false,
      restockIfNeeded: async () => false,
      eatIfNeeded: async () => false,
      items: () => []
    },
    { run: async () => false },
    { run: async () => false },
    { run: async () => { explored++; bot.entity = null; return true } },
    null,
    {
      food: { run: async () => { foodAttempts++; return false }, contractName: null }
    }
  )

  await machine.loop()
  assert.equal(foodAttempts, 1)
  assert.equal(explored, 1)
})

test('keeps !come pending until its timeout while the owner is unavailable', async () => {
  const machine = new StateMachine(
    { players: {}, pathfinder: { setGoal: () => {} } },
    { followTimeoutMs: 2000 },
    { setState: () => {} },
    {},
    {},
    {},
    {},
    {}
  )
  machine.follow('owner')

  assert.equal(await machine.followOwner(), true)
  assert.equal(machine.followTarget, 'owner')
  machine.followDeadline = Date.now() - 1
  assert.equal(await machine.followOwner(), false)
  assert.equal(machine.followTarget, null)
})
