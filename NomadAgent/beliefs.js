const beliefs = {
  // static, from connection
  config: { /* decay interval, observation distance, movement duration, capacity... */ },
  map: {
    width:0,
    height:0,
    tiles: new Map(),          // "x,y" -> type
    deliveryTiles: [],         // type 2
    spawnerTiles: []           // type 1
  },

  
  // dynamic, revised on every sensing event
  me: { id:0, 
    x:0, y:0, score:0, carrying: [] },
    
    metric : (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y),

  parcels: new Map(),          // id -> {x, y, reward, carriedBy, lastSeen}
  agents: new Map(),           // id -> {x, y, score, lastSeen}
  nearest_drop_off() {
    let best = null;
    let minDist = Infinity;

    for (const tile of this.map.deliveryTiles) {
      const dist = this.metric(this.me, tile);
      if (dist < minDist) {
        minDist = dist;
        best = { tile, dist };
      }
    }
    return best;
  },

  nearest_pickup() {
    let best = null;
    let minDist = Infinity;

    for (const [id, parcel] of this.parcels) {
      if (parcel.carriedBy != null) continue;
      const dist = this.metric(this.me, parcel);
      if (dist < minDist) {
        minDist = dist;
        best = { id, parcel, dist };
      }
    }
    return best;
  },
};