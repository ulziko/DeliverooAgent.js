import 'dotenv/config';
import { DjsConnect } from "@unitn-asa/deliveroo-js-sdk/client";
import { findPath } from "./Astar.js";
import { pathToFileURL } from "node:url";

export class NomadAgent {
    x;
    y;
    socket;
    moving = false;
    beliefs = {
        parcels: new Map(),
        agents: new Map(),
        /** @type {{width:number, height:number, tiles:string[]}} */
        // @ts-ignore set in constructor
        map: undefined,
    };

    constructor(socket, config) {
        this.socket = socket;
        this.beliefs.map = config.GAME.map;
    }

    distance (x,y) {
        const dx = Math.abs( Math.round(this.x) - Math.round(x) )
        const dy = Math.abs( Math.round(this.y) - Math.round(y) )
        return dx + dy;
    }

    // Finding the nearest parcel
    findNearestParcel(parcels) {
        if (parcels.length === 0) return undefined;
        return parcels.reduce((nearest, current) => {
            const nearestDistance = this.distance(nearest.x, nearest.y);
            const currentDistance = this.distance(current.x, current.y);
            return currentDistance < nearestDistance ? current : nearest;
        }, parcels[0]);
    }

    /**
     * Move to (x, y) following the shortest path computed with A*.
     * @returns {Promise<boolean>} true if the target was reached
     */
    async moveTo(x, y) {
        const path = findPath(this.beliefs.map, { x: this.x, y: this.y }, { x, y });
        if (path === null) {
            console.log(`No path from (${this.x},${this.y}) to (${x},${y})`);
            return false;
        }

        for (const step of path) {
            let result;
            try {
                result = await this.socket.emitMove(step.move);
            } catch (err) {
                // The SDK rejects if the server doesn't ack within 1s.
                console.log(`Move ${step.move} timed out:`, String(err));
                return false;
            }
            if (!result) {
                // Blocked (e.g. by another agent): stop, caller can re-plan.
                console.log(`Move ${step.move} towards (${step.x},${step.y}) failed`);
                return false;
            }
            this.x = result.x;
            this.y = result.y;
        }
        return true;
    }

    async onSensing(sensing) {
        if (sensing.self) {
            this.x = sensing.self.x;
            this.y = sensing.self.y;
        }

        this.beliefs.parcels.clear();
        for (const p of sensing.parcels) this.beliefs.parcels.set(p.id, p);

        // Only plan when standing on a tile and not already moving.
        if (this.moving || this.x === undefined || this.x % 1 !== 0 || this.y % 1 !== 0) return;

        const free = [...this.beliefs.parcels.values()].filter(p => !p.carriedBy);
        const target = this.findNearestParcel(free);
        if (!target) return;

        this.moving = true;
        try {
            if (await this.moveTo(target.x, target.y))
                await this.socket.emitPickup();
        } catch (err) {
            console.log('Action failed:', String(err));
        } finally {
            this.moving = false;
        }
    }
}


// Only connect when run directly (`node NomadAgent.js`), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const socket = DjsConnect();
    let myagent;

    socket.onConfig((config) => {
        myagent = new NomadAgent(socket, config);
    });

    socket.onSensing((sensing) => {
        myagent?.onSensing(sensing);
    });
}
