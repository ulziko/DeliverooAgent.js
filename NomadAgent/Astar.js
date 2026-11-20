
/**
 * A* (A-Star) Pathfinding Algorithm
 *
 * Finds the shortest path between a starting position and a goal
 * on a 2D grid using the Manhattan distance heuristic.
 *
 * The algorithm evaluates each position using:
 *
 *      f(n) = g(n) + h(n)
 *
 * Where:
 *  - g(n): Actual cost from the start to the current position.
 *  - h(n): Estimated cost from the current position to the goal.
 *  - f(n): Estimated total cost of the path through the current position.
 *
 * Grid representation (Deliveroo.js tile types, see IOTile in the SDK):
 *  - '0': Wall (not walkable)
 *  - any other tile ('1' spawner, '2' delivery, '3' free, '5!', arrows, ...)
 *    is treated as walkable.
 *
 * Rows in map.tiles are fixed-width (2 chars per tile) and stored
 * top-to-bottom, so row 0 is the TOP of the map. Use findPath() below
 * to work with game (x, y) coordinates instead of (row, col).
 *
 * Movement:
 *  - Up, Down, Left, Right
 *  - Diagonal movement is not allowed.
 *  - Each movement has a cost of 1.
 *
 * @param {Object} map - Grid map representation.
 * @param {number} map.width - Number of columns in the grid.
 * @param {number} map.height - Number of rows in the grid.
 * @param {string[]} map.tiles - Array of strings representing grid rows.
 *
 * @param {Object} start - Starting position of the agent.
 * @param {number} start.row - Starting row index.
 * @param {number} start.col - Starting column index.
 *
 * @param {Object} goal - Destination position.
 * @param {number} goal.row - Goal row index.
 * @param {number} goal.col - Goal column index.
 *
 * @returns {Array<Object>|null} Shortest path as an array of positions,
 * including movement directions, excluding the starting position.
 * Returns null if no valid path exists.
 *
 * Each path element has the following structure:
 * {
 *     row: number,
 *     col: number,
 *     move: string
 * }
 *
 * @example
 * const path = aStar(
 *     map,
 *     { row: 8, col: 8 },
 *     { row: 10, col: 12 }
 * );
 *
 * if (path !== null) {
 *     console.log("Shortest path:", path);
 *     console.log("Next movement:", path[0]?.move);
 * }
 *
 * @complexity
 * V = number of walkable cells
 * E = number of edges between adjacent walkable cells
 *
 * Time complexity:
 * O(V^2) with the current array-based openSet implementation
 * because finding the lowest fScore requires a linear search.
 *
 * Space complexity:
 * O(V) for openSet, closedSet, gScore and cameFrom.
 *
 * @note
 * Manhattan distance is admissible for this grid because movement
 * is restricted to four directions and each movement costs 1.
 *
 * The algorithm therefore finds an optimal shortest path.
 */
export function aStar(map, start, goal) {

    const { width, height, tiles } = map;

    // Convert fixed-width string rows (2 chars per tile) into a 2D matrix
    // of tile-type strings. Slicing handles 2-char tiles such as '5!'.
    // Rows can also be arrays of tile types (['3', '1', ...]).
    const grid = tiles.map(row =>
        Array.from({ length: width }, (_, col) =>
            Array.isArray(row)
                ? String(row[col] ?? '').trim()
                : row.slice(col * 2, col * 2 + 2).trim()
        )
    );

    /**
     * Generates a unique string identifier for each grid position.
     *
     * This allows us to use JavaScript Map and Set collections
     * to efficiently store and retrieve position information.
     *
     * @param {number} row - Row index.
     * @param {number} col - Column index.
     * @returns {string} Unique position key.
     */
    const key = (row, col) => `${row},${col}`;

    /**
     * Defines the four possible movements.
     *
     * dr: Change in row.
     * dc: Change in column.
     * move: Movement direction returned to the agent.
     */
    const directions = [
        { dr: -1, dc: 0, move: "up" },
        { dr: 1, dc: 0, move: "down" },
        { dr: 0, dc: -1, move: "left" },
        { dr: 0, dc: 1, move: "right" }
    ];

    /**
     * Manhattan distance heuristic.
     *
     * Estimates the minimum number of horizontal and vertical
     * movements required to reach the goal.
     *
     * h(n) = |row - goal.row| + |col - goal.col|
     *
     * This heuristic never overestimates the actual path cost
     * when movement is restricted to four directions.
     *
     * @param {Object} position - Current grid position.
     * @returns {number} Estimated distance to the goal.
     */
    function heuristic(position) {
        return Math.abs(position.row - goal.row) +
               Math.abs(position.col - goal.col);
    }

    /**
     * Arrow tiles are one-way: both the tile we leave and the tile we
     * enter, if they are arrows, must point in the direction of the move.
     */
    const ARROWS = { '↑': 'up', '↓': 'down', '←': 'left', '→': 'right' };
    function followsArrows(fromTile, toTile, move) {
        if (ARROWS[fromTile] && ARROWS[fromTile] !== move) return false;
        if (ARROWS[toTile] && ARROWS[toTile] !== move) return false;
        return true;
    }

    /**
     * Checks whether a grid position is valid and traversable.
     *
     * A position is walkable only when:
     * 1. It is inside the grid boundaries.
     * 2. It is not a wall ('0').
     *
     * @param {number} row - Row index.
     * @param {number} col - Column index.
     * @returns {boolean} True if the position can be visited.
     */
    function isWalkable(row, col) {
        if (row < 0 || row >= height) return false;
        if (col < 0 || col >= width) return false;

        const tile = grid[row][col];
        return tile !== undefined && tile !== '' && tile !== '0';
    }

    /**
     * OPEN SET
     *
     * Stores discovered positions that have not yet been explored.
     *
     * A* selects the position with the lowest fScore from this set.
     */
    const openSet = [start];

    /**
     * G SCORE
     *
     * Stores the lowest known actual movement cost from start
     * to each discovered position.
     *
     * Initially, the starting position has a cost of zero.
     */
    const gScore = new Map();
    gScore.set(key(start.row, start.col), 0);

    /**
     * CAME FROM
     *
     * Stores the predecessor of each position.
     *
     * Used later to reconstruct the shortest path by tracing
     * backwards from the goal to the starting position.
     */
    const cameFrom = new Map();

    /**
     * CLOSED SET
     *
     * Stores positions that have already been explored.
     *
     * Prevents repeatedly expanding the same position.
     */
    const closedSet = new Set();

    /**
     * MAIN A* SEARCH LOOP
     *
     * Continues until:
     * 1. The goal is reached, or
     * 2. There are no more positions to explore.
     */
    while (openSet.length > 0) {

        /**
         * STEP 1: SELECT THE BEST CANDIDATE
         *
         * Find the position with the smallest:
         *
         *      f(n) = g(n) + h(n)
         *
         * g(n) comes from gScore.
         * h(n) is calculated using the Manhattan heuristic.
         */
        let bestIndex = 0;

        for (let i = 1; i < openSet.length; i++) {
            const a = openSet[i];
            const b = openSet[bestIndex];

            const fA =
                gScore.get(key(a.row, a.col)) +
                heuristic(a);

            const fB =
                gScore.get(key(b.row, b.col)) +
                heuristic(b);

            if (fA < fB) {
                bestIndex = i;
            }
        }

        // Remove the best candidate from OPEN SET.
        const current = openSet.splice(bestIndex, 1)[0];
        const currentKey = key(current.row, current.col);

        /**
         * STEP 2: CHECK GOAL
         *
         * If the selected position is the destination,
         * reconstruct and return the shortest path.
         */
        if (
            current.row === goal.row &&
            current.col === goal.col
        ) {
            return reconstructPath(cameFrom, current);
        }

        // Mark the current position as explored.
        closedSet.add(currentKey);

        /**
         * STEP 3: EXPLORE NEIGHBORS
         *
         * Generate neighboring positions using the four
         * possible movement directions.
         */
        for (const direction of directions) {

            const row = current.row + direction.dr;
            const col = current.col + direction.dc;
            const neighborKey = key(row, col);

            // Ignore walls, obstacles and out-of-bound positions.
            if (!isWalkable(row, col)) continue;

            // One-way arrow tiles: can only be left and entered by moving
            // in the arrow's direction.
            if (!followsArrows(grid[current.row][current.col], grid[row][col], direction.move)) continue;

            // Ignore positions that have already been explored.
            if (closedSet.has(neighborKey)) continue;

            /**
             * STEP 4: CALCULATE TENTATIVE G SCORE
             *
             * Each movement costs 1.
             *
             * tentativeG represents the cost of reaching this
             * neighbor through the current position.
             */
            const tentativeG =
                gScore.get(currentKey) + 1;

            const previousG = gScore.get(neighborKey);

            /**
             * If an existing path is already cheaper or equal,
             * there is no reason to update this position.
             */
            if (
                previousG !== undefined &&
                tentativeG >= previousG
            ) {
                continue;
            }

            /**
             * STEP 5: UPDATE BEST PATH
             *
             * We found a better route to this neighbor.
             *
             * Save:
             * - Its predecessor.
             * - The movement direction.
             * - Its new actual path cost.
             */
            cameFrom.set(neighborKey, {
                row: current.row,
                col: current.col,
                move: direction.move
            });

            gScore.set(neighborKey, tentativeG);

            /**
             * STEP 6: ADD TO OPEN SET
             *
             * If the neighbor is not already waiting to be
             * explored, add it to OPEN SET.
             *
             * If it already exists, its updated gScore will
             * be used when selecting the next candidate.
             */
            if (
                !openSet.some(
                    node => node.row === row &&
                            node.col === col
                )
            ) {
                openSet.push({ row, col });
            }
        }
    }

    /**
     * NO PATH FOUND
     *
     * The OPEN SET is empty, meaning all reachable positions
     * have been explored without reaching the goal.
     */
    return null;


    /**
     * Reconstructs the shortest path.
     *
     * Starting from the goal, follows CAME FROM backwards
     * until reaching the starting position.
     *
     * Each discovered predecessor contains:
     * - Previous row and column.
     * - Movement required to reach the current position.
     *
     * unshift() reverses the backward traversal so the final
     * array represents movements from start to goal.
     *
     * @param {Map} cameFrom - Predecessor information.
     * @param {Object} current - Goal position.
     * @returns {Array<Object>} Ordered shortest path.
     */
    function reconstructPath(cameFrom, current) {

        const path = [];

        while (cameFrom.has(key(current.row, current.col))) {

            const previous = cameFrom.get(
                key(current.row, current.col)
            );

            path.unshift({
                row: current.row,
                col: current.col,
                move: previous.move
            });

            current = {
                row: previous.row,
                col: previous.col
            };
        }

        return path;
    }
}


/**
 * Convenience wrapper around aStar() using game coordinates.
 *
 * In Deliveroo.js, y grows upwards (y = 0 is the bottom row) while
 * map.tiles is stored top-to-bottom, so row = height - 1 - y.
 * 'up' in aStar (row - 1) therefore matches the game's 'up' (y + 1).
 *
 * @param {{width:number, height:number, tiles:string[]}} map
 * @param {{x:number, y:number}} from
 * @param {{x:number, y:number}} to
 * @returns {Array<{x:number, y:number, move:'up'|'down'|'left'|'right'}>|null}
 */
export function findPath(map, from, to) {
    const toRowCol = ({ x, y }) => ({
        row: map.height - 1 - Math.round(y),
        col: Math.round(x)
    });

    const path = aStar(map, toRowCol(from), toRowCol(to));
    if (path === null) return null;

    return path.map(({ row, col, move }) => ({
        x: col,
        y: map.height - 1 - row,
        move
    }));
}

