/**
 * DESIRES: option generation and filtering (deliberation).
 *
 * Goal of the agent: maximize the total reward.
 *
 * For every option we estimate the reward that will actually be delivered
 * (parcels decay while we walk) and divide it by the number of steps
 * needed. The option with the best reward-per-step is the most effective.
 *
 *   go_pick_up p : walk to p, then to the nearest delivery tile
 *                  value = Σ reward(carried + p) after all the steps
 *   go_deliver   : walk to the nearest delivery tile with what I carry
 *                  value = Σ reward(carried) after the steps
 *   explore      : nothing better to do; walk towards a far spawner tile
 */
import { bfsDistances, posKey, manhattan } from '../utils/map.js';
import { EXPLORE_UTILITY } from '../config.js';

/**
 * @typedef {import('../planning/goals.js').Desire} Desire
 * @typedef {{ desire: Desire, utility: number, steps: number, expectedReward: number }} Option
 */

/**
 * Generate every option the agent could pursue, with its utility.
 *
 * @param {import('../beliefs/BeliefBase.js').BeliefBase} beliefs
 * @param {() => number} [random] injectable for tests
 * @returns {Option[]} sorted by utility, best first
 */
export function generateOptions(beliefs, random = Math.random) {
    if (!beliefs.grid.length || !Number.isFinite(beliefs.me.x)) return [];

    const now = Date.now();
    const blocked = beliefs.blockedTiles();
    const fromMe = bfsDistances(beliefs.grid, [beliefs.me], blocked);
    const toDelivery = bfsDistances(beliefs.grid, beliefs.deliveryTiles, new Set(), true);
    const decay = beliefs.decayPerStep();

    const carried = beliefs.carriedParcels();
    const carriedRewards = carried.map(p => beliefs.estimatedReward(p, now));

    /** Reward still left after `steps` moves, summed over parcels. */
    const valueAfter = (rewards, steps) =>
        rewards.reduce((sum, r) => sum + Math.max(0, r - decay * steps), 0);

    /** @type {Option[]} */
    const options = [];

    // --- go_pick_up: one option per reachable parcel on the ground
    if (carried.length < beliefs.capacity) {
        for (const p of beliefs.freeParcels()) {
            const dToParcel = fromMe.get(posKey(Math.round(p.x), Math.round(p.y)));
            const dToDelivery = toDelivery.get(posKey(Math.round(p.x), Math.round(p.y)));
            if (dToParcel === undefined || dToDelivery === undefined) continue;

            const steps = dToParcel + dToDelivery;
            let expectedReward = valueAfter([...carriedRewards, beliefs.estimatedReward(p, now)], steps);

            // Another agent closer to the parcel will probably take it first
            const competitor = [...beliefs.agents.values()]
                .some(a => manhattan(a, p) < dToParcel);
            if (competitor) expectedReward *= 0.5;

            options.push({
                desire: { type: 'go_pick_up', parcelId: p.id, x: Math.round(p.x), y: Math.round(p.y) },
                expectedReward, steps,
                utility: expectedReward / (steps + 1),
            });
        }
    }

    // --- go_deliver: when carrying something
    if (carried.length > 0) {
        const target = nearest(beliefs.deliveryTiles, fromMe);
        if (target) {
            const steps = fromMe.get(posKey(target.x, target.y));
            const expectedReward = valueAfter(carriedRewards, steps);
            options.push({
                desire: { type: 'go_deliver', x: target.x, y: target.y },
                expectedReward, steps,
                utility: expectedReward / (steps + 1),
            });
        }
    }

    // --- explore: always available, lowest priority
    const target = exploreTarget(beliefs, fromMe, random);
    if (target) {
        options.push({
            desire: { type: 'explore', x: target.x, y: target.y },
            expectedReward: 0,
            steps: fromMe.get(posKey(target.x, target.y)) ?? Infinity,
            utility: EXPLORE_UTILITY,
        });
    }

    return options
        .filter(o => o.utility > 0)
        .sort((a, b) => b.utility - a.utility);
}

/**
 * Filtering: choose the most effective option.
 * @param {Option[]} options
 * @returns {Option | undefined}
 */
export function bestOption(options) {
    return options[0];
}

/**
 * Closest tile (by real walking distance) from a list.
 * @param {{x:number,y:number}[]} tiles
 * @param {Map<string, number>} dist
 */
function nearest(tiles, dist) {
    let best, bestD = Infinity;
    for (const t of tiles) {
        const d = dist.get(posKey(t.x, t.y));
        if (d !== undefined && d < bestD) { best = t; bestD = d; }
    }
    return best;
}

/**
 * Pick a reachable spawner tile outside my view (that's where new parcels
 * appear). Falls back to any reachable tile outside my view.
 */
function exploreTarget(beliefs, fromMe, random) {
    const reachable = (t) => (fromMe.get(posKey(t.x, t.y)) ?? 0) > 0;
    const outOfView = (t) => manhattan(t, beliefs.me) >= beliefs.observationDistance;

    for (const pool of [beliefs.spawnerTiles, beliefs.walkableTiles]) {
        let candidates = pool.filter(t => reachable(t) && outOfView(t));
        if (candidates.length === 0) candidates = pool.filter(reachable);
        if (candidates.length > 0)
            return candidates[Math.floor(random() * candidates.length)];
    }
    return undefined;
}
