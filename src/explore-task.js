const { Vec3 } = require('vec3')
const { goals: { GoalNear } } = require('mineflayer-pathfinder')
const { captureTaskVersion, isTaskCancelled } = require('./task-cancellation')

const MAX_VISITED_POSITIONS = 4096
const MAX_FAILED_WAYPOINTS = 4096
const FAILED_WAYPOINT_MS = 120000
const WAYPOINT_ATTEMPTS = 4

class ExploreTask {
  constructor (bot, config, logger, coordinator = null, username = bot.username) {
    this.bot = bot
    this.config = config
    this.logger = logger
    this.coordinator = coordinator
    this.username = username
    const origin = coordinator?.origin || bot.entity.position.floored()
    this.center = new Vec3(origin.x, origin.y, origin.z)
    this.visited = new Set(coordinator?.memory.data.explored.map(entry => entry.key) || [])
    this.failedWaypoints = new Map()
  }

  findSurface (x, z, aroundY) {
    const hazards = new Set([
      this.bot.data.blocksByName.water?.id,
      this.bot.data.blocksByName.flowing_water?.id,
      this.bot.data.blocksByName.lava?.id,
      this.bot.data.blocksByName.flowing_lava?.id
    ].filter(Number.isInteger))
    const gravity = this.bot.pathfinder.movements?.gravityBlocks

    for (let y = aroundY + 10; y >= aroundY - 20; y--) {
      const floor = this.bot.blockAt(new Vec3(x, y, z))
      const feet = this.bot.blockAt(new Vec3(x, y + 1, z))
      const head = this.bot.blockAt(new Vec3(x, y + 2, z))
      if (floor?.boundingBox !== 'block' || hazards.has(floor.type) ||
          gravity?.has(floor.type) || feet?.boundingBox !== 'empty' ||
          head?.boundingBox !== 'empty' || hazards.has(feet.type) || hazards.has(head.type)) continue
      return new Vec3(x, y + 1, z)
    }
    return null
  }

  markVisited (position) {
    const key = position.toString()
    this.visited.delete(key)
    this.visited.add(key)
    while (this.visited.size > MAX_VISITED_POSITIONS) {
      this.visited.delete(this.visited.values().next().value)
    }
  }

  async run () {
    if (!this.bot.entity) return false
    const taskVersion = captureTaskVersion(this.bot)
    const current = this.bot.entity.position.floored()
    const candidates = []
    const revisits = []
    const now = Date.now()
    for (const [key, expiresAt] of this.failedWaypoints) {
      if (expiresAt <= now) this.failedWaypoints.delete(key)
    }

    const heading = Math.random() * Math.PI * 2
    for (const distance of [24, 40]) {
      for (let spoke = 0; spoke < 8; spoke++) {
        const angle = heading + spoke * Math.PI / 4
        const x = Math.floor(current.x + Math.cos(angle) * distance)
        const z = Math.floor(current.z + Math.sin(angle) * distance)
        const candidate = new Vec3(x, current.y, z)
        if (Math.hypot(x - this.center.x, z - this.center.z) > this.config.explorationRadius ||
            (this.coordinator &&
             (!this.coordinator.withinArea(candidate, this.username) ||
              !this.coordinator.withinBoundary(candidate)))) continue
        const position = this.findSurface(x, z, current.y)
        if (!position || this.failedWaypoints.has(position.toString())) continue
        if (this.visited.has(position.toString()) ||
            this.coordinator?.isExplored(position)) revisits.push(position)
        else candidates.push(position)
      }
    }

    const options = (candidates.length ? candidates : revisits)
      .sort((a, b) => a.distanceTo(current) - b.distanceTo(current))
    if (!options.length) return false

    let lastError
    for (const destination of options.slice(0, WAYPOINT_ATTEMPTS)) {
      try {
        await this.bot.pathfinder.goto(new GoalNear(
          destination.x,
          destination.y,
          destination.z,
          1
        ))
        this.markVisited(destination)
        this.coordinator?.recordExplored(destination)
        return true
      } catch (error) {
        if (isTaskCancelled(this.bot, taskVersion, error)) return false
        this.failedWaypoints.set(destination.toString(), Date.now() + FAILED_WAYPOINT_MS)
        while (this.failedWaypoints.size > MAX_FAILED_WAYPOINTS) {
          this.failedWaypoints.delete(this.failedWaypoints.keys().next().value)
        }
        lastError = error
      }
    }
    if (lastError) this.logger.error(lastError, 'explore waypoint')
    return false
  }
}

module.exports = { ExploreTask }
