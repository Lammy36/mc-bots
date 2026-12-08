const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { collectSafeBlock } = require('../src/collect-safe')

test('uses a reachable follow range to pick up a broken block drop', async () => {
  const bot = new EventEmitter()
  const position = new Vec3(1, 1, 1)
  const block = { position, type: 1, name: 'stone' }
  const drop = {
    position: position.offset(0.5, 0.5, 0.5),
    isValid: true
  }
  const goals = []
  let blockExists = true
  bot.pathfinder = {
    goto: async goal => { goals.push(goal) }
  }
  bot.blockAt = () => blockExists ? block : { type: 0 }
  bot.canDigBlock = () => true
  bot.tool = { equipForBlock: async () => {} }
  bot.dig = async () => {
    blockExists = false
    bot.emit('itemDrop', drop)
  }

  assert.equal(await collectSafeBlock(bot, block), true)
  assert.equal(goals[1].rangeSq, 1)
})
