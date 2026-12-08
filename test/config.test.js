const test = require('node:test')
const assert = require('node:assert/strict')
const { mergeDefaults } = require('../src/config')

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
  assert.equal(config.playerInteraction.enabled, true)
  assert.deepEqual(config.contracts, {})
})
