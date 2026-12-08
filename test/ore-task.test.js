const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { OreTask } = require('../src/ore-task')

test('does not target ore without the required harvest tool', () => {
  const block = {
    name: 'iron_ore',
    type: 1,
    position: new Vec3(1, 0, 0),
    harvestTools: { 5: true }
  }
  const bot = {
    username: 'bot',
    entity: { position: new Vec3(0, 0, 0) },
    findBlocks: () => [block.position],
    blockAt: () => block
  }
  const safety = { isSafeTarget: () => true }
  const inventory = { items: () => [{ type: 4 }] }
  const task = new OreTask(bot, safety, inventory, {}, {
    ores: ['iron_ore'],
    scanDistance: 16,
    maxTargets: 20
  })

  assert.equal(task.findTarget(), null)
})

test('filters remembered ores to the active contract', () => {
  const diamond = {
    name: 'diamond_ore',
    type: 2,
    position: new Vec3(4, 0, 0),
    harvestTools: {}
  }
  const iron = {
    name: 'iron_ore',
    type: 3,
    position: new Vec3(5, 0, 0),
    harvestTools: {}
  }
  const bot = {
    username: 'bot',
    entity: { position: new Vec3(0, 0, 0) },
    findBlocks: () => [],
    blockAt: position => position.equals(diamond.position) ? diamond :
      position.equals(iron.position) ? iron : null
  }
  const safety = { isSafeTarget: () => true }
  const inventory = { items: () => [] }
  const coordinator = {
    knownPositions: resourceNames => resourceNames.includes('diamond_ore')
      ? [diamond.position, iron.position]
      : [],
    withinBoundary: () => true,
    withinArea: () => true,
    isClaimedByOther: () => false,
    isFailed: () => false,
    discover: () => false
  }
  const task = new OreTask(bot, safety, inventory, { error: assert.fail }, {
    ores: ['iron_ore', 'diamond_ore'],
    scanDistance: 16,
    maxTargets: 20
  }, coordinator)
  task.contractName = 'diamond'

  assert.equal(task.findTarget()?.name, 'diamond_ore')
})

test('does not blacklist a target when pathfinding is deliberately cancelled', async () => {
  const position = new Vec3(1, 0, 0)
  const target = { name: 'iron_ore', type: 1, position, harvestTools: {} }
  let blacklistCalls = 0
  const bot = {
    username: 'bot',
    entity: { position: new Vec3(0, 0, 0) },
    pathfinder: {
      goto: async () => {
        bot.taskCancellationVersion = 1
        const error = new Error('goal changed')
        error.name = 'GoalChanged'
        throw error
      }
    },
    blockAt: () => target,
    tool: { equipForBlock: async () => {} },
    canDigBlock: () => true
  }
  const safety = {
    isSafeTarget: () => true,
    setTarget: () => {},
    blacklistTarget: () => { blacklistCalls++ }
  }
  const inventory = {
    items: () => [],
    withInventoryLock: async operation => operation()
  }
  const task = new OreTask(bot, safety, inventory, { error: assert.fail }, {
    ores: ['iron_ore'],
    scanDistance: 16,
    maxTargets: 20
  })

  assert.equal(await task.run(target), false)
  assert.equal(blacklistCalls, 0)
})
