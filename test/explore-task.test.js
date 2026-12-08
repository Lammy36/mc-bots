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

test('tries another candidate when the first exploration route is unreachable', async () => {
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    pathfinder: { goto: async () => {} }
  }
  const errors = []
  const task = new ExploreTask(
    bot,
    { explorationRadius: 100 },
    { error: (error, context) => errors.push({ error, context }) }
  )
  let attempts = 0
  task.findSurface = (x, z) => new Vec3(x, 64, z)
  bot.pathfinder.goto = async () => {
    attempts++
    if (attempts === 1) throw new Error('unreachable waypoint')
  }

  assert.equal(await task.run(), true)
  assert.equal(attempts, 2)
  assert.equal(task.visited.size, 1)
  assert.deepEqual(errors, [])
})

test('does not blacklist an exploration waypoint when movement is cancelled', async () => {
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    pathfinder: {
      goto: async () => {
        const error = new Error('goal changed')
        error.name = 'GoalChanged'
        throw error
      }
    }
  }
  const task = new ExploreTask(
    bot,
    { explorationRadius: 100 },
    { error: assert.fail }
  )
  task.findSurface = (x, z) => new Vec3(x, 64, z)

  assert.equal(await task.run(), false)
  assert.equal(task.failedWaypoints.size, 0)
})
