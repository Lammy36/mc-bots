const mineflayer = require('mineflayer')
const minecraftData = require('minecraft-data')
const { pathfinder, Movements } = require('mineflayer-pathfinder')
const toolPlugin = require('mineflayer-tool').plugin
const { loadConfig } = require('./config')
const { Logger } = require('./logger')
const { Safety } = require('./safety')
const { InventoryManager } = require('./inventory-manager')
const { WoodTask } = require('./wood-task')
const { StoneTask } = require('./stone-task')
const { ExploreTask } = require('./explore-task')
const { PlayerInteractor } = require('./player-interactor')
const { StateMachine } = require('./state-machine')

const config = loadConfig()

function configureMovements (bot) {
  const movements = new Movements(bot)
  movements.allowParkour = false
  movements.allow1by1towers = false
  // Entity-follow free motion bypasses pathfinder's normal sprint selection.
  movements.allowFreeMotion = false
  movements.allowSprinting = true
  movements.canDig = true
  // Keep digging available for blockers, but prefer a clear walking route.
  movements.digCost = 4
  movements.dontMineUnderFallingBlock = true
  movements.dontCreateFlow = true
  for (const name of ['lava', 'flowing_lava', 'water', 'flowing_water']) {
    const id = bot.data.blocksByName[name]?.id
    if (Number.isInteger(id)) movements.blocksToAvoid.add(id)
  }
  for (const name of ['dirt', 'cobblestone']) {
    const id = bot.data.itemsByName[name]?.id
    if (Number.isInteger(id) && !movements.scafoldingBlocks.includes(id)) {
      movements.scafoldingBlocks.push(id)
    }
  }
  bot.pathfinder.setMovements(movements)
}

function makeBot (username) {
  let reconnectDelay = config.reconnect.initialMs
  let reconnectTimer = null
  let generation = 0

  function connect () {
    const currentGeneration = ++generation
    const bot = mineflayer.createBot({
      host: config.host,
      port: config.port,
      username,
      auth: config.auth || 'offline',
      version: config.version || undefined
    })

    bot.loadPlugin(pathfinder)
    bot.loadPlugin(toolPlugin)

    let controller
    let safety
    let logger
    let playerInteractor
    bot.on('login', () => {
      console.log(`[${username}] Connected to ${config.host}:${config.port}`)
    })
    bot.on('spawn', () => {
      reconnectDelay = config.reconnect.initialMs
      bot.data = minecraftData(bot.version)
      configureMovements(bot)
      if (!controller) {
        logger = new Logger(bot)
        safety = new Safety(bot, config, logger)
        const inventory = new InventoryManager(bot, config, logger)
        const wood = new WoodTask(bot, safety, logger, config, inventory)
        const stone = new StoneTask(bot, safety, logger, config, inventory)
        const explore = new ExploreTask(bot, config, logger)
        controller = new StateMachine(bot, config, logger, safety, inventory, wood, stone, explore)
        playerInteractor = new PlayerInteractor(bot, logger)
        attachChat(bot, controller, inventory, username === config.usernames[0])
      }
      controller.stoneTask.startY = null
      controller.stoneTask.direction = null
      controller.start()
      console.log(`[${username}] Spawned; gathering controller running`)
    })
    bot.on('death', () => {
      console.warn(`[${username}] Died; waiting for respawn`)
      if (controller) controller.stop()
      setTimeout(() => {
        if (currentGeneration === generation && bot.health === 0) {
          try {
            bot.respawn()
          } catch (error) {
            console.error(`[${username}] Respawn request failed: ${error.message}`)
          }
        }
      }, 1000)
    })
    bot.on('kicked', reason => console.error(`[${username}] Kicked: ${String(reason)}`))
    bot.on('error', error => console.error(`[${username}] Connection error: ${error.message}`))
    bot.on('end', reason => {
      console.warn(`[${username}] Disconnected: ${String(reason || 'connection ended')}`)
      logger?.stop()
      safety?.stop()
      playerInteractor?.stop()
      if (reconnectTimer) return
      const delay = reconnectDelay
      reconnectDelay = Math.min(reconnectDelay * 2, config.reconnect.maximumMs)
      console.log(`[${username}] Reconnecting in ${delay}ms`)
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        if (currentGeneration === generation) connect()
      }, delay)
    })
  }

  connect()
}

function attachChat (bot, machine, inventory, shouldReply) {
  bot.on('chat', (username, message) => {
    if (username === bot.username || username.toLowerCase() !== config.owner.toLowerCase()) return
    const command = message.trim()
    if (command === '!start') {
      machine.start()
      if (shouldReply) bot.chat('Gathering started.')
    } else if (command === '!stop') {
      machine.stop()
      if (shouldReply) bot.chat('Gathering stopped.')
    } else if (command === '!status') {
      if (shouldReply) {
        bot.chat(`State: ${machine.state}; logs: ${inventory.logCount()}; cobblestone: ${inventory.cobbleCount()}; ratio: ${config.ratio.logs}:${config.ratio.stone}`)
      }
    } else if (command.startsWith('!ratio ')) {
      const match = command.match(/^!ratio\s+(\d+):(\d+)$/)
      if (!match || Number(match[1]) < 1 || Number(match[2]) < 1) {
        if (shouldReply) bot.chat('Usage: !ratio logs:stone (positive integers)')
        return
      }
      config.ratio = { logs: Number(match[1]), stone: Number(match[2]) }
      if (shouldReply) bot.chat(`Target ratio set to ${config.ratio.logs}:${config.ratio.stone}.`)
    }
  })
}

config.usernames.forEach((username, index) => {
  setTimeout(() => {
    try {
      makeBot(username)
    } catch (error) {
      console.error(`[${username}] Unable to start: ${error.stack || error}`)
    }
  }, index * 3000)
})
