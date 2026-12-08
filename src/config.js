const fs = require('node:fs')
const path = require('node:path')

function loadConfig () {
  const file = path.resolve(process.cwd(), 'config.json')
  const config = JSON.parse(fs.readFileSync(file, 'utf8'))

  for (const key of ['host', 'owner']) {
    if (typeof config[key] !== 'string' || config[key].trim() === '') {
      throw new Error(`config.json requires a non-empty "${key}"`)
    }
  }
  if (!Array.isArray(config.usernames) || config.usernames.length === 0 ||
      config.usernames.some(name => typeof name !== 'string' || name.trim() === '') ||
      new Set(config.usernames.map(name => name.toLowerCase())).size !== config.usernames.length) {
    throw new Error('config.json "usernames" must be a non-empty array of unique names')
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error('config.json "port" must be an integer from 1 to 65535')
  }
  if (!config.ratio || !Number.isFinite(config.ratio.logs) || config.ratio.logs <= 0 ||
      !Number.isFinite(config.ratio.stone) || config.ratio.stone <= 0) {
    throw new Error('config.json ratio.logs and ratio.stone must be positive')
  }
  if (config.baseChest !== null &&
      (!Array.isArray(config.baseChest) || config.baseChest.length !== 3 ||
       !config.baseChest.every(Number.isFinite))) {
    throw new Error('config.json "baseChest" must be null or [x, y, z]')
  }
  for (const key of ['scanDistance', 'maxTargets', 'inventoryFullAt', 'foodThreshold',
    'lowHealthThreshold', 'stuckSeconds', 'maxStaircaseDepth', 'explorationRadius']) {
    if (!Number.isFinite(config[key]) || config[key] <= 0) {
      throw new Error(`config.json "${key}" must be positive`)
    }
  }
  if (!config.reconnect || !Number.isInteger(config.reconnect.initialMs) ||
      !Number.isInteger(config.reconnect.maximumMs) || config.reconnect.initialMs <= 0 ||
      config.reconnect.maximumMs < config.reconnect.initialMs) {
    throw new Error('config.json reconnect.initialMs/maximumMs are invalid')
  }
  if (!config.reserve || !Number.isInteger(config.reserve.food) || config.reserve.food < 0 ||
      !Number.isInteger(config.reserve.buildingBlocks) || config.reserve.buildingBlocks < 0) {
    throw new Error('config.json reserve.food and reserve.buildingBlocks must be non-negative integers')
  }
  return config
}

module.exports = { loadConfig }
