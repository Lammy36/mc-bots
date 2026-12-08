const { goals: { GoalFollow, GoalGetToBlock } } = require('mineflayer-pathfinder')
const { collectSafeBlock } = require('./collect-safe')
const { FOOD_ITEMS } = require('./food-items')
const { Vec3 } = require('vec3')
const { captureTaskVersion, isTaskCancelled } = require('./task-cancellation')
const {
  resolveContract,
  inventorySnapshot,
  recordInventoryDelta
} = require('./contracts')

const CROPS = new Map([
  ['wheat', 7],
  ['carrots', 7],
  ['potatoes', 7],
  ['beetroots', 3],
  ['sweet_berry_bush', 2]
])
const FOOD_BLOCKS = ['melon', ...CROPS.keys(), 'cave_vines', 'cave_vines_plant']
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

class FoodTask {
  constructor (bot, safety, inventory, logger, config, coordinator = null) {
    this.bot = bot
    this.safety = safety
    this.inventory = inventory
    this.logger = logger
    this.config = config
    this.coordinator = coordinator
    this.contractName = null
  }

  droppedFood () {
    return Object.values(this.bot.entities).filter(entity => {
      if (!entity || !entity.position || entity.name !== 'item') return false
      const item = entity.getDroppedItem?.()
      return item && FOOD_ITEMS.has(item.name) && this.foodItemMatches(item.name) &&
        entity.position.distanceTo(this.bot.entity.position) <= this.config.food.scanDistance &&
        (!this.coordinator || (this.coordinator.withinBoundary(entity.position) &&
          this.coordinator.withinArea(entity.position, this.bot.username)))
    }).sort((a, b) =>
      a.position.distanceTo(this.bot.entity.position) -
      b.position.distanceTo(this.bot.entity.position))
  }

  foodItemMatches (name) {
    if (!this.contractName) return true
    return resolveContract(this.contractName, this.config.ores)?.output === name
  }

  mature (block) {
    if (block.name === 'melon') return true
    const properties = block.getProperties?.()
    if (block.name.startsWith('cave_vines')) return properties?.berries === true
    const age = properties?.age ?? block.metadata
    return Number.isInteger(age) && age >= CROPS.get(block.name)
  }

  findCrop () {
    const positions = this.bot.findBlocks({
      point: this.bot.entity.position,
      matching: block => this.foodBlockMatches(block.name),
      maxDistance: this.config.food.scanDistance,
      count: 64
    })
    const knownBlocks = FOOD_BLOCKS.filter(name => this.foodBlockMatches(name))
    const known = this.coordinator?.knownPositions(knownBlocks) || []
    const blocks = [...new Map([...positions, ...known]
      .map(position => [position.toString(), this.bot.blockAt(position)])
      .filter(([, block]) => block)).values()]
    let discovered = false
    for (const block of blocks) {
      if ((!this.coordinator || this.coordinator.withinBoundary(block.position)) &&
          this.coordinator?.discover(block.name, block.position)) discovered = true
    }
    if (discovered) this.coordinator.flush()
    return blocks.filter(block => this.mature(block) &&
        (!this.coordinator || (this.coordinator.withinBoundary(block.position) &&
          this.coordinator.withinArea(block.position, this.bot.username) &&
          !this.coordinator.isClaimedByOther(block.position, this.bot.username) &&
          !this.coordinator.isFailed(block.position))))
      .sort((a, b) =>
        a.position.distanceTo(this.bot.entity.position) -
        b.position.distanceTo(this.bot.entity.position))[0] || null
  }

  foodBlockMatches (name) {
    if (!this.contractName) return FOOD_BLOCKS.includes(name)
    const blockForItem = {
      melon_slice: 'melon',
      sweet_berries: 'sweet_berry_bush',
      carrot: 'carrots',
      potato: 'potatoes',
      beetroot: 'beetroots'
    }
    if (this.contractName === 'glow_berries') return name.startsWith('cave_vines')
    return blockForItem[this.contractName] === name || this.contractName === name
  }

  async run () {
    const taskVersion = captureTaskVersion(this.bot)
    for (const entity of this.droppedFood()) {
      const itemName = entity.getDroppedItem().name
      if (this.coordinator && !this.coordinator.claim(entity.position, this.bot.username)) continue
      const beforeFood = this.inventory.foodCount()
      const beforeItems = inventorySnapshot(this.inventory.items())
      try {
        await this.bot.pathfinder.goto(new GoalFollow(entity, 1.5))
        await wait(200)
      } catch (error) {
        if (isTaskCancelled(this.bot, taskVersion, error)) return false
        this.logger.error(error, 'collect dropped food')
      } finally {
        if (this.coordinator) this.coordinator.release(entity.position, this.bot.username)
      }
      if (this.inventory.foodCount() > beforeFood) {
        this.logger.record(0, this.inventory.foodCount() - beforeFood)
        recordInventoryDelta(
          this.coordinator,
          beforeItems,
          inventorySnapshot(this.inventory.items())
        )
        if (this.coordinator?.discover(itemName, entity.position)) {
          this.coordinator.flush()
        }
        return true
      }
    }

    const crop = this.findCrop()
    if (!crop) return false
    if (this.coordinator && !this.coordinator.claim(crop.position, this.bot.username)) return false
    const beforeFood = this.inventory.foodCount()
    const beforeItems = inventorySnapshot(this.inventory.items())
    const beforeContractOutput = this.contractName
      ? this.contractOutput(this.contractName)
      : null
    const beforeContractCount = beforeContractOutput
      ? this.inventory.count(item => item.name === beforeContractOutput)
      : 0
    try {
      if (crop.name === 'sweet_berry_bush' || crop.name.startsWith('cave_vines')) {
        await this.bot.pathfinder.goto(new GoalGetToBlock(
          crop.position.x, crop.position.y, crop.position.z
        ))
        const current = this.bot.blockAt(crop.position)
        if (current?.name !== crop.name || !this.mature(current)) return false
        const previousSlot = this.bot.quickBarSlot
        let switchedSlot = false
        const harvest = async () => {
          if (this.bot.heldItem) {
            const emptySlot = this.bot.inventory?.slots?.slice(36, 45).findIndex(item => !item)
            if (emptySlot === undefined || emptySlot < 0) return false
            this.bot.setQuickBarSlot(emptySlot)
            switchedSlot = true
          }
          try {
            if (this.bot.heldItem) return false
            await this.bot.activateBlock(current)
            return true
          } finally {
            if (switchedSlot) this.bot.setQuickBarSlot(previousSlot)
          }
        }
        const activated = this.inventory.withInventoryLock
          ? await this.inventory.withInventoryLock(harvest)
          : await harvest()
        if (!activated) return false
        await wait(200)
      } else {
        await collectSafeBlock(this.bot, crop, this.inventory)
      }
    } catch (error) {
      if (isTaskCancelled(this.bot, taskVersion, error)) return false
      this.logger.error(error, 'harvest food')
      this.coordinator?.recordFailure(crop.position)
      return false
    } finally {
      if (this.coordinator) this.coordinator.release(crop.position, this.bot.username)
    }
    let gained = this.inventory.foodCount() - beforeFood
    const afterItems = inventorySnapshot(this.inventory.items())
    const itemGain = [...afterItems].reduce((sum, [name, count]) =>
      sum + Math.max(0, count - (beforeItems.get(name) || 0)), 0)
    gained = Math.max(gained, itemGain)
    recordInventoryDelta(this.coordinator, beforeItems, afterItems)
    if (beforeContractOutput) {
      const afterContract = this.inventory.count(item => item.name === beforeContractOutput)
      const contractGained = afterContract - beforeContractCount
      gained = Math.max(gained, contractGained)
    }
    if (gained > 0) this.logger.record(1, gained)
    if (crop.name !== 'sweet_berry_bush' && !crop.name.startsWith('cave_vines') &&
        gained > 0) {
      await this.replantCrop(crop)
    }
    return gained > 0
  }

  contractOutput (contractName) {
    return resolveContract(contractName, this.config.ores)?.output || contractName
  }

  async replantCrop (crop) {
    const seedNames = {
      wheat: 'wheat_seeds',
      carrots: 'carrot',
      potatoes: 'potato',
      beetroots: 'beetroot_seeds'
    }
    const seedName = seedNames[crop.name]
    if (!seedName) return false
    const seed = this.inventory.items().find(item => item.name === seedName)
    if (!seed) return false
    const support = this.bot.blockAt(crop.position.offset(0, -1, 0))
    if (!support || support.boundingBox !== 'block') return false
    const above = this.bot.blockAt(crop.position)
    if (above?.boundingBox !== 'empty') return false
    try {
      await this.bot.pathfinder.goto(new GoalGetToBlock(
        crop.position.x,
        crop.position.y,
        crop.position.z
      ))
      const currentSupport = this.bot.blockAt(support.position)
      const currentSpace = this.bot.blockAt(crop.position)
      if (currentSupport?.type !== support.type || currentSpace?.boundingBox !== 'empty') return false
      const currentSeed = this.inventory.items().find(item => item.name === seedName)
      if (!currentSeed) return false
      const plant = async () => {
        await this.bot.equip(currentSeed, 'hand')
        await this.bot.placeBlock(currentSupport, new Vec3(0, 1, 0))
      }
      if (this.inventory.withInventoryLock) await this.inventory.withInventoryLock(plant)
      else await plant()
      return true
    } catch (error) {
      this.logger.error(error, 'replant crop')
      return false
    }
  }
}

module.exports = { FoodTask, FOOD_ITEMS }
