const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { WoodTask } = require('../src/wood-task')

test('reports no work and skips replanting when every tree log is unreachable', async () => {
  const position = new Vec3(1, 1, 1)
  const block = { position, name: 'oak_log', type: 1, diggable: true }
  let searches = 0
  const bot = {
    entity: { position: new Vec3(0, 0, 0) },
    findBlocks: () => {
      searches++
      return [position]
    },
    blockAt: () => block,
    canDigBlock: () => false,
    pathfinder: {
      movements: {},
      getPathTo: () => ({ status: 'success', cost: 1 }),
      goto: async () => {}
    }
  }
  const safety = {
    isSafeTarget: () => true,
    isBlacklisted: () => false,
    blacklistTarget: () => {},
    setTarget: () => {}
  }
  const inventory = { count: () => 0 }
  const logger = { error: () => {}, record: () => {} }
  const task = new WoodTask(bot, safety, logger, {
    scanDistance: 48,
    maxTargets: 256
  }, inventory)

  assert.equal(await task.run(), false)
  assert.equal(searches, 1)
})

test('does not target plant stems as wood', () => {
  const position = new Vec3(1, 1, 1)
  const block = { position, name: 'big_dripleaf_stem', type: 1, diggable: true }
  const bot = {
    username: 'bot',
    entity: { position: new Vec3(0, 0, 0) },
    findBlocks: ({ matching }) => matching(block) ? [position] : [],
    blockAt: () => block
  }
  const task = new WoodTask(bot, {}, {}, {
    scanDistance: 48,
    maxTargets: 256
  }, {})

  assert.deepEqual(task.findLogPositions(), [])
})

test('limits sapling planting to the configured per-tree quantity', async () => {
  const supportPositions = [new Vec3(0, 0, 0), new Vec3(1, 0, 0), new Vec3(2, 0, 0)]
  const bot = {
    username: 'bot',
    entity: { position: new Vec3(0, 1, 0) },
    findBlocks: () => supportPositions,
    blockAt: position => {
      if (position.y === 0) return { name: 'dirt', type: 1, position }
      return { name: 'air', boundingBox: 'empty', position }
    },
    pathfinder: { goto: async () => {} },
    equip: async () => {},
    placeBlock: async () => { bot.plants++ },
    plants: 0
  }
  const inventory = {
    items: () => [{ name: 'oak_sapling', count: 8 }],
    withInventoryLock: operation => operation()
  }
  const task = new WoodTask(bot, {}, { error: assert.fail }, {
    treeRegeneration: { plantPerTree: 1 }
  }, inventory)

  assert.equal(await task.replant(new Vec3(0, 0, 0)), true)
  assert.equal(bot.plants, 1)
})
