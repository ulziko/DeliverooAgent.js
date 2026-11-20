/**
 * PDDL PARSER (STRIPS subset)
 *
 * Supported:
 *   domain : (:action name :parameters (?a ?b) :precondition F :effect F)
 *   problem: (:objects ...) (:init literals...) (:goal F)
 *   F      : literal | (and F...) | (not literal)
 *   typed lists ("?a ?b - type", "o1 o2 - type") are accepted, types ignored
 * Everything is lower-cased (PDDL is case-insensitive).
 * Unsupported constructs (or, forall, exists, when, ...) throw an Error.
 */

/** @typedef {string | SExpr[]} SExpr */
/** @typedef {{ predicate: string, args: string[], positive: boolean }} Literal */
/** @typedef {{ name: string, params: string[], pre: Literal[], eff: Literal[] }} ActionSchema */
/** @typedef {{ actions: ActionSchema[] }} Domain */
/** @typedef {{ objects: string[], init: string[][], goal: Literal[] }} Problem */

/**
 * Tokenize and parse a PDDL string into nested arrays.
 * @param {string} text
 * @returns {SExpr}
 */
export function parseSExpr(text) {
    const tokens = text
        .replace(/;[^\n]*/g, ' ')        // comments
        .toLowerCase()
        .replace(/\(/g, ' ( ')
        .replace(/\)/g, ' ) ')
        .split(/\s+/)
        .filter(Boolean);

    let i = 0;
    function read() {
        const tok = tokens[i++];
        if (tok === undefined) throw new Error('PDDL: unexpected end of input');
        if (tok === ')') throw new Error('PDDL: unexpected )');
        if (tok !== '(') return tok;
        const list = [];
        while (tokens[i] !== ')') {
            if (i >= tokens.length) throw new Error('PDDL: missing )');
            list.push(read());
        }
        i++; // skip ')'
        return list;
    }
    const expr = read();
    if (i < tokens.length) throw new Error('PDDL: unexpected content after the definition');
    return expr;
}

/** Drop " - type" annotations from a typed list. */
function untype(list) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
        if (list[i] === '-') { i++; continue; }
        out.push(list[i]);
    }
    return out;
}

/** Find the section (:key ...) in a define body. */
function section(body, key) {
    return body.find(e => Array.isArray(e) && e[0] === key);
}

/**
 * Flatten a formula into a list of literals (conjunction).
 * @param {SExpr} f
 * @returns {Literal[]}
 */
export function parseFormula(f) {
    if (!Array.isArray(f)) throw new Error(`PDDL: expected a formula, got '${f}'`);
    if (f.length === 0) return []; // ()
    const [head, ...rest] = f;
    if (head === 'and') return rest.flatMap(parseFormula);
    if (head === 'not') {
        const inner = rest[0];
        if (!Array.isArray(inner) || ['and', 'not', 'or'].includes(String(inner[0])))
            throw new Error('PDDL: only (not literal) is supported');
        return [{ predicate: String(inner[0]), args: inner.slice(1).map(String), positive: false }];
    }
    if (['or', 'forall', 'exists', 'when', 'imply', '='].includes(String(head)))
        throw new Error(`PDDL: '${head}' is not supported by the local planner`);
    return [{ predicate: String(head), args: rest.map(String), positive: true }];
}

/**
 * @param {string} text domain PDDL
 * @returns {Domain}
 */
export function parseDomain(text) {
    const expr = parseSExpr(text);
    if (!Array.isArray(expr) || expr[0] !== 'define') throw new Error('PDDL: domain must start with (define');

    const actions = expr.filter(e => Array.isArray(e) && e[0] === ':action').map(a => {
        const name = String(a[1]);
        const get = (key) => {
            const idx = a.indexOf(key);
            return idx === -1 ? undefined : a[idx + 1];
        };
        const params = untype(/** @type {string[]} */ (get(':parameters') ?? []));
        return {
            name,
            params,
            pre: parseFormula(get(':precondition') ?? []),
            eff: parseFormula(get(':effect') ?? []),
        };
    });
    return { actions };
}

/**
 * @param {string} text problem PDDL
 * @returns {Problem}
 */
export function parseProblem(text) {
    const expr = parseSExpr(text);
    if (!Array.isArray(expr) || expr[0] !== 'define') throw new Error('PDDL: problem must start with (define');

    const objects = untype(/** @type {string[]} */ ((section(expr, ':objects') ?? []).slice(1)));
    // Closed world: negated literals in :init are just ignored
    const init = (section(expr, ':init') ?? []).slice(1)
        .filter(l => Array.isArray(l) && l[0] !== 'not')
        .map(l => l.map(String));
    const goalSection = section(expr, ':goal');
    if (!goalSection) throw new Error('PDDL: problem has no :goal');

    return { objects, init, goal: parseFormula(goalSection[1] ?? []) };
}
