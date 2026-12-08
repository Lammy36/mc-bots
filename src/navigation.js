async function withSpecialNavigation (bot, operation) {
  const previous = bot.navigationMode || 'gather'
  bot.navigationMode = 'special'
  try {
    return await operation()
  } finally {
    bot.navigationMode = previous
  }
}

function createSectorExclusion (bot, coordinator, username) {
  return block => bot.navigationMode === 'special' ||
    (coordinator.withinBoundary(block.position) && coordinator.withinArea(block.position, username))
    ? 0
    : 100
}

module.exports = { withSpecialNavigation, createSectorExclusion }
