/**
 * INTENTION REVISION
 *
 * Called on every run with the freshly generated options. Keeps a single
 * current intention and decides whether to:
 *   - keep it      : still valid and nothing clearly better
 *   - replace it   : it's no longer an option (e.g. the parcel was taken),
 *                    or a new option is SWITCH_THRESHOLD times better
 *   - start one    : when idle, commit to the most effective option
 *
 * Intentions that just failed are ignored for FAILURE_COOLDOWN_MS so the
 * agent doesn't keep retrying something impossible.
 */
import { Intention } from './Intention.js';
import { desireKey } from '../planning/goals.js';
import { SWITCH_THRESHOLD } from '../config.js';

export const FAILURE_COOLDOWN_MS = 2000;

/** @typedef {import('../desires/options.js').Option} Option */

export class IntentionRevision {

    /** @type {{ intention: Intention, option: Option, promise: Promise<void> } | null} */
    current = null;

    /** @type {Map<string, number>} desire key -> time of failure */
    #failedAt = new Map();

    /** Set by stop(): no new intention is started afterwards. */
    #halted = false;

    /**
     * @param {import('../planning/PlanLibrary.js').AgentContext} ctx
     * @param {() => void} [onIdle] called when an intention ends
     */
    constructor(ctx, onIdle = () => {}) {
        this.ctx = ctx;
        this.onIdle = onIdle;
    }

    /**
     * @param {Option[]} options sorted best first
     * @param {number} [now]
     * @returns {'kept'|'started'|'replaced'|'idle'} what was decided
     */
    revise(options, now = Date.now()) {
        if (this.#halted) return 'idle';

        for (const [key, t] of this.#failedAt)
            if (now - t > FAILURE_COOLDOWN_MS) this.#failedAt.delete(key);

        const viable = options.filter(o => !this.#failedAt.has(desireKey(o.desire)));
        const best = viable[0];

        if (!this.current) {
            if (!best) return 'idle';
            this.#start(best);
            return 'started';
        }

        const currentKey = this.current.intention.key;
        const stillValid = viable.find(o => desireKey(o.desire) === currentKey);

        if (!stillValid) {
            this.ctx.log(`[revise] ${currentKey} is no longer valid`);
            this.#stopCurrent();
            if (best) { this.#start(best); return 'replaced'; }
            return 'idle';
        }

        this.current.option = stillValid;
        if (best && desireKey(best.desire) !== currentKey &&
            best.utility > stillValid.utility * SWITCH_THRESHOLD) {
            this.ctx.log(`[revise] switching ${currentKey} -> ${desireKey(best.desire)}`);
            this.#stopCurrent();
            this.#start(best);
            return 'replaced';
        }
        return 'kept';
    }

    /** Stop everything for good (e.g. on disconnect). */
    stop() {
        this.#halted = true;
        this.#stopCurrent();
    }

    /** @param {Option} option */
    #start(option) {
        const intention = new Intention(option.desire, this.ctx);
        this.ctx.log(`[intention] ${intention.key} (utility ${option.utility.toFixed(3)})`);

        const promise = intention.achieve()
            .then(() => {})
            .catch(err => {
                if (!intention.stopped) {
                    this.ctx.log(`[intention] ${intention.key} failed: ${err?.message ?? err}`);
                    this.#failedAt.set(intention.key, Date.now());
                }
            })
            .finally(() => {
                if (this.current?.intention === intention) {
                    this.current = null;
                    // Deferred: yield to the event loop (sensing, timers)
                    // before deliberating again
                    setImmediate(() => { if (!this.current && !this.#halted) this.onIdle(); });
                }
            });

        this.current = { intention, option, promise };
    }

    #stopCurrent() {
        if (!this.current) return;
        this.current.intention.stop();
        this.current = null;
    }
}
