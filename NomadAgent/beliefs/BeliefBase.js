/**
 * BeliefBase: everything the agent believes about the world.
 *
 * It keeps two synchronized views of the same state:
 *  1. `beliefSet` - a BeliefSet (set of PDDL facts) used by the planner.
 *  2. structured data (`me`, `parcels`, `agents`, `grid`, ...) used by
 *     deliberation (utility of options) and by the A* plans.
 *
 * Life cycle:
 *  - initialState(config)        -> static facts, generated once from the map
 *  - await beliefRevision(sensing) -> dynamic facts, updated on every sensing
 *
 * What the server sends (see DjsClientSocket in the SDK):
 *  - 'config'  -> IOConfig { GAME: { map, parcels, player, ... } }
 *  - 'sensing' -> IOSensing { self, agents[], parcels[], crates[], positions }
 *       self:    IOAgent  { id, name, teamId, x, y, score }
 *       agents:  IOAgent[] other agents in view
 *       parcels: IOParcel[] { id, x, y, carriedBy?, reward }
 */
import { BeliefSet } from './BeliefSet.js';
import {
    parseTiles, isWalkableType, isDeliveryType, isSpawnerType,
    clockEventToMs, manhattan, posKey, DIRECTIONS, canMove,
} from '../utils/map.js';
import { PARCEL_MEMORY_MS } from '../config.js';

/** PDDL object name of this agent. */
export const ME = 'a_me';

/** PDDL object name of the tile at (x, y). */
export const tileObj = (x, y) => `t_${Math.round(x)}_${Math.round(y)}`;

/** PDDL object name of a parcel (server ids are sanitized). */
export const parcelObj = (id) => 'p_' + String(id).replace(/[^A-Za-z0-9]/g, '_');

/**
 * @typedef {{id:string, x:number, y:number, carriedBy?:string, reward:number,
 *            lastSeen:number}} ParcelBelief
 * @typedef {{id:string, name:string, x:number, y:number, score:number,
 *            lastSeen:number}} AgentBelief
 */

export class BeliefBase {

    /** Set of facts describing the world (the "state"). */
    beliefSet = new BeliefSet();

    /** @type {{id:string, name:string, x:number, y:number, score:number}} */
    me = { id: '', name: '', x: NaN, y: NaN, score: 0 };

    /** @type {Map<string, ParcelBelief>} */
    parcels = new Map();

    /** @type {Map<string, AgentBelief>} */
    agents = new Map();

    /** @type {{x:number,y:number}[]} */
    crates = [];

    /** @type {import('../utils/map.js').GameMap | undefined} */
    map;
    /** @type {string[][]} tile type indexed [x][y] */
    grid = [];
    /** @type {{x:number,y:number}[]} */
    deliveryTiles = [];
    /** @type {{x:number,y:number}[]} */
    spawnerTiles = [];
    /** @type {{x:number,y:number}[]} */
    walkableTiles = [];

    // Game parameters (with defaults if the server does not send them)
    capacity = Infinity;
    observationDistance = 5;
    movementDurationMs = 50;
    decayIntervalMs = Infinity;

    /** Number of belief revisions performed. */
    revisions = 0;

    /**
     * INITIAL STATE
     *
     * Generates every static fact of the world from the map:
     *   (tile t)         walkable tile
     *   (delivery t)     delivery tile
     *   (spawner t)      parcel spawner tile
     *   (right t1 t2) (left t1 t2) (up t1 t2) (down t1 t2)
     *                    t2 is reachable from t1 with that move
     *                    (none against a one-way arrow tile)
     *   (me a_me)
     * Static facts never change during the game.
     *
     * @param {import('@unitn-asa/deliveroo-js-sdk').IOConfig | any} config
     */
    initialState(config) {
        const game = config?.GAME ?? {};
        this.map = game.map;
        if (!this.map) throw new Error('initialState: config.GAME.map is missing');

        this.capacity = game.player?.capacity ?? Infinity;
        this.observationDistance = game.player?.observation_distance ?? 5;
        this.movementDurationMs = game.player?.movement_duration ?? 50;
        this.decayIntervalMs = clockEventToMs(game.parcels?.decaying_event);

        this.grid = parseTiles(this.map);
        this.beliefSet = new BeliefSet();
        this.deliveryTiles = [];
        this.spawnerTiles = [];
        this.walkableTiles = [];

        const { width, height } = this.map;
        for (let x = 0; x < width; x++) {
            for (let y = 0; y < height; y++) {
                const type = this.grid[x][y];
                if (!isWalkableType(type)) continue;

                const t = tileObj(x, y);
                this.walkableTiles.push({ x, y });
                this.beliefSet.declare(`tile ${t}`);
                this.beliefSet.declare(`free ${t}`);

                if (isDeliveryType(type)) {
                    this.deliveryTiles.push({ x, y });
                    this.beliefSet.declare(`delivery ${t}`);
                }
                if (isSpawnerType(type)) {
                    this.spawnerTiles.push({ x, y });
                    this.beliefSet.declare(`spawner ${t}`);
                }

                // Every possible move out of this tile (walls and one-way
                // arrow tiles respected)
                for (const [dir, { dx, dy }] of Object.entries(DIRECTIONS)) {
                    if (!canMove(this.grid, x, y, /** @type {any} */ (dir))) continue;
                    this.beliefSet.declare(`${dir} ${t} ${tileObj(x + dx, y + dy)}`);
                }
            }
        }
        this.beliefSet.declare(`me ${ME}`);
        return this;
    }

    /**
     * BELIEF REVISION
     *
     * Integrates a new sensing event into the beliefs:
     *  1. update my position and score
     *  2. update perceived agents; tiles they occupy are no longer (free)
     *  3. update parcels: add/update perceived ones, forget the ones that
     *     should be visible but are not, age out old memories
     *  4. rebuild the dynamic facts: (at a_me t), (parcel_at p t),
     *     (carrying a_me p), (free t)
     *
     * @param {import('@unitn-asa/deliveroo-js-sdk').IOSensing | any} sensing
     * @param {number} [now] timestamp (for tests)
     * @returns {Promise<{newParcels:number, lostParcels:number}>}
     *          what changed, so the caller can decide whether to re-deliberate
     */
    async beliefRevision(sensing, now = Date.now()) {
        let newParcels = 0, lostParcels = 0;

        // 1. Me
        const self = sensing?.self;
        if (self) {
            this.me.id = self.id ?? this.me.id;
            this.me.name = self.name ?? this.me.name;
            if (self.x !== undefined) this.me.x = self.x;
            if (self.y !== undefined) this.me.y = self.y;
            if (self.score !== undefined) this.me.score = self.score;
        }

        // 2. Other agents (only what we currently see; they move a lot)
        this.agents.clear();
        for (const a of sensing?.agents ?? []) {
            if (a.id === this.me.id || a.x === undefined || a.y === undefined) continue;
            this.agents.set(a.id, { ...a, lastSeen: now });
        }
        this.crates = (sensing?.crates ?? []).filter(c => c.x !== undefined);

        // 3. Parcels
        const perceived = new Set();
        for (const p of sensing?.parcels ?? []) {
            perceived.add(p.id);
            if (!this.parcels.has(p.id)) newParcels++;
            this.parcels.set(p.id, { ...p, lastSeen: now });
        }
        for (const [id, p] of this.parcels) {
            if (perceived.has(id)) continue;
            const shouldSeeIt = Number.isFinite(this.me.x) &&
                manhattan(this.me, p) < this.observationDistance;
            const tooOld = now - p.lastSeen > PARCEL_MEMORY_MS;
            const expired = this.estimatedReward(p, now) <= 0;
            const carriedByOther = p.carriedBy && p.carriedBy !== this.me.id;
            if (shouldSeeIt || tooOld || expired || carriedByOther) {
                this.parcels.delete(id);
                lostParcels++;
            }
        }

        // 4. Dynamic facts
        this.reviseDynamicFacts();
        this.revisions++;
        return { newParcels, lostParcels };
    }

    /**
     * Rebuild the dynamic facts from the structured beliefs. Called by
     * beliefRevision, and by the planner right before building a problem
     * (my position may have changed since the last sensing).
     */
    reviseDynamicFacts() {
        const bs = this.beliefSet;

        bs.clearPredicate('at');
        if (Number.isFinite(this.me.x) && Number.isFinite(this.me.y))
            bs.declare(`at ${ME} ${tileObj(this.me.x, this.me.y)}`);

        bs.clearPredicate('parcel_at');
        bs.clearPredicate('carrying');
        for (const p of this.parcels.values()) {
            if (p.carriedBy === this.me.id)
                bs.declare(`carrying ${ME} ${parcelObj(p.id)}`);
            else if (!p.carriedBy && this.isWalkable(p.x, p.y))
                bs.declare(`parcel_at ${parcelObj(p.id)} ${tileObj(p.x, p.y)}`);
        }

        // free = walkable and not occupied by another agent or crate
        const blocked = this.blockedTiles();
        bs.clearPredicate('free');
        for (const { x, y } of this.walkableTiles)
            if (!blocked.has(posKey(x, y)))
                bs.declare(`free ${tileObj(x, y)}`);
    }

    // ------------------------------------------------------------ queries

    /** True when I'm exactly on a tile (not in the middle of a move). */
    isOnTile() {
        return Number.isFinite(this.me.x) && Number.isFinite(this.me.y) &&
               this.me.x % 1 === 0 && this.me.y % 1 === 0;
    }

    isWalkable(x, y) {
        x = Math.round(x); y = Math.round(y);
        return isWalkableType(this.grid[x]?.[y]);
    }

    /** Tiles occupied by other agents (both tiles while they move) and crates. */
    blockedTiles() {
        const blocked = new Set();
        for (const a of [...this.agents.values(), ...this.crates]) {
            blocked.add(posKey(Math.floor(a.x), Math.floor(a.y)));
            blocked.add(posKey(Math.ceil(a.x), Math.ceil(a.y)));
        }
        return blocked;
    }

    /** @returns {ParcelBelief[]} */
    carriedParcels() {
        return [...this.parcels.values()].filter(p => p.carriedBy === this.me.id);
    }

    /** @returns {ParcelBelief[]} parcels on the ground */
    freeParcels() {
        return [...this.parcels.values()].filter(p => !p.carriedBy);
    }

    /** Reward points lost per step taken (0 if parcels don't decay). */
    decayPerStep() {
        if (!Number.isFinite(this.decayIntervalMs)) return 0;
        return this.movementDurationMs / this.decayIntervalMs;
    }

    /**
     * Current reward estimate of a parcel, accounting for decay since it
     * was last seen.
     * @param {ParcelBelief} p
     */
    estimatedReward(p, now = Date.now()) {
        if (!Number.isFinite(this.decayIntervalMs)) return p.reward;
        const elapsed = Math.max(0, now - (p.lastSeen ?? now));
        return p.reward - Math.floor(elapsed / this.decayIntervalMs);
    }

    /** Plain-object snapshot of the state (for logging / debugging). */
    snapshot() {
        return {
            me: { ...this.me },
            parcels: [...this.parcels.values()],
            agents: [...this.agents.values()],
            facts: this.beliefSet.size,
            revisions: this.revisions,
        };
    }
}
