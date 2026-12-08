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
