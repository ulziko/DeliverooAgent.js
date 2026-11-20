/**
 * PDDL PROBLEM: built from the current BeliefSet (initial state) and the
 * PDDL goal of a desire (see goals.js).
 */
import { PddlProblem } from '@unitn-asa/pddl-client';
import { pddlGoal } from './goals.js';

/**
 * @param {import('../beliefs/BeliefBase.js').BeliefBase} beliefs
 * @param {import('./goals.js').Desire} desire
 * @returns {PddlProblem | null} null if the desire has no PDDL goal
 */
export function buildProblem(beliefs, desire) {
    const goal = pddlGoal(desire, beliefs);
    if (!goal) return null;

    // Snapshot: the world may change while the solver is working
    beliefs.reviseDynamicFacts();
    const state = beliefs.beliefSet.clone();

    return new PddlProblem(
        desire.type,
        state.objects.join(' '),
        state.toPddlString(),
        goal,
    );
}
