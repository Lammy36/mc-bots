const test = require('node:test')
const assert = require('node:assert/strict')
const { resolveContract } = require('../src/contracts')

test('accepts wood contracts but rejects plant stems', () => {
  assert.equal(resolveContract('warped_stem').kind, 'wood')
  assert.equal(resolveContract('big_dripleaf_stem'), null)
})
