const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { mergeDefaults } = require('../src/config')
const { executeConfigCommand } = require('../src/config-chat')

function temporaryConfig (t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-bots-config-chat-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'config.json')
  const initial = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../config.json'), 'utf8'))
  fs.writeFileSync(file, JSON.stringify(initial, null, 2))
  return { file, config: mergeDefaults(initial) }
}

test('updates runtime settings and persists them to config.json', t => {
  const { file, config } = temporaryConfig(t)

  assert.deepEqual(
    executeConfigCommand('!config set home [12,70,-8]', config, file),
    ['Updated and saved home.']
  )
  assert.deepEqual(config.home, [12, 70, -8])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).home, [12, 70, -8])
})

test('rejects invalid values and protected connection settings without changing config', t => {
  const { file, config } = temporaryConfig(t)
  const original = fs.readFileSync(file, 'utf8')
  const radius = config.explorationRadius

  assert.throws(
    () => executeConfigCommand('!config set explorationRadius -1', config, file),
    /explorationRadius.*must be positive/
  )
  assert.throws(
    () => executeConfigCommand('!config set auth "microsoft"', config, file),
    /not available for in-game changes/
  )
  assert.equal(config.explorationRadius, radius)
  assert.equal(fs.readFileSync(file, 'utf8'), original)
})

test('gets and lists only supported settings', t => {
  const { file, config } = temporaryConfig(t)

  assert.deepEqual(
    executeConfigCommand('!config get explorationRadius', config, file),
    ['explorationRadius = 500']
  )
  assert.ok(executeConfigCommand('!config list', config, file).join('').includes('home'))
})
