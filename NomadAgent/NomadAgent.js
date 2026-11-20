/**
 * NomadAgent: BDI agent for Deliveroo.js with PDDL planning.
 *
 *   beliefs/     BeliefSet (world state as a set of facts) + BeliefBase
 *                (initialState, beliefRevision)
 *   desires/     option generation and filtering (maximize reward)
 *   intentions/  Intention (uses the plan library) + IntentionRevision
 *   planning/    goals, PDDL domain/problem, primitive actions, PlanLibrary
 *
 * BDI cycle, run on every sensing event:
 *   1. beliefs  <- await beliefRevision(sensing)
 *   2. options  <- generateOptions(beliefs)       (desires)
 *   3. revise(options): keep, replace or start the most effective intention
 *   4. the intention runs plans from the plan library (PDDL first, A* fallback)
 *
 * Run:   node NomadAgent/NomadAgent.js
 *        NOMAD_PLANNER=astar node NomadAgent/NomadAgent.js   (no PDDL planning)
 */
import 'dotenv/config';
import { DjsConnect } from '@unitn-asa/deliveroo-js-sdk/client';
import { pathToFileURL } from 'node:url';

import { BeliefBase } from './beliefs/BeliefBase.js';
import { generateOptions } from './desires/options.js';
import { IntentionRevision } from './intentions/IntentionRevision.js';
import { createActions } from './planning/actions.js';
import { createPddlActions, domainToPddlString } from './planning/domain.js';
import { PLAN_LIBRARY } from './planning/PlanLibrary.js';
import { localSolver } from './planning/solver/index.js';
import { tilesToMap, ARROWS } from './utils/map.js';
import { PLANNER, DEBUG } from './config.js';

export class NomadAgent {

    /**
     * @param {any} socket DjsClientSocket (or a fake one in tests)
     * @param {{ planner?: string, solver?: Function, planLibrary?: Function[],
     *           log?: (...a:any[]) => void }} [options]
     */
    constructor(socket, options = {}) {
        this.socket = socket;
        // BeliefBase
        this.beliefs = new BeliefBase();
        const log = options.log ?? (DEBUG ? console.log : () => {});
        this.actions = createActions(socket, this.beliefs, log);

        const pddlActions = createPddlActions(this.actions);

        /** @type {import('./planning/PlanLibrary.js').AgentContext} */
        this.ctx = {
            beliefs: this.beliefs,
            actions: this.actions,
            pddlActions,
            pddlDomain: domainToPddlString(pddlActions),
            solver: /** @type {any} */ (options.solver ?? localSolver),
            planner: options.planner ?? PLANNER,
            planLibrary: /** @type {any} */ (options.planLibrary ?? PLAN_LIBRARY),
            log,
        };

        // When an intention ends, deliberate right away (don't wait for sensing)
        this.intentions = new IntentionRevision(this.ctx, () => this.deliberate());
    }

    /** Initialize beliefs with the initial state of the world. */
    init(config) {
        this.beliefs.initialState(config);
        const b = this.beliefs;
        const arrows = b.walkableTiles.filter(({ x, y }) => ARROWS[b.grid[x][y]]).length;
        this.ctx.log(`[beliefs] initial state: ${b.beliefSet.size} facts, ` +
            `${b.walkableTiles.length} walkable, ${b.deliveryTiles.length} delivery, ` +
            `${b.spawnerTiles.length} spawner, ${arrows} arrow tiles, ` +
            `capacity=${b.capacity}, decay/step=${b.decayPerStep().toFixed(3)}, planner=${this.ctx.planner}`);
        if (b.deliveryTiles.length === 0)
            this.ctx.log('[beliefs] WARNING: no delivery tile found -> no go_pick_up options!');
    }

    /** One run: revise beliefs, then deliberate. */
    async onSensing(sensing) {
        await this.beliefs.beliefRevision(sensing);
        this.deliberate();
    }

    /** Generate options and revise intentions (choose the most effective). */
    deliberate() {
        if (!this.beliefs.map) return; // no initial state yet
        const options = generateOptions(this.beliefs);
        this.#logOptions(options);
        return this.intentions.revise(options);
    }

    #lastOptionsLog = '';
    /** Log the top options, only when they change (keeps the output short). */
    #logOptions(options) {
        const b = this.beliefs;
        const line = `[options] me=(${b.me.x},${b.me.y}) parcels: ${b.freeParcels().length} free, ` +
            `${b.carriedParcels().length} carried | ` +
            (options.slice(0, 3).map(o => {
                const d = o.desire;
                const what = d.type === 'go_pick_up' ? `${d.type} ${d.parcelId}@(${d.x},${d.y})` : `${d.type}@(${d.x},${d.y})`;
                return `${what} u=${o.utility.toFixed(2)} steps=${o.steps}`;
            }).join(', ') || 'none');
        const key = line.replace(/me=\([^)]*\) /, '').replace(/u=[\d.]+ steps=\d+/g, '').replace(/explore@\([^)]*\)/, 'explore');
        if (key !== this.#lastOptionsLog) {
            this.#lastOptionsLog = key;
            this.ctx.log(line);
        }
    }

    stop() {
        this.intentions.stop();
    }
}


// Only connect when run directly (`node NomadAgent.js`), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const socket = DjsConnect();
    const agent = new NomadAgent(socket);
    const log = agent.ctx.log;

    // Initial state: prefer the 'map' event (every tile has explicit x, y),
    // fall back to config.GAME.map if no map event arrives within 3s.
    (async () => {
        const config = await socket.config;
        const cm = config?.GAME?.map;
        log(`[diag] config.GAME.map: ${cm ? `${cm.width}x${cm.height}, rows are ${Array.isArray(cm.tiles?.[0]) ? 'arrays' : typeof cm.tiles?.[0]}, ` +
            `row0=${JSON.stringify(cm.tiles?.[0])?.slice(0, 80)}` : 'missing'}`);
        log(`[diag] config.GAME.player=${JSON.stringify(config?.GAME?.player)} parcels=${JSON.stringify(config?.GAME?.parcels)}`);

        const mapEvent = await Promise.race([socket.map, new Promise(r => setTimeout(() => r(null), 3000))]);
        if (mapEvent) {
            const types = {};
            for (const t of mapEvent.tiles) types[t.type] = (types[t.type] ?? 0) + 1;
            log(`[diag] map event: ${mapEvent.width}x${mapEvent.height}, ${mapEvent.tiles.length} tiles, types ${JSON.stringify(types)}`);
        } else if (cm) {
            log('[diag] no map event after 3s, using config.GAME.map');
            agent.init(config);
        } else {
            log('[diag] ERROR: no map received, the agent cannot plan');
        }
    })().catch(err => console.error('[diag] initialization failed:', err));

    let sensings = 0;
    socket.onSensing((sensing) => {
        if (sensings++ < 3)
            log(`[diag] sensing #${sensings}: self=${JSON.stringify(sensing.self && { id: sensing.self.id, x: sensing.self.x, y: sensing.self.y })} ` +
                `parcels=${sensing.parcels?.length} first=${JSON.stringify(sensing.parcels?.[0])} agents=${sensing.agents?.length}`);
        agent.onSensing(sensing).catch(err => console.error('BDI run failed:', err));
    });

    socket.onDisconnect(() => agent.stop());
}
