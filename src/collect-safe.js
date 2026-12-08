const { goals: { GoalFollow, GoalGetToBlock } } = require('mineflayer-pathfinder')

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function collectSafeBlock (bot, target, inventory = null) {
  if (inventory?.withInventoryLock) {
    return inventory.withInventoryLock(() => collectSafeBlockUnlocked(bot, target))
  }
  return collectSafeBlockUnlocked(bot, target)
}

async function collectSafeBlockUnlocked (bot, target) {
  // Get directly beside the target so the Mineflayer reach check cannot accept a
  // merely visible-but-too-distant block.
  await bot.pathfinder.goto(new GoalGetToBlock(
    target.position.x,
    target.position.y,
    target.position.z
  ))
  const block = bot.blockAt(target.position)
  if (!block || block.type !== target.type) return false
  if (!bot.canDigBlock(block)) {
    throw new Error(`Target ${block.name} at ${block.position} is still out of digging reach`)
  }

  await bot.tool.equipForBlock(block, {})
  if (!bot.canDigBlock(block)) {
    throw new Error(`Target ${block.name} at ${block.position} became unreachable`)
  }

  const drops = []
  const center = block.position.offset(0.5, 0.5, 0.5)
  const onItemDrop = entity => {
    if (entity.position.distanceTo(center) <= 0.75) drops.push(entity)
  }
  bot.on('itemDrop', onItemDrop)
  try {
    await bot.dig(block, true)
    await delay(200)
  } finally {
    bot.removeListener('itemDrop', onItemDrop)
  }
  if (bot.blockAt(target.position)?.type === target.type) {
    throw new Error(`Dig completed but ${target.name} at ${target.position} remains`)
  }

  // Follow each local drop once; this avoids a second search/pathing pass over the area.
  for (const entity of drops) {
    // Stay close enough to collect the drop before moving on.
    if (entity.isValid) await bot.pathfinder.goto(new GoalFollow(entity, 1))
  }
  return true
}

module.exports = { collectSafeBlock }
