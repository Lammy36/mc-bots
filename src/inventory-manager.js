const { AsyncLocalStorage } = require('node:async_hooks')
const { FOOD_ITEMS: FOOD } = require('./food-items')
const LOG = /_(?:log|stem|hyphae|wood)$/
const { Vec3 } = require('vec3')
const { goals: { GoalNear } } = require('mineflayer-pathfinder')
const { withSpecialNavigation } = require('./navigation')

class InventoryManager {
  constructor (bot, config, logger, coordinator = null) {
    this.bot = bot
    this.config = config
    this.logger = logger
    this.coordinator = coordinator
    this.craftingTablePosition = null
    this.inventoryLockDepth = 0
    this.inventoryLockTail = Promise.resolve()
    this.inventoryLockContext = new AsyncLocalStorage()
    this.nextRestockAttempt = 0
    this.nextDepositAttempt = 0
  }

  gotoSpecial (goal) {
    return withSpecialNavigation(this.bot, () => this.bot.pathfinder.goto(goal))
  }

  async withInventoryLock (operation) {
    if (typeof operation !== 'function') throw new TypeError('Inventory operation must be a function')
    const context = this.inventoryLockContext.getStore()
    if (context?.manager === this && context.active) return operation()
    const previous = this.inventoryLockTail
    let release
    this.inventoryLockTail = new Promise(resolve => { release = resolve })
    await previous
    this.inventoryLockDepth++
    this.bot.inventoryBusy = true
    const lockContext = { manager: this, active: true }
    try {
      return await this.inventoryLockContext.run(lockContext, operation)
    } finally {
      lockContext.active = false
      this.inventoryLockDepth--
      if (this.inventoryLockDepth === 0) this.bot.inventoryBusy = false
      release()
    }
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

  async ensureSword () {
    return this.withInventoryLock(() => this.ensureSwordUnlocked())
  }

  async ensureSwordUnlocked () {
    const swordPriority = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden']
    const items = this.items()
    let sword = items
      .filter(item => item.name.endsWith('_sword'))
      .sort((a, b) =>
        swordPriority.findIndex(tier => a.name.startsWith(`${tier}_`)) -
        swordPriority.findIndex(tier => b.name.startsWith(`${tier}_`)))[0]
    const hasStoneOrBetterSword = items.some(item =>
      swordPriority.slice(0, 4).some(tier => item.name === `${tier}_sword`))

    if (!hasStoneOrBetterSword && this.cobbleCount() >= 2) {
      sword = await this.craftSword('stone_sword') || sword
    } else if (!sword) {
      sword = await this.craftSword('wooden_sword')
    }

    if (!sword) return false
    await this.bot.equip(sword, 'hand')
    return true
  }

  async craftSword (name) {
    return this.withInventoryLock(() => this.craftSwordUnlocked(name))
  }

  async craftSwordUnlocked (name) {
    if (this.count(item => item.name === 'stick') < 1) {
      if (!await this.makePlanks(2) || !await this.craftOnce('stick')) return null
    }
    const table = await this.ensureTable()
    if (!table || !await this.craftOnce(name, table)) return null
    return this.items().find(item => item.name === name) || null
  }

  async ensureTorches (minimum) {
    return this.withInventoryLock(() => this.ensureTorchesUnlocked(minimum))
  }

  async ensureTorchesUnlocked (minimum) {
    while (this.count(item => item.name === 'torch') < minimum) {
      if (this.count(item => item.name === 'stick') < 1) {
        if (!await this.makePlanks(2) || !await this.craftOnce('stick')) return false
      }
      if (!this.items().some(item => item.name === 'coal' || item.name === 'charcoal')) return false
      const before = this.count(item => item.name === 'torch')
      if (!await this.craftOnce('torch') || this.count(item => item.name === 'torch') <= before) {
        this.logger.error(new Error('Torch crafting made no inventory progress'), 'craft')
        return false
      }
    }
    return true
  }

  async restockIfNeeded () {
    return this.withInventoryLock(() => this.restockIfNeededUnlocked())
  }

  async restockIfNeededUnlocked () {
    if (!this.config.supplyChest) return false
    const needs = []
    const foodNeeded = Math.max(0, this.config.food.reserve - this.foodCount())
    if (foodNeeded) needs.push({ test: item => FOOD.has(item.name), amount: foodNeeded })
    const torchNeeded = Math.max(0,
      this.config.lighting.torchReserve - this.count(item => item.name === 'torch'))
    if (torchNeeded) needs.push({ test: item => item.name === 'torch', amount: torchNeeded })
    const buildingBlocks = this.count(item =>
      ['dirt', 'cobblestone', 'netherrack'].includes(item.name))
    const buildingNeeded = Math.max(0, this.config.reserve.buildingBlocks - buildingBlocks)
    if (buildingNeeded) {
      needs.push({
        test: item => ['dirt', 'cobblestone', 'netherrack'].includes(item.name),
        amount: buildingNeeded
      })
    }
    const saplings = this.count(item => item.name.endsWith('_sapling'))
    if (saplings < this.config.reserve.saplings) {
      needs.push({ test: item => item.name.endsWith('_sapling'), amount: this.config.reserve.saplings - saplings })
    }
    if (!this.hasTool('pickaxe')) {
      needs.push({ test: item => item.name.endsWith('_pickaxe'), amount: 1 })
    }
    if (!this.hasTool('axe')) {
      needs.push({ test: item => item.name.endsWith('_axe'), amount: 1 })
    }
    if (!this.hasTool('sword')) {
      needs.push({ test: item => item.name.endsWith('_sword'), amount: 1 })
    }
    if (!needs.length) return false
    if (Date.now() < this.nextRestockAttempt) return false
    this.nextRestockAttempt = Date.now() + 30000

    const position = new Vec3(...this.config.supplyChest)
    try {
      await this.gotoSpecial(new GoalNear(position.x, position.y, position.z, 3))
    } catch (error) {
      throw new Error(`Could not reach supplyChest at ${position}: ${error.message}`, { cause: error })
    }
    const chest = this.bot.blockAt(position)
    if (!chest || !/chest|barrel/.test(chest.name)) {
      throw new Error(`Configured supplyChest is not a chest/barrel at ${position}`)
    }
    const container = await this.bot.openContainer(chest)
    let moved = false
    try {
      for (const need of needs) {
        let remaining = need.amount
        for (const item of container.containerItems()) {
          if (remaining <= 0) break
          if (!need.test(item)) continue
          const count = Math.min(remaining, item.count)
          await container.withdraw(item.type, item.metadata, count)
          remaining -= count
          moved = true
        }
      }
    } finally {
      container.close()
    }
    if (moved) this.nextRestockAttempt = 0
    return moved
  }

  async craftOnce (name, table = null) {
    return this.withInventoryLock(() => this.craftOnceUnlocked(name, table))
  }

  async craftOnceUnlocked (name, table = null) {
    const itemData = this.bot.data.itemsByName[name]
    if (!itemData) return false
    const recipes = this.bot.recipesFor(itemData.id, null, 1, table)
    if (!recipes.length) return false
    await this.bot.craft(recipes[0], 1, table)
    return true
  }

  async makePlanks (minimum) {
    return this.withInventoryLock(() => this.makePlanksUnlocked(minimum))
  }

  async makePlanksUnlocked (minimum) {
    while (this.count(item => item.name.endsWith('_planks')) < minimum) {
      const before = this.count(item => item.name.endsWith('_planks'))
      const inputs = [...new Set(this.items()
        .filter(item => LOG.test(item.name))
        .map(item => item.name))]
      if (!inputs.length) return false

      let crafted = false
      for (const input of inputs) {
        const wood = input
          .replace(/^stripped_/, '')
          .replace(/_(?:log|stem|hyphae|wood)$/, '')
        if (await this.craftOnce(`${wood}_planks`)) {
          crafted = true
          break
        }
      }
      if (!crafted) {
        this.logger.error(new Error(`No available wood has a plank recipe: ${inputs.join(', ')}`), 'craft')
        return false
      }

      if (this.count(item => item.name.endsWith('_planks')) <= before) {
        this.logger.error(new Error('Crafting planks made no progress in inventory'), 'craft')
        return false
      }
    }
    return true
  }

  async ensureTable () {
    return this.withInventoryLock(() => this.ensureTableUnlocked())
  }

  async ensureTableUnlocked () {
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
    return this.withInventoryLock(() => this.ensureToolsUnlocked())
  }

  async ensureToolsUnlocked () {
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
    return this.withInventoryLock(() => this.replaceWornToolUnlocked())
  }

  async replaceWornToolUnlocked () {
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
    return this.withInventoryLock(() => this.eatIfNeededUnlocked())
  }

  async eatIfNeededUnlocked () {
    if (this.bot.food >= this.config.foodThreshold) return false
    const food = this.items().find(item => FOOD.has(item.name))
    if (!food) return false
    await this.bot.equip(food, 'hand')
    await this.bot.consume()
    return true
  }

  async depositIfNeeded () {
    return this.withInventoryLock(() => this.depositIfNeededUnlocked())
  }

  async depositIfNeededUnlocked () {
    if (!this.config.baseChest || this.items().length < this.config.inventoryFullAt) return false
    if (Date.now() < this.nextDepositAttempt) return false
    this.nextDepositAttempt = Date.now() + (this.config.chestRetryMs || 30000)
    const position = new Vec3(...this.config.baseChest)
    try {
      await this.gotoSpecial(new GoalNear(position.x, position.y, position.z, 3))
    } catch (error) {
      throw new Error(`Could not reach baseChest at ${position}: ${error.message}`, { cause: error })
    }
    const chest = this.bot.blockAt(position)
    if (!chest || !/chest|barrel/.test(chest.name)) {
      throw new Error(`Configured baseChest is not a chest/barrel at ${position}`)
    }
    const container = await this.bot.openContainer(chest)
    let deposited = false
    try {
      let foodReserve = this.config.reserve.food
      let buildingReserve = this.config.reserve.buildingBlocks
      let saplingReserve = this.config.reserve.saplings
      let torchReserve = this.config.lighting?.torchReserve ?? 0
      for (const item of this.items()) {
        const keepCount = this.keepCount(item, foodReserve, buildingReserve, saplingReserve, torchReserve)
        if (FOOD.has(item.name)) foodReserve = Math.max(0, foodReserve - keepCount)
        if (['dirt', 'cobblestone', 'netherrack'].includes(item.name)) {
          buildingReserve = Math.max(0, buildingReserve - keepCount)
        }
        if (item.name.endsWith('_sapling')) saplingReserve = Math.max(0, saplingReserve - keepCount)
        if (item.name === 'torch') torchReserve = Math.max(0, torchReserve - keepCount)
        const depositCount = item.count - keepCount
        if (depositCount > 0) {
          await container.deposit(item.type, item.metadata, depositCount)
          deposited = true
        }
      }
    } finally {
      container.close()
    }
    if (deposited) this.nextDepositAttempt = 0
    return deposited
  }

  keepCount (
    item,
    foodReserve,
    buildingReserve,
    saplingReserve = this.config.reserve.saplings,
    torchReserve = this.config.lighting?.torchReserve ?? 0
  ) {
    if (FOOD.has(item.name)) return Math.min(item.count, foodReserve)
    if (item.name.endsWith('_sapling')) return Math.min(item.count, saplingReserve)
    if (item.name === 'torch') return Math.min(item.count, torchReserve)
    if (['dirt', 'cobblestone', 'netherrack'].includes(item.name)) {
      return Math.min(item.count, buildingReserve)
    }
    if (LOG.test(item.name) || item.name.endsWith('_planks') || item.name === 'stick') return 0
    if (item.name.includes('pickaxe') || item.name.endsWith('_axe') ||
        item.name.endsWith('_shovel') || item.name.endsWith('_sword') ||
        item.name === 'crafting_table') return item.count
    return 0
  }
}

module.exports = { InventoryManager }
