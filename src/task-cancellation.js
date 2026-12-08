function captureTaskVersion (bot) {
  return bot.taskCancellationVersion || 0
}

function isTaskCancelled (bot, version, error) {
  return version !== (bot.taskCancellationVersion || 0) ||
    !bot.entity || bot.health === 0 ||
    ['GoalChanged', 'PathStopped'].includes(error?.name)
}

function cancelCurrentTask (bot) {
  bot.taskCancellationVersion = (bot.taskCancellationVersion || 0) + 1
}

module.exports = { captureTaskVersion, isTaskCancelled, cancelCurrentTask }
