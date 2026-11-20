/**
 * LOCAL PDDL PLANNER
 *
 *   localSolver(domainPddl, problemPddl)
 *     1. parse    - PDDL text -> action schemas, objects, init, goal
 *     2. ground   - schemas -> ground actions (relaxed reachability)
 *     3. search   - A* with the admissible h_max heuristic
 *
 * Same interface and output as the online solver of @unitn-asa/pddl-client:
 *   resolves to [{ parallel: false, action: 'move_right', args: [...] }, ...]
 *   ([] if the goal already holds), or undefined if no plan was found.
 */
import { parseDomain, parseProblem } from './parser.js';
import { ground } from './grounder.js';
import { astar } from './search.js';
import { SOLVER_MAX_EXPANSIONS, SOLVER_TIMEOUT_MS, DEBUG } from '../../config.js';

/**
 * @param {string} domainPddl
 * @param {string} problemPddl
 * @param {import('./search.js').SearchLimits & { log?: (...a:any[]) => void }} [options]
 * @returns {Promise<{parallel:boolean, action:string, args:string[]}[] | undefined>}
 */
export async function localSolver(domainPddl, problemPddl, options = {}) {
    const {
        maxExpansions = SOLVER_MAX_EXPANSIONS,
        timeoutMs = SOLVER_TIMEOUT_MS,
        log = DEBUG ? console.log : () => {},
    } = options;

    const t0 = Date.now();
    const task = ground(parseDomain(domainPddl), parseProblem(problemPddl));
    const t1 = Date.now();
    const result = astar(task, { maxExpansions, timeoutMs });
    const t2 = Date.now();

    log(`[planner] ${result.reason}: ${task.actions.length} ground actions, ` +
        `${result.expanded} states expanded, ground ${t1 - t0}ms + search ${t2 - t1}ms` +
        (result.plan ? `, plan length ${result.plan.length}` : ''));

    if (!result.plan) return undefined;
    return result.plan.map(a => ({ parallel: false, action: a.name, args: a.args }));
}

export { parseDomain, parseProblem, ground, astar };
