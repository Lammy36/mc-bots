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
  return block => {
    if (bot.navigationMode === 'special') return 0
    const position = block?.position
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return 100
    return coordinator.withinBoundary(position) &&
      coordinator.withinArea(position, username)
      ? 0
      : 100
  }
}

module.exports = { withSpecialNavigation, createSectorExclusion }
