# Minecraft multi-bot resource collector

Mineflayer bots gather wood and stone, mine configured ores, collect food and useful drops, craft and replace tools, replant saplings, and explore for new resources. Every bot works independently: it has its own exploration origin, claims, discoveries, contract progress, and persistent memory. Bots can choose the same resources and may compete for them. Exploration and mining stay within the configured horizontal radius of that bot's initial spawn.

The state machine prioritizes low health and food, hostile threats, owner follow requests, useful drops, food reserves, and supply restocking before normal gathering. In combat, bots craft/equip the best available sword; without one they retreat. Mining uses a forward tunnel or bounded staircase. Pathfinder breaking is restricted to configured foliage/plant blocks by default; the tunnel task mines a fixed natural-rock allowlist and protects crops, ores, containers, and other block classes. Unsafe floors, fluid creation, falling-block hazards, and gathering boundaries remain restricted.

## Setup

1. Install Node.js 18 or later and run `npm install`.
2. Edit `config.json` with server connection details, bot `usernames`, and the controlling `owner`.
3. Optionally configure a home and chest coordinates as `[x, y, z]`.
4. Start the bots with `npm start`; run the unit tests with `npm test`.

`version: false` lets Mineflayer negotiate a supported version. Set `auth` to `offline` for an offline-mode server or `microsoft` for Microsoft authentication.

## Configuration

Existing configuration keys remain supported. Defaults are applied to new settings when loading older configuration files.

| Key | Default | Description |
| --- | --- | --- |
| `explorationRadius` | `500` | Maximum horizontal distance from each bot's initial spawn for exploration and mining. |
| `explorationIntervalMs` | `120000` | Wandering cadence. When enabled and no survival, threat, follow, food, or restock work takes priority, bots explore even if gathering targets are available. Minimum `1000`. |
| `scanDistance`, `maxTargets` | `64`, `512` | Resource scan reach and maximum scanned targets. |
| `maxStaircaseDepth` | `8` | Maximum stone-tunnel staircase depth. |
| `ratio.logs`, `ratio.stone` | `2`, `3` | Relative wood/stone gathering priority. |
| `ores` | Coal, iron, copper, gold, diamond, redstone, lapis, emerald, quartz, and ancient debris | Ore block names to discover and mine, subject to harvest-tool availability. |
| `contracts` | `{}` | Resource item-name-to-quantity targets, for example `{ "oak_log": 64, "raw_iron": 16 }`. A target of `0` disables that contract. |
| `coordination.claimMs` | `120000` | Duration for a bot's unrenewed local target claim. |
| `memoryFile` | `.mc-bots-memory.json` | Base path for persistent JSON memory; separate files are derived for each server/world, protocol version, dimension, and bot username. |
| `worldId` | `null` | Optional stable world identifier. Defaults to `host:port`; set this when a server replaces its world at the same address, especially if the new spawn is within the old exploration boundary. A spawn outside the saved boundary automatically re-anchors and clears world-specific memory. |
| `food.reserve`, `food.scanDistance` | `8`, `24` | Food reserve goal and food search reach. Food gathering targets dropped food, mature crops, melons, sweet berry bushes, and berry-bearing cave vines. |
| `lighting.enabled`, `lighting.lightThreshold`, `lighting.torchReserve` | `true`, `7`, `8` | Whether to illuminate dark tunnels, the light threshold, and the torch supply goal. Torches require coal/charcoal and sticks (crafted as needed). |
| `supplyChest` | `null` | Chest/barrel coordinate from which bots restock food, torches, saplings, building blocks, pickaxes, axes, and swords. |
| `baseChest` | `null` | Chest/barrel coordinate for deposits when inventory is full. |
| `reserve.food`, `reserve.buildingBlocks`, `reserve.saplings` | `8`, `16`, `4` | Amounts retained during deposits for survival, bridging, and replanting. |
| `home` | `null` | Destination `[x, y, z]` used by `!home` and emergency recall. |
| `homeRecallHealth`, `homeRecallFood` | `4`, `2` | Recall thresholds; low food triggers recall when the bot has no food items. |
| `homeRecallRetryMs`, `supplyRetryMs`, `chestRetryMs`, `survivalRetryMs` | `30000`, `30000`, `30000`, `5000` | Retry delays/backoff for unreachable home, unavailable supply/deposit chests, and emergency food search. |
| `followTimeoutMs` | `120000` | How long one-shot `!come` waits for the owner entity to become visible. Continuous `!follow` has no timeout. |
| `reconnect.initialMs`, `reconnect.maximumMs` | `3000`, `6000` | Shared per-server reconnect backoff bounds. The configured maximum must stay below `10000` ms. |
| `reconnect.jitterMs`, `reconnect.staggerMs` | `1000`, `5000` | Random delay added to retries (bounded by the maximum) and minimum interval between bot connection attempts. |
| `reconnect.probeTimeoutMs`, `reconnect.probeCooldownMs` | `2000`, `5000` | Timeout and cache interval for the Minecraft status protocol check; a TCP connection alone does not count as server readiness. |
| `reconnect.unavailableCooldownMs`, `reconnect.throttleCooldownMs` | `5000`, `30000` | Shared cooldown after unavailable/startup responses or an explicit server throttle response. The throttle cooldown is intentionally longer and must not be bypassed. |
| `treeRegeneration.plantPerTree` | `1` | Maximum saplings planted at each harvested tree site. |
| `pathfinding.breakableBlocks` | Natural leaves, foliage, flowers, snow, and similar plants | Allowlist of blocks pathfinder may dig through. Other block types remain protected from route digging. |
| `pathfinding.tickTimeoutMs` | `25` | Maximum path-search CPU time per server tick (valid range `1`-`50` ms); a lower cap keeps the event loop responsive at the cost of spreading searches over more ticks. |
| `hostileRange`, `dayNight.nightHostileRange` | `16`, `24` | Hostile detection reach during day and night. |
| `dayNight.nightFoodPriority` | `true` | Increase food gathering priority at night. |
| `playerInteraction.enabled` | `false` | Enable automatic right-click of a visible player while the bot is idle. Must be explicitly enabled. |
| `playerInteraction.allowlist` | `[]` | Empty means any visible player; otherwise only listed usernames may be activated. |
| `playerInteraction.range`, `playerInteraction.cooldownMs` | `3.5`, `5000` | Interaction distance and per-player attempt cooldown. The bot selects an empty hotbar slot first and restores its previous selection. |

`baseChest` deposits and `supplyChest` restocking are separate operations and may use the same coordinate. Chest contents and server permissions must allow the requested transfers.

## Owner commands

Commands are accepted only from the configured owner. Contract names must have a supported resource gathering strategy; ingot contracts are rejected because smelting is not implemented.

- `!start`, `!stop`, `!status`
- `!ratio <logs>:<stone>` (for example `!ratio 2:3`)
- `!contract <resource> <quantity>` (for example `!contract raw_iron 16`)
- `!config get <key>`, `!config list`, and `!config set <key> <JSON value>` to inspect or update supported settings. For example, `!config set explorationRadius 700`, `!config set home [12,70,-8]`, or `!config set playerInteraction.enabled true`. Valid changes are applied immediately and saved to `config.json`; connection identity and credential settings are not changeable in chat.
- `!come` to follow the owner until within range; `!follow` toggles continuous following
- `!home` to request a return to the configured home

The in-game `!config` command is restricted to runtime-safe settings, including gathering limits, reserves, home/chest locations, contracts, food/lighting priorities, and player-interaction controls. Values must be valid JSON (`true`, `500`, `[x,y,z]`, or an object); use `!config list` for the supported key names.

## Operational notes and limitations

Bots operate independently: they do not split sectors, share claims, discoveries, or contract progress, or reallocate work when another bot disconnects. Each bot's discoveries persist in its own scoped memory file, but local claims do not persist across restarts. Old unscoped memory files are intentionally not loaded. Bots may use the same configured chests for supplies/deposits, but do not transfer items directly to each other. Contracts cover supported gathered outputs; the collector does not smelt ores or craft arbitrary items. `!home` and automatic recall require a configured reachable destination. Minecraft does not retain reliable provenance for identical placed and naturally generated blocks, so a stone tunnel cannot distinguish a player-placed natural stone block from generated stone; its block allowlist reduces but cannot eliminate that limitation. Behavior depends on server permissions, installed Mineflayer protocol support, available world data, and the server allowing digging, crafting, container access, and respawning. Tests use Node's built-in test runner and mocks; no live Minecraft server integration test is included.

The console reports gathering state, rates, uptime, distance, and item-per-block efficiency; `!status` reports current wood/stone inventory and collection totals.
