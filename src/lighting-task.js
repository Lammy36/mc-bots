const { Vec3 } = require('vec3')

const DIRECTIONS = [
  new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1),
  new Vec3(0, 0, -1), new Vec3(0, 1, 0)
]

class LightingTask {
  constructor (bot, inventory, logger, config) {
    this.bot = bot
    this.inventory = inventory
    this.logger = logger
    this.config = config
  }

  async run () {
    const operation = () => this.runUnlocked()
    return this.inventory.withInventoryLock
      ? this.inventory.withInventoryLock(operation)
      : operation()
  }

  async runUnlocked () {
    if (!this.config.lighting.enabled || !this.bot.entity) return false
    const position = this.bot.entity.position.floored()
    const current = this.bot.blockAt(position)
    const light = current?.light ?? this.bot.blockAt(position.offset(0, 1, 0))?.light
    if (!Number.isFinite(light) || light > this.config.lighting.lightThreshold) return false
    if (!await this.inventory.ensureTorches(this.config.lighting.torchReserve)) return false

    const torch = this.inventory.items().find(item => item.name === 'torch')
    if (!torch) return false
    for (const direction of DIRECTIONS) {
      const target = position.plus(direction)
      if (this.bot.blockAt(target)?.boundingBox !== 'empty') continue
      for (const face of DIRECTIONS) {
        const support = this.bot.blockAt(target.minus(face))
        if (support?.boundingBox !== 'block') continue
        try {
          await this.bot.equip(torch, 'hand')
          await this.bot.placeBlock(support, face)
          return true
        } catch (error) {
          this.logger.error(error, 'place torch')
        }
      }
    }
    return false
  }
}

module.exports = { LightingTask }
