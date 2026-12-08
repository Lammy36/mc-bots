const STATES = Object.freeze({
  IDLE: 'IDLE',
  GATHER_WOOD: 'GATHER_WOOD',
  GATHER_STONE: 'GATHER_STONE',
  CRAFT: 'CRAFT',
  DEPOSIT: 'DEPOSIT',
  EAT: 'EAT',
  RECOVER: 'RECOVER',
  EXPLORE: 'EXPLORE'
})

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

class StateMachine {
  constructor (bot, config, logger, safety, inventory, woodTask, stoneTask, exploreTask) {
    this.bot = bot
    this.config = config
    this.logger = logger
    this.safety = safety
    this.inventory = inventory
    this.woodTask = woodTask
    this.stoneTask = stoneTask
    this.exploreTask = exploreTask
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
    this.bot.pathfinder.setGoal(null)
    this.setState(STATES.IDLE)
  }

  setState (state) {
    this.state = state
    this.logger.setState(state)
  }

  selectTask () {
    const logs = this.inventory.logCount()
    const stone = this.inventory.cobbleCount()
    const ratio = this.config.ratio.logs / this.config.ratio.stone
    if ((logs + 1) / (stone + 1) < ratio) return STATES.GATHER_WOOD
    return STATES.GATHER_STONE
  }

  async loop () {
    if (this.running || !this.bot.entity) return
    this.running = true
    try {
      while (this.bot.entity) {
        if (!this.enabled || this.bot.health === 0) {
          this.setState(STATES.IDLE)
          await wait(500)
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
        if (this.config.baseChest && this.inventory.items().length >= this.config.inventoryFullAt) {
          this.setState(STATES.DEPOSIT)
          await this.inventory.depositIfNeeded()
          continue
        }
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
        this.setState(this.selectTask())
        const didWork = this.state === STATES.GATHER_WOOD
          ? await this.woodTask.run()
          : await this.stoneTask.run()
        if (!didWork) {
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
      if (this.bot.entity) this.loop()
    }
  }
}

module.exports = { StateMachine, STATES }
