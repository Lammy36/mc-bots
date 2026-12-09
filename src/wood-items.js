const WOOD_NAME = /(?:_log|_hyphae|_wood)$|^(?:stripped_)?(?:crimson|warped)_stem$/

function isWoodName (name) {
  return typeof name === 'string' && WOOD_NAME.test(name)
}

function woodType (name) {
  return name
    .replace(/^stripped_/, '')
    .replace(/_(?:log|stem|hyphae|wood)$/, '')
}

module.exports = { isWoodName, woodType }
