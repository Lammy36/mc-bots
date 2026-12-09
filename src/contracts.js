const { FOOD_ITEMS } = require('./food-items')
const { isWoodName } = require('./wood-items')

const ORE_BLOCK_OUTPUTS = {
  coal_ore: 'coal',
  deepslate_coal_ore: 'coal',
  iron_ore: 'raw_iron',
  deepslate_iron_ore: 'raw_iron',
  copper_ore: 'raw_copper',
  deepslate_copper_ore: 'raw_copper',
  gold_ore: 'raw_gold',
  deepslate_gold_ore: 'raw_gold',
  diamond_ore: 'diamond',
  deepslate_diamond_ore: 'diamond',
  redstone_ore: 'redstone',
  deepslate_redstone_ore: 'redstone',
  lapis_ore: 'lapis_lazuli',
  deepslate_lapis_ore: 'lapis_lazuli',
  emerald_ore: 'emerald',
  deepslate_emerald_ore: 'emerald',
  nether_quartz_ore: 'quartz',
  ancient_debris: 'ancient_debris'
}

const ORE_ALIASES = {
  iron: 'raw_iron',
  gold: 'raw_gold',
  copper: 'raw_copper',
  quartz: 'quartz'
}
const FOOD_OUTPUTS = {
  melon: 'melon_slice',
  melon_slice: 'melon_slice',
  sweet_berry_bush: 'sweet_berries',
  sweet_berries: 'sweet_berries',
  cave_vines: 'glow_berries',
  glow_berries: 'glow_berries',
  carrots: 'carrot',
  carrot: 'carrot',
  potatoes: 'potato',
  potato: 'potato',
  beetroots: 'beetroot',
  beetroot: 'beetroot'
}

function resolveContract (name, configuredOres = Object.keys(ORE_BLOCK_OUTPUTS)) {
  if (typeof name !== 'string' || !name) return null
  const output = ORE_ALIASES[name] || ORE_BLOCK_OUTPUTS[name] ||
    FOOD_OUTPUTS[name] || name
  const oreBlocks = Object.entries(ORE_BLOCK_OUTPUTS)
    .filter(([block, item]) => item === output && configuredOres.includes(block))
    .map(([block]) => block)
  if (oreBlocks.length) return { name, kind: 'ore', output, blocks: oreBlocks }
  if (name.endsWith('_ingot')) return null
  if (isWoodName(name)) {
    return { name, kind: 'wood', output: name }
  }
  if (FOOD_ITEMS.has(name) || [
    'wheat', 'carrots', 'potatoes', 'beetroots', 'melon',
    'sweet_berry_bush', 'cave_vines'
  ].includes(name)) {
    return {
      name,
      kind: 'food',
      output,
      blocks: name === 'cave_vines' || name === 'glow_berries'
        ? ['cave_vines', 'cave_vines_plant']
        : []
    }
  }
  if (name === 'cobblestone') return { name, kind: 'stone', output: name }
  return null
}

function contractCount (inventory, contract, ores = Object.keys(ORE_BLOCK_OUTPUTS)) {
  const resolved = typeof contract === 'string'
    ? resolveContract(contract, ores)
    : contract
  if (!resolved) return 0
  return inventory.count(item => item.name === resolved.output)
}

function inventorySnapshot (items) {
  const counts = new Map()
  for (const item of items) counts.set(item.name, (counts.get(item.name) || 0) + item.count)
  return counts
}

function recordInventoryDelta (coordinator, before, after) {
  if (!coordinator) return
  for (const [name, count] of after) {
    const gained = count - (before.get(name) || 0)
    if (gained > 0) coordinator.recordCollection(name, gained)
  }
}

module.exports = {
  ORE_BLOCK_OUTPUTS,
  resolveContract,
  contractCount,
  inventorySnapshot,
  recordInventoryDelta
}
