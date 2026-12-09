const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Vec3 } = require('vec3')
const { Coordinator, coordinatorScope } = require('../src/coordinator')
const { MemoryStore, scopedMemoryFile } = require('../src/memory-store')

test('coordinates bounded sectors, exclusive claims, and disconnect release', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-coordinator-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memory = new MemoryStore(path.join(dir, 'memory.json'))
  const coordinator = new Coordinator(['north', 'south'], {
    explorationRadius: 100,
    coordination: { claimMs: 10000 }
  }, memory)
  coordinator.register('north', new Vec3(0, 0, 0))
  coordinator.register('south', new Vec3(0, 0, 0))

  const target = new Vec3(10, 0, 0)
  assert.equal(coordinator.withinBoundary(target), true)
  assert.equal(coordinator.withinArea(target, 'north'), true)
  assert.equal(coordinator.withinArea(target, 'south'), false)
  assert.equal(coordinator.claim(target, 'north'), true)
  assert.equal(coordinator.claim(target, 'south'), false)
  coordinator.discover('iron_ore', target)
  assert.equal(coordinator.knownPositions(['iron_ore'])[0].equals(target), true)
  assert.deepEqual(coordinator.knownResources(), ['iron_ore'])

  coordinator.disconnect('north')
  assert.equal(coordinator.claim(target, 'south'), true)
})

test('rejects invalid positions for boundary and sector checks', () => {
  const coordinator = new Coordinator(['bot'], {
    explorationRadius: 100,
    coordination: { claimMs: 10000 }
  }, { data: { origin: null, failed: [], explored: [] }, save () {} })

  assert.equal(coordinator.withinBoundary(null), false)
  assert.equal(coordinator.withinBoundary({}), false)
  assert.equal(coordinator.withinArea(null, 'bot'), false)
  assert.equal(coordinator.withinArea({ x: 1, z: NaN }, 'bot'), false)
})

test('makes failed work positions eligible again after the retry backoff', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-failure-retry-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const coordinator = new Coordinator(['bot'], {
    explorationRadius: 100,
    coordination: { claimMs: 10000 }
  }, new MemoryStore(path.join(dir, 'memory.json')))
  const target = new Vec3(1, 2, 3)
  const originalNow = Date.now
  let now = 1000000
  Date.now = () => now
  try {
    coordinator.recordFailure(target)
    assert.equal(coordinator.isFailed(target), true)

    now += 2 * 60 * 1000
    assert.equal(coordinator.isFailed(target), false)
  } finally {
    Date.now = originalNow
  }
})

test('reanchors and clears world-specific work memory when spawn is outside the old boundary', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-reanchor-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memory = new MemoryStore(path.join(dir, 'memory.json'))
  memory.data.origin = [0, 64, 0]
  memory.markExplored(new Vec3(1, 64, 1))
  memory.markFailed(new Vec3(2, 64, 2))
  memory.discover('oak_log', new Vec3(3, 64, 3))
  memory.seedContractBaseline('bot', [{ name: 'oak_log', count: 4 }])
  memory.recordCollection('oak_log', 3)
  const coordinator = new Coordinator(['bot'], {
    explorationRadius: 100,
    coordination: { claimMs: 10000 }
  }, memory)

  coordinator.register('bot', new Vec3(1000, 70, 1000))

  assert.deepEqual(coordinator.origin, { x: 1000, y: 70, z: 1000 })
  assert.deepEqual(memory.data.explored, [])
  assert.deepEqual(memory.data.failed, [])
  assert.deepEqual(memory.data.discoveries, [])
  assert.deepEqual(memory.data.contractProgress, {})
  assert.deepEqual(memory.data.contractBaselines, {})
  assert.equal(coordinator.exploredPositions.size, 0)
  assert.equal(coordinator.failedAt.size, 0)
  assert.equal(new MemoryStore(memory.file).data.origin.join(','), '1000,70,1000')
})

test('preserves the saved origin and progress when spawn remains inside its boundary', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-stable-origin-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memory = new MemoryStore(path.join(dir, 'memory.json'))
  memory.data.origin = [0, 64, 0]
  memory.recordCollection('oak_log', 3)
  const coordinator = new Coordinator(['bot'], {
    explorationRadius: 100,
    coordination: { claimMs: 10000 }
  }, memory)

  coordinator.register('bot', new Vec3(10, 64, 10))

  assert.deepEqual(coordinator.origin, { x: 0, y: 64, z: 0 })
  assert.equal(memory.data.contractProgress.oak_log, 3)
})

test('isolates persistent memory by world and dimension scope', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-scope-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const base = path.join(dir, 'memory.json')
  const overworldFile = scopedMemoryFile(base, 'server-a|1.21|overworld')
  const netherFile = scopedMemoryFile(base, 'server-a|1.21|the_nether')
  const otherWorldFile = scopedMemoryFile(base, 'server-b|1.21|overworld')

  assert.notEqual(overworldFile, netherFile)
  assert.notEqual(overworldFile, otherWorldFile)
  assert.equal(overworldFile, scopedMemoryFile(base, 'server-a|1.21|overworld'))
  const memory = new MemoryStore(overworldFile)
  memory.data.origin = [1, 2, 3]
  memory.save()
  assert.equal(new MemoryStore(netherFile).data.origin, null)
})

test('gives each bot independent coordination, claims, discoveries, and memory', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-independent-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const config = {
    host: 'server',
    port: 25565,
    explorationRadius: 100,
    coordination: { claimMs: 10000 }
  }
  const bot = { version: '1.21', game: { dimension: 'overworld' } }
  const northScope = coordinatorScope(config, bot, 'north')
  const southScope = coordinatorScope(config, bot, 'south')
  assert.notEqual(northScope, southScope)

  const north = new Coordinator(['north'], config, new MemoryStore(
    scopedMemoryFile(path.join(dir, 'memory.json'), northScope)
  ))
  const south = new Coordinator(['south'], config, new MemoryStore(
    scopedMemoryFile(path.join(dir, 'memory.json'), southScope)
  ))
  const northOrigin = new Vec3(0, 0, 0)
  const southOrigin = new Vec3(10, 0, 0)
  const target = new Vec3(20, 0, 0)
  north.register('north', northOrigin)
  south.register('south', southOrigin)

  assert.equal(north.withinArea(target, 'north'), true)
  assert.equal(south.withinArea(target, 'south'), true)
  assert.notDeepEqual(north.origin, south.origin)
  assert.equal(north.claim(target, 'north'), true)
  assert.equal(south.claim(target, 'south'), true)
  north.discover('iron_ore', target)
  north.recordCollection('raw_iron', 2)
  assert.equal(north.knownPositions(['iron_ore']).length, 1)
  assert.equal(south.knownPositions(['iron_ore']).length, 0)
  assert.equal(north.contractProgress('raw_iron'), 2)
  assert.equal(south.contractProgress('raw_iron'), 0)
})

test('persists origin, explored positions, failures, and discoveries', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-memory-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'memory.json')
  const memory = new MemoryStore(file)
  memory.data.origin = [1, 2, 3]
  memory.markExplored(new Vec3(4, 5, 6))
  memory.markFailed(new Vec3(7, 8, 9))
  memory.discover('iron_ore', new Vec3(10, 11, 12))

  const loaded = new MemoryStore(file)
  assert.deepEqual(loaded.data.origin, [1, 2, 3])
  assert.equal(loaded.data.explored[0].key, new Vec3(4, 5, 6).toString())
  assert.equal(loaded.data.failed[0].key, new Vec3(7, 8, 9).toString())
  assert.equal(loaded.data.discoveries[0].key, `iron_ore@${new Vec3(10, 11, 12)}`)
})

test('persists contract baselines once and increments gathered outputs', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-contracts-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'memory.json')
  const memory = new MemoryStore(file)

  memory.seedContractBaseline('collector', [
    { name: 'raw_iron', count: 3 },
    { name: 'oak_log', count: 2 }
  ])
  memory.seedContractBaseline('collector', [{ name: 'raw_iron', count: 3 }])
  memory.recordCollection('raw_iron', 2)

  const loaded = new MemoryStore(file)
  assert.equal(loaded.data.contractProgress.raw_iron, 5)
  assert.equal(loaded.data.contractProgress.oak_log, 2)
  assert.equal(loaded.data.contractBaselines.collector, true)
})

test('rejects non-object persistent memory instead of throwing an incidental type error', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-invalid-memory-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'memory.json')
  fs.writeFileSync(file, 'null')

  assert.throws(() => new MemoryStore(file), /Unsupported or invalid memory file/)
})
