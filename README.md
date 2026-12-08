# Mineflayer wood and stone gatherer

The bots continuously balance logs and cobblestone to a configurable ratio. They group nearby log types into trees, rank them by calculated path cost, chop from low to high, and replant available saplings. Stone is mined in a forward 1x2 tunnel or bounded staircase. When local targets run out, each bot explores randomized waypoints within `explorationRadius` blocks of its spawn and resumes resource gathering as it scans new terrain. Pathfinder sprinting is enabled and diggable route obstructions have a low path cost, while fluids, falling blocks, unbreakable blocks, unsafe floors, and stuck targets remain protected. Tool crafting, food, optional chest deposits, owner-only chat controls, health recovery, and exponential reconnect are included.

## Setup

1. Install Node.js 18 or later.
2. Install project dependencies:
   ```sh
   npm install
   ```
3. Edit `config.json`:
   - Set `host`, `port`, `usernames`, and (if needed) `version`.
   - `version: false` lets Mineflayer negotiate a supported server version.
   - Set `auth` to `offline` for an offline-mode server or `microsoft` for Microsoft authentication.
   - Set `owner` to the exact Minecraft username allowed to control the bot.
   - Set `baseChest` to a chest/barrel coordinate (`[x, y, z]`) to enable deposits; keep `null` to disable deposits.
   - Adjust the target `ratio` and safety thresholds as desired.
4. Start:
   ```sh
   npm start
   ```

When idle and a player is directly visible under the crosshair within 3.5 blocks, a bot right-clicks that player at most once every five seconds. The owner may send `!start`, `!stop`, `!status`, or `!ratio 2:3` in chat. The exploration radius is measured horizontally from each bot's initial spawn; staircase descent is separately depth-limited. A crafting table is placed when needed and remains in the world. Server protections may prevent digging, crafting, container access, player interaction, or respawning. Pathfinding preserves unbreakable blocks, containers, liquids, and falling-block safety rather than literally breaking every block type.
