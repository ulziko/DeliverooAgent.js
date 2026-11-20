/**
 * PDDL DOMAIN of the Deliveroo world.
 *
 * Predicates (the vocabulary of the BeliefSet):
 *   (tile ?t) (delivery ?t) (spawner ?t) (free ?t)
 *   (right ?t1 ?t2) (left ?t1 ?t2) (up ?t1 ?t2) (down ?t1 ?t2)
 *   (me ?a) (at ?a ?t)
 *   (parcel_at ?p ?t) (carrying ?a ?p) (delivered ?p)
 *
 * Actions:
 *   move_right / move_left / move_up / move_down
 *   pickup   : take a parcel from my tile
 *   putdown  : deliver a carried parcel on a delivery tile
 *
 * Each PddlAction also has an executor that performs it in the real world
 * through the primitive actions (see actions.js).
 */
import { PddlAction } from '@unitn-asa/pddl-client';

export const PREDICATES = [
    'tile ?t', 'delivery ?t', 'spawner ?t', 'free ?t',
    'right ?t1 ?t2', 'left ?t1 ?t2', 'up ?t1 ?t2', 'down ?t1 ?t2',
    'me ?a', 'at ?a ?t',
    'parcel_at ?p ?t', 'carrying ?a ?p', 'delivered ?p',
];

/**
 * @param {import('./actions.js').Actions} actions primitive actions
 * @returns {PddlAction[]}
 */
export function createPddlActions(actions) {
    /** @param {'up'|'down'|'left'|'right'} dir */
    const move = (dir) => new PddlAction(
        `move_${dir}`,
        '?a ?from ?to',
        `and (me ?a) (at ?a ?from) (${dir} ?from ?to) (free ?to)`,
        'and (at ?a ?to) (not (at ?a ?from))',
        async () => actions.move(dir),
    );

    return [
        move('right'), move('left'), move('up'), move('down'),

        new PddlAction(
            'pickup',
            '?a ?p ?t',
            'and (me ?a) (at ?a ?t) (parcel_at ?p ?t)',
            'and (carrying ?a ?p) (not (parcel_at ?p ?t))',
            async () => actions.pickup(),
        ),

        new PddlAction(
            'putdown',
            '?a ?p ?t',
            'and (me ?a) (at ?a ?t) (carrying ?a ?p) (delivery ?t)',
            'and (delivered ?p) (not (carrying ?a ?p))',
            async () => actions.putdown(),
        ),
    ];
}

/**
 * Domain as a PDDL string. Written by hand (instead of PddlDomain) so that
 * predicates are declared exactly once.
 * @param {PddlAction[]} pddlActions
 */
export function domainToPddlString(pddlActions) {
    return `\
;; domain file: deliveroo-nomad.pddl
(define (domain default)
    (:requirements :strips)
    (:predicates
        ${PREDICATES.map(p => `(${p})`).join('\n        ')}
    )
    ${pddlActions.map(a => a.toPddlString()).join('\n    ')}
)`;
}
