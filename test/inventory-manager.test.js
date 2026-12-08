const test = require('node:test')
const assert = require('node:assert/strict')
const { InventoryManager } = require('../src/inventory-manager')

test('counts nether hyphae as wood for crafting and task selection', () => {
  const bot = {
    inventory: {
      items: () => [
        { name: 'crimson_hyphae', count: 2 },
        { name: 'warped_stem', count: 1 }
      ]
    }
  }
  const inventory = new InventoryManager(bot, {}, {})

  assert.equal(inventory.logCount(), 3)
})
