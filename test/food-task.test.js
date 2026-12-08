const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { FoodTask } = require('../src/food-task')

test('recognizes mature crops and ignores immature crops', () => {
  const task = new FoodTask({}, {}, {}, {}, { food: { scanDistance: 20 } })

  assert.equal(task.mature({
    name: 'sweet_berry_bush',
    getProperties: () => ({ age: 2 })
  }), true)
  assert.equal(task.mature({
    name: 'wheat',
    getProperties: () => ({ age: 6 })
  }), false)
  assert.equal(task.mature({
    name: 'wheat',
    getProperties: () => ({ age: 7 })
  }), true)
})

test('filters dropped food to the active food contract', () => {
  const botPosition = new Vec3(0, 0, 0)
  const bot = {
    entity: { position: botPosition },
    entities: {
      bread: {
        name: 'item',
        position: new Vec3(1, 0, 0),
        getDroppedItem: () => ({ name: 'bread' })
      },
      berries: {
        name: 'item',
        position: new Vec3(2, 0, 0),
        getDroppedItem: () => ({ name: 'sweet_berries' })
      }
    }
  }
  const task = new FoodTask(bot, {}, {}, {}, { food: { scanDistance: 20 } })
  task.contractName = 'sweet_berries'

  assert.deepEqual(task.droppedFood().map(entity => entity.getDroppedItem().name), ['sweet_berries'])
})

test('replants harvested wheat using wheat seeds', async () => {
  const position = new Vec3(1, 64, 1)
  const support = { position: position.offset(0, -1, 0), boundingBox: 'block' }
  const seed = { name: 'wheat_seeds', count: 1 }
  let equipped = null
  let placed = null
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    blockAt: target => target.equals(support.position) ? support :
      target.equals(position) ? { boundingBox: 'empty' } : null,
    pathfinder: { goto: async () => {} },
    equip: async item => { equipped = item },
    placeBlock: async (block, face) => { placed = { block, face } }
  }
  const inventory = {
    items: () => [seed],
    withInventoryLock: operation => operation()
  }
  const task = new FoodTask(bot, {}, inventory, { error: assert.fail }, {})

  assert.equal(await task.replantCrop({ name: 'wheat', position }), true)
  assert.equal(equipped, seed)
  assert.equal(placed.block, support)
})
