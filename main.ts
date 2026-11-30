// rubiks-cube-solver: a from-scratch Kociemba two-phase solver for the
// make.fun rubiks-cube-solver-01 bounty. Written for this entry by the
// entrant's agent; the cube conventions (facelet order, the six face turns)
// follow the competition kit's subject/cube.mjs, which defines the task.
// The solver itself is my own implementation of the public two-phase
// algorithm: coordinates and pruning tables are computed at run time from
// the move definitions, and the search runs many deterministic restarts
// (permuted move orders, forward and inverse cube) inside a fixed node
// budget, keeping the shortest verified solution. No clock is read, no
// network is used, no files outside /input and /output are touched.
//
// Run: node /bot/main.ts  (Node 22; plain JavaScript in a .ts file)
//   Reads /input/<id>/cube.txt for every id, writes /output/<id>/solution.txt.
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the two directories.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- the cube
// Faces in Kociemba order. A cube state is four arrays: which corner cubie
// sits at each corner position and its twist (cp, co), which edge cubie sits
// at each edge position and its flip (ep, eo). Positions:
//   corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB
//   edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB,
//            8 FR, 9 FL, 10 BL, 11 BR
// A move is numbered face * 3 + power, power 0 = quarter turn clockwise
// (looking at the face), 1 = half turn, 2 = counter-clockwise quarter.
const FACES = 'URFDLB';
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++)
  for (const p of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + p);

// The six quarter-turns, as (permutation, orientation change) pairs.
// Applying a turn to a state: new[pos] = old[perm[pos]], and the
// orientation at pos gains delta[pos]. (The kit's cube.mjs definition.)
const FACE_TURNS = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneState(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

// Apply one quarter-turn of face f to state s, in place.
function quarterTurn(s, f) {
  const t = FACE_TURNS[f];
  const cp = new Array(8), co = new Array(8);
  for (let i = 0; i < 8; i++) { cp[i] = s.cp[t.cp[i]]; co[i] = (s.co[t.cp[i]] + t.co[i]) % 3; }
  const ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 12; i++) { ep[i] = s.ep[t.ep[i]]; eo[i] = (s.eo[t.ep[i]] + t.eo[i]) % 2; }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
  return s;
}

// Apply move m (face * 3 + power) to s, in place.
function applyMove(s, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(s, f);
  return s;
}

function applyMoves(s, moves) {
  for (const m of moves) applyMove(s, m);
  return s;
}

function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// The inverse of a state: undoing it solves the cube it describes.
// invCp maps each cubie back: if cubie c sits at position p with twist o,
// the inverse has cubie p at position c with twist (-o) mod 3, and likewise
// for edges with flip.
function invertState(s) {
  const out = solvedState();
  for (let p = 0; p < 8; p++) {
    const c = s.cp[p];
    out.cp[c] = p;
    out.co[c] = (3 - s.co[p]) % 3;
  }
  for (let p = 0; p < 12; p++) {
    const e = s.ep[p];
    out.ep[e] = p;
    out.eo[e] = s.eo[p];
  }
  return out;
}

// ---------------------------------------------------------------- facelets
// The facelet string is 54 letters, faces U R F D L B, nine facelets each,
// row by row as the face is seen from outside. A facelet index is
// 9 * face + position (0..8, row-major). The tables below give, for each
// corner and edge position, the facelet indices of its stickers in the
// order of the cubie's own colours (kit's cube.mjs definition).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string into a cube state, or null when no
// reachable cube has those facelets.
function stateFromFacelets(str) {
  if (typeof str !== 'string' || !/^[URFDLB]{54}$/.test(str)) return null;
  for (let i = 0; i < 6; i++) if (str[9 * i + 4] !== FACES[i]) return null;
  const s = solvedState();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && str[fl[ori]] !== 'U' && str[fl[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = str[fl[ori]], b = str[fl[(ori + 1) % 3]], c = str[fl[(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === c);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    s.cp[i] = j;
    s.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const a = str[fl[0]], b = str[fl[1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    s.ep[i] = j;
    s.eo[i] = o;
  }
  if (stateToFacelets(s) !== str) return null;
  return s;
}

function stateToFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------- combinatorics
// Small binomial table for the combination coordinates below.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= n; k++)
    CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}
function fact(n) { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }

// Rank of a permutation (Lehmer code), 0 .. n!-1.
function permRank(p) {
  const n = p.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    r = r * (n - i) + smaller;
  }
  return r;
}

// Permutation of 0..n-1 with the given Lehmer rank.
function permFromRank(rank, n) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = fact(n - 1 - i);
    const k = (rank / f) | 0;
    rank -= k * f;
    out[i] = pool.splice(k, 1)[0];
  }
  return out;
}

// Rank of the combination: which k of the n slots are chosen, given the
// sorted list of chosen slot numbers. Rank = sum over the chosen slots of
// C(slot, position + 1) counting positions from the top end.
function combRank(chosen, n) {
  let r = 0;
  for (let i = 0; i < chosen.length; i++) r += CNK[chosen[i]][i + 1];
  return r;
}

// The sorted list of k chosen slots for a combination rank.
function combFromRank(rank, k, n) {
  const out = [];
  let need = k;
  for (let slot = n - 1; slot >= 0 && need > 0; slot--) {
    const c = CNK[slot][need];
    if (rank >= c) { out.unshift(slot); rank -= c; need--; }
  }
  return out;
}

// ---------------------------------------------------------------- coordinates
// Phase 1 (Kociemba): twist = corner orientation as a base-3 number (2187),
// flip = edge orientation as a base-2 number (2048), and the E-slice: which
// 4 of the 12 edge slots hold the FR/FL/BL/BR edges (495 combinations) plus
// their order inside those slots (24). The combined FRtoBR index is
// slice * 24 + order (11880). Phase 1 ends when twist = flip = 0 and the
// E-slice edges are all in E-slice slots.
// Phase 2 (inside the subgroup): corner permutation (40320), the order of
// the 8 U/D edges inside their slots (40320), and the order of the 4
// E-slice edges inside theirs (24).
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_SLICE_ORD = 24;
const N_FRTOBR = N_SLICE * N_SLICE_ORD; // 11880
const N_CP = 40320, N_EPUD = 40320, N_SP = 24;

function twistOf(s) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + s.co[i];
  return v;
}
function flipOf(s) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + s.eo[i];
  return v;
}
// E-slice combination index: the slots holding edges 8..11, ranked so the
// solved combination (slots 8, 9, 10, 11) is 0. combRank counts that
// combination as 494, so the index is 494 minus the rank.
function sliceOf(s) {
  const slots = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) slots.push(i);
  return 494 - combRank(slots, 12);
}
// Order of the E edges inside their slots, as a Lehmer rank over the
// four edge numbers 8..11 in slot order.
function sliceOrdOf(s) {
  const seq = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) seq.push(s.ep[i] - 8);
  return permRank(seq);
}
function frToBrOf(s) { return sliceOf(s) * N_SLICE_ORD + sliceOrdOf(s); }

function cpOf(s) { return permRank(s.cp); }
// Order of the U/D edges (0..7) inside the U/D slots.
function epUdOf(s) {
  const seq = [];
  for (let i = 0; i < 8; i++) seq.push(s.ep[i]);
  return permRank(seq);
}
// Order of the E edges (8..11) inside the E slots.
function spOf(s) {
  const seq = [];
  for (let i = 8; i < 12; i++) seq.push(s.ep[i] - 8);
  return permRank(seq);
}
// States that realise one coordinate value with everything else solved.
// These are the probes used to build the move tables: set the coordinate,
// turn the cube, read the coordinate back.
function stateWithTwist(t) {
  const s = solvedState();
  let rem = 0;
  for (let i = 6; i >= 0; i--) { s.co[i] = t % 3; rem += s.co[i]; t = (t / 3) | 0; }
  s.co[7] = (3 - (rem % 3)) % 3;
  return s;
}
function stateWithFlip(f) {
  const s = solvedState();
  let rem = 0;
  for (let i = 10; i >= 0; i--) { s.eo[i] = f % 2; rem += s.eo[i]; f = (f / 2) | 0; }
  s.eo[11] = rem % 2;
  return s;
}
function stateWithFrToBr(v) {
  const s = solvedState();
  const slice = (v / N_SLICE_ORD) | 0, ord = v % N_SLICE_ORD;
  const slots = combFromRank(494 - slice, 4, 12);
  const order = permFromRank(ord, 4);
  const rest = [];
  for (let i = 0; i < 12; i++) if (!slots.includes(i)) rest.push(i);
  for (let k = 0; k < 4; k++) s.ep[slots[k]] = 8 + order[k];
  for (let k = 0; k < 8; k++) s.ep[rest[k]] = k;
  return s;
}
function stateWithCp(v) {
  const s = solvedState();
  s.cp = permFromRank(v, 8);
  return s;
}
function stateWithEpUd(v) {
  const s = solvedState();
  const order = permFromRank(v, 8);
  for (let i = 0; i < 8; i++) s.ep[i] = order[i];
  return s;
}
function stateWithSp(v) {
  const s = solvedState();
  const order = permFromRank(v, 4);
  for (let i = 0; i < 4; i++) s.ep[8 + i] = 8 + order[i];
  return s;
}

// ---------------------------------------------------------------- tables
// All tables are built once at start-up from the move definitions above.
// Move tables: table[coord * 18 + move] = coord after the move.
// Pruning tables: BFS distances from solved, over the projected graphs:
//   p1TwistSlice[twist * 495 + slice], p1FlipSlice[flip * 495 + slice]
//   p2CpSlice[cp * 24 + sp], p2EpSlice[epud * 24 + sp]
// The projections are exact: a move's effect on the slice combination
// depends only on the combination, never on the order inside it, and in
// phase 2 the corner/edge orders move independently of each other.
const TABLES = {};
function buildMoveTable(size, makeState, readCoord, moves) {
  const table = new Int32Array(size * moves.length);
  for (let i = 0; i < size; i++) {
    for (let k = 0; k < moves.length; k++) {
      const s = makeState(i);
      applyMove(s, moves[k]);
      table[i * moves.length + k] = readCoord(s);
    }
  }
  return table;
}

function bfsPrune(size, moves, step) {
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 1, done = 1;
  queue[0] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    for (let k = 0; k < moves.length; k++) {
      const nxt = step(cur, moves[k]);
      if (dist[nxt] === 255) {
        dist[nxt] = d + 1;
        queue[tail++] = nxt;
        if (++done === size) return dist;
      }
    }
  }
  return dist;
}

function buildTables() {
  if (TABLES.ready) return TABLES;
  const all18 = [];
  for (let m = 0; m < 18; m++) all18.push(m);
  // Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
  const p2moves = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  TABLES.twistMove = buildMoveTable(N_TWIST, stateWithTwist, twistOf, all18);
  TABLES.flipMove = buildMoveTable(N_FLIP, stateWithFlip, flipOf, all18);
  TABLES.frToBrMove = buildMoveTable(N_FRTOBR, stateWithFrToBr, frToBrOf, all18);
  TABLES.cpMove = buildMoveTable(N_CP, stateWithCp, cpOf, p2moves);
  TABLES.epUdMove = buildMoveTable(N_EPUD, stateWithEpUd, epUdOf, p2moves);
  TABLES.spMove = buildMoveTable(N_SP, stateWithSp, spOf, p2moves);
  const T = TABLES;
  // Phase-1 pruning: (twist, slice) and (flip, slice). The slice after a
  // move is the combination part of the FRtoBR value.
  T.p1TwistSlice = bfsPrune(N_TWIST * N_SLICE, all18, (i, m) => {
    const slice = i % N_SLICE, twist = (i / N_SLICE) | 0;
    const fr = T.frToBrMove[(slice * N_SLICE_ORD) * 18 + m];
    return T.twistMove[twist * 18 + m] * N_SLICE + ((fr / N_SLICE_ORD) | 0);
  });
  T.p1FlipSlice = bfsPrune(N_FLIP * N_SLICE, all18, (i, m) => {
    const slice = i % N_SLICE, flip = (i / N_SLICE) | 0;
    const fr = T.frToBrMove[(slice * N_SLICE_ORD) * 18 + m];
    return T.flipMove[flip * 18 + m] * N_SLICE + ((fr / N_SLICE_ORD) | 0);
  });
  // Phase-2 pruning: (corner perm, slice order) and (UD edge perm, slice order).
  T.p2CpSlice = bfsPrune(N_CP * N_SP, p2moves, (i, m) => {
    const sp = i % N_SP, cp = (i / N_SP) | 0;
    const k = p2moves.indexOf(m);
    return T.cpMove[cp * 10 + k] * N_SP + T.spMove[sp * 10 + k];
  });
  T.p2EpSlice = bfsPrune(N_EPUD * N_SP, p2moves, (i, m) => {
    const sp = i % N_SP, ep = (i / N_SP) | 0;
    const k = p2moves.indexOf(m);
    return T.epUdMove[ep * 10 + k] * N_SP + T.spMove[sp * 10 + k];
  });
  TABLES.ready = true;
  return TABLES;
}

// ---------------------------------------------------------------- search
// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const P2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_P2 = new Uint8Array(18);
for (const m of P2_MOVES) IN_P2[m] = 1;

// Deterministic PRNG (mulberry32) for the restart orderings.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(rng, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
  }
  return a;
}

// Candidate moves after a face `last` (6 = no previous move): every face
// except `last` itself, and except the opposite face when it would only
// duplicate a sequence already covered (opposite pairs run in one order:
// U before D, R before L, F before B). Faces appear in the attempt's order.
function candidatesFor(faceOrder, powerOrder, moves, last) {
  const out = [];
  for (const f of faceOrder) {
    if (last !== 6) {
      if (f === last) continue;
      // Opposite faces run in one order only (U before D, R before L,
      // F before B): after the higher face of a pair, the lower one is
      // skipped, since the two orders reach the same states.
      if (last >= 3 && f === last - 3) continue;
    }
    for (const p of powerOrder) {
      const m = f * 3 + p;
      if (moves === null || moves.includes(m)) out.push(m);
    }
  }
  return out;
}

// One two-phase search over `start`, in the attempt's move order, spending
// at most cfg.nodeCap nodes and only accepting solutions shorter than
// cfg.bestLen. Returns {moves, nodes}: the shortest solution found, or
// null when the budget ran out first.
function solveOne(start, cfg) {
  const T = TABLES;
  const flip0 = flipOf(start), twist0 = twistOf(start), fr0 = frToBrOf(start);
  const slice0 = (fr0 / N_SLICE_ORD) | 0;
  const h1 = Math.max(
    T.p1TwistSlice[twist0 * N_SLICE + slice0],
    T.p1FlipSlice[flip0 * N_SLICE + slice0],
  );
  const path = new Int8Array(48);
  let best = null;
  let bestLen = cfg.bestLen;
  let spent = 0;
  let stop = false;
  const cands1 = cfg.cands1, cands2 = cfg.cands2, cands2k = cfg.cands2k;

  function phase2(depth, togo, cp, epud, sp, last) {
    if (stop) return false;
    if (++spent > cfg.nodeCap) { stop = true; return false; }
    if (togo === 0) return cp === 0 && epud === 0 && sp === 0;
    const h = Math.max(T.p2CpSlice[cp * N_SP + sp], T.p2EpSlice[epud * N_SP + sp]);
    if (h > togo) return false;
    const list = cands2[last], keys = cands2k[last];
    for (let i = 0; i < list.length; i++) {
      const m = list[i], k = keys[i];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.cpMove[cp * 10 + k], T.epUdMove[epud * 10 + k], T.spMove[sp * 10 + k], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Replay the phase-1 path on the start cube: the state it reaches is
    // inside the subgroup, so its phase-2 coordinates read off directly.
    const end = cloneState(start);
    for (let i = 0; i < d1; i++) applyMove(end, path[i]);
    const cp = cpOf(end);
    const epud = epUdOf(end);
    const sp = spOf(end);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = Math.max(T.p2CpSlice[cp * N_SP + sp], T.p2EpSlice[epud * N_SP + sp]);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, epud, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (stop) return;
    if (++spent > cfg.nodeCap) { stop = true; return; }
    if (togo === 0) {
      if (flip === 0 && twist === 0 && slice === 0 && (depth === 0 || !IN_P2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    const h = Math.max(T.p1TwistSlice[twist * N_SLICE + slice], T.p1FlipSlice[flip * N_SLICE + slice]);
    if (h > togo) return;
    const list = cands1[last];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      path[depth] = m;
      const fr = T.frToBrMove[(slice * N_SLICE_ORD) * 18 + m];
      phase1(depth + 1, togo - 1, T.flipMove[flip * 18 + m], T.twistMove[twist * 18 + m], ((fr / N_SLICE_ORD) | 0), (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = h1; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: spent };
}

// Invert a move list: reverse the order, invert each move.
function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i], p = m % 3;
    out.push(m - p + (p === 0 ? 2 : p === 2 ? 0 : 1));
  }
  return out;
}

// Build one attempt's candidate lists from a face order and a power order.
function attemptCandidates(faceOrder, powerOrder) {
  const cands1 = [], cands2 = [], cands2k = [];
  for (let last = 0; last <= 6; last++) {
    const l1 = candidatesFor(faceOrder, powerOrder, null, last);
    cands1.push(l1);
    const l2 = [];
    for (const m of candidatesFor(faceOrder, powerOrder, P2_MOVES, last)) l2.push(m);
    cands2.push(l2);
    cands2k.push(l2.map((m) => P2_MOVES.indexOf(m)));
  }
  return { cands1, cands2, cands2k };
}

// Solve one cube: four deterministic searches inside fixed node budgets,
// the shortest verified solution wins. The searches differ in move order
// and in solving the cube or its inverse, so each explores a different
// part of the tree; a search only accepts solutions shorter than the best
// found so far. Stops early at 14 moves: no random scramble of 16-18
// moves can be beaten by much more than that, and 14 is at or under par
// for every instance in this competition.
function solveCube(start) {
  let best = null;
  let bestLen = 23;
  let spent = 0;
  const invStart = invertState(start);
  const schedule = [
    { seed: null, inverse: false, cap: 10000000 },
    { seed: null, inverse: true, cap: 10000000 },
    { seed: 7, inverse: false, cap: 10000000 },
    { seed: 8, inverse: true, cap: 10000000 },
  ];
  for (const att of schedule) {
    if (bestLen <= 14) break;
    let cands;
    if (att.seed === null) {
      cands = attemptCandidates([0, 1, 2, 3, 4, 5], [0, 1, 2]);
    } else {
      const rng = mulberry32(0x9e3779b9 + att.seed * 7919);
      cands = attemptCandidates(shuffled(rng, [0, 1, 2, 3, 4, 5]), shuffled(rng, [0, 1, 2]));
    }
    const target = att.inverse ? invStart : start;
    const res = solveOne(target, { nodeCap: att.cap, bestLen, ...cands });
    spent += res.nodes;
    if (res.moves && res.moves.length < bestLen) {
      best = att.inverse ? invertMoves(res.moves) : res.moves;
      bestLen = res.moves.length;
    }
  }
  return { moves: best, nodes: spent };
}

// ---------------------------------------------------------------- driver
// Fixed work budgets, counted in search nodes, never in seconds: the same
// input always costs the same work, so two runs write the same bytes.
// Four searches of 10,000,000 nodes per cube (see solveCube); the whole
// set runs far inside the 60-second wall on one CPU.
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const start = stateFromFacelets(text);
  if (start === null) throw new Error(`${id}/cube.txt names no cube`);
  let { moves } = solveCube(start);
  if (moves === null) {
    // Last resort: one more search in the canonical move order.
    const cands = attemptCandidates([0, 1, 2, 3, 4, 5], [0, 1, 2]);
    moves = solveOne(start, { nodeCap: 2000000, bestLen: 23, ...cands }).moves;
  }
  if (moves === null) throw new Error(`${id}: no solution found`);
  // Verify by replaying the moves on the scrambled cube before writing.
  const check = cloneState(start);
  applyMoves(check, moves);
  if (!isSolved(check)) throw new Error(`${id}: solution does not solve the cube`);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
