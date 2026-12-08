const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Vec3 } = require('vec3')
const { Coordinator } = require('../src/coordinator')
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
