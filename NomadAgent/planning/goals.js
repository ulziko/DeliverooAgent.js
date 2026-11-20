/**
 * GOALS
 *
 * Every desire the agent can adopt, and how it is translated into a PDDL
 * goal formula for the planner. A desire is a plain object:
 *
 *   { type: 'go_pick_up', parcelId, x, y }   pick up one parcel
 *   { type: 'go_deliver', x, y }             deliver everything I carry
 *                                            (x, y = chosen delivery tile)
 *   { type: 'explore', x, y }                walk somewhere to find parcels
 *   { type: 'go_to', x, y }                  low-level: reach a tile
 *                                            (used as sub-goal by A* plans)
 *
 * The top-level goal of the agent is to MAXIMIZE REWARD; it is pursued by
 * always committing to the desire with the highest expected reward rate
 * (see desires/options.js).
 */
import { ME, tileObj, parcelObj } from '../beliefs/BeliefBase.js';

/**
 * @typedef {{ type: 'go_pick_up', parcelId: string, x: number, y: number }} GoPickUpDesire
 * @typedef {{ type: 'go_deliver', x: number, y: number }} GoDeliverDesire
 * @typedef {{ type: 'explore', x: number, y: number }} ExploreDesire
 * @typedef {{ type: 'go_to', x: number, y: number }} GoToDesire
 * @typedef {GoPickUpDesire | GoDeliverDesire | ExploreDesire | GoToDesire} Desire
 */

export const GOAL_TYPES = /** @type {const} */ (['go_pick_up', 'go_deliver', 'explore', 'go_to']);

/**
 * Key of a desire, used to compare intentions. Two desires with the same
 * key are "the same intention": e.g. delivering to a different delivery
 * tile or exploring towards a different tile does not count as a change,
 * so the agent doesn't keep switching target while walking.
 * @param {Desire} d
 */
export function desireKey(d) {
    switch (d.type) {
        case 'go_pick_up': return `go_pick_up ${d.parcelId}`;
        case 'go_deliver': return 'go_deliver';
        case 'explore': return 'explore';
        default: return `${d.type} ${d.x} ${d.y}`;
    }
}

/**
 * PDDL goal formula for a desire, given the current beliefs.
 * Returned without the outer parentheses (PddlProblem adds them).
 *
 * @param {Desire} desire
 * @param {import('../beliefs/BeliefBase.js').BeliefBase} beliefs
 * @returns {string | null} null if the desire can't be expressed in PDDL
 */
export function pddlGoal(desire, beliefs) {
    switch (desire.type) {

        // I carry the parcel
        case 'go_pick_up':
            return `and (carrying ${ME} ${parcelObj(desire.parcelId)})`;

        // Every parcel I carry is delivered
        case 'go_deliver': {
            const carried = beliefs.carriedParcels();
            if (carried.length === 0) return null;
            return 'and ' + carried.map(p => `(delivered ${parcelObj(p.id)})`).join(' ');
        }

        // I'm on the target tile
        case 'explore':
        case 'go_to':
            return `and (at ${ME} ${tileObj(desire.x, desire.y)})`;

        default:
            return null;
    }
}
