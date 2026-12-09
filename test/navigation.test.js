const test = require('node:test')
const assert = require('node:assert/strict')
const { withSpecialNavigation, createSectorExclusion } = require('../src/navigation')

test('special travel bypasses gathering sectors and restores mode after failure', async () => {
  const bot = { navigationMode: 'gather' }
  const exclusion = createSectorExclusion(bot, {
    withinBoundary: () => false,
    withinArea: () => false
  }, 'bot')
  const block = { position: {} }

  assert.equal(exclusion(block), 100)
  await assert.rejects(withSpecialNavigation(bot, async () => {
    assert.equal(bot.navigationMode, 'special')
    assert.equal(exclusion(block), 0)
    throw new Error('test failure')
  }), /test failure/)
  assert.equal(bot.navigationMode, 'gather')
})

test('excludes missing pathfinder block positions without throwing', () => {
  const bot = { navigationMode: 'gather' }
  const exclusion = createSectorExclusion(bot, {
    withinBoundary: position => Boolean(position),
    withinArea: position => Boolean(position)
  }, 'bot')

  assert.equal(exclusion(null), 100)
  assert.equal(exclusion({}), 100)
  assert.equal(exclusion({ position: null }), 100)
  assert.equal(exclusion({ position: {} }), 100)
})
