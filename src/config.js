const fs = require('node:fs')
const path = require('node:path')

const DEFAULTS = {
  scanDistance: 64,
  maxTargets: 512,
  maxStaircaseDepth: 8,
  explorationRadius: 500,
  inventoryFullAt: 32,
  foodThreshold: 14,
  lowHealthThreshold: 8,
  stuckSeconds: 8,
  reserve: { food: 8, buildingBlocks: 16, saplings: 4 },
  baseChest: null,
  supplyChest: null,
  home: null,
  contracts: {},
  ores: [
    'coal_ore', 'deepslate_coal_ore', 'iron_ore', 'deepslate_iron_ore',
    'copper_ore', 'deepslate_copper_ore', 'gold_ore', 'deepslate_gold_ore',
    'diamond_ore', 'deepslate_diamond_ore', 'redstone_ore', 'deepslate_redstone_ore',
    'lapis_ore', 'deepslate_lapis_ore', 'emerald_ore', 'deepslate_emerald_ore',
    'nether_quartz_ore', 'ancient_debris'
  ],
  memoryFile: '.mc-bots-memory.json',
  coordination: { claimMs: 120000 },
  playerInteraction: { enabled: true, allowlist: [], range: 3.5, cooldownMs: 5000 },
  food: { reserve: 8, scanDistance: 24 },
  lighting: { enabled: true, lightThreshold: 7, torchReserve: 8 },
  dayNight: { nightFoodPriority: true, nightHostileRange: 24 },
  hostileRange: 16,
  homeRecallHealth: 4,
  homeRecallFood: 2
}

function mergeDefaults (config) {
  const merged = { ...DEFAULTS, ...config }
  for (const key of ['reserve', 'coordination', 'playerInteraction', 'food', 'lighting', 'dayNight']) {
    merged[key] = { ...DEFAULTS[key], ...(config[key] || {}) }
  }
  return merged
}

function loadConfig () {
  const file = path.resolve(process.cwd(), 'config.json')
  const config = mergeDefaults(JSON.parse(fs.readFileSync(file, 'utf8')))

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
  for (const key of ['scanDistance', 'maxTargets', 'inventoryFullAt', 'foodThreshold',
    'lowHealthThreshold', 'stuckSeconds', 'maxStaircaseDepth', 'explorationRadius',
    'hostileRange']) {
    if (!Number.isFinite(config[key]) || config[key] <= 0) {
      throw new Error(`config.json "${key}" must be positive`)
    }
  }
  if (!Number.isFinite(config.homeRecallHealth) || config.homeRecallHealth < 0 ||
      config.homeRecallHealth > 20) {
    throw new Error('config.json "homeRecallHealth" must be between 0 and 20')
  }
  if (!Number.isFinite(config.homeRecallFood) || config.homeRecallFood < 0 ||
      config.homeRecallFood > 20) {
    throw new Error('config.json "homeRecallFood" must be between 0 and 20')
  }
  for (const key of ['baseChest', 'supplyChest', 'home']) {
    if (config[key] !== null &&
        (!Array.isArray(config[key]) || config[key].length !== 3 ||
         !config[key].every(Number.isFinite))) {
      throw new Error(`config.json "${key}" must be null or [x, y, z]`)
    }
  }
  if (!Array.isArray(config.ores) || config.ores.some(name => typeof name !== 'string')) {
    throw new Error('config.json "ores" must be an array of block names')
  }
  if (!config.contracts || typeof config.contracts !== 'object' || Array.isArray(config.contracts) ||
      Object.entries(config.contracts).some(([name, count]) =>
        !name || !Number.isInteger(count) || count < 0)) {
    throw new Error('config.json "contracts" must map resource names to non-negative integer targets')
  }
  if (typeof config.memoryFile !== 'string' || !config.memoryFile.trim()) {
    throw new Error('config.json "memoryFile" must be a non-empty path')
  }
  if (!Number.isInteger(config.coordination.claimMs) || config.coordination.claimMs <= 0) {
    throw new Error('config.json coordination.claimMs must be a positive integer')
  }
  if (typeof config.playerInteraction.enabled !== 'boolean' ||
      !Array.isArray(config.playerInteraction.allowlist) ||
      config.playerInteraction.allowlist.some(name => typeof name !== 'string' || name.trim() === '') ||
      !Number.isFinite(config.playerInteraction.range) || config.playerInteraction.range <= 0 ||
      !Number.isInteger(config.playerInteraction.cooldownMs) || config.playerInteraction.cooldownMs < 0) {
    throw new Error('config.json playerInteraction settings are invalid')
  }
  if (!Number.isInteger(config.food.reserve) || config.food.reserve < 0 ||
      !Number.isFinite(config.food.scanDistance) || config.food.scanDistance <= 0 ||
      !Number.isInteger(config.lighting.lightThreshold) || config.lighting.lightThreshold < 0 ||
      config.lighting.lightThreshold > 15 || !Number.isInteger(config.lighting.torchReserve) ||
      config.lighting.torchReserve < 0 || typeof config.lighting.enabled !== 'boolean' ||
      !Number.isFinite(config.dayNight.nightHostileRange) || config.dayNight.nightHostileRange <= 0 ||
      typeof config.dayNight.nightFoodPriority !== 'boolean') {
    throw new Error('config.json food, lighting, or dayNight settings are invalid')
  }
  if (!config.reconnect || !Number.isInteger(config.reconnect.initialMs) ||
      !Number.isInteger(config.reconnect.maximumMs) || config.reconnect.initialMs <= 0 ||
      config.reconnect.maximumMs < config.reconnect.initialMs) {
    throw new Error('config.json reconnect.initialMs/maximumMs are invalid')
  }
  if (!Number.isInteger(config.reserve.food) || config.reserve.food < 0 ||
      !Number.isInteger(config.reserve.buildingBlocks) || config.reserve.buildingBlocks < 0 ||
      !Number.isInteger(config.reserve.saplings) || config.reserve.saplings < 0) {
    throw new Error('config.json reserve.food, reserve.buildingBlocks, and reserve.saplings must be non-negative integers')
  }
  return config
}

module.exports = { loadConfig, mergeDefaults }
