/**
 * PLAN LIBRARY
 *
 * A plan is a recipe to achieve a desire. Every plan class has:
 *   static isApplicableTo(desire, ctx) -> boolean
 *   async execute(desire)             -> resolves on success, throws on failure
 *
 * Plans are tried in the order of PLAN_LIBRARY:
 *   1. PddlPlan  - builds a PDDL problem from the BeliefSet, asks the local
 *                  planner (planning/solver/) for a plan and executes it
 *                  step by step.
 *   2. A* plans  - local fallback (and the only plans if PLANNER='astar'):
 *                  GoPickUp, GoDeliver, Explore -> sub-intention go_to,
 *                  AStarGoTo -> walks the A* shortest path.
 */
import { Intention } from '../intentions/Intention.js';
import { buildProblem } from './problem.js';
import { findPath } from '../Astar.js';

/**
 * Everything plans need, shared by all intentions of the agent.
 * @typedef {{
 *   beliefs: import('../beliefs/BeliefBase.js').BeliefBase,
 *   actions: import('./actions.js').Actions,
 *   pddlActions: import('@unitn-asa/pddl-client').PddlAction[],
 *   pddlDomain: string,
 *   solver: (domain: string, problem: string) => Promise<{action:string, args:string[]}[] | undefined>,
 *   planner: string,
 *   planLibrary: (typeof Plan)[],
 *   log: (...args: any[]) => void,
 * }} AgentContext
 * @typedef {import('./goals.js').Desire} Desire
 */

export class Plan {

    #stopped = false;
    /** @type {Intention[]} */
    #subIntentions = [];

    /**
     * @param {Intention} parent
     * @param {AgentContext} ctx
     */
    constructor(parent, ctx) {
        this.parent = parent;
        this.ctx = ctx;
    }

    /** @param {Desire} desire @param {AgentContext} ctx */
    static isApplicableTo(desire, ctx) { return false; }

    /** @param {Desire} desire @returns {Promise<boolean>} */
    async execute(desire) { throw new Error('not implemented'); }

    get stopped() { return this.#stopped; }

    stop() {
        this.#stopped = true;
        for (const i of this.#subIntentions) i.stop();
    }

    /** Throw if the plan was stopped (call between steps). */
    checkStopped() {
        if (this.#stopped) throw new Error('stopped');
    }

    log(...args) {
        this.parent.log('  ', ...args);
    }

    /**
     * Achieve a sub-goal using the plan library.
     * @param {Desire} desire
     */
    async subIntention(desire) {
        const sub = new Intention(desire, this.ctx, this);
        this.#subIntentions.push(sub);
        return sub.achieve();
    }
}

// ----------------------------------------------------------------- PDDL

export class PddlPlan extends Plan {

    static isApplicableTo(desire, ctx) {
        return ctx.planner === 'pddl' &&
            ['go_pick_up', 'go_deliver', 'explore'].includes(desire.type);
    }

    async execute(desire) {
        const { beliefs, solver, pddlDomain, pddlActions } = this.ctx;

        const problem = buildProblem(beliefs, desire);
        if (!problem) throw new Error('desire has no PDDL goal');

        const plan = await solver(pddlDomain, problem.toPddlString());
        this.checkStopped();
        if (!plan) throw new Error('solver found no plan');

        this.log(`PDDL plan: ${plan.map(s => s.action.toLowerCase()).join(', ') || '(already satisfied)'}`);

        for (const step of plan) {
            this.checkStopped();
            const action = pddlActions.find(a => a.name === step.action.toLowerCase());
            if (!action) throw new Error('no executor for PDDL action ' + step.action);
            await action.executor(...step.args);
        }
        return true;
    }
}

// ------------------------------------------------------------------- A*

export class GoPickUp extends Plan {
    static isApplicableTo(desire) { return desire.type === 'go_pick_up'; }

    async execute({ x, y }) {
        await this.subIntention({ type: 'go_to', x, y });
        this.checkStopped();
        await this.ctx.actions.pickup();
        return true;
    }
}

export class GoDeliver extends Plan {
    static isApplicableTo(desire) { return desire.type === 'go_deliver'; }

    async execute({ x, y }) {
        await this.subIntention({ type: 'go_to', x, y });
        this.checkStopped();
        await this.ctx.actions.putdown();
        return true;
    }
}

export class Explore extends Plan {
    static isApplicableTo(desire) { return desire.type === 'explore'; }

    async execute({ x, y }) {
        await this.subIntention({ type: 'go_to', x, y });
        return true;
    }
}

export class AStarGoTo extends Plan {
    static isApplicableTo(desire) { return desire.type === 'go_to'; }

    async execute({ x, y }) {
        const { beliefs, actions } = this.ctx;
        const path = findPath(beliefs.map, beliefs.me, { x, y });
        if (path === null) throw new Error(`no path to (${x},${y})`);

        for (const step of path) {
            this.checkStopped();
            await actions.move(step.move);
        }
        return true;
    }
}

/** Plans are tried in this order. */
export const PLAN_LIBRARY = [PddlPlan, GoPickUp, GoDeliver, Explore, AStarGoTo];
