const INTERACTION_RANGE = 3.5
const PLAYER_COOLDOWN_MS = 5000
const MAX_TRACKED_PLAYERS = 1024

class PlayerInteractor {
  constructor (
    bot,
    logger,
    config = { enabled: false, allowlist: [], range: 3.5, cooldownMs: 5000 },
    inventory = null
  ) {
    this.bot = bot
    this.logger = logger
    this.config = config
    this.inventory = inventory
    this.lastAttempt = new Map()
    this.busy = false
    this.timer = null
    if (config.enabled) this.start()
  }

  start () {
    if (this.timer) return
    this.timer = setInterval(() => {
      this.interact().catch(error => this.logger.error(error, 'player interaction'))
    }, 2000)
    this.timer.unref()
  }

  setEnabled (enabled) {
    if (enabled) this.start()
    else this.stop()
  }

  stop () {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  async interact () {
    if (this.inventory?.withInventoryLock) {
      return this.inventory.withInventoryLock(() => this.interactUnlocked(true))
    }
    return this.interactUnlocked(false)
  }

  async interactUnlocked (ownsInventoryLock) {
    const pathfinder = this.bot.pathfinder
    if (!this.config.enabled || this.busy ||
        (this.bot.inventoryBusy && !ownsInventoryLock) ||
        this.bot.controllerBusy ||
        !this.bot.entity || this.bot.health <= 0 ||
        pathfinder.goal || pathfinder.isMoving() ||
        pathfinder.isMining() || pathfinder.isBuilding() || this.bot.targetDigBlock ||
        this.bot.currentWindow || this.bot.usingHeldItem) return

    const now = Date.now()
    const allowlist = new Set((this.config.allowlist || []).map(name => name.toLowerCase()))
    const players = Object.values(this.bot.players)
      .filter(player => player.entity && player.username !== this.bot.username &&
        player.entity.type === 'player' &&
        (!allowlist.size || allowlist.has(player.username.toLowerCase())) &&
        player.entity.position.distanceTo(this.bot.entity.position) <=
          (this.config.range || INTERACTION_RANGE) &&
        now - (this.lastAttempt.get(player.username) || 0) >= this.config.cooldownMs)
      .sort((a, b) =>
        a.entity.position.distanceTo(this.bot.entity.position) -
        b.entity.position.distanceTo(this.bot.entity.position))

    this.busy = true
    try {
      for (const player of players) {
        if (!this.lastAttempt.has(player.username) &&
            this.lastAttempt.size >= MAX_TRACKED_PLAYERS) {
          this.lastAttempt.delete(this.lastAttempt.keys().next().value)
        }
        this.lastAttempt.set(player.username, now)
        const target = player.entity
        await this.bot.lookAt(
          target.position.offset(0, target.height * 0.5, 0),
          true
        )
        if (this.bot.entityAtCursor(this.config.range || INTERACTION_RANGE)?.id !== target.id) continue
        const previousSlot = this.bot.quickBarSlot
        let switchedSlot = false
        if (this.bot.heldItem) {
          const emptySlot = this.bot.inventory?.slots
            ?.slice(36, 45)
            .findIndex(item => !item)
          if (emptySlot === undefined || emptySlot < 0) continue
          this.bot.setQuickBarSlot(emptySlot)
          switchedSlot = true
        }
        try {
          if (this.bot.heldItem) continue
          await this.bot.activateEntity(target)
        } finally {
          if (switchedSlot) this.bot.setQuickBarSlot(previousSlot)
        }
        return
      }
    } finally {
      this.busy = false
    }
  }
}

module.exports = { PlayerInteractor }
