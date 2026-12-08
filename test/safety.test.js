const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { Safety } = require('../src/safety')

test('bounds the number of remembered blocked targets', t => {
  const safety = new Safety({}, { stuckSeconds: 8 }, { error: assert.fail })
  t.after(() => safety.stop())

  for (let i = 0; i < 4097; i++) {
    safety.blacklistTarget(new Vec3(i, 0, 0))
  }

  assert.equal(safety.blacklist.size, 4096)
  assert.equal(safety.blacklist.has(new Vec3(0, 0, 0).toString()), false)
  assert.equal(safety.blacklist.has(new Vec3(4096, 0, 0).toString()), true)
})
