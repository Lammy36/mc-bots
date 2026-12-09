function componentText (component) {
  if (component == null) return ''
  if (component instanceof Error) return component.message
  if (typeof component === 'string') {
    try {
      return componentText(JSON.parse(component))
    } catch {
      return component
    }
  }
  if (Array.isArray(component)) return component.map(componentText).join('')
  if (typeof component !== 'object') return String(component)
  return [
    component.text,
    component.translate,
    component.with,
    component.extra,
    component.children
  ].filter(value => value != null).map(componentText).join(' ')
}

function classifyConnectionIssue (reason) {
  const text = componentText(reason).toLowerCase()
  if (/throttl|too many connection|wait before reconnect|connection rate/.test(text)) {
    return 'throttled'
  }
  if (/월드를 불러오|잠시 후 접속|world (?:is )?loading|server (?:is )?starting|starting up/.test(text)) {
    return 'startup'
  }
  if (/banned|ban(?:ned)? from|whitelist|not permitted|account (?:is )?restricted|permanent restriction/.test(text)) {
    return 'permanent'
  }
  if (/invalid[_. ]session|unverified[_. ]username|failed to verify username|authentication (?:failed|error)|invalid credentials|login failed/.test(text)) {
    return 'authentication'
  }
  if (/timed? out|timeout|etimedout/.test(text)) return 'timeout'
  if (/server (?:is )?full/.test(text)) return 'unavailable'
  if (/unavailable|temporarily unavailable|connection refused|econnrefused|enotfound|ehostunreach|enetunreach|status response/.test(text)) {
    return 'unavailable'
  }
  if (/login rejected|disallowed|not authenticated|login denied/.test(text)) return 'rejected'
  return 'temporary'
}

async function cleanupBotConnection ({
  bot,
  controller,
  logger,
  safety,
  playerInteractor,
  listeners = [],
  chatListener = null
}) {
  const errors = []
  const cleanup = async action => {
    try {
      await action()
    } catch (error) {
      errors.push(error)
    }
  }
  await cleanup(() => controller?.stopAndWait())
  for (const resource of [logger, safety, playerInteractor]) {
    await cleanup(() => resource?.stop())
  }
  await cleanup(() => bot.pathfinder?.setGoal(null))
  if (chatListener) await cleanup(() => bot.removeListener('chat', chatListener))
  for (const [event, listener] of listeners) {
    await cleanup(() => bot.removeListener(event, listener))
  }
  return errors
}

class ConnectionManager {
  constructor (config, {
    connect,
    probe,
    random = Math.random,
    now = Date.now,
    setTimeout = global.setTimeout,
    clearTimeout = global.clearTimeout,
    log = console
  }) {
    this.config = config
    this.connect = connect
    this.probe = probe
    this.random = random
    this.now = now
    this.setTimeout = setTimeout
    this.clearTimeout = clearTimeout
    this.log = log
    this.accounts = new Map()
    this.queue = new Map()
    this.timer = null
    this.processing = false
    this.lastAttemptAt = -Infinity
    this.lastProbeAt = -Infinity
    this.probeAvailable = null
    this.sharedCooldownUntil = 0
    this.lastDisconnectAt = -Infinity
    this.lastDisconnectUsername = null
    this.stopped = false
  }

  register (username) {
    if (this.accounts.has(username)) return false
    this.accounts.set(username, { attempts: 0, bot: null, blocked: false })
    this.schedule(username, 0)
    return true
  }

  schedule (username, delayMs) {
    const account = this.accounts.get(username)
    if (!account || account.blocked || account.bot || this.stopped) return
    const dueAt = Math.max(
      this.now() + Math.max(0, delayMs),
      this.sharedCooldownUntil,
      this.queue.get(username) || 0
    )
    this.queue.set(username, dueAt)
    this.arm()
  }

  arm () {
    if (this.stopped || this.processing || this.timer || this.queue.size === 0) return
    const nextDue = Math.min(...this.queue.values())
    const staggerDue = this.lastAttemptAt + this.config.staggerMs
    const probeDue = this.probeAvailable === false
      ? this.lastProbeAt + this.config.probeCooldownMs
      : -Infinity
    const dueAt = Math.max(nextDue, this.sharedCooldownUntil, staggerDue, probeDue)
    this.timer = this.setTimeout(() => {
      this.timer = null
      this.pump().catch(error => {
        this.log.error(`[connections] Scheduler failed: ${error.message}`)
        this.arm()
      })
    }, Math.max(0, dueAt - this.now()))
    this.timer.unref?.()
  }

  async pump () {
    if (this.processing || this.stopped || this.queue.size === 0) return
    const now = this.now()
    const nextDue = Math.min(...this.queue.values())
    if (nextDue > now || this.sharedCooldownUntil > now ||
        now - this.lastAttemptAt < this.config.staggerMs ||
        (this.probeAvailable === false &&
         now - this.lastProbeAt < this.config.probeCooldownMs)) {
      this.arm()
      return
    }

    const username = [...this.queue.entries()]
      .filter(([, due]) => due <= now)
      .sort((a, b) => a[1] - b[1])[0]?.[0]
    if (!username) {
      this.arm()
      return
    }

    const account = this.accounts.get(username)
    this.queue.delete(username)
    if (!account || account.blocked || account.bot) {
      this.arm()
      return
    }

    this.processing = true
    try {
      if (now - this.lastProbeAt >= this.config.probeCooldownMs ||
          this.probeAvailable === null) {
        this.lastProbeAt = now
        try {
          const status = await this.probe()
          this.probeAvailable = Boolean(status)
        } catch (error) {
          this.probeAvailable = false
          this.log.warn(`[connections] Minecraft status unavailable: ${error.message}`)
        }
        if (!this.probeAvailable) {
          this.applySharedCooldown(this.config.unavailableCooldownMs)
          this.schedule(username, this.config.unavailableCooldownMs)
          return
        }
      } else if (this.probeAvailable === false) {
        this.schedule(username, this.config.probeCooldownMs - (now - this.lastProbeAt))
        return
      }

      this.lastAttemptAt = this.now()
      try {
        const bot = await this.connect(username)
        account.bot = bot
      } catch (error) {
        this.retry(username, classifyConnectionIssue(error.message))
        this.log.warn(`[${username}] Connection attempt failed: ${error.message}`)
      }
    } finally {
      this.processing = false
      this.arm()
    }
  }

  loggedIn (username, bot) {
    const account = this.accounts.get(username)
    if (!account || (account.bot && account.bot !== bot)) return
    account.attempts = 0
  }

  disconnected (username, bot, reason) {
    const account = this.accounts.get(username)
    if (!account || (bot && account.bot !== bot)) return false
    account.bot = null
    const now = this.now()
    const simultaneous = username !== this.lastDisconnectUsername &&
      now - this.lastDisconnectAt <= this.config.unavailableCooldownMs
    this.lastDisconnectAt = now
    this.lastDisconnectUsername = username
    if (simultaneous) this.applySharedCooldown(this.config.unavailableCooldownMs)
    this.retry(username, classifyConnectionIssue(reason))
    return true
  }

  retry (username, classification) {
    const account = this.accounts.get(username)
    if (!account) return
    if (classification === 'permanent' || classification === 'authentication' ||
        classification === 'rejected') {
      account.blocked = true
      this.queue.delete(username)
      this.log.error(`[${username}] Reconnect stopped: ${classification} failure`)
      return
    }
    account.attempts++
    const delay = Math.min(
      this.config.initialMs * (2 ** Math.min(account.attempts - 1, 30)),
      this.config.maximumMs
    )
    const jitter = Math.floor(this.random() *
      Math.min(this.config.jitterMs, this.config.maximumMs - delay))
    let cooldown = delay + jitter
    if (classification === 'throttled') {
      cooldown = Math.max(cooldown, this.config.throttleCooldownMs)
      this.applySharedCooldown(this.config.throttleCooldownMs)
    } else if (classification === 'startup' || classification === 'unavailable') {
      cooldown = Math.max(cooldown, this.config.unavailableCooldownMs)
      this.applySharedCooldown(this.config.unavailableCooldownMs)
    }
    this.log.info(`[${username}] Reconnecting in ${cooldown}ms (${classification})`)
    this.schedule(username, cooldown)
  }

  applySharedCooldown (delayMs) {
    this.sharedCooldownUntil = Math.max(this.sharedCooldownUntil, this.now() + delayMs)
    for (const [username, account] of this.accounts) {
      if (!account.bot && !account.blocked) this.schedule(username, delayMs)
    }
  }

  stop () {
    this.stopped = true
    if (this.timer) this.clearTimeout(this.timer)
    this.timer = null
    this.queue.clear()
  }
}

module.exports = {
  ConnectionManager,
  classifyConnectionIssue,
  cleanupBotConnection,
  componentText
}
