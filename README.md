# Minecraft multi-bot resource collector

Mineflayer bots gather wood and stone, mine configured ores, collect food and useful drops, craft and replace tools, replant saplings, and explore for new resources. A shared in-process coordinator assigns active bots angular gathering sectors, prevents duplicate target work, shares discoveries, and releases claims when a bot disconnects. Exploration and mining stay within the configured horizontal radius; each bot's initial shared spawn is the radius origin. Discovered locations, failed targets, and explored waypoints are persisted between reconnects.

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
| `explorationRadius` | `500` | Maximum horizontal distance from the shared initial spawn for exploration and mining. |
| `scanDistance`, `maxTargets` | `64`, `512` | Resource scan reach and maximum scanned targets. |
| `maxStaircaseDepth` | `8` | Maximum stone-tunnel staircase depth. |
| `ratio.logs`, `ratio.stone` | `2`, `3` | Relative wood/stone gathering priority. |
| `ores` | Coal, iron, copper, gold, diamond, redstone, lapis, emerald, quartz, and ancient debris | Ore block names to discover and mine, subject to harvest-tool availability. |
| `contracts` | `{}` | Resource item-name-to-quantity targets, for example `{ "oak_log": 64, "raw_iron": 16 }`. A target of `0` disables that contract. |
| `coordination.claimMs` | `120000` | Duration for an unrenewed shared target claim. |
| `memoryFile` | `.mc-bots-memory.json` | Base path for persistent JSON memory; separate files are derived for each server/world, protocol version, and dimension. |
| `worldId` | `null` | Optional stable world identifier. Defaults to `host:port`; set this when a server replaces its world at the same address. |
| `food.reserve`, `food.scanDistance` | `8`, `24` | Food reserve goal and food search reach. Food gathering targets dropped food, mature crops, melons, sweet berry bushes, and berry-bearing cave vines. |
| `lighting.enabled`, `lighting.lightThreshold`, `lighting.torchReserve` | `true`, `7`, `8` | Whether to illuminate dark tunnels, the light threshold, and the torch supply goal. Torches require coal/charcoal and sticks (crafted as needed). |
| `supplyChest` | `null` | Chest/barrel coordinate from which bots restock food, torches, saplings, building blocks, pickaxes, axes, and swords. |
| `baseChest` | `null` | Chest/barrel coordinate for deposits when inventory is full. |
| `reserve.food`, `reserve.buildingBlocks`, `reserve.saplings` | `8`, `16`, `4` | Amounts retained during deposits for survival, bridging, and replanting. |
| `home` | `null` | Destination `[x, y, z]` used by `!home` and emergency recall. |
| `homeRecallHealth`, `homeRecallFood` | `4`, `2` | Recall thresholds; low food triggers recall when the bot has no food items. |
| `homeRecallRetryMs`, `supplyRetryMs`, `chestRetryMs`, `survivalRetryMs` | `30000`, `30000`, `30000`, `5000` | Retry delays/backoff for unreachable home, unavailable supply/deposit chests, and emergency food search. |
| `followTimeoutMs` | `120000` | How long one-shot `!come` waits for the owner entity to become visible. Continuous `!follow` has no timeout. |
| `treeRegeneration.plantPerTree` | `1` | Maximum saplings planted at each harvested tree site. |
| `pathfinding.breakableBlocks` | Natural leaves, foliage, flowers, snow, and similar plants | Allowlist of blocks pathfinder may dig through. Other block types remain protected from route digging. |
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
- `!come` to follow the owner until within range; `!follow` toggles continuous following
- `!home` to request a return to the configured home

## Operational notes and limitations

Coordination and claims are shared among accounts running in the same process; discoveries persist in scoped memory files, but active claims do not persist across process restarts. Old unscoped memory files are intentionally not loaded. Bots share resources through configured chests, not direct inventory transfer. Contracts cover supported gathered outputs; the collector does not smelt ores or craft arbitrary items. `!home` and automatic recall require a configured reachable destination. Minecraft does not retain reliable provenance for identical placed and naturally generated blocks, so a stone tunnel cannot distinguish a player-placed natural stone block from generated stone; its block allowlist reduces but cannot eliminate that limitation. Behavior depends on server permissions, installed Mineflayer protocol support, available world data, and the server allowing digging, crafting, container access, and respawning. Tests use Node's built-in test runner and mocks; no live Minecraft server integration test is included.

The console reports gathering state, rates, uptime, distance, and item-per-block efficiency; `!status` reports current wood/stone inventory and collection totals.
