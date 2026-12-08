class Logger {
  constructor (bot) {
    this.bot = bot
    this.events = []
    this.state = 'IDLE'
    this.startedAt = Date.now()
    this.lastPosition = null
    this.distanceTravelled = 0
    this.totalBlocks = 0
    this.totalItems = 0
    this.timer = setInterval(() => this.report(), 30000)
    this.timer.unref()
  }

  setState (state) {
    this.state = state
  }

  stop () {
    clearInterval(this.timer)
  }

  record (blocks, items) {
    this.events.push({ at: Date.now(), blocks, items })
    this.totalBlocks += blocks
    this.totalItems += items
  }

  sampleDistance () {
    if (!this.bot.entity?.position) return
    if (this.lastPosition) this.distanceTravelled += this.bot.entity.position.distanceTo(this.lastPosition)
    this.lastPosition = this.bot.entity.position.clone()
  }

  snapshot () {
    const now = Date.now()
    this.sampleDistance()
    const cutoff = now - 60000
    this.events = this.events.filter(event => event.at >= cutoff)
    const blocksPerMinute = this.events.reduce((sum, event) => sum + event.blocks, 0)
    const itemsPerMinute = this.events.reduce((sum, event) => sum + event.items, 0)
    return {
      state: this.state,
      blocksPerMinute,
      itemsPerMinute,
      distanceTravelled: this.distanceTravelled,
      uptimeSeconds: Math.floor((now - this.startedAt) / 1000),
      efficiency: this.totalBlocks ? this.totalItems / this.totalBlocks : 0,
      totalBlocks: this.totalBlocks,
      totalItems: this.totalItems
    }
  }

  error (error, context = '') {
    const message = error && error.message ? error.message : String(error)
    console.error(`[${this.bot.username}] ${context ? `${context}: ` : ''}${message}`)
  }

  report () {
    const stats = this.snapshot()
    console.log(`[${this.bot.username}] state=${stats.state} ` +
      `blocks/min=${stats.blocksPerMinute} items/min=${stats.itemsPerMinute} ` +
      `distance=${Math.floor(stats.distanceTravelled)} uptime=${stats.uptimeSeconds}s ` +
      `efficiency=${stats.efficiency.toFixed(2)} health=${this.bot.health ?? '?'} ` +
      `food=${this.bot.food ?? '?'}`)
  }
}

module.exports = { Logger }
