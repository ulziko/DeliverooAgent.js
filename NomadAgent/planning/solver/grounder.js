/**
 * GROUNDING: turn action schemas (with ?variables) into ground actions.
 *
 * Instead of trying every combination of objects (400 tiles^2 for a move),
 * variables are bound by matching preconditions against facts that can
 * actually become true ("relaxed reachability"):
 *
 *   reachable = init
 *   repeat until nothing changes:
 *     for each schema, for each binding that makes all its positive
 *     preconditions reachable: create the ground action and add its
 *     add-effects to reachable
 *
 * Static predicates (never changed by any action, e.g. tile, right, free)
 * are checked once here and removed from the ground preconditions, so the
 * search only deals with the facts that change (at, carrying, ...).
 *
 * Facts are numbered: the search works with integer ids.
 */

/** @typedef {import('./parser.js').Domain} Domain */
/** @typedef {import('./parser.js').Problem} Problem */
/** @typedef {import('./parser.js').Literal} Literal */

/**
 * @typedef {{
 *   name: string, args: string[],
 *   pre: number[],      dynamic positive preconditions (fact ids)
 *   preNeg: number[],   dynamic negative preconditions (fact ids)
 *   add: number[], del: number[],
 * }} GroundAction
 *
 * @typedef {{
 *   facts: string[],              fact id -> 'pred arg1 arg2'
 *   factId: Map<string, number>,
 *   actions: GroundAction[],
 *   init: number[],               dynamic facts true in the initial state
 *   goal: number[], goalNeg: number[],
 *   unreachableGoal: boolean,     a positive goal fact can never be true
 * }} GroundTask
 */

const factKey = (predicate, args) => [predicate, ...args].join(' ');

/**
 * @param {Domain} domain
 * @param {Problem} problem
 * @returns {GroundTask}
 */
export function ground(domain, problem) {

    // Predicates that appear in some effect are dynamic, the rest static
    const dynamicPreds = new Set(domain.actions.flatMap(a => a.eff.map(l => l.predicate)));

    // --- index of reachable facts: predicate -> list of args, plus
    //     'pred|position|value' -> list of args, for fast joins
    /** @type {Map<string, string[][]>} */
    const byPred = new Map();
    /** @type {Map<string, string[][]>} */
    const byArg = new Map();
    const reachable = new Set();

    function addReachable(args, predicate) {
        const key = factKey(predicate, args);
        if (reachable.has(key)) return false;
        reachable.add(key);
        if (!byPred.has(predicate)) byPred.set(predicate, []);
        byPred.get(predicate).push(args);
        args.forEach((v, i) => {
            const k = `${predicate}|${i}|${v}`;
            if (!byArg.has(k)) byArg.set(k, []);
            byArg.get(k).push(args);
        });
        return true;
    }
    for (const [p, ...args] of problem.init) addReachable(args, p);
    const initStatic = new Set(problem.init.map(([p, ...a]) => factKey(p, a)));

    /**
     * Enumerate bindings of the schema variables that satisfy the positive
     * preconditions in `reachable` (backtracking join).
     * @param {Literal[]} lits
     * @param {Record<string, string>} binding
     * @param {(b: Record<string,string>) => void} emit
     */
    function join(lits, binding, emit) {
        if (lits.length === 0) return emit(binding);

        // choose the literal with the fewest candidate facts
        let bestIdx = 0, bestCands = null;
        for (let i = 0; i < lits.length; i++) {
            const c = candidates(lits[i], binding);
            if (bestCands === null || c.length < bestCands.length) { bestIdx = i; bestCands = c; }
            if (c.length === 0) return;
        }
        const lit = lits[bestIdx];
        const rest = lits.filter((_, i) => i !== bestIdx);

        outer: for (const args of bestCands) {
            if (args.length !== lit.args.length) continue;
            const b = { ...binding };
            for (let i = 0; i < args.length; i++) {
                const term = lit.args[i];
                if (term.startsWith('?')) {
                    if (b[term] === undefined) b[term] = args[i];
                    else if (b[term] !== args[i]) continue outer;
                } else if (term !== args[i]) continue outer;
            }
            join(rest, b, emit);
        }
    }

    /** Facts that could match a literal, using the most selective index. */
    function candidates(lit, binding) {
        let best = byPred.get(lit.predicate) ?? [];
        lit.args.forEach((term, i) => {
            const v = term.startsWith('?') ? binding[term] : term;
            if (v === undefined) return;
            const c = byArg.get(`${lit.predicate}|${i}|${v}`) ?? [];
            if (c.length < best.length) best = c;
        });
        return best;
    }

    // --- fixpoint
    /** @type {Map<string, {name:string, args:string[], schema:import('./parser.js').ActionSchema}>} */
    const groundKeys = new Map();
    let changed = true;
    while (changed) {
        changed = false;
        for (const schema of domain.actions) {
            const positives = schema.pre.filter(l => l.positive);
            join(positives, {}, (binding) => {
                // parameters not constrained by preconditions: try all objects
                const free = schema.params.filter(p => binding[p] === undefined);
                for (const full of expand(binding, free, problem.objects)) {
                    const args = schema.params.map(p => full[p]);
                    const key = factKey(schema.name, args);
                    if (groundKeys.has(key)) continue;

                    // static negative preconditions can be checked right now
                    const staticNegOk = schema.pre
                        .filter(l => !l.positive && !dynamicPreds.has(l.predicate))
                        .every(l => !initStatic.has(factKey(l.predicate, l.args.map(t => full[t] ?? t))));
                    if (!staticNegOk) continue;

                    groundKeys.set(key, { name: schema.name, args, schema, binding: full });
                    for (const l of schema.eff)
                        if (l.positive && addReachable(l.args.map(t => full[t] ?? t), l.predicate))
                            changed = true;
                }
            });
        }
    }

    // --- number the dynamic facts and build ground actions
    /** @type {string[]} */
    const facts = [];
    const factId = new Map();
    const id = (predicate, args) => {
        const k = factKey(predicate, args);
        if (!factId.has(k)) { factId.set(k, facts.length); facts.push(k); }
        return factId.get(k);
    };

    /** @type {GroundAction[]} */
    const actions = [];
    for (const { name, args, schema, binding } of groundKeys.values()) {
        const inst = (l) => l.args.map(t => binding[t] ?? t);
        const dyn = (l) => dynamicPreds.has(l.predicate);
        actions.push({
            name, args,
            pre: schema.pre.filter(l => l.positive && dyn(l)).map(l => id(l.predicate, inst(l))),
            preNeg: schema.pre.filter(l => !l.positive && dyn(l)).map(l => id(l.predicate, inst(l))),
            add: schema.eff.filter(l => l.positive).map(l => id(l.predicate, inst(l))),
            del: schema.eff.filter(l => !l.positive).map(l => id(l.predicate, inst(l))),
        });
    }

    const init = problem.init
        .filter(([p]) => dynamicPreds.has(p))
        .map(([p, ...a]) => id(p, a));

    // Goals on static predicates are either always true or impossible
    let unreachableGoal = false;
    const goal = [], goalNeg = [];
    for (const l of problem.goal) {
        if (!dynamicPreds.has(l.predicate)) {
            if (initStatic.has(factKey(l.predicate, l.args)) !== l.positive) unreachableGoal = true;
            continue;
        }
        if (l.positive && !reachable.has(factKey(l.predicate, l.args))) unreachableGoal = true;
        (l.positive ? goal : goalNeg).push(id(l.predicate, l.args));
    }

    return { facts, factId, actions, init: [...new Set(init)], goal, goalNeg, unreachableGoal };
}

/** All extensions of a binding over the free variables. */
function* expand(binding, freeVars, objects) {
    if (freeVars.length === 0) { yield binding; return; }
    const [v, ...rest] = freeVars;
    for (const o of objects) yield* expand({ ...binding, [v]: o }, rest, objects);
}
