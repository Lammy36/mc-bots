const { goals: { GoalFollow } } = require('mineflayer-pathfinder')
const { FOOD_ITEMS } = require('./food-items')
const { isWoodName } = require('./wood-items')
const { inventorySnapshot, recordInventoryDelta } = require('./contracts')

const USEFUL_ITEMS = /(?:_planks|_sapling|_ore|_pickaxe|_axe|_sword|_shovel|_ingot|_raw|_torch|cobblestone|coal|charcoal|stick)/
const EXTRA_USEFUL_ITEMS = new Set([
  'diamond', 'emerald', 'lapis_lazuli', 'quartz', 'redstone',
  'raw_copper', 'raw_gold', 'raw_iron', 'ancient_debris',
  'flint', 'bone', 'gunpowder', 'ender_pearl', 'slime_ball'
])
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

class DroppedItemTask {
  constructor (bot, inventory, logger, coordinator = null) {
    this.bot = bot
    this.inventory = inventory
    this.logger = logger
    this.coordinator = coordinator
  }

  findTarget () {
    return Object.values(this.bot.entities)
      .filter(entity => entity?.name === 'item' && entity.position &&
        entity.position.distanceTo(this.bot.entity.position) <= 12 &&
        (!this.coordinator || (this.coordinator.withinBoundary(entity.position) &&
          this.coordinator.withinArea(entity.position, this.bot.username))))
      .map(entity => ({ entity, item: entity.getDroppedItem?.() }))
      .filter(entry => entry.item &&
        (isWoodName(entry.item.name) || USEFUL_ITEMS.test(entry.item.name) ||
          EXTRA_USEFUL_ITEMS.has(entry.item.name) ||
          FOOD_ITEMS.has(entry.item.name)))
      .sort((a, b) =>
        a.entity.position.distanceTo(this.bot.entity.position) -
        b.entity.position.distanceTo(this.bot.entity.position))[0] || null
  }

  async run () {
    const target = this.findTarget()
    if (!target) return false
    const position = target.entity.position
    if (this.coordinator && !this.coordinator.claim(position, this.bot.username)) return false
    const before = inventorySnapshot(this.inventory.items())
    try {
      await this.bot.pathfinder.goto(new GoalFollow(target.entity, 1.5))
      await wait(200)
      const after = inventorySnapshot(this.inventory.items())
      const gained = [...after].reduce((sum, [name, count]) =>
        sum + Math.max(0, count - (before.get(name) || 0)), 0)
      if (gained > 0) {
        this.logger.record(0, gained)
        recordInventoryDelta(this.coordinator, before, after)
        if (this.coordinator?.discover(target.item.name, position)) this.coordinator.flush()
        return true
      }
      return false
    } catch (error) {
      this.logger.error(error, 'collect dropped item')
      return false
    } finally {
      this.coordinator?.release(position, this.bot.username)
    }
  }
}

module.exports = { DroppedItemTask }
