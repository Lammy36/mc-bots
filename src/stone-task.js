const { goals: { GoalNear } } = require('mineflayer-pathfinder')
const { collectSafeBlock } = require('./collect-safe')
const { captureTaskVersion, isTaskCancelled } = require('./task-cancellation')

const TUNNEL_BLOCKS = new Set([
  'stone', 'deepslate', 'granite', 'diorite', 'andesite', 'tuff', 'calcite',
  'dripstone_block', 'netherrack', 'basalt', 'smooth_basalt', 'blackstone',
  'end_stone'
])

class StoneTask {
  constructor (bot, safety, logger, config, inventory, coordinator = null, username = bot.username, lightingTask = null) {
    this.bot = bot
    this.safety = safety
    this.logger = logger
    this.config = config
    this.inventory = inventory
    this.coordinator = coordinator
    this.username = username
    this.lightingTask = lightingTask
    this.direction = null
    this.startY = null
  }

  tunnelDirection () {
    if (this.direction) return this.direction
    const yaw = this.bot.entity.yaw
    const cardinal = Math.round(yaw / (Math.PI / 2))
    const directions = [
      { x: 0, z: 1 }, { x: -1, z: 0 }, { x: 0, z: -1 }, { x: 1, z: 0 }
    ]
    this.direction = directions[((cardinal % 4) + 4) % 4]
    return this.direction
  }

  async run () {
    const { x: dx, z: dz } = this.tunnelDirection()
    const position = this.bot.entity.position.floored()
    if (this.startY === null) this.startY = position.y
    const front = position.offset(dx, 0, dz)
    if (!this.isInBounds(front)) return false
    const floor = this.bot.blockAt(position.offset(0, -1, 0))
    const hazards = this.safety.getHazards()
    const safeFloor = block => block?.boundingBox === 'block' && !hazards.has(block.type)
    if (!safeFloor(floor)) return false

    const horizontalFloor = this.bot.blockAt(front.offset(0, -1, 0))
    if (safeFloor(horizontalFloor)) {
      const cleared = await this.clearPositions([front, front.offset(0, 1, 0)])
      if (cleared > 0) {
        return this.advance(front)
      }
    }

    const stepFeet = front.offset(0, -1, 0)
    if (!this.isInBounds(stepFeet)) return false
    const stepFloor = this.bot.blockAt(stepFeet.offset(0, -1, 0))
    if (stepFeet.y >= this.startY - this.config.maxStaircaseDepth && safeFloor(stepFloor)) {
      const cleared = await this.clearPositions([stepFeet, stepFeet.offset(0, 1, 0)])
      if (cleared > 0) {
        return this.advance(stepFeet)
      }
    }
    return false
  }

  isInBounds (position) {
    return !this.coordinator ||
      (this.coordinator.withinBoundary(position) &&
       this.coordinator.withinArea(position, this.username))
  }

  isMineableTunnelBlock (block) {
    return Boolean(block && TUNNEL_BLOCKS.has(block.name))
  }

  async clearPositions (positions) {
    const taskVersion = captureTaskVersion(this.bot)
    let cleared = 0
    let discovered = false
    for (const targetPosition of positions) {
      if (!this.isInBounds(targetPosition)) continue
      if (this.coordinator?.isFailed(targetPosition)) continue
      const block = this.bot.blockAt(targetPosition)
      if (!this.isMineableTunnelBlock(block) || block.boundingBox !== 'block' ||
          !this.safety.isSafeTarget(block)) continue
      if (this.coordinator && !this.coordinator.claim(block.position, this.username)) continue
      this.safety.setTarget(block.position)
      const before = this.inventory.cobbleCount()
      let collected = false
      try {
        collected = await collectSafeBlock(this.bot, block, this.inventory)
        if (collected) {
          cleared++
        } else {
          this.safety.blacklistTarget(block.position)
        }
      } catch (error) {
        if (isTaskCancelled(this.bot, taskVersion, error)) return cleared
        this.safety.blacklistTarget(block.position)
        this.logger.error(error, 'collect stone')
      } finally {
        this.safety.setTarget(null)
        this.coordinator?.release(block.position, this.username)
      }
      if (!collected) this.coordinator?.recordFailure(block.position)
      else if (this.coordinator?.discover(block.name, block.position)) discovered = true
      if (collected && block.name === 'stone') {
        const gained = Math.max(0, this.inventory.cobbleCount() - before)
        this.logger.record(1, gained)
        this.coordinator?.recordCollection('cobblestone', gained)
      }
    }
    if (discovered) this.coordinator.flush()
    return cleared
  }

  async advance (destination) {
    if (!this.isInBounds(destination)) return false
    try {
      await this.bot.pathfinder.goto(new GoalNear(destination.x, destination.y, destination.z, 1))
      await this.lightingTask?.run()
      return true
    } catch (error) {
      this.logger.error(error, 'advance tunnel')
      return false
    }
  }
}

module.exports = { StoneTask }
