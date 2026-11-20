/**
 * BeliefSet: the state of the world as a SET of ground facts.
 *
 * Every fact is a string 'predicate arg1 arg2 ...', e.g.
 *     'tile t_3_4'
 *     'right t_3_4 t_4_4'
 *     'at a_me t_3_4'
 *     'parcel_at p_12 t_5_1'
 *
 * Closed-world assumption: a fact that is not in the set is false.
 * Unlike the pddl-client Beliefset, undeclared facts are removed from the
 * set (not stored as negated), so the PDDL :init only contains true facts.
 */
export class BeliefSet {

    /** @type {Set<string>} */
    #facts = new Set();

    /**
     * @param {Iterable<string>} [facts] initial state
     */
    constructor(facts = []) {
        for (const f of facts) this.declare(f);
    }

    /**
     * Add a fact. @returns {boolean} true if the set changed
     * @param {string} fact
     */
    declare(fact) {
        if (typeof fact !== 'string' || fact.trim() === '')
            throw new TypeError('Fact must be a non-empty string, got: ' + fact);
        fact = fact.trim().replace(/\s+/g, ' ');
        if (this.#facts.has(fact)) return false;
        this.#facts.add(fact);
        return true;
    }

    /**
     * Remove a fact. @returns {boolean} true if the set changed
     * @param {string} fact
     */
    undeclare(fact) {
        return this.#facts.delete(fact.trim().replace(/\s+/g, ' '));
    }

    /** @param {string} fact */
    has(fact) {
        return this.#facts.has(fact.trim().replace(/\s+/g, ' '));
    }

    /**
     * Remove every fact with the given predicate name (e.g. all 'parcel_at').
     * @param {string} predicate
     */
    clearPredicate(predicate) {
        for (const f of this.#facts)
            if (f.split(' ')[0] === predicate) this.#facts.delete(f);
    }

    /**
     * All facts of a predicate, split into arguments.
     * @param {string} predicate
     * @returns {string[][]} e.g. [['a_me', 't_1_2']]
     */
    query(predicate) {
        const out = [];
        for (const f of this.#facts) {
            const [p, ...args] = f.split(' ');
            if (p === predicate) out.push(args);
        }
        return out;
    }

    /** @returns {string[]} */
    get facts() {
        return [...this.#facts];
    }

    get size() {
        return this.#facts.size;
    }

    /** @returns {string[]} every object (argument) mentioned in any fact */
    get objects() {
        const objs = new Set();
        for (const f of this.#facts)
            for (const o of f.split(' ').slice(1)) objs.add(o);
        return [...objs];
    }

    /** @returns {BeliefSet} independent copy (e.g. to plan on a snapshot) */
    clone() {
        return new BeliefSet(this.#facts);
    }

    /** @returns {string} facts as PDDL literals: '(tile t_0_0) (at a_me t_0_0) ...' */
    toPddlString() {
        return this.facts.map(f => `(${f})`).join(' ');
    }
}
