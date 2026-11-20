/**
 * Grid helpers shared by beliefs, deliberation and planning.
 *
 * Map format: fixed-width rows (2 chars per tile), stored top-to-bottom
 * (built from the server 'map' event with tilesToMap). Game coordinates have y growing upwards, so
 * row = height - 1 - y.
 */

/** @typedef {{width:number, height:number, tiles:string[]}} GameMap */
/** @typedef {{x:number, y:number}} Pos */

export const DIRECTIONS = /** @type {const} */ ({
    up:    { dx: 0,  dy: 1 },
    down:  { dx: 0,  dy: -1 },
    left:  { dx: -1, dy: 0 },
    right: { dx: 1,  dy: 0 },
});

/**
 * Parse the map into a lookup indexed [x][y] -> tile type string.
 * Rows may be fixed-width strings ('3 3 1 2') or arrays (['3','3','1','2']),
 * both stored top-to-bottom.
 * @param {GameMap} map
 * @returns {string[][]}
 */
export function parseTiles(map) {
    const { width, height, tiles } = map;
    return Array.from({ length: width }, (_, x) =>
        Array.from({ length: height }, (_, y) => {
            const row = tiles[height - 1 - y] ?? '';
            return Array.isArray(row)
                ? String(row[x] ?? '').trim()
                : row.slice(x * 2, x * 2 + 2).trim();
        })
    );
}

/**
 * One-way tiles: an arrow tile can be entered and left only by moving in
 * the arrow's direction.
 */
export const ARROWS = /** @type {const} */ ({ '↑': 'up', '↓': 'down', '←': 'left', '→': 'right' });

/**
 * Can the agent move from (x, y) in direction dir? Checks bounds, walls
 * and one-way arrow tiles (both the tile left and the tile entered).
 * @param {string[][]} grid output of parseTiles
 * @param {number} x
 * @param {number} y
 * @param {'up'|'down'|'left'|'right'} dir
 */
export function canMove(grid, x, y, dir) {
    const { dx, dy } = DIRECTIONS[dir];
    const from = grid[x]?.[y], to = grid[x + dx]?.[y + dy];
    if (!isWalkableType(from) || !isWalkableType(to)) return false;
    if (ARROWS[from] && ARROWS[from] !== dir) return false;
    if (ARROWS[to] && ARROWS[to] !== dir) return false;
    return true;
}

/** @param {string|undefined} type */
export const isWalkableType = (type) => !!type && type !== '0';
/** @param {string|undefined} type */
export const isDeliveryType = (type) => type === '2' || type === '9';
/** @param {string|undefined} type */
export const isSpawnerType = (type) => type === '1';

/** @param {Pos} a @param {Pos} b */
export function manhattan(a, b) {
    return Math.abs(Math.round(a.x) - Math.round(b.x)) +
           Math.abs(Math.round(a.y) - Math.round(b.y));
}

export const posKey = (x, y) => `${x},${y}`;

/**
 * Breadth-first search distances from one or more source tiles to every
 * reachable tile. Used to estimate the real (wall-aware) cost of options.
 *
 * @param {string[][]} grid  output of parseTiles
 * @param {Pos[]} sources
 * @param {Set<string>} [blocked] keys of tiles that cannot be entered
 * @param {boolean} [reverse] distances TO the sources instead of FROM them
 *                  (they differ because of one-way arrow tiles)
 * @returns {Map<string, number>} posKey -> number of steps
 */
export function bfsDistances(grid, sources, blocked = new Set(), reverse = false) {
    const width = grid.length;
    const height = grid[0]?.length ?? 0;
    const dist = new Map();
    const queue = [];

    for (const s of sources) {
        const x = Math.round(s.x), y = Math.round(s.y);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        dist.set(posKey(x, y), 0);
        queue.push([x, y]);
    }

    for (let i = 0; i < queue.length; i++) {
        const [x, y] = queue[i];
        const d = dist.get(posKey(x, y));
        for (const [dir, { dx, dy }] of Object.entries(DIRECTIONS)) {
            // forward: (x,y) -> neighbour ; reverse: neighbour -> (x,y)
            const nx = reverse ? x - dx : x + dx;
            const ny = reverse ? y - dy : y + dy;
            const k = posKey(nx, ny);
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            if (blocked.has(k) || dist.has(k)) continue;
            const ok = reverse
                ? canMove(grid, nx, ny, /** @type {any} */ (dir))
                : canMove(grid, x, y, /** @type {any} */ (dir));
            if (!ok) continue;
            dist.set(k, d + 1);
            queue.push([nx, ny]);
        }
    }
    return dist;
}

/**
 * Convert a clock event setting ('1s', '2s', 'frame', 'infinite', ...) to ms.
 * @param {string|undefined} event
 * @returns {number} ms, or Infinity when the event never fires
 */
export function clockEventToMs(event) {
    switch (event) {
        case 'frame': return 50;
        case '1s': return 1000;
        case '2s': return 2000;
        case '5s': return 5000;
        case '10s': return 10_000;
        case '1m': return 60_000;
        case '1h': return 3_600_000;
        default: return Infinity; // 'infinite' or unknown
    }
}

/**
 * Convert the 'map' socket event (IOTile[]) to the fixed-width rows format
 * of config.GAME.map, in case the config does not include the map.
 * @param {number} width
 * @param {number} height
 * @param {{x:number, y:number, type:string}[]} tiles
 * @returns {GameMap}
 */
export function tilesToMap(width, height, tiles) {
    const types = Array.from({ length: height }, () => Array(width).fill('0'));
    for (const t of tiles) types[height - 1 - t.y][t.x] = String(t.type);
    return { width, height, tiles: types.map(row => row.map(t => t.padEnd(2)).join('').trimEnd()) };
}
