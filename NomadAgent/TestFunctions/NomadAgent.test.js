// Run with:  node --test NomadAgent/TestFunctions/
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { NomadAgent } from '../NomadAgent.js';
import { aStar, findPath } from '../Astar.js';

/*
 * Test map (rows top-to-bottom, so the top row is y=2):
 *
 *   y=2   3 3 3 3
 *   y=1   3 0 3 3      <- wall at (1,1)
 *   y=0   1 3 3 2
 *         x=0 1 2 3
 */
const MAP = { width: 4, height: 3, tiles: ['3 3 3 3', '3 0 3 3', '1 3 3 2'] };

const DELTA = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] };

/**
 * Fake socket that simulates moves on MAP.
 * @param {{ blockAt?: {x:number,y:number}, timeoutOnMove?: boolean }} opts
 */
function fakeSocket(start, opts = {}) {
    const pos = { ...start };
    const calls = { moves: [], pickups: 0 };
    return {
        calls,
        async emitMove(dir) {
            calls.moves.push(dir);
            if (opts.timeoutOnMove) throw new Error('operation has timed out');
            const [dx, dy] = DELTA[dir];
            const nx = pos.x + dx, ny = pos.y + dy;
            if (opts.blockAt && opts.blockAt.x === nx && opts.blockAt.y === ny) return false;
            pos.x = nx; pos.y = ny;
            return { x: nx, y: ny };
        },
        async emitPickup() {
            calls.pickups++;
            return [];
        },
    };
}

function makeAgent(start, opts) {
    const socket = fakeSocket(start, opts);
    const agent = new NomadAgent(socket, { GAME: { map: MAP } });
    agent.x = start.x;
    agent.y = start.y;
    return { agent, socket };
}

describe('NomadAgent.distance', () => {
    test('returns Manhattan distance', () => {
        const { agent } = makeAgent({ x: 0, y: 0 });
        assert.equal(agent.distance(3, 2), 5);
        assert.equal(agent.distance(0, 0), 0);
    });

    test('rounds fractional positions (agent mid-move)', () => {
        const { agent } = makeAgent({ x: 0, y: 0 });
        agent.x = 0.6;
        assert.equal(agent.distance(1, 0), 0);
    });
});



describe('NomadAgent.findNearestParcel', () => {
    test('returns undefined for an empty list', () => {
        const { agent } = makeAgent({ x: 0, y: 0 });
        assert.equal(agent.findNearestParcel([]), undefined);
    });

    test('returns the closest parcel', () => {
        const { agent } = makeAgent({ x: 0, y: 0 });
        const parcels = [
            { id: 'far', x: 3, y: 2 },
            { id: 'near', x: 1, y: 0 },
            { id: 'mid', x: 2, y: 0 },
        ];
        assert.equal(agent.findNearestParcel(parcels).id, 'near');
    });
});

describe('NomadAgent.moveTo', () => {
    test('reaches the target and updates position', async () => {
        const { agent, socket } = makeAgent({ x: 0, y: 0 });
        assert.equal(await agent.moveTo(3, 2), true);
        assert.deepEqual({ x: agent.x, y: agent.y }, { x: 3, y: 2 });
        assert.equal(socket.calls.moves.length, 5); // shortest path
    });

    test('goes around the wall', async () => {
        const { agent, socket } = makeAgent({ x: 0, y: 1 });
        assert.equal(await agent.moveTo(2, 1), true);
        assert.equal(socket.calls.moves.length, 4); // can't go straight through (1,1)
    });

    test('returns false when the target is a wall', async () => {
        const { agent, socket } = makeAgent({ x: 0, y: 0 });
        assert.equal(await agent.moveTo(1, 1), false);
        assert.equal(socket.calls.moves.length, 0);
    });

    test('returns false and stops when a move is blocked', async () => {
        const { agent } = makeAgent({ x: 0, y: 0 }, { blockAt: { x: 1, y: 0 } });
        assert.equal(await agent.moveTo(3, 0), false);
        assert.deepEqual({ x: agent.x, y: agent.y }, { x: 0, y: 0 });
    });

    test('returns false (does not throw) on server timeout', async () => {
        const { agent } = makeAgent({ x: 0, y: 0 }, { timeoutOnMove: true });
        assert.equal(await agent.moveTo(3, 0), false);
    });
});

describe('NomadAgent.onSensing', () => {
    test('updates position and parcel beliefs from sensing', async () => {
        const { agent } = makeAgent({ x: 0, y: 0 });
        agent.moving = true; // prevent it from acting
        await agent.onSensing({
            self: { x: 2, y: 0 },
            parcels: [{ id: 'p1', x: 3, y: 0 }],
        });
        assert.deepEqual({ x: agent.x, y: agent.y }, { x: 2, y: 0 });
        assert.ok(agent.beliefs.parcels.has('p1'));
    });

    test('walks to the nearest free parcel and picks it up', async () => {
        const { agent, socket } = makeAgent({ x: 0, y: 0 });
        await agent.onSensing({
            self: { x: 0, y: 0 },
            parcels: [
                { id: 'carried', x: 1, y: 0, carriedBy: 'someone' },
                { id: 'free', x: 3, y: 0 },
            ],
        });
        assert.deepEqual({ x: agent.x, y: agent.y }, { x: 3, y: 0 });
        assert.equal(socket.calls.pickups, 1);
        assert.equal(agent.moving, false);
    });

    test('does nothing while mid-move (fractional position)', async () => {
        const { agent, socket } = makeAgent({ x: 0, y: 0 });
        await agent.onSensing({ self: { x: 0.6, y: 0 }, parcels: [{ id: 'p', x: 3, y: 0 }] });
        assert.equal(socket.calls.moves.length, 0);
    });

    test('does not start a second plan while already moving', async () => {
        const { agent, socket } = makeAgent({ x: 0, y: 0 });
        const first = agent.onSensing({ self: { x: 0, y: 0 }, parcels: [{ id: 'p', x: 3, y: 0 }] });
        await agent.onSensing({ self: { x: 0, y: 0 }, parcels: [{ id: 'p', x: 3, y: 0 }] });
        await first;
        assert.equal(socket.calls.moves.length, 3);
        assert.equal(socket.calls.pickups, 1);
    });
});

describe('Astar', () => {
    test('aStar returns null when no path exists', () => {
        const boxed = { width: 3, height: 1, tiles: ['3 0 3'] };
        assert.equal(aStar(boxed, { row: 0, col: 0 }, { row: 0, col: 2 }), null);
    });

    test('findPath returns empty path when already at goal', () => {
        assert.deepEqual(findPath(MAP, { x: 2, y: 2 }, { x: 2, y: 2 }), []);
    });

    test('findPath uses game coordinates (up = y+1)', () => {
        assert.deepEqual(findPath(MAP, { x: 0, y: 0 }, { x: 0, y: 1 }), [{ x: 0, y: 1, move: 'up' }]);
    });

    test('2-char tiles like "5!" are parsed and walkable', () => {
        const m = { width: 3, height: 1, tiles: ['3 5!3'] };
        assert.equal(findPath(m, { x: 0, y: 0 }, { x: 2, y: 0 }).length, 2);
    });
});
