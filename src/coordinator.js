const { Vec3 } = require('vec3')

const MAX_RECORDS = 10000
const FAILED_POSITION_MS = 2 * 60 * 1000

function coordinatorScope (config, bot, username) {
  const world = config.worldId || `${config.host}:${config.port}`
  const dimension = bot.game?.dimension || 'unknown'
  return `${world}|${bot.version}|${dimension}|${username.toLowerCase()}`
}

class Coordinator {
  constructor (usernames, config, memory) {
    this.usernames = usernames
    this.config = config
    this.memory = memory
    this.origin = memory.data.origin
      ? { x: memory.data.origin[0], y: memory.data.origin[1], z: memory.data.origin[2] }
      : null
    this.claims = new Map()
    this.connected = new Set()
    this.failedAt = new Map(memory.data.failed.map(item => [item.key, item.at]))
    this.exploredPositions = new Set(memory.data.explored.map(item => item.key))
  }

  register (username, position) {
    this.connected.add(username)
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y) ||
        !Number.isFinite(position?.z)) {
      throw new TypeError('Coordinator requires a finite spawn position')
    }
    const reanchoring = Boolean(this.origin && !this.withinBoundary(position))
    if (!this.origin || reanchoring) {
      this.origin = { x: position.x, y: position.y, z: position.z }
      this.memory.data.origin = [position.x, position.y, position.z]
      if (reanchoring) {
        this.memory.data.explored = []
        this.memory.data.failed = []
        this.memory.data.discoveries = []
        this.memory.data.contractProgress = {}
        this.memory.data.contractBaselines = {}
        this.failedAt.clear()
        this.exploredPositions.clear()
      }
      this.memory.save()
    }
  }

  disconnect (username) {
    this.connected.delete(username)
    for (const [key, claim] of this.claims) {
      if (claim.owner === username) this.claims.delete(key)
    }
    this.memory.save()
  }

  cleanupClaims (now = Date.now()) {
    for (const [key, claim] of this.claims) {
      if (claim.expiresAt <= now || !this.connected.has(claim.owner)) this.claims.delete(key)
    }
  }

  claim (position, username) {
    this.cleanupClaims()
    const key = position.toString()
    const existing = this.claims.get(key)
    if (existing && existing.owner !== username) return false
    const duration = this.config.coordination.claimMs
    this.claims.set(key, { owner: username, expiresAt: Date.now() + duration })
    return true
  }

  isClaimedByOther (position, username) {
    this.cleanupClaims()
    const claim = this.claims.get(position.toString())
    return Boolean(claim && claim.owner !== username)
  }

  release (position, username) {
    const key = position.toString()
    if (this.claims.get(key)?.owner === username) this.claims.delete(key)
  }

  withinBoundary (position) {
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return false
    if (!this.origin) return true
    return Math.hypot(position.x - this.origin.x, position.z - this.origin.z) <=
      this.config.explorationRadius
  }

  isFailed (position) {
    const key = position.toString()
    const at = this.failedAt.get(key)
    if (!at) return false
    if (Date.now() - at >= FAILED_POSITION_MS) {
      this.failedAt.delete(key)
      return false
    }
    return true
  }

  isExplored (position) {
    return this.exploredPositions.has(position.toString())
  }

  withinArea (position, username) {
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return false
    if (!this.origin) return true
    const active = this.usernames.filter(name => this.connected.has(name))
    const group = active.length ? active : this.usernames
    if (group.length < 2) return true
    const index = group.indexOf(username)
    if (index < 0) return true
    const dx = position.x - this.origin.x
    const dz = position.z - this.origin.z
    if (Math.hypot(dx, dz) < 8) return true
    const count = group.length
    const targetAngle = (index / count) * Math.PI * 2
    const angle = Math.atan2(dz, dx)
    const difference = Math.atan2(Math.sin(angle - targetAngle), Math.cos(angle - targetAngle))
    return Math.abs(difference) <= Math.PI / count
  }

  recordExplored (position) {
    this.exploredPositions.add(position.toString())
    if (this.exploredPositions.size > MAX_RECORDS) {
      this.exploredPositions.delete(this.exploredPositions.values().next().value)
    }
    this.memory.markExplored(position)
  }

  recordFailure (position) {
    this.failedAt.set(position.toString(), Date.now())
    if (this.failedAt.size > MAX_RECORDS) {
      this.failedAt.delete(this.failedAt.keys().next().value)
    }
    this.memory.markFailed(position)
  }

  discover (resource, position) {
    if (typeof resource !== 'string' || !resource ||
        !position || ![position.x, position.y, position.z].every(Number.isFinite)) {
      throw new TypeError('Discovery requires a resource name and finite position')
    }
    const key = `${resource}@${position}`
    if (this.memory.data.discoveries.some(entry => entry.key === key)) return false
    this.memory.discover(resource, position, false)
    return true
  }

  flush () {
    this.memory.save()
  }

  discoveriesFor (resource) {
    const prefix = `${resource}@`
    return this.memory.data.discoveries
      .filter(entry => entry.key.startsWith(prefix))
      .map(entry => entry.key.slice(prefix.length))
  }

  knownPositions (resources) {
    const names = new Set(resources)
    const positions = []
    for (const entry of this.memory.data.discoveries) {
      const separator = entry.key.indexOf('@')
      if (separator < 0 || !names.has(entry.key.slice(0, separator))) continue
      const coordinates = entry.key.slice(separator + 1).match(/-?\d+(?:\.\d+)?/g)?.map(Number)
      if (coordinates?.length === 3) {
        positions.push(new Vec3(...coordinates))
      }
    }
    return positions
  }

  knownResources () {
    return [...new Set(this.memory.data.discoveries
      .map(entry => {
        const separator = entry.key.indexOf('@')
        return separator < 0 ? null : entry.key.slice(0, separator)
      })
      .filter(Boolean))]
  }

  forgetDiscovery (resource, position) {
    this.memory.forgetDiscovery(resource, position)
  }

  recordCollection (resource, count) {
    this.memory.recordCollection(resource, count)
  }

  seedContractBaseline (username, items) {
    this.memory.seedContractBaseline(username, items)
  }

  contractProgress (resource) {
    return this.memory.data.contractProgress[resource] || 0
  }
}

module.exports = { Coordinator, coordinatorScope }
