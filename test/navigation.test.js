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
