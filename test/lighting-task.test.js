const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { LightingTask } = require('../src/lighting-task')

test('places a torch into a dark adjacent space', async () => {
  const position = new Vec3(0, 0, 0)
  const bot = {
    entity: { position },
    blockAt: target => {
      if (target.equals(position)) return { light: 2, boundingBox: 'empty' }
      if (target.equals(position.offset(1, 0, 0))) return { boundingBox: 'empty' }
      return { boundingBox: 'block' }
    },
    equip: async () => {},
    placeBlock: async (support, face) => { bot.placement = { support, face } }
  }
  const inventory = {
    ensureTorches: async () => true,
    items: () => [{ name: 'torch' }]
  }
  const task = new LightingTask(bot, inventory, { error: assert.fail }, {
    lighting: { enabled: true, lightThreshold: 7, torchReserve: 4 }
  })

  assert.equal(await task.run(), true)
  assert.ok(bot.placement)
  assert.equal(Math.abs(bot.placement.face.x) + Math.abs(bot.placement.face.y) +
    Math.abs(bot.placement.face.z), 1)
})
