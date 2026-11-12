import 'dotenv/config'
import { DjsConnect } from "@unitn-asa/deliveroo-js-sdk/client";

const socket = DjsConnect();

const agentBeliefs = new Map();


socket.onSensing((sensing) => {
  var {frame , self: me, positions, agents} = sensing;
   for (let a of agents) {
    agentBeliefs.set(a.id, a);
    a.last_seen = frame;
    // Is my belief about this agent updated?
    if (frame - a.last_seen > 10*10) {
  }
    console.log("============================");
    agentBeliefs.forEach((a, id) => {console.log(`Agent ${a.name}(${a.score}) at ${a.x},${a.y} last seen at frame ${a.last_seen} `)
  });}

});
