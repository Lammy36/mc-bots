const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const MAX_RECORDS = 10000

function scopedMemoryFile (file, scope) {
  const suffix = crypto.createHash('sha256').update(String(scope)).digest('hex').slice(0, 16)
  return `${path.resolve(file)}.${suffix}.json`
}

class MemoryStore {
  constructor (file) {
    this.file = path.resolve(file)
    this.data = {
      version: 2,
      origin: null,
      explored: [],
      failed: [],
      discoveries: [],
      contractProgress: {},
      contractBaselines: {}
    }
    this.load()
  }

  load () {
    let raw
    try {
      raw = fs.readFileSync(this.file, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }

    let saved
    try {
      saved = JSON.parse(raw)
    } catch (error) {
      throw new Error(`Unsupported or invalid memory file: ${this.file}: ${error.message}`)
    }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) ||
        ![1, 2].includes(saved.version) || !Array.isArray(saved.explored) ||
        !Array.isArray(saved.failed) || !Array.isArray(saved.discoveries) ||
        (saved.version === 2 &&
          (!saved.contractProgress || typeof saved.contractProgress !== 'object' ||
           Array.isArray(saved.contractProgress) ||
           !saved.contractBaselines || typeof saved.contractBaselines !== 'object' ||
           Array.isArray(saved.contractBaselines) ||
           Object.values(saved.contractProgress).some(count =>
             !Number.isSafeInteger(count) || count < 0) ||
           Object.values(saved.contractBaselines).some(value => typeof value !== 'boolean'))) ||
        (saved.origin !== null && (!Array.isArray(saved.origin) || saved.origin.length !== 3 ||
          !saved.origin.every(Number.isFinite))) ||
        [saved.explored, saved.failed, saved.discoveries].some(entries =>
          entries.some(entry => !entry || typeof entry.key !== 'string' ||
            !Number.isFinite(entry.at)))) {
      throw new Error(`Unsupported or invalid memory file: ${this.file}`)
    }
    this.data = {
      version: 2,
      origin: Array.isArray(saved.origin) && saved.origin.length === 3 ? saved.origin : null,
      explored: saved.explored.slice(-MAX_RECORDS),
      failed: saved.failed.slice(-MAX_RECORDS),
      discoveries: saved.discoveries.slice(-MAX_RECORDS),
      contractProgress: saved.version === 2 ? saved.contractProgress : {},
      contractBaselines: saved.version === 2 ? saved.contractBaselines : {}
    }
  }

  remember (key, listName) {
    const entries = this.data[listName]
    this.data[listName] = [...entries.filter(entry => entry.key !== key), {
      key,
      at: Date.now()
    }].slice(-MAX_RECORDS)
  }

  markExplored (position) {
    this.remember(position.toString(), 'explored')
    this.save()
  }

  markFailed (position) {
    this.remember(position.toString(), 'failed')
    this.save()
  }

  discover (resource, position, persist = true) {
    const key = `${resource}@${position}`
    this.remember(key, 'discoveries')
    if (persist) this.save()
  }

  forgetDiscovery (resource, position) {
    const key = `${resource}@${position}`
    this.data.discoveries = this.data.discoveries.filter(entry => entry.key !== key)
    this.save()
  }

  recordCollection (resource, count) {
    if (!resource || !Number.isSafeInteger(count) || count <= 0) return
    this.data.contractProgress[resource] = Math.min(
      Number.MAX_SAFE_INTEGER,
      (this.data.contractProgress[resource] || 0) + count
    )
    this.save()
  }

  seedContractBaseline (username, items) {
    if (this.data.contractBaselines[username]) return
    this.data.contractBaselines[username] = true
    const counts = new Map()
    for (const item of items) {
      counts.set(item.name, (counts.get(item.name) || 0) + item.count)
    }
    for (const [name, count] of counts) {
      this.data.contractProgress[name] = Math.min(
        Number.MAX_SAFE_INTEGER,
        (this.data.contractProgress[name] || 0) + count
      )
    }
    this.save()
  }

  save () {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const temporary = `${this.file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(temporary, JSON.stringify(this.data), { mode: 0o600 })
      fs.renameSync(temporary, this.file)
    } catch (error) {
      try {
        fs.unlinkSync(temporary)
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') throw cleanupError
      }
      throw error
    }
  }
}

module.exports = { MemoryStore, scopedMemoryFile }
