class Logger {
  constructor (bot) {
    this.bot = bot
    this.events = []
    this.state = 'IDLE'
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
  }

  error (error, context = '') {
    const message = error && error.message ? error.message : String(error)
    console.error(`[${this.bot.username}] ${context ? `${context}: ` : ''}${message}`)
  }

  report () {
    const cutoff = Date.now() - 60000
    this.events = this.events.filter(event => event.at >= cutoff)
    const blocks = this.events.reduce((sum, event) => sum + event.blocks, 0)
    const items = this.events.reduce((sum, event) => sum + event.items, 0)
    console.log(`[${this.bot.username}] state=${this.state} ` +
      `blocks/min=${blocks} items/min=${items} health=${this.bot.health ?? '?'} ` +
      `food=${this.bot.food ?? '?'}`)
  }
}

module.exports = { Logger }
