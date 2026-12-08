const { goals: { GoalNear } } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { collectSafeBlock } = require('./collect-safe')

const LOG_NAME = /_(?:log|stem|hyphae|wood)$/
const ADJACENT = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]

class WoodTask {
  constructor (bot, safety, logger, config, inventory) {
    this.bot = bot
    this.safety = safety
    this.logger = logger
    this.config = config
    this.inventory = inventory
    this.targets = []
    this.lastRefresh = 0
  }

  findLogPositions () {
    return this.bot.findBlocks({
      point: this.bot.entity.position,
      matching: block => LOG_NAME.test(block.name),
      maxDistance: this.config.scanDistance,
      count: this.config.maxTargets
    })
  }

  groupTrees (positions) {
    const remaining = new Map(positions.map(position => [position.toString(), position]))
    const groups = []
    while (remaining.size) {
      const first = remaining.values().next().value
      const group = []
      const queue = [first]
      remaining.delete(first.toString())
      while (queue.length) {
        const current = queue.pop()
        group.push(current)
        for (const [dx, dy, dz] of ADJACENT) {
          const neighbor = current.offset(dx, dy, dz)
          const key = neighbor.toString()
          if (remaining.has(key)) {
            queue.push(remaining.get(key))
            remaining.delete(key)
          }
        }
      }
      groups.push(group)
    }
    return groups
  }

  async pathCost (position) {
    try {
      const goal = new GoalNear(position.x, position.y, position.z, 3)
      const result = this.bot.pathfinder.getPathTo(this.bot.pathfinder.movements, goal, 1500)
      return result.status === 'success' ? result.cost : Number.POSITIVE_INFINITY
    } catch (error) {
      this.logger.error(error, 'rank tree path')
      return Number.POSITIVE_INFINITY
    }
  }

  async refreshTargets () {
    const groups = this.groupTrees(this.findLogPositions())
    const ranked = await Promise.all(groups.map(async blocks => {
      const usable = blocks.map(position => this.bot.blockAt(position))
        .filter(block => this.safety.isSafeTarget(block))
      if (!usable.length) return null
      const base = usable.reduce((lowest, block) =>
        block.position.y < lowest.position.y ? block : lowest, usable[0])
      return { positions: usable.map(block => block.position.clone()), cost: await this.pathCost(base.position) }
    }))
    this.targets = ranked.filter(Boolean).sort((a, b) => a.cost - b.cost)
    this.lastRefresh = Date.now()
  }

  async run () {
    if (this.targets.length < 2 || Date.now() - this.lastRefresh > 30000) await this.refreshTargets()
    const tree = this.targets.shift()
    if (!tree) return false
    const logs = tree.positions.map(position => this.bot.blockAt(position))
      .filter(block => this.safety.isSafeTarget(block))
      .sort((a, b) => a.position.y - b.position.y)
    if (!logs.length) return false

    const location = logs[0].position
    let collectedAny = false
    for (const block of logs) {
      if (this.safety.isBlacklisted(block.position)) continue
      const current = this.bot.blockAt(block.position)
      if (!this.safety.isSafeTarget(current)) continue
      this.safety.setTarget(current.position)
      const before = this.inventory.count(item => item.name === current.name)
      let collected = false
      try {
        collected = await collectSafeBlock(this.bot, current)
      } catch (error) {
        this.safety.blacklistTarget(current.position)
        this.logger.error(error, 'collect log')
      } finally {
        this.safety.setTarget(null)
      }
      if (!collected) this.safety.blacklistTarget(current.position)
      const after = this.inventory.count(item => item.name === current.name)
      if (collected) {
        collectedAny = true
        this.logger.record(1, Math.max(0, after - before))
      }
    }
    if (collectedAny) await this.replant(location)
    return collectedAny
  }

  async replant (near) {
    const dirtNames = new Set(['dirt', 'grass_block', 'podzol', 'coarse_dirt', 'moss_block'])
    const supports = this.bot.findBlocks({
      point: near,
      maxDistance: 4,
      count: 12,
      matching: block => dirtNames.has(block.name) &&
        this.bot.blockAt(block.position.offset(0, 1, 0))?.boundingBox === 'empty'
    })
    for (const position of supports) {
      const sapling = this.inventory.items().find(item => item.name.endsWith('_sapling'))
      if (!sapling) return
      const support = this.bot.blockAt(position)
      if (!support || this.bot.blockAt(position.offset(0, 1, 0))?.boundingBox !== 'empty') continue
      try {
        await this.bot.pathfinder.goto(new GoalNear(position.x, position.y, position.z, 3))
        await this.bot.equip(sapling, 'hand')
        await this.bot.placeBlock(support, new Vec3(0, 1, 0))
      } catch (error) {
        this.logger.error(error, 'replant sapling')
      }
    }
  }
}

module.exports = { WoodTask }
