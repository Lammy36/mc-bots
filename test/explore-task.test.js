const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { ExploreTask } = require('../src/explore-task')

test('bounds the number of remembered exploration positions', () => {
  const task = new ExploreTask({ entity: { position: new Vec3(0, 0, 0) } }, {}, {})

  for (let i = 0; i < 4097; i++) {
    task.markVisited(new Vec3(i, 0, 0))
  }

  assert.equal(task.visited.size, 4096)
  assert.equal(task.visited.has(new Vec3(0, 0, 0).toString()), false)
  assert.equal(task.visited.has(new Vec3(4096, 0, 0).toString()), true)
})
