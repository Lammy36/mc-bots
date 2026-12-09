const test = require('node:test')
const assert = require('node:assert/strict')
const { mergeDefaults } = require('../src/config')
const { resolveContract } = require('../src/contracts')

test('adds new settings while preserving legacy config overrides', () => {
  const config = mergeDefaults({
    host: 'localhost',
    scanDistance: 48,
    explorationRadius: 128,
    reserve: { food: 3, buildingBlocks: 5 }
  })

  assert.equal(config.scanDistance, 48)
  assert.equal(config.explorationRadius, 128)
  assert.deepEqual(config.reserve, { food: 3, buildingBlocks: 5, saplings: 4 })
  assert.equal(config.playerInteraction.enabled, false)
  assert.deepEqual(config.contracts, {})
  assert.deepEqual(config.reconnect, {
    initialMs: 3000,
    maximumMs: 6000,
    jitterMs: 1000,
    staggerMs: 5000,
    probeTimeoutMs: 2000,
    probeCooldownMs: 5000,
    unavailableCooldownMs: 5000,
    throttleCooldownMs: 30000
  })
  assert.equal(config.followTimeoutMs, 120000)
  assert.equal(config.explorationIntervalMs, 120000)
  assert.equal(config.treeRegeneration.plantPerTree, 1)
  assert.equal(config.pathfinding.tickTimeoutMs, 25)
})

test('resolves supported contract outputs and rejects unsupported ingots', () => {
  const ores = [
    'iron_ore', 'deepslate_iron_ore', 'gold_ore', 'copper_ore',
    'nether_quartz_ore', 'coal_ore'
  ]
  assert.equal(resolveContract('iron_ore', ores).output, 'raw_iron')
  assert.equal(resolveContract('gold', ores).output, 'raw_gold')
  assert.equal(resolveContract('copper', ores).output, 'raw_copper')
  assert.equal(resolveContract('quartz', ores).output, 'quartz')
  assert.equal(resolveContract('iron_ingot', ores), null)
  assert.equal(resolveContract('unknown_block', ores), null)
})
