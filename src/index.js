const mineflayer = require('mineflayer')
const minecraftData = require('minecraft-data')
const { pathfinder, Movements } = require('mineflayer-pathfinder')
const toolPlugin = require('mineflayer-tool').plugin
const { loadConfig } = require('./config')
const { Coordinator, coordinatorScope } = require('./coordinator')
const { DroppedItemTask } = require('./dropped-item-task')
const { Logger } = require('./logger')
const { MemoryStore } = require('./memory-store')
const { Safety } = require('./safety')
const { InventoryManager } = require('./inventory-manager')
const { WoodTask } = require('./wood-task')
const { StoneTask } = require('./stone-task')
const { ExploreTask } = require('./explore-task')
const { FoodTask } = require('./food-task')
const { LightingTask } = require('./lighting-task')
const { MobDefense } = require('./mob-defense')
const { OreTask } = require('./ore-task')
const { PlayerInteractor } = require('./player-interactor')
const { StateMachine } = require('./state-machine')
const { ThreatMonitor } = require('./threat-monitor')
const { scopedMemoryFile } = require('./memory-store')
const { createSectorExclusion } = require('./navigation')
const { resolveContract } = require('./contracts')
const { executeConfigCommand } = require('./config-chat')
const minecraftProtocol = require('minecraft-protocol')
const {
  ConnectionManager,
  cleanupBotConnection,
  componentText
} = require('./connection-manager')

const config = loadConfig()
const coordinators = new Map()
const playerInteractors = new Set()
const handledConfigMessages = new Map()
const connectionManager = new ConnectionManager(config.reconnect, {
  connect: connectBot,
  probe: () => minecraftProtocol.ping({
    host: config.host,
    port: config.port,
    version: config.version || undefined,
    closeTimeout: config.reconnect.probeTimeoutMs,
    noPongTimeout: config.reconnect.probeTimeoutMs
  })
})

function isDuplicateConfigMessage (username, message) {
  const now = Date.now()
  for (const [key, seenAt] of handledConfigMessages) {
    if (now - seenAt > 2000) handledConfigMessages.delete(key)
  }
  const key = `${username.toLowerCase()}\u0000${message}`
  if (handledConfigMessages.has(key)) return true
  handledConfigMessages.set(key, now)
  while (handledConfigMessages.size > 128) {
    handledConfigMessages.delete(handledConfigMessages.keys().next().value)
  }
  return false
}

function coordinatorFor (bot, username) {
  const scope = coordinatorScope(config, bot, username)
  if (!coordinators.has(scope)) {
    const memory = new MemoryStore(scopedMemoryFile(config.memoryFile, scope))
    coordinators.set(scope, new Coordinator([username], config, memory))
  }
  return coordinators.get(scope)
}

function configureMovements (bot, coordinator, username) {
  bot.pathfinder.tickTimeout = config.pathfinding.tickTimeoutMs
  const movements = new Movements(bot)
  movements.allowParkour = false
  movements.allow1by1towers = true
  // Entity-follow free motion bypasses pathfinder's normal sprint selection.
  movements.allowFreeMotion = false
  movements.allowSprinting = true
  movements.canDig = true
  movements.digCost = 1
  for (const block of bot.registry.blocksArray) {
    movements.blocksCantBreak.add(block.id)
  }
  for (const name of config.pathfinding.breakableBlocks) {
    const block = bot.data.blocksByName[name]
    if (block?.diggable) movements.blocksCantBreak.delete(block.id)
  }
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
  const sectorExclusion = createSectorExclusion(bot, coordinator, username)
  movements.exclusionAreasStep.push(sectorExclusion)
  movements.exclusionAreasBreak.push(sectorExclusion)
  movements.exclusionAreasPlace.push(sectorExclusion)
  bot.pathfinder.setMovements(movements)
}

function connectBot (username) {
  let respawnTimer = null
  let ended = false
  let lastKickReason = null
  let lastConnectionError = null
  let chatListener = null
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
  let inventory
  let safety
  let logger
  let playerInteractor
  let activeCoordinator
  let spawnSequence = 0
  const chatContext = {}
  const onLogin = () => {
    console.log(`[${username}] Connected to ${config.host}:${config.port}`)
  }
  const onSpawn = () => {
    initializeSpawn().catch(error => {
      console.error(`[${username}] Spawn initialization failed: ${error.message}`)
    })
  }
  const onDeath = () => {
    console.warn(`[${username}] Died; waiting for respawn`)
    if (controller) controller.stop()
    logger?.stop()
    safety?.stop()
    playerInteractor?.stop()
    if (playerInteractor) playerInteractors.delete(playerInteractor)
    if (respawnTimer) clearTimeout(respawnTimer)
    respawnTimer = setTimeout(() => {
      respawnTimer = null
      if (!ended && bot.health === 0) {
        try {
          bot.respawn()
        } catch (error) {
          console.error(`[${username}] Respawn request failed: ${error.message}`)
        }
      }
    }, 1000)
  }
  const onKicked = reason => {
    lastKickReason = reason
    console.error(`[${username}] Kicked: ${componentText(reason)}`)
  }
  const onError = error => {
    if (ended || bot._client?.ended) return
    lastConnectionError = error
    console.error(`[${username}] Connection error: ${error.message}`)
  }
  const onEnd = reason => {
    if (ended) return
    ended = true
    spawnSequence++
    const disconnectReason = lastKickReason || reason || lastConnectionError
    console.warn(`[${username}] Disconnected: ${componentText(disconnectReason || 'connection ended')}`)
    cleanupConnection().catch(error => {
      console.error(`[${username}] Connection cleanup failed: ${error.message}`)
    }).finally(() => {
      connectionManager.disconnected(username, bot, disconnectReason)
    })
  }
  bot.on('login', onLogin)
  bot.on('spawn', onSpawn)
  bot.on('death', onDeath)
  bot.on('kicked', onKicked)
  bot.on('error', onError)
  bot.on('end', onEnd)

  async function initializeSpawn () {
    const thisSpawn = ++spawnSequence
    if (respawnTimer) {
      clearTimeout(respawnTimer)
      respawnTimer = null
    }
    if (controller) await controller.stopAndWait()
    if (thisSpawn !== spawnSequence || ended || bot.health === 0) return
    logger?.stop()
    safety?.stop()
    playerInteractor?.stop()
    if (playerInteractor) playerInteractors.delete(playerInteractor)
    bot.data = minecraftData(bot.version)
    const coordinator = coordinatorFor(bot, username)
    if (activeCoordinator && activeCoordinator !== coordinator) {
      activeCoordinator.disconnect(username)
    }
    activeCoordinator = coordinator
    coordinator.register(username, bot.entity.position.floored())
    configureMovements(bot, coordinator, username)
    logger = new Logger(bot)
    safety = new Safety(bot, config, logger, coordinator)
    inventory = new InventoryManager(bot, config, logger, coordinator)
    coordinator.seedContractBaseline(username, inventory.items())
    const lighting = new LightingTask(bot, inventory, logger, config)
    const wood = new WoodTask(bot, safety, logger, config, inventory, coordinator)
    const stone = new StoneTask(bot, safety, logger, config, inventory, coordinator, username, lighting)
    const explore = new ExploreTask(bot, config, logger, coordinator, username)
    const food = new FoodTask(bot, safety, inventory, logger, config, coordinator)
    const ore = new OreTask(bot, safety, inventory, logger, config, coordinator)
    const droppedItems = new DroppedItemTask(bot, inventory, logger, coordinator)
    const mobDefense = new MobDefense(bot, inventory, logger)
    const threatMonitor = new ThreatMonitor(bot, config)
    controller = new StateMachine(
      bot, config, logger, safety, inventory, wood, stone, explore, mobDefense,
      { food, ore, lighting, threatMonitor, droppedItems }
    )
    playerInteractor = new PlayerInteractor(bot, logger, config.playerInteraction, inventory)
    playerInteractors.add(playerInteractor)
    chatContext.machine = controller
    chatContext.inventory = inventory
    if (!chatListener) {
      chatListener = attachChat(bot, () => chatContext, username === config.usernames[0])
    }
    controller.start()
    connectionManager.loggedIn(username, bot)
    const position = bot.entity.position.floored()
    console.log(`[${username}] Spawned at ${position}; work origin ` +
      `(${coordinator.origin.x}, ${coordinator.origin.y}, ${coordinator.origin.z}); gathering controller running`)
  }

  async function cleanupConnection () {
    if (respawnTimer) {
      clearTimeout(respawnTimer)
      respawnTimer = null
    }
    const errors = await cleanupBotConnection({
      bot,
      controller,
      logger,
      safety,
      playerInteractor,
      chatListener,
      listeners: [
        ['login', onLogin],
        ['spawn', onSpawn],
        ['death', onDeath],
        ['kicked', onKicked],
        ['error', onError],
        ['end', onEnd]
      ]
    })
    for (const error of errors) {
      console.warn(`[${username}] Connection cleanup failed: ${error.message}`)
    }
    if (playerInteractor) playerInteractors.delete(playerInteractor)
    activeCoordinator?.disconnect(username)
    activeCoordinator = null
  }
  return bot
}

function attachChat (bot, getContext, shouldReply) {
  const chatListener = (username, message) => {
    if (username === bot.username || username.toLowerCase() !== config.owner.toLowerCase()) return
    const { machine, inventory } = getContext()
    if (!machine || !inventory) return
    const command = message.trim()
    if (/^!config(?:\s|$)/i.test(command)) {
      if (isDuplicateConfigMessage(username, command)) return
      try {
        const responses = executeConfigCommand(command, config)
        if (command.toLowerCase().startsWith('!config set playerinteraction.enabled ')) {
          for (const interactor of playerInteractors) {
            interactor.setEnabled(config.playerInteraction.enabled)
          }
        }
        for (const response of responses) bot.chat(response)
      } catch (error) {
        console.error(`[${bot.username}] Config chat command failed: ${error.message}`)
        bot.chat(`Config error: ${error.message}`)
      }
    } else if (command === '!start') {
      machine.start()
      if (shouldReply) bot.chat('Gathering started.')
    } else if (command === '!stop') {
      machine.stop()
      if (shouldReply) bot.chat('Gathering stopped.')
    } else if (command === '!status') {
      if (shouldReply) {
        const stats = machine.logger.snapshot()
        bot.chat(`State: ${machine.state}; logs: ${inventory.logCount()}; cobblestone: ${inventory.cobbleCount()}; ratio: ${config.ratio.logs}:${config.ratio.stone}; blocks/min: ${stats.blocksPerMinute}; total: ${stats.totalBlocks} blocks/${stats.totalItems} items; uptime: ${stats.uptimeSeconds}s`)
      }
    } else if (command.startsWith('!ratio ')) {
      const match = command.match(/^!ratio\s+(\d+):(\d+)$/)
      if (!match || Number(match[1]) < 1 || Number(match[2]) < 1) {
        if (shouldReply) bot.chat('Usage: !ratio logs:stone (positive integers)')
        return
      }
      config.ratio = { logs: Number(match[1]), stone: Number(match[2]) }
      if (shouldReply) bot.chat(`Target ratio set to ${config.ratio.logs}:${config.ratio.stone}.`)
    } else if (command === '!come') {
      machine.follow(username, false)
      if (shouldReply) bot.chat('Coming to you.')
    } else if (command === '!follow') {
      if (machine.followContinuously && machine.followTarget === username) {
        machine.stopFollowing()
        if (shouldReply) bot.chat('Follow mode stopped.')
      } else {
        machine.follow(username, true)
        if (shouldReply) bot.chat('Follow mode enabled.')
      }
    } else if (command === '!home') {
      machine.requestHome()
      if (shouldReply) bot.chat(config.home ? 'Returning home.' : 'No home is configured.')
    } else if (command.startsWith('!contract ')) {
      const contract = command.match(/^!contract\s+([a-z0-9_]+)\s+(\d+)$/i)
      if (!contract) {
        if (shouldReply) bot.chat('Usage: !contract <resource> <quantity>')
        return
      }
      const name = contract[1].toLowerCase()
      const quantity = Number(contract[2])
      if (!Number.isSafeInteger(quantity)) {
        if (shouldReply) bot.chat('Contract quantity must be a safe integer.')
        return
      }
      if (quantity > 0 && !resolveContract(name, config.ores)) {
        if (shouldReply) {
          bot.chat(`Unsupported contract "${name}". Ingot contracts need smelting, which is not supported.`)
        }
        return
      }
      config.contracts[name] = quantity
      if (shouldReply) bot.chat(`Contract set: ${name} x${quantity}.`)
    }
  }
  bot.on('chat', chatListener)
  return chatListener
}

config.usernames.forEach(username => connectionManager.register(username))
