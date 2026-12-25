// Pathfinding A* (Blueprint v1.4 §82.2, batch B8): 4-neighbor urutan
// N,E,S,W, diagonal nonaktif; g integer jumlah movementCostMilli,
// heuristik Manhattan × biaya traversable minimum peta; open queue
// komparator (f ASC, h ASC, y ASC, x ASC, insertionSequence ASC);
// node tertutup tidak dibuka ulang kecuali jalur g lebih rendah;
// tie parent memilih pendahulu koordinat (y,x) terkecil. Route
// membawa mapVersion — versi peta berubah membuat route stale.
import { findMap, getTile, isInBounds } from './map-schema.js';

export const PATH_RESULTS = Object.freeze([
  'FOUND', 'NO_PATH', 'OUT_OF_BOUNDS', 'BLOCKED_START', 'BLOCKED_GOAL', 'BUDGET_EXCEEDED',
]);
export const PATHFINDING_DEFAULT_MAX_EXPANSIONS = 100000;
export const NEIGHBOR_ORDER = Object.freeze([
  Object.freeze({ dx: 0, dy: -1 }), // N
  Object.freeze({ dx: 1, dy: 0 }), // E
  Object.freeze({ dx: 0, dy: 1 }), // S
  Object.freeze({ dx: -1, dy: 0 }), // W
]);

function coordValid(c) {
  return c !== null && typeof c === 'object'
    && Number.isSafeInteger(c.x) && Number.isSafeInteger(c.y);
}
function keyOf(x, y) {
  return x + ',' + y;
}
function compareCoordYX(a, b) {
  return (a.y - b.y) || (a.x - b.x);
}

/**
 * findPath(stateOrMap, start, goal, options?) MURNI.
 * Argumen pertama boleh WorldMap langsung atau state dengan .maps.
 * options {maxExpansions?, blockedTiles?: [{x,y}]}.
 * Return {status, route, costMilli, expandedNodes, mapId, mapVersion}.
 * blockedTiles diperlakukan impassable (kecuali start); goal di
 * blockedTiles → BLOCKED_GOAL.
 */
export function findPath(mapOrState, start, goal, options = {}) {
  const map = mapOrState && Array.isArray(mapOrState.tiles) ? mapOrState
    : (mapOrState ? findMap(mapOrState, options.mapId) : null);
  if (!map) {
    return {
      status: 'OUT_OF_BOUNDS', route: [], costMilli: 0,
      expandedNodes: 0, mapId: null, mapVersion: null,
    };
  }
  const base = {
    mapId: map.id, mapVersion: map.version,
  };
  if (!coordValid(start) || !coordValid(goal)
    || !isInBounds(map, start.x, start.y) || !isInBounds(map, goal.x, goal.y)) {
    return { status: 'OUT_OF_BOUNDS', route: [], costMilli: 0, expandedNodes: 0, ...base };
  }
  const blocked = new Set((Array.isArray(options.blockedTiles) ? options.blockedTiles : [])
    .filter(coordValid).map(c => keyOf(c.x, c.y)));
  const startTile = getTile(map, start.x, start.y);
  const goalTile = getTile(map, goal.x, goal.y);
  if (!startTile || !startTile.passable) {
    return { status: 'BLOCKED_START', route: [], costMilli: 0, expandedNodes: 0, ...base };
  }
  if (!goalTile || !goalTile.passable || blocked.has(keyOf(goal.x, goal.y))) {
    return { status: 'BLOCKED_GOAL', route: [], costMilli: 0, expandedNodes: 0, ...base };
  }
  const maxExpansions = options.maxExpansions ?? PATHFINDING_DEFAULT_MAX_EXPANSIONS;
  if (!Number.isSafeInteger(maxExpansions) || maxExpansions < 0) {
    throw new RangeError('findPath: maxExpansions wajib integer >= 0');
  }
  let minCost = null;
  for (const tile of map.tiles) {
    if (tile.passable && (minCost === null || tile.movementCostMilli < minCost)) {
      minCost = tile.movementCostMilli;
    }
  }
  if (minCost === null) {
    return { status: 'NO_PATH', route: [], costMilli: 0, expandedNodes: 0, ...base };
  }
  const heuristic = (x, y) => (Math.abs(x - goal.x) + Math.abs(y - goal.y)) * minCost;
  const bestG = new Map();
  const cameFrom = new Map();
  let sequence = 0;
  const open = [];
  const startKey = keyOf(start.x, start.y);
  bestG.set(startKey, 0);
  open.push({
    x: start.x, y: start.y, g: 0, h: heuristic(start.x, start.y), sequence: sequence++,
  });
  const closedG = new Map();
  let expandedNodes = 0;
  while (open.length > 0) {
    open.sort((a, b) => {
      const fa = a.g + a.h;
      const fb = b.g + b.h;
      return (fa - fb) || (a.h - b.h) || (a.y - b.y) || (a.x - b.x) || (a.sequence - b.sequence);
    });
    const current = open.shift();
    const currentKey = keyOf(current.x, current.y);
    if (bestG.get(currentKey) !== current.g) continue; // entri basi
    if (current.x === goal.x && current.y === goal.y) {
      const route = [];
      let cursor = { x: current.x, y: current.y };
      while (cursor) {
        route.push({ x: cursor.x, y: cursor.y });
        cursor = cameFrom.get(keyOf(cursor.x, cursor.y)) ?? null;
      }
      route.reverse();
      return {
        status: 'FOUND', route, costMilli: current.g,
        expandedNodes, ...base,
      };
    }
    // Node tertutup dibuka ulang hanya oleh entri dengan g lebih rendah (§82.2).
    if (closedG.has(currentKey) && current.g >= closedG.get(currentKey)) continue;
    if (expandedNodes >= maxExpansions) {
      return {
        status: 'BUDGET_EXCEEDED', route: [], costMilli: 0,
        expandedNodes, ...base,
      };
    }
    closedG.set(currentKey, current.g);
    expandedNodes += 1;
    for (const { dx, dy } of NEIGHBOR_ORDER) {
      const nx = current.x + dx;
      const ny = current.y + dy;
      if (!isInBounds(map, nx, ny)) continue;
      const tile = getTile(map, nx, ny);
      const nKey = keyOf(nx, ny);
      if (!tile || !tile.passable) continue;
      if (blocked.has(nKey) && !(nx === goal.x && ny === goal.y)) continue;
      const ng = current.g + tile.movementCostMilli;
      const known = bestG.get(nKey);
      const candidateParent = { x: current.x, y: current.y };
      if (known === undefined || ng < known) {
        bestG.set(nKey, ng);
        cameFrom.set(nKey, candidateParent);
        open.push({
          x: nx, y: ny, g: ng, h: heuristic(nx, ny), sequence: sequence++,
        });
      } else if (ng === known) {
        const existingParent = cameFrom.get(nKey);
        if (!existingParent || compareCoordYX(candidateParent, existingParent) < 0) {
          cameFrom.set(nKey, candidateParent);
        }
      }
    }
  }
  return {
    status: 'NO_PATH', route: [], costMilli: 0, expandedNodes, ...base,
  };
}

/** Route sah hanya untuk versi peta yang sama (§82.2 stale invalidation). */
export function isRouteCurrent(routeResult, map) {
  return !!routeResult && !!map
    && routeResult.mapId === map.id
    && routeResult.mapVersion === map.version
    && routeResult.status === 'FOUND';
}
