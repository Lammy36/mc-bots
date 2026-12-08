const FOOD = new Set([
  'bread', 'cooked_beef', 'cooked_chicken', 'cooked_porkchop', 'cooked_mutton',
  'cooked_rabbit', 'baked_potato', 'apple', 'golden_apple', 'carrot',
  'potato', 'beetroot', 'melon_slice', 'sweet_berries', 'glow_berries'
])
const LOG = /_(?:log|stem|hyphae|wood)$/
const { Vec3 } = require('vec3')
const { goals: { GoalNear } } = require('mineflayer-pathfinder')

class InventoryManager {
  constructor (bot, config, logger) {
    this.bot = bot
    this.config = config
    this.logger = logger
    this.craftingTablePosition = null
  }

  items () {
    return this.bot.inventory.items()
  }

  count (predicate) {
    return this.items().reduce((sum, item) => sum + (predicate(item) ? item.count : 0), 0)
  }

  logCount () {
    return this.count(item => LOG.test(item.name))
  }

  cobbleCount () {
    return this.count(item => item.name === 'cobblestone')
  }

  foodCount () {
    return this.count(item => FOOD.has(item.name))
  }

  hasTool (kind, tier = null) {
    return this.items().some(item => item.name.endsWith(`_${kind}`) &&
      (!tier || item.name.startsWith(`${tier}_`)))
  }

  async craftOnce (name, table = null) {
    const itemData = this.bot.data.itemsByName[name]
    if (!itemData) return false
    const recipes = this.bot.recipesFor(itemData.id, null, 1, table)
    if (!recipes.length) return false
    await this.bot.craft(recipes[0], 1, table)
    return true
  }

  async makePlanks (minimum) {
    while (this.count(item => item.name.endsWith('_planks')) < minimum) {
      const log = this.items().find(item => LOG.test(item.name))
      if (!log) return false
      const wood = log.name.replace(/_(?:log|stem)$/, '')
      if (!await this.craftOnce(`${wood}_planks`)) {
        this.logger.error(new Error(`No recipe to convert ${log.name} to planks`), 'craft')
        return false
      }
    }
    return true
  }

  async ensureTable () {
    const tableId = this.bot.data.blocksByName.crafting_table?.id
    if (!tableId) return null
    if (this.craftingTablePosition) {
      const existing = this.bot.blockAt(this.craftingTablePosition)
      if (existing?.type === tableId) return existing
      this.craftingTablePosition = null
    }
    const found = this.bot.findBlock({ matching: tableId, maxDistance: 32 })
    if (found) {
      this.craftingTablePosition = found.position.clone()
      return found
    }
    const tableItem = this.bot.inventory.items().find(item => item.name === 'crafting_table')
    if (!tableItem) {
      if (!await this.makePlanks(4) || !await this.craftOnce('crafting_table')) return null
    }
    const item = this.bot.inventory.items().find(entry => entry.name === 'crafting_table')
    if (!item) return null
    const supports = this.bot.findBlocks({
      point: this.bot.entity.position,
      maxDistance: 5,
      count: 40,
      matching: block => block.boundingBox === 'block' &&
        !/water|lava|leaves|log|stem/.test(block.name)
    })
    for (const position of supports) {
      const support = this.bot.blockAt(position)
      const target = this.bot.blockAt(position.offset(0, 1, 0))
      if (!support || target?.boundingBox !== 'empty') continue
      try {
        await this.bot.pathfinder.goto(
          new GoalNear(support.position.x, support.position.y, support.position.z, 3)
        )
      } catch (error) {
        this.logger.error(error, 'reach crafting table support')
        continue
      }
      try {
        await this.bot.equip(item, 'hand')
        await this.bot.placeBlock(support, new Vec3(0, 1, 0))
        this.craftingTablePosition = position.offset(0, 1, 0)
        return this.bot.blockAt(this.craftingTablePosition)
      } catch (error) {
        this.logger.error(error, 'place crafting table')
      }
    }
    return null
  }

  async ensureTools () {
    const hasAnyPick = this.hasTool('pickaxe')
    if (!hasAnyPick && this.logCount() < 2) return false

    if (this.count(item => item.name.endsWith('_planks')) < 3 &&
        !await this.makePlanks(3)) return false
    if (this.count(item => item.name === 'stick') < 2) {
      if (this.count(item => item.name.endsWith('_planks')) < 2 &&
          !await this.makePlanks(2)) return false
      if (!await this.craftOnce('stick')) return false
    }

    if (!hasAnyPick) {
      const table = await this.ensureTable()
      if (!table) return false
      if (!await this.craftOnce('wooden_pickaxe')) return false
    }

    const needsStoneUpgrade = this.cobbleCount() >= 3 && !this.hasTool('pickaxe', 'stone')
    const needsStoneAxe = this.cobbleCount() >= 6 && !this.hasTool('axe', 'stone')
    if (needsStoneUpgrade || needsStoneAxe) {
      const table = await this.ensureTable()
      if (table) {
        if (this.count(item => item.name === 'stick') < 2) {
          if (this.count(item => item.name.endsWith('_planks')) < 2) {
            await this.makePlanks(2)
          }
          if (this.count(item => item.name.endsWith('_planks')) >= 2) {
            await this.craftOnce('stick')
          }
        }
        if (needsStoneUpgrade) await this.craftOnce('stone_pickaxe', table)
        if (this.cobbleCount() >= 6 && !this.hasTool('axe', 'stone')) {
          await this.craftOnce('stone_axe', table)
        }
      }
    }

    await this.replaceWornTool()
    return true
  }

  async replaceWornTool () {
    const worn = this.items().find(item => {
      if (!/(?:pickaxe|_axe)$/.test(item.name)) return false
      const durability = this.bot.data.itemsByName[item.name]?.maxDurability
      return durability && Number.isFinite(item.durabilityUsed) &&
        durability - item.durabilityUsed <= Math.max(8, durability * 0.1)
    })
    if (!worn) return
    const replacement = this.items().find(item => item.name === worn.name && item.slot !== worn.slot)
    if (replacement) {
      await this.bot.equip(replacement, 'hand')
      return
    }
    const table = await this.ensureTable()
    if (table && await this.craftOnce(worn.name, table)) {
      const fresh = this.items().find(item => item.name === worn.name && item.slot !== worn.slot)
      if (fresh) await this.bot.equip(fresh, 'hand')
    }
  }

  async eatIfNeeded () {
    if (this.bot.food >= this.config.foodThreshold) return false
    const food = this.items().find(item => FOOD.has(item.name))
    if (!food) return false
    await this.bot.equip(food, 'hand')
    await this.bot.consume()
    return true
  }

  async depositIfNeeded () {
    if (!this.config.baseChest || this.items().length < this.config.inventoryFullAt) return false
    const position = new Vec3(...this.config.baseChest)
    await this.bot.pathfinder.goto(new GoalNear(position.x, position.y, position.z, 3))
    const chest = this.bot.blockAt(position)
    if (!chest || !/chest|barrel/.test(chest.name)) {
      throw new Error(`Configured baseChest is not a chest/barrel at ${position}`)
    }
    const container = await this.bot.openContainer(chest)
    try {
      let foodReserve = this.config.reserve.food
      let buildingReserve = this.config.reserve.buildingBlocks
      for (const item of this.items()) {
        const keepCount = this.keepCount(item, foodReserve, buildingReserve)
        if (FOOD.has(item.name)) foodReserve = Math.max(0, foodReserve - keepCount)
        if (['dirt', 'cobblestone', 'netherrack'].includes(item.name)) {
          buildingReserve = Math.max(0, buildingReserve - keepCount)
        }
        const depositCount = item.count - keepCount
        if (depositCount > 0) await container.deposit(item.type, item.metadata, depositCount)
      }
    } finally {
      container.close()
    }
    return true
  }

  keepCount (item, foodReserve, buildingReserve) {
    if (FOOD.has(item.name)) return Math.min(item.count, foodReserve)
    if (['dirt', 'cobblestone', 'netherrack'].includes(item.name)) {
      return Math.min(item.count, buildingReserve)
    }
    if (LOG.test(item.name) || item.name.endsWith('_planks') || item.name === 'stick') return 0
    if (item.name.includes('pickaxe') || item.name.endsWith('_axe') ||
        item.name.endsWith('_shovel') || item.name === 'crafting_table') return item.count
    return 0
  }
}

module.exports = { InventoryManager }
