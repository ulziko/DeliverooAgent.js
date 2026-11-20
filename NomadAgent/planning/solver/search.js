/**
 * A* SEARCH over the states of a ground task.
 *
 *   state  : set of dynamic fact ids (stored as a sorted array)
 *   g(s)   : number of actions from the initial state (every action costs 1)
 *   h(s)   : h_max (admissible) -> the first plan found is a shortest one
 *   f(s)   : g(s) + h(s); ties broken by smaller h (closer to the goal)
 *
 * Stops after `maxExpansions` states or `timeoutMs`, returning null.
 */
import { createHMax } from './hmax.js';

/** @typedef {import('./grounder.js').GroundTask} GroundTask */
/** @typedef {import('./grounder.js').GroundAction} GroundAction */

/**
 * @typedef {{ maxExpansions?: number, timeoutMs?: number }} SearchLimits
 * @typedef {{ plan: GroundAction[] | null, expanded: number, reason: 'solved'|'unsolvable'|'limit' }} SearchResult
 */

/**
 * @param {GroundTask} task
 * @param {SearchLimits} [limits]
 * @returns {SearchResult}
 */
export function astar(task, { maxExpansions = 100_000, timeoutMs = 300 } = {}) {
    if (task.unreachableGoal) return { plan: null, expanded: 0, reason: 'unsolvable' };

    const h = createHMax(task);
    const deadline = Date.now() + timeoutMs;

    // Successor generation: index actions by their first precondition
    /** @type {Map<number, number[]>} */
    const byTrigger = new Map();
    const alwaysCandidates = [];
    task.actions.forEach((a, i) => {
        if (a.pre.length === 0) alwaysCandidates.push(i);
        else {
            if (!byTrigger.has(a.pre[0])) byTrigger.set(a.pre[0], []);
            byTrigger.get(a.pre[0]).push(i);
        }
    });

    const isGoal = (set) =>
        task.goal.every(f => set.has(f)) && task.goalNeg.every(f => !set.has(f));

    /** @typedef {{ state: number[], g: number, h: number, parent: Node|null, action: number }} Node */
    const start = [...task.init].sort((a, b) => a - b);
    const h0 = h(start);
    if (h0 === Infinity) return { plan: null, expanded: 0, reason: 'unsolvable' };

    /** @type {Node} */
    const root = { state: start, g: 0, h: h0, parent: null, action: -1 };
    const open = new MinHeap((a, b) => (a.g + a.h) - (b.g + b.h) || a.h - b.h);
    open.push(root);
    /** best g found per state */
    const bestG = new Map([[start.join(','), 0]]);

    let expanded = 0;
    while (open.size > 0) {
        const node = open.pop();
        const key = node.state.join(',');
        if (bestG.get(key) < node.g) continue; // stale entry

        const set = new Set(node.state);
        if (isGoal(set)) return { plan: extractPlan(node, task), expanded, reason: 'solved' };

        if (++expanded > maxExpansions || (expanded % 256 === 0 && Date.now() > deadline))
            return { plan: null, expanded, reason: 'limit' };

        const candidates = new Set(alwaysCandidates);
        for (const f of node.state) for (const i of byTrigger.get(f) ?? []) candidates.add(i);

        for (const i of candidates) {
            const a = task.actions[i];
            if (!a.pre.every(f => set.has(f)) || a.preNeg.some(f => set.has(f))) continue;

            const next = new Set(set);
            for (const f of a.del) next.delete(f);
            for (const f of a.add) next.add(f);
            const state = [...next].sort((x, y) => x - y);
            const nextKey = state.join(',');
            const g = node.g + 1;
            if (bestG.has(nextKey) && bestG.get(nextKey) <= g) continue;

            const hv = h(state);
            if (hv === Infinity) continue; // dead end
            bestG.set(nextKey, g);
            open.push({ state, g, h: hv, parent: node, action: i });
        }
    }
    return { plan: null, expanded, reason: 'unsolvable' };
}

function extractPlan(node, task) {
    const plan = [];
    for (let n = node; n.parent; n = n.parent) plan.push(task.actions[n.action]);
    return plan.reverse();
}

/** Binary min-heap. */
export class MinHeap {
    /** @param {(a:any, b:any) => number} cmp */
    constructor(cmp) { this.cmp = cmp; this.items = []; }
    get size() { return this.items.length; }
    push(x) {
        const a = this.items; a.push(x);
        let i = a.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (this.cmp(a[i], a[p]) >= 0) break;
            [a[i], a[p]] = [a[p], a[i]]; i = p;
        }
    }
    pop() {
        const a = this.items;
        const top = a[0], last = a.pop();
        if (a.length > 0) {
            a[0] = last;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1, r = l + 1;
                let m = i;
                if (l < a.length && this.cmp(a[l], a[m]) < 0) m = l;
                if (r < a.length && this.cmp(a[r], a[m]) < 0) m = r;
                if (m === i) break;
                [a[i], a[m]] = [a[m], a[i]]; i = m;
            }
        }
        return top;
    }
}
