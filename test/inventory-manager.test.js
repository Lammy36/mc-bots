const test = require('node:test')
const assert = require('node:assert/strict')
const { InventoryManager } = require('../src/inventory-manager')

test('counts nether hyphae as wood for crafting and task selection', () => {
  const bot = {
    inventory: {
      items: () => [
        { name: 'crimson_hyphae', count: 2 },
        { name: 'warped_stem', count: 1 },
        { name: 'big_dripleaf_stem', count: 10 }
      ]
    }
  }
  const inventory = new InventoryManager(bot, {}, {})

  assert.equal(inventory.logCount(), 3)
})

test('does not craft planks from plant stems', async () => {
  const inventory = new InventoryManager({
    inventory: { items: () => [{ name: 'big_dripleaf_stem', count: 2 }] }
  }, {}, { error: assert.fail })
  inventory.craftOnce = async () => assert.fail('plant stems are not wood')

  assert.equal(await inventory.makePlanks(1), false)
  assert.equal(inventory.logCount(), 0)
})

test('converts stripped logs and wood variants to their base plank type', async () => {
  const cases = [
    ['stripped_oak_log', 'oak_planks'],
    ['stripped_spruce_wood', 'spruce_planks'],
    ['stripped_crimson_hyphae', 'crimson_planks'],
    ['stripped_warped_stem', 'warped_planks'],
    ['oak_wood', 'oak_planks'],
    ['crimson_hyphae', 'crimson_planks']
  ]

  for (const [logName, expectedPlanks] of cases) {
    const items = [{ name: logName, count: 1 }]
    const inventory = new InventoryManager({
      inventory: { items: () => items }
    }, {}, { error: assert.fail })
    let crafted
    inventory.craftOnce = async name => {
      crafted = name
      items.push({ name, count: 4 })
      return true
    }

    assert.equal(await inventory.makePlanks(1), true, logName)
    assert.equal(crafted, expectedPlanks, logName)
  }
})

test('stops plank crafting when a successful recipe produces no planks', async () => {
  const items = [{ name: 'stripped_oak_log', count: 1 }]
  const errors = []
  const inventory = new InventoryManager({
    inventory: { items: () => items }
  }, {}, { error: (error, context) => errors.push({ error, context }) })
  let attempts = 0
  inventory.craftOnce = async () => {
    attempts++
    return true
  }

  assert.equal(await inventory.makePlanks(1), false)
  assert.equal(attempts, 1)
  assert.match(errors[0].error.message, /made no progress/)
})

test('tries another wood type when the first inventory item has no plank recipe', async () => {
  const items = [
    { name: 'modded_log', count: 1 },
    { name: 'oak_log', count: 1 }
  ]
  const inventory = new InventoryManager({
    inventory: { items: () => items }
  }, {}, { error: assert.fail })
  const attempted = []
  inventory.craftOnce = async name => {
    attempted.push(name)
    if (name !== 'oak_planks') return false
    items.push({ name, count: 4 })
    return true
  }

  assert.equal(await inventory.makePlanks(1), true)
  assert.deepEqual(attempted, ['modded_planks', 'oak_planks'])
})

test('preserves the configured sapling reserve during inventory deposits', () => {
  const inventory = new InventoryManager({}, {
    reserve: { food: 8, buildingBlocks: 16, saplings: 4 }
  }, {})

  assert.equal(inventory.keepCount({ name: 'oak_sapling', count: 10 }, 8, 16, 4), 4)
  assert.equal(inventory.keepCount({ name: 'torch', count: 10 }, 8, 16, 4, 6), 6)
})

test('does not report a deposit when inventory contains only reserved tools', async () => {
  const items = [{ name: 'diamond_pickaxe', count: 1, type: 1, metadata: 0 }]
  const bot = {
    inventory: { items: () => items },
    pathfinder: { goto: async () => {} },
    blockAt: () => ({ name: 'chest' }),
    openContainer: async () => ({
      deposit: async () => assert.fail('reserved tool should not be deposited'),
      close: () => {}
    })
  }
  const inventory = new InventoryManager(bot, {
    baseChest: [0, 0, 0],
    inventoryFullAt: 1,
    reserve: { food: 8, buildingBlocks: 16, saplings: 4 }
  }, {})

  assert.equal(await inventory.depositIfNeeded(), false)
  assert.equal(bot.inventoryBusy, false)
})

test('serializes inventory operations and permits nested operations without deadlock', async () => {
  const bot = { inventory: { items: () => [] } }
  const inventory = new InventoryManager(bot, {}, {})
  const order = []
  let releaseFirst
  const firstWait = new Promise(resolve => { releaseFirst = resolve })
  const first = inventory.withInventoryLock(async () => {
    order.push('first-start')
    await firstWait
    await inventory.withInventoryLock(async () => { order.push('nested') })
    order.push('first-end')
  })
  const second = inventory.withInventoryLock(async () => { order.push('second') })

  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(order, ['first-start'])
  assert.equal(bot.inventoryBusy, true)
  releaseFirst()
  await Promise.all([first, second])

  assert.deepEqual(order, ['first-start', 'nested', 'first-end', 'second'])
  assert.equal(bot.inventoryBusy, false)
})

test('does not let async work spawned inside a finished lock bypass later transactions', async () => {
  const inventory = new InventoryManager({ inventory: { items: () => [] } }, {}, {})
  let background
  let releaseHolder
  let ranInBackground = false
  await inventory.withInventoryLock(() => {
    setImmediate(() => {
      background = inventory.withInventoryLock(() => { ranInBackground = true })
    })
  })

  const holder = inventory.withInventoryLock(async () => {
    await new Promise(resolve => { releaseHolder = resolve })
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ranInBackground, false)
  releaseHolder()
  await Promise.all([holder, background])
  assert.equal(ranInBackground, true)
})

test('crafts and equips a stone sword when cobblestone is available', async () => {
  const items = [
    { name: 'cobblestone', count: 2 },
    { name: 'stick', count: 1 }
  ]
  const bot = {
    inventory: { items: () => items },
    equip: async item => { bot.equipped = item }
  }
  const inventory = new InventoryManager(bot, {}, {})
  const crafted = []
  inventory.ensureTable = async () => ({ name: 'crafting_table' })
  inventory.craftOnce = async name => {
    crafted.push(name)
    if (name === 'stone_sword') items.push({ name, count: 1 })
    return true
  }

  assert.equal(await inventory.ensureSword(), true)
  assert.deepEqual(crafted, ['stone_sword'])
  assert.equal(bot.equipped.name, 'stone_sword')
})
