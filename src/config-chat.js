const fs = require('node:fs')
const path = require('node:path')
const { mergeDefaults, validateConfig } = require('./config')

const MUTABLE_KEYS = [
  'scanDistance',
  'maxTargets',
  'maxStaircaseDepth',
  'explorationRadius',
  'explorationIntervalMs',
  'inventoryFullAt',
  'foodThreshold',
  'lowHealthThreshold',
  'stuckSeconds',
  'ratio',
  'reserve',
  'baseChest',
  'supplyChest',
  'home',
  'contracts',
  'ores',
  'coordination.claimMs',
  'playerInteraction.enabled',
  'playerInteraction.allowlist',
  'playerInteraction.range',
  'playerInteraction.cooldownMs',
  'followTimeoutMs',
  'treeRegeneration.plantPerTree',
  'food.reserve',
  'food.scanDistance',
  'lighting.enabled',
  'lighting.lightThreshold',
  'lighting.torchReserve',
  'dayNight.nightFoodPriority',
  'dayNight.nightHostileRange',
  'hostileRange',
  'homeRecallHealth',
  'homeRecallFood',
  'homeRecallRetryMs',
  'supplyRetryMs',
  'chestRetryMs',
  'survivalRetryMs',
  'reconnect.initialMs',
  'reconnect.maximumMs'
]

const MUTABLE_KEY_SET = new Set(MUTABLE_KEYS)
const CONFIG_FILE = path.resolve(process.cwd(), 'config.json')
const CHAT_CHUNK_SIZE = 180

function getPathValue (object, key) {
  return key.split('.').reduce((value, part) => value?.[part], object)
}

function setPathValue (object, key, value) {
  const parts = key.split('.')
  let parent = object
  for (const part of parts.slice(0, -1)) {
    if (!parent[part] || typeof parent[part] !== 'object' || Array.isArray(parent[part])) {
      parent[part] = {}
    }
    parent = parent[part]
  }
  parent[parts.at(-1)] = value
}

function splitChatMessage (message) {
  const chunks = []
  for (let offset = 0; offset < message.length; offset += CHAT_CHUNK_SIZE) {
    chunks.push(message.slice(offset, offset + CHAT_CHUNK_SIZE))
  }
  return chunks
}

function updateConfig (config, key, value, file = CONFIG_FILE) {
  if (!MUTABLE_KEY_SET.has(key)) {
    throw new Error(`"${key}" is not available for in-game changes`)
  }

  const next = structuredClone(config)
  setPathValue(next, key, value)
  validateConfig(next)

  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'))
  setPathValue(persisted, key, value)
  validateConfig(mergeDefaults(persisted))

  const temporary = `${file}.${process.pid}.tmp`
  const mode = fs.statSync(file).mode & 0o777
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(persisted, null, 2)}\n`, { mode })
    fs.renameSync(temporary, file)
  } catch (error) {
    try {
      fs.unlinkSync(temporary)
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') throw cleanupError
    }
    throw error
  }

  setPathValue(config, key, value)
  return value
}

function executeConfigCommand (command, config, file = CONFIG_FILE) {
  const text = command.replace(/^!config\b/i, '').trim()
  if (!text || text.toLowerCase() === 'help') {
    return splitChatMessage(
      'Usage: !config get <key> | !config list | !config set <key> <JSON value>'
    )
  }
  if (text.toLowerCase() === 'list') {
    return splitChatMessage(`Config keys: ${MUTABLE_KEYS.join(', ')}`)
  }

  const get = text.match(/^get\s+([a-zA-Z0-9_.]+)$/i)
  if (get) {
    const key = get[1]
    if (!MUTABLE_KEY_SET.has(key)) {
      throw new Error(`"${key}" is not available for in-game changes`)
    }
    return splitChatMessage(`${key} = ${JSON.stringify(getPathValue(config, key))}`)
  }

  const set = text.match(/^set\s+([a-zA-Z0-9_.]+)\s+([\s\S]+)$/i)
  if (set) {
    const [, key, jsonValue] = set
    let value
    try {
      value = JSON.parse(jsonValue)
    } catch {
      throw new Error('Value must be valid JSON (examples: 500, true, [0,64,0], or {"logs":2,"stone":3})')
    }
    updateConfig(config, key, value, file)
    return [`Updated and saved ${key}.`]
  }

  throw new Error('Usage: !config get <key> | !config list | !config set <key> <JSON value>')
}

module.exports = { executeConfigCommand, MUTABLE_KEYS }
