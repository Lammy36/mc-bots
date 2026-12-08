const { goals: { GoalNear } } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { collectSafeBlock } = require('./collect-safe')
const { captureTaskVersion, isTaskCancelled } = require('./task-cancellation')

const LOG_NAME = /_(?:log|stem|hyphae|wood)$/
const ADJACENT = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]

class WoodTask {
  constructor (bot, safety, logger, config, inventory, coordinator = null) {
    this.bot = bot
    this.safety = safety
    this.logger = logger
    this.config = config
    this.inventory = inventory
    this.coordinator = coordinator
    this.contractName = null
    this.targets = []
    this.lastRefresh = 0
  }

  findLogPositions () {
    const scanned = this.bot.findBlocks({
      point: this.bot.entity.position,
      matching: block => LOG_NAME.test(block.name) &&
        (!this.contractName || block.name === this.contractName),
      maxDistance: this.config.scanDistance,
      count: this.config.maxTargets
    })
    const knownLogs = this.coordinator?.knownResources().filter(name => LOG_NAME.test(name)) || []
    const positions = [...scanned, ...(this.coordinator?.knownPositions(knownLogs) || [])]
    const unique = [...new Map(positions.map(position => [position.toString(), position])).values()]
    let discovered = false
    for (const position of unique) {
      const block = this.bot.blockAt(position)
      if (block && this.coordinator?.withinBoundary(position) &&
          this.coordinator.discover(block.name, position)) discovered = true
    }
    if (discovered) this.coordinator.flush()
    return unique.filter(position => {
      const block = this.bot.blockAt(position)
      return block && LOG_NAME.test(block.name) &&
        (!this.contractName || block.name === this.contractName) &&
        (!this.coordinator || (this.coordinator.withinBoundary(position) &&
          this.coordinator.withinArea(position, this.bot.username) &&
          !this.coordinator.isClaimedByOther(position, this.bot.username) &&
          !this.coordinator.isFailed(position)))
    })
  }

  woodType (name) {
    return name.replace(/^stripped_/, '').replace(/_(?:log|stem|hyphae|wood)$/, '')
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
    const taskVersion = captureTaskVersion(this.bot)
    await this.replantPending()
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
      if (this.coordinator && !this.coordinator.claim(block.position, this.bot.username)) continue
      const current = this.bot.blockAt(block.position)
      if (!this.safety.isSafeTarget(current)) {
        this.coordinator?.release(block.position, this.bot.username)
        continue
      }
      this.safety.setTarget(current.position)
      const before = this.inventory.count(item => item.name === current.name)
      let collected = false
      try {
        collected = await collectSafeBlock(this.bot, current, this.inventory)
      } catch (error) {
        if (isTaskCancelled(this.bot, taskVersion, error)) return collectedAny
        this.safety.blacklistTarget(current.position)
        this.logger.error(error, 'collect log')
      } finally {
        this.safety.setTarget(null)
        this.coordinator?.release(block.position, this.bot.username)
      }
      if (!collected) {
        if (taskVersion !== captureTaskVersion(this.bot)) return collectedAny
        this.safety.blacklistTarget(current.position)
        this.coordinator?.recordFailure(current.position)
      }
      const after = this.inventory.count(item => item.name === current.name)
      if (collected) {
        this.coordinator?.discover(current.name, current.position)
        collectedAny = true
        this.logger.record(1, Math.max(0, after - before))
        this.coordinator?.recordCollection(current.name, Math.max(0, after - before))
      }
    }
    if (collectedAny) {
      if (this.coordinator?.discover('replant_site', location)) this.coordinator.flush()
      if (await this.replant(location)) this.coordinator?.forgetDiscovery('replant_site', location)
    }
    return collectedAny
  }

  async replantPending () {
    if (!this.coordinator || !this.inventory.items().some(item => item.name.endsWith('_sapling'))) return
    const positions = this.coordinator.discoveriesFor('replant_site')
      .map(key => key.match(/-?\d+(?:\.\d+)?/g)?.map(Number))
      .filter(coordinates => coordinates?.length === 3)
      .map(coordinates => new Vec3(...coordinates))
      .filter(position => this.coordinator.withinBoundary(position) &&
        this.coordinator.withinArea(position, this.bot.username) &&
        position.distanceTo(this.bot.entity.position) <= this.config.scanDistance)
    for (const position of positions.slice(0, 3)) {
      if (await this.replant(position)) this.coordinator.forgetDiscovery('replant_site', position)
    }
  }

  async replant (near) {
    const perTree = this.config.treeRegeneration?.plantPerTree ?? 1
    let remaining = perTree
    const dirtNames = new Set(['dirt', 'grass_block', 'podzol', 'coarse_dirt', 'moss_block'])
    const supports = this.bot.findBlocks({
      point: near,
      maxDistance: 4,
      count: 12,
      matching: block => dirtNames.has(block.name) &&
        (!this.coordinator || (this.coordinator.withinBoundary(block.position) &&
          this.coordinator.withinArea(block.position, this.bot.username))) &&
        this.bot.blockAt(block.position.offset(0, 1, 0))?.boundingBox === 'empty'
    })
    let planted = false
    for (const position of supports) {
      if (remaining <= 0) break
      const sapling = this.inventory.items().find(item => item.name.endsWith('_sapling'))
      if (!sapling) return planted
      try {
        await this.bot.pathfinder.goto(new GoalNear(position.x, position.y, position.z, 3))
        const support = this.bot.blockAt(position)
        const plantPosition = position.offset(0, 1, 0)
        const plantingSpace = this.bot.blockAt(plantPosition)
        if (!support || !dirtNames.has(support.name) || !plantingSpace ||
            plantingSpace.boundingBox !== 'empty' ||
            !this.coordinatorWithinBounds(position)) continue
        const currentSapling = this.inventory.items().find(item => item.name.endsWith('_sapling'))
        if (!currentSapling) return planted
        const plant = async () => {
          await this.bot.equip(currentSapling, 'hand')
          await this.bot.placeBlock(support, new Vec3(0, 1, 0))
        }
        if (this.inventory.withInventoryLock) await this.inventory.withInventoryLock(plant)
        else await plant()
        planted = true
        remaining--
      } catch (error) {
        this.logger.error(error, 'replant sapling')
      }
    }
    return planted
  }

  coordinatorWithinBounds (position) {
    return !this.coordinator ||
      (this.coordinator.withinBoundary(position) &&
       this.coordinator.withinArea(position, this.bot.username))
  }
}

module.exports = { WoodTask }
