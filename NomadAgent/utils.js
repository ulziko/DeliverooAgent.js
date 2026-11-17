
const parcels = [
  { id: 1, x: 2, y: 3, reward: 10 },
  { id: 2, x: 5, y: 1, reward: 20 },
  { id: 3, x: 1, y: 1, reward: 5 }
];


function abs(x) {
    return x < 0 ? -x : x;
}

// Finding the nearest parsel
parcels.reduce((nearest, current) => {
    const nearestDistance = abs(nearest.x) + abs(nearest.y);
    const currentDistance = abs(current.x) + abs(current.y);
    return currentDistance < nearestDistance ? current : nearest;
}, parcels[0]);


parcels.filter(parcel => parcel.reward > 8);
