class ThreatMonitor {
  constructor (bot, config) {
    this.bot = bot
    this.config = config
  }

  isNight () {
    return this.bot.time?.isDay === false
  }

  findTarget () {
    if (!this.bot.entity) return null
    const range = this.isNight()
      ? this.config.dayNight.nightHostileRange
      : this.config.hostileRange
    return Object.values(this.bot.entities)
      .filter(entity => entity && entity !== this.bot.entity &&
        entity.kind === 'Hostile mobs' && entity.position &&
        entity.position.distanceTo(this.bot.entity.position) <= range)
      .sort((a, b) =>
        a.position.distanceTo(this.bot.entity.position) -
        b.position.distanceTo(this.bot.entity.position))[0] || null
  }
}

module.exports = { ThreatMonitor }
