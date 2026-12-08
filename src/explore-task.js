const { Vec3 } = require('vec3')
const { goals: { GoalNear } } = require('mineflayer-pathfinder')

class ExploreTask {
  constructor (bot, config, logger) {
    this.bot = bot
    this.config = config
    this.logger = logger
    this.center = bot.entity.position.floored()
    this.visited = new Set()
  }

  findSurface (x, z, aroundY) {
    const hazards = new Set([
      this.bot.data.blocksByName.water?.id,
      this.bot.data.blocksByName.flowing_water?.id,
      this.bot.data.blocksByName.lava?.id,
      this.bot.data.blocksByName.flowing_lava?.id
    ].filter(Number.isInteger))
    const gravity = this.bot.pathfinder.movements.gravityBlocks

    for (let y = aroundY + 10; y >= aroundY - 20; y--) {
      const floor = this.bot.blockAt(new Vec3(x, y, z))
      const feet = this.bot.blockAt(new Vec3(x, y + 1, z))
      const head = this.bot.blockAt(new Vec3(x, y + 2, z))
      if (floor?.boundingBox !== 'block' || hazards.has(floor.type) ||
          gravity.has(floor.type) || feet?.boundingBox !== 'empty' ||
          head?.boundingBox !== 'empty' || hazards.has(feet.type) || hazards.has(head.type)) continue
      return new Vec3(x, y + 1, z)
    }
    return null
  }

  async run () {
    const current = this.bot.entity.position.floored()
    const candidates = []
    for (let attempt = 0; attempt < 8; attempt++) {
      const angle = Math.random() * Math.PI * 2
      const distance = 16 + Math.random() * 16
      const x = Math.floor(current.x + Math.cos(angle) * distance)
      const z = Math.floor(current.z + Math.sin(angle) * distance)
      if (Math.hypot(x - this.center.x, z - this.center.z) > this.config.explorationRadius) continue
      const position = this.findSurface(x, z, current.y)
      if (!position || this.visited.has(position.toString())) continue
      candidates.push(position)
    }

    if (!candidates.length) return false

    const destination = candidates[Math.floor(Math.random() * candidates.length)]
    this.visited.add(destination.toString())
    try {
      await this.bot.pathfinder.goto(new GoalNear(
        destination.x,
        destination.y,
        destination.z,
        1
      ))
      return true
    } catch (error) {
      this.logger.error(error, 'explore waypoint')
      return false
    }
  }
}

module.exports = { ExploreTask }
