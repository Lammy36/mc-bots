const INTERACTION_RANGE = 3.5
const PLAYER_COOLDOWN_MS = 5000

class PlayerInteractor {
  constructor (bot, logger) {
    this.bot = bot
    this.logger = logger
    this.lastAttempt = new Map()
    this.busy = false
    this.timer = setInterval(() => {
      this.interact().catch(error => this.logger.error(error, 'player interaction'))
    }, 2000)
    this.timer.unref()
  }

  stop () {
    clearInterval(this.timer)
  }

  async interact () {
    const pathfinder = this.bot.pathfinder
    if (this.busy || !this.bot.entity || this.bot.health <= 0 ||
        pathfinder.goal || pathfinder.isMoving() ||
        pathfinder.isMining() || pathfinder.isBuilding() || this.bot.targetDigBlock ||
        this.bot.currentWindow || this.bot.usingHeldItem) return

    const now = Date.now()
    const players = Object.values(this.bot.players)
      .filter(player => player.entity && player.username !== this.bot.username &&
        player.entity.type === 'player' &&
        now - (this.lastAttempt.get(player.username) || 0) >= PLAYER_COOLDOWN_MS)
      .sort((a, b) =>
        a.entity.position.distanceTo(this.bot.entity.position) -
        b.entity.position.distanceTo(this.bot.entity.position))

    this.busy = true
    try {
      for (const player of players) {
        this.lastAttempt.set(player.username, now)
        const target = player.entity
        await this.bot.lookAt(
          target.position.offset(0, target.height * 0.5, 0),
          true
        )
        if (this.bot.entityAtCursor(INTERACTION_RANGE)?.id !== target.id) continue
        await this.bot.activateEntity(target)
        return
      }
    } finally {
      this.busy = false
    }
  }
}

module.exports = { PlayerInteractor }
