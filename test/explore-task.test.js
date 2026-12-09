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
  bot.pathfinder.goto = async goal => {
    attempts++
    if (attempts === 1) return
    bot.entity.position = new Vec3(goal.x, goal.y, goal.z)
  }

  assert.equal(await task.run(), true)
  assert.equal(attempts, 2)
  assert.equal(task.visited.size, 1)
  assert.deepEqual(errors, [])
})

test('uses nearby waypoints when only the local terrain is available', async () => {
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    pathfinder: {
      goto: async goal => {
        bot.entity.position = new Vec3(goal.x, goal.y, goal.z)
      }
    }
  }
  const task = new ExploreTask(
    bot,
    { explorationRadius: 100 },
    { error: assert.fail }
  )
  task.findSurface = (x, z) =>
    Math.hypot(x, z) <= 12 ? new Vec3(x, 64, z) : null

  assert.equal(await task.run(), true)
  assert.equal(task.visited.size, 1)
})

test('marks resolved routes that do not move the bot as failed', async () => {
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
  task.findSurface = (x, z) => new Vec3(x, 64, z)

  assert.equal(await task.run(), false)
  assert.equal(task.visited.size, 0)
  assert.equal(task.failedWaypoints.size, 4)
  assert.equal(errors.length, 1)
  assert.match(errors[0].error.message, /did not reach exploration waypoint/)
})

test('falls back to bounded horizontal navigation when surface scanning finds none', async () => {
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    pathfinder: {
      goto: async goal => {
        assert.equal(goal.constructor.name, 'GoalXZ')
        bot.entity.position = new Vec3(goal.x, 64, goal.z)
      }
    }
  }
  const task = new ExploreTask(
    bot,
    { explorationRadius: 100 },
    { error: assert.fail }
  )
  task.findSurface = () => null

  assert.equal(await task.run(), true)
  assert.equal(task.visited.size, 1)
  assert.equal(bot.entity.position.distanceTo(new Vec3(0, 64, 0)) <= 8, true)
})

test('marks watchdog-cancelled waypoints failed and tries another route', async () => {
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
  const errors = []
  const task = new ExploreTask(
    bot,
    { explorationRadius: 100 },
    { error: (error, context) => errors.push({ error, context }) }
  )
  task.findSurface = (x, z) => new Vec3(x, 64, z)

  assert.equal(await task.run(), false)
  assert.equal(task.failedWaypoints.size, 4)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].context, 'explore waypoint')
})

test('marks watchdog-cancelled horizontal fallbacks failed', async () => {
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    pathfinder: {
      goto: async goal => {
        assert.equal(goal.constructor.name, 'GoalXZ')
        const error = new Error('goal changed')
        error.name = 'GoalChanged'
        throw error
      }
    }
  }
  const task = new ExploreTask(
    bot,
    { explorationRadius: 100 },
    { error () {} }
  )
  task.findSurface = () => null

  assert.equal(await task.run(), false)
  assert.equal(task.failedWaypoints.size, 4)
})

test('does not blacklist an exploration waypoint when movement is cancelled', async () => {
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    pathfinder: {
      goto: async () => {
        bot.taskCancellationVersion = 1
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
