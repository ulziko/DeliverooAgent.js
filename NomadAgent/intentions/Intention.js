/**
 * INTENTION: a desire the agent has committed to.
 *
 * To achieve it, the intention tries the plans of the plan library in
 * order: the first plan whose isApplicableTo() accepts the desire is
 * executed; if it fails, the next applicable plan is tried.
 */
import { desireKey } from '../planning/goals.js';

/**
 * @typedef {import('../planning/goals.js').Desire} Desire
 * @typedef {import('../planning/PlanLibrary.js').AgentContext} AgentContext
 */

export class Intention {

    /** @type {import('../planning/PlanLibrary.js').Plan | undefined} */
    #currentPlan;
    #stopped = false;
    #started = false;

    /**
     * @param {Desire} desire
     * @param {AgentContext} ctx
     * @param {{ log: (...a:any[]) => void } | null} [parent]
     */
    constructor(desire, ctx, parent = null) {
        this.desire = desire;
        this.key = desireKey(desire);
        this.ctx = ctx;
        this.parent = parent;
    }

    get stopped() { return this.#stopped; }

    stop() {
        this.#stopped = true;
        this.#currentPlan?.stop();
    }

    log(...args) {
        if (this.parent) this.parent.log('  ', ...args);
        else this.ctx.log(...args);
    }

    /**
     * @returns {Promise<boolean>} resolves when achieved, rejects otherwise
     */
    async achieve() {
        if (this.#started) throw new Error('Intention already started: ' + this.key);
        this.#started = true;

        for (const PlanClass of this.ctx.planLibrary) {
            if (this.#stopped) throw new Error('stopped: ' + this.key);
            if (!PlanClass.isApplicableTo(this.desire, this.ctx)) continue;

            this.#currentPlan = new PlanClass(this, this.ctx);
            this.log(`[${this.key}] trying plan ${PlanClass.name}`);
            try {
                const result = await this.#currentPlan.execute(this.desire);
                this.log(`[${this.key}] achieved with ${PlanClass.name}`);
                return result;
            } catch (err) {
                if (this.#stopped) throw new Error('stopped: ' + this.key);
                this.log(`[${this.key}] plan ${PlanClass.name} failed: ${err?.message ?? err}`);
            }
        }

        if (this.#stopped) throw new Error('stopped: ' + this.key);
        throw new Error('no plan achieved ' + this.key);
    }
}
