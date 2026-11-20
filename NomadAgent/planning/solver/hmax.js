/**
 * h_max HEURISTIC
 *
 * Estimates the cost to reach the goal from a state by solving the
 * "relaxed" problem where actions have no delete effects:
 *
 *   cost(fact)   = 0 if true in the state
 *   cost(action) = 1 + max over its preconditions of cost(pre)
 *   cost(fact)   = min over actions adding it of cost(action)
 *   h_max(state) = max over goal facts of cost(goal)
 *
 * It never overestimates (admissible), so A* + h_max returns a shortest
 * plan. In this domain it is roughly the walking distance to the farthest
 * goal (parcel or delivery tile).
 *
 * Computed with a Dijkstra-like pass: facts are settled in increasing cost
 * order; an action fires when its last precondition is settled.
 */

/**
 * Precompute indexes for a ground task.
 * @param {import('./grounder.js').GroundTask} task
 */
export function createHMax(task) {
    const nFacts = task.facts.length;
    const nActions = task.actions.length;

    /** fact id -> indexes of actions having it as precondition */
    const preOf = Array.from({ length: nFacts }, () => []);
    /** number of distinct positive preconditions of each action */
    const preCount = new Int32Array(nActions);
    /** actions with no dynamic preconditions (always applicable when relaxed) */
    const noPre = [];

    task.actions.forEach((a, i) => {
        const pre = [...new Set(a.pre)];
        preCount[i] = pre.length;
        if (pre.length === 0) noPre.push(i);
        for (const f of pre) preOf[f].push(i);
    });

    const goal = [...new Set(task.goal)];

    /**
     * @param {Iterable<number>} state true fact ids
     * @returns {number} estimated steps to the goal (Infinity = dead end)
     */
    return function hmax(state) {
        if (goal.length === 0) return 0;

        const cost = new Float64Array(nFacts).fill(Infinity);
        const remaining = Int32Array.from(preCount);
        /** bucket queue: buckets[c] = facts reached with cost c */
        const buckets = [[]];
        let goalsLeft = goal.length;
        const isGoal = new Uint8Array(nFacts);
        for (const g of goal) isGoal[g] = 1;

        const reach = (f, c) => {
            if (c >= cost[f]) return;
            cost[f] = c;
            (buckets[c] ??= []).push(f);
        };
        for (const f of state) reach(f, 0);
        for (const i of noPre) for (const f of task.actions[i].add) reach(f, 1);

        const settled = new Uint8Array(nFacts);
        for (let c = 0; c < buckets.length; c++) {
            const bucket = buckets[c];
            if (!bucket) continue;
            for (let k = 0; k < bucket.length; k++) {
                const f = bucket[k];
                if (settled[f] || cost[f] !== c) continue;
                settled[f] = 1;
                if (isGoal[f] && --goalsLeft === 0) return c; // last goal = max
                for (const i of preOf[f])
                    if (--remaining[i] === 0)
                        for (const q of task.actions[i].add) reach(q, c + 1);
            }
        }
        return Infinity;
    };
}
