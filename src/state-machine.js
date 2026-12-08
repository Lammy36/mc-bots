const { goals: { GoalFollow, GoalNear } } = require('mineflayer-pathfinder')
const { resolveContract, contractCount } = require('./contracts')
const { withSpecialNavigation } = require('./navigation')
const {
  cancelCurrentTask,
  captureTaskVersion,
  isTaskCancelled
} = require('./task-cancellation')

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
  COLLECT_DROPS: 'COLLECT_DROPS',
  RESTOCK: 'RESTOCK',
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
    this.followDeadline = null
    this.followGoal = null
    this.threatInterruptPending = false
    this.threatSpawnListener = entity => this.interruptForThreat(entity)
    this.threatListenerAttached = false
    this.lastExplorationAt = Date.now()
    this.homeRequested = false
    this.homeRetryAt = 0
    this.supplyRetryAt = 0
    this.homeFailures = 0
    this.state = STATES.IDLE
    this.running = false
    this.loopPromise = null
    this.enabled = true
  }

  start () {
    this.enabled = true
    if (this.bot.on && !this.threatListenerAttached) {
      this.bot.on('entitySpawn', this.threatSpawnListener)
      this.threatListenerAttached = true
    }
    if (!this.running) this.loopPromise = this.loop()
  }

  stop () {
    this.enabled = false
    this.bot.removeListener?.('entitySpawn', this.threatSpawnListener)
    this.threatListenerAttached = false
    this.threatInterruptPending = false
    cancelCurrentTask(this.bot)
    this.homeRequested = false
    this.followTarget = null
    this.followGoal = null
    this.followDeadline = null
    this.bot.navigationMode = 'gather'
    this.bot.pathfinder.setGoal(null)
    this.safety.setTarget?.(null)
    this.state = STATES.IDLE
    this.logger.setState(STATES.IDLE)
  }

  interruptForThreat (entity) {
    if (!this.running || !this.enabled ||
        [STATES.DEFEND, STATES.RECOVER].includes(this.state) ||
        entity?.kind !== 'Hostile mobs' || !entity.position || !this.bot.entity) return false
    const range = this.bot.time?.isDay === false
      ? this.config.dayNight?.nightHostileRange || this.config.hostileRange
      : this.config.hostileRange
    if (entity.position.distanceTo(this.bot.entity.position) > range) return false

    this.threatInterruptPending = true
    cancelCurrentTask(this.bot)
    try {
      if (this.bot.pathfinder.goal) this.bot.pathfinder.setGoal(null)
      if (this.bot.targetDigBlock) this.bot.stopDigging()
    } catch (error) {
      this.logger.error(error, 'interrupt task for hostile')
    }
    return true
  }

  async stopAndWait () {
    this.stop()
    await this.loopPromise
  }

  setState (state) {
    this.state = state
    this.bot.controllerBusy = state !== STATES.IDLE
    this.logger.setState(state)
  }

  selectTask () {
    this.activeContract = null
    for (const [resource, target] of Object.entries(this.config.contracts || {})) {
      const contract = resolveContract(resource, this.config.ores)
      if (!contract || this.contractCount(resource) >= target) continue
      this.activeContract = resource
      if (contract.kind === 'ore') return STATES.MINE_ORE
      if (contract.kind === 'food') return STATES.GATHER_FOOD
      if (contract.kind === 'wood') return STATES.GATHER_WOOD
      if (contract.kind === 'stone') return STATES.GATHER_STONE
    }
    const logs = this.inventory.logCount()
    const stone = this.inventory.cobbleCount()
    const ratio = this.config.ratio.logs / this.config.ratio.stone
    if ((logs + 1) / (stone + 1) < ratio) return STATES.GATHER_WOOD
    return STATES.GATHER_STONE
  }

  contractCount (resource) {
    const resolved = resolveContract(resource, this.config.ores)
    if (this.inventory.coordinator && resolved) {
      return this.inventory.coordinator.contractProgress(resolved.output)
    }
    return contractCount(this.inventory, resource, this.config.ores)
  }

  follow (username, continuously = false) {
    this.followTarget = username
    this.followContinuously = continuously
    this.followDeadline = continuously
      ? null
      : Date.now() + (this.config.followTimeoutMs || 120000)
    this.followGoal = null
  }

  stopFollowing () {
    this.followTarget = null
    this.followGoal = null
    this.followDeadline = null
    this.bot.navigationMode = 'gather'
    this.bot.pathfinder.setGoal(null)
  }

  requestHome () {
    this.stopFollowing()
    this.homeRequested = true
  }

  async followOwner () {
    if (!this.followTarget) return false
    this.setState(STATES.FOLLOW)
    const target = this.bot.players[this.followTarget]?.entity
    if (!target) {
      this.bot.navigationMode = 'gather'
      if (!this.followContinuously && Date.now() >= this.followDeadline) {
        this.stopFollowing()
        return false
      }
      await wait(500)
      return true
    }
    this.bot.navigationMode = 'special'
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
    const taskVersion = captureTaskVersion(this.bot)
    this.stopFollowing()
    const [x, y, z] = this.config.home
    if (this.bot.entity.position.distanceTo({ x, y, z }) <= 4) return true
    if (Date.now() < this.homeRetryAt) return false
    const retryMs = this.config.homeRecallRetryMs || 30000
    this.homeRetryAt = Date.now() + retryMs
    this.setState(STATES.HOME)
    try {
      this.bot.pathfinder.setGoal(null)
      await withSpecialNavigation(
        this.bot,
        () => this.bot.pathfinder.goto(new GoalNear(x, y, z, 3))
      )
      this.homeFailures = 0
      return true
    } catch (error) {
      if (isTaskCancelled(this.bot, taskVersion, error)) return false
      this.logger.error(error, 'return home')
      this.homeFailures++
      const backoff = Math.min(retryMs * (2 ** Math.min(this.homeFailures - 1, 4)), 5 * 60 * 1000)
      this.homeRetryAt = Date.now() + backoff
      return false
    }
  }

  async seekEmergencyFood () {
    if (this.inventory.foodCount?.() > 0) return false
    if (this.foodTask) {
      this.foodTask.contractName = null
      if (await this.foodTask.run()) return true
    }
    if (this.threatInterruptPending) return false
    if (this.exploreTask && await this.explore()) return true
    if (this.threatInterruptPending) return false
    await wait(this.config.survivalRetryMs || 5000)
    return false
  }

  async explore () {
    this.lastExplorationAt = Date.now()
    this.setState(STATES.EXPLORE)
    return this.exploreTask.run()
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
          this.homeRetryAt = 0
          await this.recallHome()
          continue
        }
        if (this.config.home &&
            (this.bot.health <= this.config.homeRecallHealth ||
             (this.inventory.foodCount?.() === 0 && this.bot.food <= this.config.homeRecallFood)) &&
            Date.now() >= Math.max(this.homeRetryAt, this.supplyRetryAt)) {
          const atHome = this.bot.entity.position.distanceTo({
            x: this.config.home[0],
            y: this.config.home[1],
            z: this.config.home[2]
          }) <= 4
          if (!atHome) {
            await this.recallHome()
          } else {
            this.supplyRetryAt = Date.now() + (this.config.supplyRetryMs || 30000)
            if (await this.inventory.depositIfNeeded?.()) continue
            if (await this.inventory.restockIfNeeded?.()) continue
            if (await this.inventory.eatIfNeeded()) continue
            if (this.inventory.foodCount?.() === 0 && await this.seekEmergencyFood()) continue
          }
        }
        if (this.threatInterruptPending) continue
        if (this.bot.health <= this.config.lowHealthThreshold) {
          this.setState(STATES.RECOVER)
          await this.safety.recoverHealth()
          if (await this.inventory.eatIfNeeded()) {
            await wait(500)
            continue
          }
          if (this.bot.health <= this.config.lowHealthThreshold) {
            if (this.inventory.foodCount?.() === 0) {
              await this.seekEmergencyFood()
              continue
            }
            await wait(this.config.survivalRetryMs || 5000)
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
          this.threatInterruptPending = false
          this.setState(STATES.DEFEND)
          if (await this.mobDefense?.run(hostile)) continue
        }
        this.threatInterruptPending = false
        if (await this.followOwner()) continue
        this.setState(STATES.COLLECT_DROPS)
        if (await this.droppedItems?.run()) continue
        if (this.threatInterruptPending) continue
        if (this.foodTask) this.foodTask.contractName = null
        const nightReserve = this.config.dayNight?.nightFoodPriority && this.bot.time?.isDay === false
          ? 2
          : 0
        if ((this.inventory.foodCount?.() || 0) <
            (this.config.food?.reserve || 0) + nightReserve &&
            this.foodTask) {
          this.setState(STATES.GATHER_FOOD)
          if (await this.foodTask.run()) continue
          if (this.threatInterruptPending) continue
        }
        if (this.config.baseChest && this.inventory.items().length >= this.config.inventoryFullAt) {
          this.setState(STATES.DEPOSIT)
          if (await this.inventory.depositIfNeeded()) continue
          if (this.threatInterruptPending) continue
        }
        this.setState(STATES.RESTOCK)
        if (await this.inventory.restockIfNeeded?.()) continue
        if (this.threatInterruptPending) continue
        if (Date.now() - this.lastExplorationAt >= this.config.explorationIntervalMs) {
          if (await this.explore()) continue
          if (this.threatInterruptPending) continue
        }
        if (this.foodTask) this.foodTask.contractName = null
        if (this.oreTask) this.oreTask.contractName = null
        this.woodTask.contractName = null
        this.setState(STATES.CRAFT)
        const hasPick = await this.inventory.ensureTools()
        if (this.threatInterruptPending) continue
        if (!hasPick) {
          this.setState(STATES.GATHER_WOOD)
          const foundWood = await this.woodTask.run()
          if (this.threatInterruptPending) continue
          if (!foundWood) {
            const moved = await this.explore()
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
        if (this.threatInterruptPending) continue
        if (!didWork) {
          if (await this.oreTask?.run()) continue
          if (this.threatInterruptPending) continue
          if ((this.inventory.foodCount?.() || 0) <
              (this.config.food?.reserve || 0) + nightReserve &&
              await this.foodTask?.run()) continue
          if (this.threatInterruptPending) continue
          const moved = await this.explore()
          if (!moved) await wait(1500)
        }
      }
    } catch (error) {
      if (this.enabled) {
        this.logger.error(error, `state ${this.state}`)
        await wait(1000)
      }
    } finally {
      this.running = false
      if (!this.enabled) this.bot.controllerBusy = false
      if (this.bot.entity && this.enabled) this.loopPromise = this.loop()
    }
  }
}

module.exports = { StateMachine, STATES }
