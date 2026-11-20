/**
 * ACTIONS: the primitive actions the agent can perform in the world.
 *
 * Each action calls the server through the socket and throws an Error if
 * it fails, so that the plan executing it fails and the intention can be
 * revised. Successful actions update my position in the beliefs right away
 * (no need to wait for the next sensing).
 *
 * Actions are serialized: a stopped intention may still have a move in
 * flight, so the next intention's first action waits for it to finish.
 */

/**
 * @param {{ emitMove: Function, emitPickup: Function, emitPutdown: Function }} socket
 * @param {import('../beliefs/BeliefBase.js').BeliefBase} beliefs
 * @param {(...a:any[]) => void} [log]
 */
export function createActions(socket, beliefs, log = () => {}) {

    /** @type {Promise<unknown>} */
    let lastAction = Promise.resolve();

    /**
     * Run fn after the previous action has completed.
     * @template T @param {() => Promise<T>} fn @returns {Promise<T>}
     */
    function serialized(fn) {
        const run = lastAction.then(fn, fn);
        lastAction = run.catch(() => {});
        return run;
    }

    /**
     * Move one tile.
     * @param {'up'|'down'|'left'|'right'} direction
     */
    async function move(direction) {
        let result;
        try {
            result = await socket.emitMove(direction);
        } catch (err) {
            // SDK rejects when the server doesn't ack within 1s
            throw new Error(`move ${direction} timed out (${String(err)})`);
        }
        if (!result) throw new Error(`move ${direction} blocked`);
        beliefs.me.x = result.x;
        beliefs.me.y = result.y;
        return result;
    }

    /** Pick up every parcel on my tile. */
    async function pickup() {
        try {
            const picked = await socket.emitPickup();
            log(`[action] pickup at (${beliefs.me.x},${beliefs.me.y}) -> ${JSON.stringify(picked)}`);
            for (const { id } of picked ?? []) {
                const p = beliefs.parcels.get(id);
                if (p) p.carriedBy = beliefs.me.id;
            }
            return picked ?? [];
        } catch (err) {
            throw new Error(`pickup failed (${String(err)})`);
        }
    }

    /** Put down every parcel I carry. */
    async function putdown() {
        try {
            const dropped = await socket.emitPutdown();
            log(`[action] putdown at (${beliefs.me.x},${beliefs.me.y}) -> ${JSON.stringify(dropped)}`);
            for (const { id } of dropped ?? []) beliefs.parcels.delete(id);
            return dropped ?? [];
        } catch (err) {
            throw new Error(`putdown failed (${String(err)})`);
        }
    }

    return {
        move: (/** @type {'up'|'down'|'left'|'right'} */ dir) => serialized(() => move(dir)),
        pickup: () => serialized(pickup),
        putdown: () => serialized(putdown),
    };
}

/** @typedef {ReturnType<typeof createActions>} Actions */
