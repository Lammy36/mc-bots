const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { MobDefense } = require('../src/mob-defense')

test('approaches and attacks the nearest hostile mob, ignoring passive mobs', async () => {
  const botPosition = new Vec3(0, 0, 0)
  const zombie = {
    id: 2,
    kind: 'Hostile mobs',
    name: 'zombie',
    height: 1.95,
    position: new Vec3(0, 0, 5)
  }
  const skeleton = {
    id: 3,
    kind: 'Hostile mobs',
    name: 'skeleton',
    height: 1.99,
    position: new Vec3(0, 0, 8)
  }
  const pig = {
    id: 4,
    kind: 'Passive mobs',
    name: 'pig',
    position: new Vec3(0, 0, 1)
  }
  const bot = {
    entity: { position: botPosition },
    entities: { 2: zombie, 3: skeleton, 4: pig },
    pathfinder: {
      goto: async () => {
        bot.entity.position = zombie.position.offset(0, 0, -2)
      }
    },
    lookAt: async () => {},
    attack: target => { bot.attacked = target }
  }
  const inventory = { ensureSword: async () => true }
  const defense = new MobDefense(bot, inventory, { error: assert.fail })

  const target = defense.findTarget()
  assert.equal(target, zombie)
  assert.equal(await defense.run(target), true)
  assert.equal(bot.attacked, zombie)
})

test('retreats from a hostile instead of approaching when no sword can be made', async () => {
  const botPosition = new Vec3(0, 0, 0)
  const zombie = {
    id: 2,
    kind: 'Hostile mobs',
    name: 'zombie',
    height: 1.95,
    position: new Vec3(0, 0, 5)
  }
  const bot = {
    entity: { position: botPosition },
    entities: { 2: zombie },
    data: {
      blocksByName: {
        water: { id: 8 },
        flowing_water: { id: 9 },
        lava: { id: 10 },
        flowing_lava: { id: 11 }
      }
    },
    pathfinder: {
      movements: { gravityBlocks: new Set() },
      goto: async goal => { bot.goal = goal }
    },
    blockAt: position => {
      if (position.y === 0) return { type: 1, boundingBox: 'block' }
      return { type: 0, boundingBox: 'empty' }
    },
    attack: target => { bot.attacked = target }
  }
  const inventory = { ensureSword: async () => false }
  const defense = new MobDefense(bot, inventory, { error: assert.fail })

  assert.equal(await defense.run(zombie), true)
  assert.ok(bot.goal)
  assert.ok(bot.goal.z < botPosition.z)
  assert.equal(bot.attacked, undefined)
})
