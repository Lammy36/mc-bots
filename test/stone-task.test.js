const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { StoneTask } = require('../src/stone-task')

test('does not mine or advance beyond the coordinated mining boundary', async () => {
  const position = new Vec3(0, 0, 0)
  let cleared = false
  const bot = {
    entity: { position, yaw: 0 },
    blockAt: () => ({ boundingBox: 'block', type: 1 })
  }
  const safety = {
    getHazards: () => new Set(),
    setTarget: () => {},
    isSafeTarget: () => true
  }
  const task = new StoneTask(bot, safety, { error: assert.fail }, {
    maxStaircaseDepth: 8
  }, {}, {
    withinBoundary: () => false,
    withinArea: () => false
  }, 'bot')
  task.clearPositions = async () => {
    cleared = true
    return 1
  }

  assert.equal(await task.run(), false)
  assert.equal(cleared, false)
})
