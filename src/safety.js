const { Vec3 } = require('vec3')
const { goals: { GoalNear } } = require('mineflayer-pathfinder')
const { withSpecialNavigation } = require('./navigation')

const MAX_BLACKLIST_ENTRIES = 4096
const OFFSETS = [
  new Vec3(0, 0, 0), new Vec3(0, 1, 0), new Vec3(0, -1, 0),
  new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)
]

class Safety {
  constructor (bot, config, logger, coordinator = null) {
    this.bot = bot
    this.config = config
    this.logger = logger
    this.coordinator = coordinator
    this.blacklist = new Map()
    this.activeTarget = null
    this.lastPosition = null
    this.lastMoveAt = Date.now()
    this.recovering = false
    this.lastRecoveryAt = 0
    this.timer = setInterval(() => this.checkStuck(), 1000)
    this.timer.unref()
  }

  getHazards () {
    return new Set([
      this.bot.data.blocksByName.lava?.id,
      this.bot.data.blocksByName.flowing_lava?.id,
      this.bot.data.blocksByName.water?.id,
      this.bot.data.blocksByName.flowing_water?.id
    ].filter(Number.isInteger))
  }

  isSafeTarget (block) {
    if (!block || !block.diggable || this.isBlacklisted(block.position)) return false
    if (this.bot.pathfinder.movements?.gravityBlocks.has(block.type)) return false
    const hazards = this.getHazards()
    for (const offset of OFFSETS) {
      const neighbor = this.bot.blockAt(block.position.plus(offset))
      if (neighbor && hazards.has(neighbor.type)) return false
    }
    const above = this.bot.blockAt(block.position.offset(0, 1, 0))
    if (above && this.bot.pathfinder.movements?.gravityBlocks.has(above.type)) return false
    return true
  }

  setTarget (position) {
    this.activeTarget = position ? position.clone() : null
  }

  stop () {
    clearInterval(this.timer)
  }

  isBlacklisted (position) {
    if (this.coordinator?.isFailed(position)) return true
    const key = position.toString()
    const until = this.blacklist.get(key)
    if (!until) return false
    if (until < Date.now()) {
      this.blacklist.delete(key)
      return false
    }
    return true
  }

  blacklistTarget (position) {
    if (!position) return
    this.coordinator?.recordFailure(position)
    const key = position.toString()
    this.blacklist.delete(key)
    this.blacklist.set(key, Date.now() + 120000)
    while (this.blacklist.size > MAX_BLACKLIST_ENTRIES) {
      this.blacklist.delete(this.blacklist.keys().next().value)
    }
  }

  checkStuck () {
    const entity = this.bot.entity
    if (!entity) return
    const now = Date.now()
    const current = entity.position
    if (!this.lastPosition || current.distanceTo(this.lastPosition) > 0.35) {
      this.lastPosition = current.clone()
      this.lastMoveAt = now
      return
    }
    const pathfinder = this.bot.pathfinder
    if (!pathfinder?.isMoving() || pathfinder.isMining() || pathfinder.isBuilding()) {
      this.lastMoveAt = now
      return
    }
    if (now - this.lastMoveAt < this.config.stuckSeconds * 1000) return

    this.logger.error(new Error('No meaningful movement; abandoning target'), 'stuck')
    this.blacklistTarget(this.activeTarget)
    this.activeTarget = null
    pathfinder.setGoal(null)
    this.lastMoveAt = now
  }

  async recoverHealth () {
    if (this.recovering || !this.bot.entity || this.bot.health > this.config.lowHealthThreshold) return
    if (Date.now() - this.lastRecoveryAt < 10000) return
    this.recovering = true
    this.lastRecoveryAt = Date.now()
    try {
      this.bot.pathfinder.setGoal(null)
      const origin = this.bot.entity.position.floored()
      const safe = []
      const hazards = this.getHazards()
      for (let dx = -5; dx <= 5; dx++) {
        for (let dz = -5; dz <= 5; dz++) {
          for (let dy = -2; dy <= 2; dy++) {
            const feet = origin.offset(dx, dy, dz)
            const floor = this.bot.blockAt(feet.offset(0, -1, 0))
            const space = this.bot.blockAt(feet)
            const head = this.bot.blockAt(feet.offset(0, 1, 0))
            if (floor && floor.boundingBox === 'block' && space?.boundingBox === 'empty' &&
                head?.boundingBox === 'empty' && !hazards.has(floor.type) &&
                !OFFSETS.some(offset => hazards.has(this.bot.blockAt(feet.plus(offset))?.type))) {
              safe.push(feet)
            }
          }
        }
      }
      const destination = safe.filter(position => position.distanceTo(origin) > 2)
        .sort((a, b) => a.distanceTo(origin) - b.distanceTo(origin))[0]
      if (destination) {
        await withSpecialNavigation(
          this.bot,
          () => this.bot.pathfinder.goto(new GoalNear(destination.x, destination.y, destination.z, 1))
        )
      }
    } catch (error) {
      this.logger.error(error, 'health recovery')
    } finally {
      this.recovering = false
    }
  }
}

module.exports = { Safety }
