const { collectSafeBlock } = require('./collect-safe')

class OreTask {
  constructor (bot, safety, inventory, logger, config, coordinator = null) {
    this.bot = bot
    this.safety = safety
    this.inventory = inventory
    this.logger = logger
    this.config = config
    this.coordinator = coordinator
    this.contractName = null
  }

  findTarget () {
    const ores = new Set(this.config.ores)
    if (this.contractName) {
      const contract = this.contractName
        .replace(/^raw_/, '')
        .replace(/_ore$/, '')
        .replace(/_ingot$/, '')
      const searchTerm = contract === 'lapis_lazuli' ? 'lapis' : contract
      const matchingOres = [...ores].filter(name => name.includes(searchTerm))
      if (matchingOres.length) {
        ores.clear()
        matchingOres.forEach(name => ores.add(name))
      }
    }
    const positions = this.bot.findBlocks({
      point: this.bot.entity.position,
      matching: block => ores.has(block.name),
      maxDistance: this.config.scanDistance,
      count: this.config.maxTargets
    })
    const knownPositions = this.coordinator?.knownPositions([...ores]) || []
    const blocks = [...new Map([...positions, ...knownPositions]
      .map(position => [position.toString(), this.bot.blockAt(position)])
      .filter(([, block]) => block)).values()]
    let discovered = false
    for (const block of blocks) {
      if (block && this.coordinator?.withinBoundary(block.position) &&
          this.coordinator.discover(block.name, block.position)) discovered = true
    }
    if (discovered) this.coordinator.flush()
    return blocks
      .filter(block => block)
      .filter(block => ores.has(block.name))
      .filter(block => block && this.safety.isSafeTarget(block) &&
        (!this.coordinator || (this.coordinator.withinBoundary(block.position) &&
          this.coordinator.withinArea(block.position, this.bot.username) &&
          !this.coordinator.isClaimedByOther(block.position, this.bot.username) &&
          !this.coordinator.isFailed(block.position))))
      .filter(block => !block.harvestTools ||
        Object.keys(block.harvestTools).length === 0 ||
        this.inventory.items().some(item => block.harvestTools[item.type]))
      .sort((a, b) =>
        a.position.distanceTo(this.bot.entity.position) -
        b.position.distanceTo(this.bot.entity.position))[0] || null
  }

  async run (target = this.findTarget()) {
    if (!target) return false
    if (this.coordinator && !this.coordinator.claim(target.position, this.bot.username)) return false
    const before = this.inventory.items().reduce((sum, item) => sum + item.count, 0)
    this.safety.setTarget(target.position)
    try {
      if (!this.safety.isSafeTarget(this.bot.blockAt(target.position))) return false
      await collectSafeBlock(this.bot, target)
      const after = this.inventory.items().reduce((sum, item) => sum + item.count, 0)
      this.logger.record(1, Math.max(0, after - before))
      if (this.coordinator?.discover(target.name, target.position)) this.coordinator.flush()
      return true
    } catch (error) {
      this.safety.blacklistTarget(target.position)
      this.coordinator?.recordFailure(target.position)
      this.logger.error(error, 'mine ore')
      return false
    } finally {
      this.safety.setTarget(null)
      this.coordinator?.release(target.position, this.bot.username)
    }
  }
}

module.exports = { OreTask }
