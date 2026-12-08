const { goals: { GoalFollow, GoalNear } } = require('mineflayer-pathfinder')
const { FOOD_ITEMS } = require('./food-task')

const ORE_CONTRACT_OUTPUTS = {
  coal_ore: 'coal',
  deepslate_coal_ore: 'coal',
  iron_ore: 'raw_iron',
  deepslate_iron_ore: 'raw_iron',
  iron: 'raw_iron',
  copper_ore: 'raw_copper',
  deepslate_copper_ore: 'raw_copper',
  copper: 'raw_copper',
  gold_ore: 'raw_gold',
  deepslate_gold_ore: 'raw_gold',
  gold: 'raw_gold',
  diamond_ore: 'diamond',
  deepslate_diamond_ore: 'diamond',
  redstone_ore: 'redstone',
  deepslate_redstone_ore: 'redstone',
  lapis_ore: 'lapis_lazuli',
  deepslate_lapis_ore: 'lapis_lazuli',
  emerald_ore: 'emerald',
  deepslate_emerald_ore: 'emerald',
  nether_quartz_ore: 'quartz',
  ancient_debris: 'ancient_debris'
}

const STATES = Object.freeze({
  IDLE: 'IDLE',
  GATHER_WOOD: 'GATHER_WOOD',
  GATHER_STONE: 'GATHER_STONE',
  CRAFT: 'CRAFT',
  DEPOSIT: 'DEPOSIT',
  EAT: 'EAT',
  RECOVER: 'RECOVER',
  EXPLORE: 'EXPLORE',
  DEFEND: 'DEFEND',
  MINE_ORE: 'MINE_ORE',
  GATHER_FOOD: 'GATHER_FOOD',
  FOLLOW: 'FOLLOW',
  HOME: 'HOME'
})

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

class StateMachine {
  constructor (bot, config, logger, safety, inventory, woodTask, stoneTask, exploreTask, mobDefense = null, tasks = {}) {
    this.bot = bot
    this.config = config
    this.logger = logger
    this.safety = safety
    this.inventory = inventory
    this.woodTask = woodTask
    this.stoneTask = stoneTask
    this.exploreTask = exploreTask
    this.mobDefense = mobDefense
    this.foodTask = tasks.food || null
    this.oreTask = tasks.ore || null
    this.threatMonitor = tasks.threatMonitor || null
    this.droppedItems = tasks.droppedItems || null
    this.followTarget = null
    this.followContinuously = false
    this.followGoal = null
    this.homeRequested = false
    this.state = STATES.IDLE
    this.running = false
    this.enabled = true
  }

  start () {
    this.enabled = true
    if (!this.running) this.loop()
  }

  stop () {
    this.enabled = false
    this.homeRequested = false
    this.followTarget = null
    this.followGoal = null
    this.bot.pathfinder.setGoal(null)
    this.setState(STATES.IDLE)
  }

  setState (state) {
    this.state = state
    this.logger.setState(state)
  }

  selectTask () {
    this.activeContract = null
    for (const [resource, target] of Object.entries(this.config.contracts || {})) {
      if (this.contractCount(resource) >= target) continue
      this.activeContract = resource
      if ((this.config.ores || []).includes(resource) || resource.endsWith('_ore') ||
          resource.startsWith('raw_') || Object.values(ORE_CONTRACT_OUTPUTS).includes(resource) ||
          ['coal', 'iron', 'gold', 'diamond', 'copper'].includes(resource)) return STATES.MINE_ORE
      if (FOOD_ITEMS.has(resource) || ['wheat', 'carrots', 'potatoes', 'beetroots'].includes(resource)) return STATES.GATHER_FOOD
      if (/(?:_log|_stem|_hyphae|_wood)$/.test(resource)) return STATES.GATHER_WOOD
      return STATES.GATHER_STONE
    }
    const logs = this.inventory.logCount()
    const stone = this.inventory.cobbleCount()
    const ratio = this.config.ratio.logs / this.config.ratio.stone
    if ((logs + 1) / (stone + 1) < ratio) return STATES.GATHER_WOOD
    return STATES.GATHER_STONE
  }

  contractCount (resource) {
    const output = ORE_CONTRACT_OUTPUTS[resource]
    return this.inventory.count(item =>
      item.name === resource || (output && item.name === output))
  }

  follow (username, continuously = false) {
    this.followTarget = username
    this.followContinuously = continuously
    this.followGoal = null
  }

  stopFollowing () {
    this.followTarget = null
    this.followGoal = null
    this.bot.pathfinder.setGoal(null)
  }

  requestHome () {
    this.homeRequested = true
  }

  async followOwner () {
    if (!this.followTarget) return false
    const target = this.bot.players[this.followTarget]?.entity
    if (!target) {
      if (!this.followContinuously) this.stopFollowing()
      else await wait(500)
      return true
    }
    if (!this.followGoal || this.followGoal.entity !== target) {
      this.followGoal = new GoalFollow(target, 2)
      this.bot.pathfinder.setGoal(this.followGoal)
    } else if (this.bot.pathfinder.goal !== this.followGoal) {
      this.bot.pathfinder.setGoal(this.followGoal)
    }
    if (!this.followContinuously &&
        target.position.distanceTo(this.bot.entity.position) <= 3) {
      this.stopFollowing()
      return false
    }
    await wait(300)
    return true
  }

  async recallHome () {
    if (!this.config.home) return false
    const [x, y, z] = this.config.home
    if (this.bot.entity.position.distanceTo({ x, y, z }) <= 4) return true
    this.setState(STATES.HOME)
    try {
      this.bot.pathfinder.setGoal(null)
      await this.bot.pathfinder.goto(new GoalNear(x, y, z, 3))
    } catch (error) {
      this.logger.error(error, 'return home')
      await wait(1000)
    }
    return true
  }

  async loop () {
    if (this.running || !this.bot.entity) return
    this.running = true
    try {
      while (this.bot.entity && this.enabled) {
        if (!this.enabled || this.bot.health === 0) {
          this.setState(STATES.IDLE)
          await wait(500)
          continue
        }
        if (this.homeRequested) {
          this.homeRequested = false
          await this.recallHome()
          continue
        }
        if (this.config.home &&
            (this.bot.health <= this.config.homeRecallHealth ||
             (this.inventory.foodCount?.() === 0 && this.bot.food <= this.config.homeRecallFood))) {
          await this.recallHome()
          if (await this.inventory.depositIfNeeded?.()) continue
          if (await this.inventory.restockIfNeeded?.()) continue
          if (await this.inventory.eatIfNeeded()) continue
          await wait(1000)
          continue
        }
        if (this.bot.health <= this.config.lowHealthThreshold) {
          this.setState(STATES.RECOVER)
          await this.safety.recoverHealth()
          if (await this.inventory.eatIfNeeded()) {
            await wait(500)
            continue
          }
          if (this.bot.health <= this.config.lowHealthThreshold) {
            await wait(1000)
            continue
          }
        }
        if (this.bot.food < this.config.foodThreshold) {
          this.setState(STATES.EAT)
          if (await this.inventory.eatIfNeeded()) {
            await wait(250)
            continue
          }
        }
        const hostile = this.threatMonitor?.findTarget() || this.mobDefense?.findTarget()
        if (hostile) {
          this.setState(STATES.DEFEND)
          if (await this.mobDefense?.run(hostile)) continue
        }
        if (await this.followOwner()) continue
        if (await this.droppedItems?.run()) continue
        if (this.foodTask) this.foodTask.contractName = null
        const nightReserve = this.config.dayNight?.nightFoodPriority && this.bot.time?.isDay === false
          ? 2
          : 0
        if ((this.inventory.foodCount?.() || 0) <
            (this.config.food?.reserve || 0) + nightReserve &&
            this.foodTask && await this.foodTask.run()) continue
        if (this.config.baseChest && this.inventory.items().length >= this.config.inventoryFullAt) {
          this.setState(STATES.DEPOSIT)
          if (await this.inventory.depositIfNeeded()) continue
        }
        if (await this.inventory.restockIfNeeded?.()) continue
        if (this.foodTask) this.foodTask.contractName = null
        if (this.oreTask) this.oreTask.contractName = null
        this.woodTask.contractName = null
        this.setState(STATES.CRAFT)
        const hasPick = await this.inventory.ensureTools()
        if (!hasPick) {
          this.setState(STATES.GATHER_WOOD)
          const foundWood = await this.woodTask.run()
          if (!foundWood) {
            this.setState(STATES.EXPLORE)
            const moved = await this.exploreTask.run()
            if (!moved) await wait(1500)
          } else {
            await wait(200)
          }
          continue
        }
        const task = this.selectTask()
        this.setState(task)
        let didWork
        if (task === STATES.MINE_ORE) {
          if (this.oreTask) this.oreTask.contractName = this.activeContract
          didWork = await this.oreTask?.run()
        } else if (task === STATES.GATHER_FOOD) {
          if (this.foodTask) this.foodTask.contractName = this.activeContract
          didWork = await this.foodTask?.run()
        } else if (task === STATES.GATHER_WOOD) {
          this.woodTask.contractName = this.activeContract
          didWork = await this.woodTask.run()
        } else didWork = await this.stoneTask.run()
        if (!didWork) {
          if (await this.oreTask?.run()) continue
          if ((this.inventory.foodCount?.() || 0) <
              (this.config.food?.reserve || 0) + nightReserve &&
              await this.foodTask?.run()) continue
          this.setState(STATES.EXPLORE)
          const moved = await this.exploreTask.run()
          if (!moved) await wait(1500)
        }
      }
    } catch (error) {
      this.logger.error(error, `state ${this.state}`)
      await wait(1000)
    } finally {
      this.running = false
      if (this.bot.entity && this.enabled) this.loop()
    }
  }
}

module.exports = { StateMachine, STATES }
