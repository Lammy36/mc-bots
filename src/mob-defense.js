const { Vec3 } = require('vec3')
const { goals: { GoalFollow, GoalNear } } = require('mineflayer-pathfinder')
const { withSpecialNavigation } = require('./navigation')

const HOSTILE_RANGE = 16
const ATTACK_RANGE = 3.5
const ATTACK_COOLDOWN_MS = 650
const FLEE_DISTANCE = 12

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

class MobDefense {
  constructor (bot, inventory, logger) {
    this.bot = bot
    this.inventory = inventory
    this.logger = logger
  }

  findTarget () {
    if (!this.bot.entity) return null
    return Object.values(this.bot.entities)
      .filter(entity => entity && entity !== this.bot.entity &&
        entity.kind === 'Hostile mobs' && entity.position &&
        entity.position.distanceTo(this.bot.entity.position) <= HOSTILE_RANGE)
      .sort((a, b) =>
        a.position.distanceTo(this.bot.entity.position) -
        b.position.distanceTo(this.bot.entity.position))[0] || null
  }

  isPresent (target) {
    return this.bot.entities[target.id] === target
  }

  findFleeDestination (target) {
    const origin = this.bot.entity.position.floored()
    const dx = origin.x - target.position.x
    const dz = origin.z - target.position.z
    const awayAngle = dx === 0 && dz === 0
      ? Math.random() * Math.PI * 2
      : Math.atan2(dz, dx)
    const angles = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, Math.PI]
    const hazards = new Set([
      this.bot.data.blocksByName.water?.id,
      this.bot.data.blocksByName.flowing_water?.id,
      this.bot.data.blocksByName.lava?.id,
      this.bot.data.blocksByName.flowing_lava?.id
    ].filter(Number.isInteger))
    const gravity = this.bot.pathfinder.movements.gravityBlocks
    const currentDistance = target.position.distanceTo(origin)
    const candidates = []

    for (const offset of angles) {
      const angle = awayAngle + offset
      const x = Math.floor(origin.x + Math.cos(angle) * FLEE_DISTANCE)
      const z = Math.floor(origin.z + Math.sin(angle) * FLEE_DISTANCE)
      for (let y = origin.y + 6; y >= origin.y - 12; y--) {
        const floor = this.bot.blockAt(new Vec3(x, y - 1, z))
        const feet = this.bot.blockAt(new Vec3(x, y, z))
        const head = this.bot.blockAt(new Vec3(x, y + 1, z))
        if (floor?.boundingBox !== 'block' || hazards.has(floor.type) ||
            gravity?.has(floor.type) || feet?.boundingBox !== 'empty' ||
            head?.boundingBox !== 'empty' || hazards.has(feet.type) || hazards.has(head.type)) continue
        const destination = new Vec3(x, y, z)
        const distance = destination.distanceTo(target.position)
        if (distance > currentDistance + 2) candidates.push({ destination, distance })
        break
      }
    }

    return candidates.sort((a, b) => b.distance - a.distance)[0]?.destination || null
  }

  async flee (target) {
    const destination = this.findFleeDestination(target)
    if (!destination) {
      this.logger.error(new Error('No safe retreat waypoint found'), 'flee hostile mob')
      await wait(ATTACK_COOLDOWN_MS)
      return
    }

    try {
      await withSpecialNavigation(this.bot, () => this.bot.pathfinder.goto(new GoalNear(
          destination.x,
          destination.y,
          destination.z,
          1
        )))
    } catch (error) {
      this.logger.error(error, 'flee hostile mob')
      await wait(ATTACK_COOLDOWN_MS)
    }
  }

  async run (target) {
    return this.inventory.withInventoryLock
      ? this.inventory.withInventoryLock(() => this.runUnlocked(target))
      : this.runUnlocked(target)
  }

  async runUnlocked (target) {
    if (!target || !this.bot.entity) return false
    if (!await this.inventory.ensureSword()) {
      if (this.isPresent(target)) await this.flee(target)
      return true
    }
    if (!this.isPresent(target)) return true

    if (target.position.distanceTo(this.bot.entity.position) > ATTACK_RANGE) {
      try {
        await this.bot.pathfinder.goto(new GoalFollow(target, 2))
      } catch (error) {
        this.logger.error(error, 'approach hostile mob')
        await wait(ATTACK_COOLDOWN_MS)
        return true
      }
    }

    if (this.isPresent(target) &&
        target.position.distanceTo(this.bot.entity.position) <= ATTACK_RANGE) {
      await this.bot.lookAt(
        target.position.offset(0, target.height * 0.5, 0),
        true
      )
      this.bot.attack(target)
      await wait(ATTACK_COOLDOWN_MS)
    }
    return true
  }
}

module.exports = { MobDefense }
