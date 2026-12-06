// Rubik's Cube solver — Kociemba two-phase, written from scratch in this session.
//
// One program answers 10 scrambled cubes (Kociemba facelet strings, faces U R F D L B)
// with short move strings in the half-turn metric. Method:
//   * Phase 1: reach the subgroup G1 = <U, D, R2, L2, F2, B2> (all corners and edges
//     oriented, UD-slice edges in the slice), guided by pruning tables for
//     (twist, slice), (flip, slice) and (twist, flip) built by breadth-first
//     search at start-up.
//   * Phase 2: solve inside G1 with only U, D, R2, L2, F2, B2 moves, guided by
//     pruning tables for corner permutation and (edge permutation, slice permutation).
//   * Iterative deepening over the phase-1 depth: the phase-1 bound grows from
//     the phase-1 heuristic, so it stays tight and the search tree stays small;
//     every G1 state first reached at that bound is completed by phase 2, whose
//     own bound grows from the phase-2 heuristic, so each completion found is
//     the shortest for its state. The best total found is kept.
// Everything is deterministic: search budgets are node counts, never wall-clock
// time, so two runs write identical bytes. Plain JavaScript only (Node 22
// type-stripping, erasable syntax).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- the cube ----------
// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge slots:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// Basic face turns (clockwise quarter turn seen from outside that face): for each
// face, the permutation of the slots and the orientation change. Faces U R F D L B.
const BCP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BCO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
// Facelet slots of each corner / edge (Kociemba order: faces U R F D L B, 9 each).
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face
// Phase-2 moves (U, U2, U', D, D2, D', R2, L2, F2, B2) as 18-move numbers.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  const row = new Array(13).fill(0);
  for (let k = 0; k <= n; k++) row[k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
  CNK.push(row);
}
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------- facelet string <-> cubie state ----------
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CF[i][(ori + 1) % 3]];
    const col2 = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === s[CF[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]];
    const b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EC.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CF[i][(n + c.co[i]) % 3]] = CC[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EF[i][(n + c.eo[i]) % 2]] = EC[c.ep[i]][n];
  return out.join('');
}

// Applies one face turn (face f, times quarter turns) to cubie arrays, in place.
export function turnCubie(cp, co, ep, eo, f, times) {
  const bcp = BCP[f];
  const bco = BCO[f];
  const bep = BEP[f];
  const beo = BEO[f];
  for (let t = 0; t < times; t++) {
    const ncp = new Array(8);
    const nco = new Array(8);
    const nep = new Array(12);
    const neo = new Array(12);
    for (let i = 0; i < 8; i++) {
      ncp[i] = cp[bcp[i]];
      nco[i] = (co[bcp[i]] + bco[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      nep[i] = ep[bep[i]];
      neo[i] = (eo[bep[i]] + beo[i]) % 2;
    }
    for (let i = 0; i < 8; i++) {
      cp[i] = ncp[i];
      co[i] = nco[i];
    }
    for (let i = 0; i < 12; i++) {
      ep[i] = nep[i];
      eo[i] = neo[i];
    }
  }
}

// Applies move number m (0..17: face*3 + power, power 0/1/2 = 1/2/3 quarter turns).
export function applyMoveCubie(cp, co, ep, eo, m) {
  turnCubie(cp, co, ep, eo, (m / 3) | 0, (m % 3) + 1);
}

// ---------- coordinates ----------
// twist: corner orientation, co[0..6] as base-3 digits (co[7] fixed by the sum).
export function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
export function twistToCo(t, co) {
  let s = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}
// flip: edge orientation, eo[0..10] as bits (eo[11] fixed by the parity).
export function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
export function flipToEo(f, eo) {
  let s = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f & 1;
    s += eo[i];
    f >>= 1;
  }
  eo[11] = s & 1;
}
// slice: the 4 positions of the UD-slice edges (FR, FL, BL, BR = edges 8..11)
// among the 12 edge slots, as a combination index 0..494. The positions are
// counted from the far end so the solved cube (slice edges at slots 8..11) is 0.
export function sliceOf(ep) {
  let idx = 0;
  let x = 0;
  for (let j = 11; j >= 0; j--) {
    if (ep[j] >= 8) {
      idx += CNK[11 - j][x + 1];
      x++;
    }
  }
  return idx;
}
export function sliceToPositions(s) {
  // r[i] = 11 - p[3-i] for the ascending slice positions p; index = sum C(r[i], i+1).
  const r = [0, 0, 0, 0];
  for (let x = 3; x >= 0; x--) {
    let p = 11;
    while (p > 0 && CNK[p][x + 1] > s) p--;
    r[x] = p;
    s -= CNK[p][x + 1];
  }
  return [11 - r[3], 11 - r[2], 11 - r[1], 11 - r[0]];
}
export function sliceToEp(s, ep) {
  const pos = sliceToPositions(s);
  let ni = 0;
  let si = 0;
  for (let j = 0; j < 12; j++) {
    if (si < 4 && pos[si] === j) {
      ep[j] = 8 + si;
      si++;
    } else {
      ep[j] = ni;
      ni++;
    }
  }
}
// corner permutation: factorial number system over cp[0..7].
export function cpermOf(cp) {
  let p = 0;
  for (let i = 0; i < 7; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) c++;
    p = p * (8 - i) + c;
  }
  return p;
}
export function cpermToCp(p, cp) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const c = (p / f) | 0;
    p %= f;
    cp[i] = avail[c];
    avail.splice(c, 1);
  }
}
// edge permutation of the 8 non-slice edges (positions 0..7), factorial system.
export function eperm8Of(ep) {
  let p = 0;
  for (let i = 0; i < 7; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) c++;
    p = p * (8 - i) + c;
  }
  return p;
}
export function eperm8ToEp(v, ep) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const c = (v / f) | 0;
    v %= f;
    ep[i] = avail[c];
    avail.splice(c, 1);
  }
  for (let i = 8; i < 12; i++) ep[i] = i;
}
// permutation of the 4 slice edges (positions 8..11), factorial system.
export function spermOf(ep) {
  let p = 0;
  for (let i = 0; i < 3; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) c++;
    p = p * (4 - i) + c;
  }
  return p;
}
export function spermToEp(v, ep) {
  for (let i = 0; i < 8; i++) ep[i] = i;
  const avail = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const c = (v / f) | 0;
    v %= f;
    ep[8 + i] = 8 + avail[c];
    avail.splice(c, 1);
  }
}

// ---------- move tables (built once at start-up) ----------
const TW_N = 2187;
const FL_N = 2048;
const SL_N = 495;
const CP_N = 40320;
const EP_N = 40320;
const SP_N = 24;

export let twistMove;
export let flipMove;
export let sliceMove;
export let cpMove; // phase-2 moves only (10)
export let epMove;
export let spMove;
// Combined slot permutation of each of the 18 moves (face turn repeated 1-3 times),
// used to maintain the cubie permutation while searching phase 1.
const MCP = [];
const MEP = [];
for (let m = 0; m < 18; m++) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let t = 0; t < times; t++) {
    const ncp = new Array(8);
    const nep = new Array(12);
    for (let i = 0; i < 8; i++) ncp[i] = cp[BCP[f][i]];
    for (let i = 0; i < 12; i++) nep[i] = ep[BEP[f][i]];
    for (let i = 0; i < 8; i++) cp[i] = ncp[i];
    for (let i = 0; i < 12; i++) ep[i] = nep[i];
  }
  MCP.push(cp);
  MEP.push(ep);
}

export function buildMoveTables() {
  twistMove = new Uint16Array(TW_N * 18);
  flipMove = new Uint16Array(FL_N * 18);
  sliceMove = new Uint16Array(SL_N * 18);
  cpMove = new Uint16Array(CP_N * 10);
  epMove = new Uint16Array(EP_N * 10);
  spMove = new Uint16Array(SP_N * 10);
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const wcp = [0, 0, 0, 0, 0, 0, 0, 0];
  const wco = [0, 0, 0, 0, 0, 0, 0, 0];
  const wep = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const weo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const resetBase = () => {
    for (let i = 0; i < 8; i++) {
      cp[i] = i;
      co[i] = 0;
    }
    for (let i = 0; i < 12; i++) {
      ep[i] = i;
      eo[i] = 0;
    }
  };
  const applyToWork = (m) => {
    for (let i = 0; i < 8; i++) {
      wcp[i] = cp[i];
      wco[i] = co[i];
    }
    for (let i = 0; i < 12; i++) {
      wep[i] = ep[i];
      weo[i] = eo[i];
    }
    applyMoveCubie(wcp, wco, wep, weo, m);
  };
  for (let v = 0; v < TW_N; v++) {
    resetBase();
    twistToCo(v, co);
    for (let m = 0; m < 18; m++) {
      applyToWork(m);
      twistMove[v * 18 + m] = twistOf(wco);
    }
  }
  for (let v = 0; v < FL_N; v++) {
    resetBase();
    flipToEo(v, eo);
    for (let m = 0; m < 18; m++) {
      applyToWork(m);
      flipMove[v * 18 + m] = flipOf(weo);
    }
  }
  for (let v = 0; v < SL_N; v++) {
    resetBase();
    sliceToEp(v, ep);
    for (let m = 0; m < 18; m++) {
      applyToWork(m);
      sliceMove[v * 18 + m] = sliceOf(wep);
    }
  }
  for (let v = 0; v < CP_N; v++) {
    resetBase();
    cpermToCp(v, cp);
    for (let k = 0; k < 10; k++) {
      applyToWork(P2[k]);
      cpMove[v * 10 + k] = cpermOf(wcp);
    }
  }
  for (let v = 0; v < EP_N; v++) {
    resetBase();
    eperm8ToEp(v, ep);
    for (let k = 0; k < 10; k++) {
      applyToWork(P2[k]);
      epMove[v * 10 + k] = eperm8Of(wep);
    }
  }
  for (let v = 0; v < SP_N; v++) {
    resetBase();
    spermToEp(v, ep);
    for (let k = 0; k < 10; k++) {
      applyToWork(P2[k]);
      spMove[v * 10 + k] = spermOf(wep);
    }
  }
}

// ---------- pruning tables (breadth-first search from solved, built once) ----------
// tsPrun[slice*2187 + twist]: exact phase-1 distance in the (slice, twist) space.
// fsPrun[slice*2048 + flip]:  exact phase-1 distance in the (slice, flip) space.
// tfPrun[twist*2048 + flip]:  exact phase-1 distance in the (twist, flip) space.
// cpPrun[corner perm]:       exact phase-2 distance of the corner permutation alone.
// epsPrun[edgePerm*24 + slicePerm]: exact phase-2 distance of the edges alone.
export let tsPrun;
export let fsPrun;
export let tfPrun;
export let cpPrun;
export let epsPrun;

function bfsPrun(size, nMoves, nextFn) {
  const prun = new Int8Array(size).fill(-1);
  const q = new Int32Array(size);
  let head = 0;
  let tail = 0;
  prun[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = nextFn(s, m);
      if (prun[ns] < 0) {
        prun[ns] = d + 1;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

export function buildPrunTables() {
  tsPrun = bfsPrun(SL_N * TW_N, 18, (s, m) => {
    const sl = (s / TW_N) | 0;
    const tw = s % TW_N;
    return sliceMove[sl * 18 + m] * TW_N + twistMove[tw * 18 + m];
  });
  fsPrun = bfsPrun(SL_N * FL_N, 18, (s, m) => {
    const sl = (s / FL_N) | 0;
    const fl = s % FL_N;
    return sliceMove[sl * 18 + m] * FL_N + flipMove[fl * 18 + m];
  });
  tfPrun = bfsPrun(TW_N * FL_N, 18, (s, m) => {
    const tw = (s / FL_N) | 0;
    const fl = s % FL_N;
    return twistMove[tw * 18 + m] * FL_N + flipMove[fl * 18 + m];
  });
  cpPrun = bfsPrun(CP_N, 10, (s, k) => cpMove[s * 10 + k]);
  epsPrun = bfsPrun(EP_N * SP_N, 10, (s, k) => {
    const ep8 = (s / SP_N) | 0;
    const sp = s % SP_N;
    return epMove[ep8 * 10 + k] * SP_N + spMove[sp * 10 + k];
  });
}

// Phase-1 heuristic: the best (largest) of the three exact subspace distances.
function h1Of(tw, fl, sl) {
  const a = tsPrun[sl * 2187 + tw];
  const b = fsPrun[sl * 2048 + fl];
  const c = tfPrun[tw * 2048 + fl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// ---------- two-phase search ----------
// Budgets are node counts only: deterministic across runs and machines.
const TOTAL_NODES = 12000000;

let NODES = 0; // nodes used by the current attempt
let CAP = 0; // node cap of the current attempt
let ABORT = false; // true when the cap was hit (search incomplete)
let P2NODES = 0; // phase-2 nodes used by the current state
let P2CAP = 20000; // per-state phase-2 node cap (abandon the state, not the solve)
let P2ABORT = false; // true when the per-state cap was hit
// Per-depth scratch for move ordering (most promising move first).
const S1M = [];
const S1H = [];
const S2M = [];
const S2H = [];
for (let d = 0; d < 40; d++) {
  S1M.push(new Array(18));
  S1H.push(new Array(18));
  S2M.push(new Array(10));
  S2H.push(new Array(10));
}
let PATH = new Array(40); // move numbers on the current search path
let BEST = null; // best solution found (array of move numbers)
let BESTLEN = 99;
// Cubie permutations per phase-1 depth, maintained incrementally so that a
// phase-1 node inside G1 can start phase 2 immediately.
const CPD = [];
const EPD = [];
for (let d = 0; d < 40; d++) {
  CPD.push(new Array(8));
  EPD.push(new Array(12));
}

function phase2(cp, ep8, sp, depth, maxDepth, lastFace, prevFace, p1depth) {
  if (ABORT || P2ABORT) return false;
  NODES++;
  P2NODES++;
  if (NODES >= CAP) {
    ABORT = true;
    return false;
  }
  if (P2NODES >= P2CAP) {
    P2ABORT = true;
    return false;
  }
  if (cp === 0 && ep8 === 0 && sp === 0) {
    BEST = PATH.slice(0, p1depth + depth);
    BESTLEN = p1depth + depth;
    return true;
  }
  if (depth >= maxDepth) return false;
  const h = cpPrun[cp] > epsPrun[ep8 * 24 + sp] ? cpPrun[cp] : epsPrun[ep8 * 24 + sp];
  if (depth + h > maxDepth) return false;
  // Collect the moves that can still reach the bound, most promising first
  // (smallest child heuristic): the dive then follows the steepest descent,
  // so the first solution found is close to the shortest for this state.
  const cm = S2M[depth];
  const ch = S2H[depth];
  let nc = 0;
  for (let k = 0; k < 10; k++) {
    const m = P2[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (face === prevFace && lastFace === OPP[face]) continue;
    const ncp = cpMove[cp * 10 + k];
    const nep8 = epMove[ep8 * 10 + k];
    const nsp = spMove[sp * 10 + k];
    const hh = cpPrun[ncp] > epsPrun[nep8 * 24 + nsp] ? cpPrun[ncp] : epsPrun[nep8 * 24 + nsp];
    if (depth + 1 + hh > maxDepth) continue;
    cm[nc] = k;
    ch[nc] = hh;
    nc++;
  }
  for (let i = 1; i < nc; i++) {
    const kk = cm[i];
    const hh = ch[i];
    let j = i - 1;
    while (j >= 0 && ch[j] > hh) {
      cm[j + 1] = cm[j];
      ch[j + 1] = ch[j];
      j--;
    }
    cm[j + 1] = kk;
    ch[j + 1] = hh;
  }
  for (let i = 0; i < nc; i++) {
    const k = cm[i];
    const m = P2[k];
    const face = (m / 3) | 0;
    const ncp = cpMove[cp * 10 + k];
    const nep8 = epMove[ep8 * 10 + k];
    const nsp = spMove[sp * 10 + k];
    PATH[p1depth + depth] = m;
    if (phase2(ncp, nep8, nsp, depth + 1, maxDepth, face, lastFace, p1depth)) return true;
    if (ABORT || P2ABORT) return false;
  }
  return false;
}

function phase1(tw, fl, sl, depth, bound, lastFace, prevFace) {
  if (ABORT) return;
  NODES++;
  if (NODES >= CAP) {
    ABORT = true;
    return;
  }
  if (tw === 0 && fl === 0 && sl === 0) {
    // Inside G1. A state at depth < bound was already completed at the
    // iteration whose bound equalled its depth, so only complete it here
    // when first reached at this bound.
    if (depth === bound) tryPhase2(depth);
    if (ABORT) return;
  }
  if (depth >= bound) return;
  const h = h1Of(tw, fl, sl);
  if (depth + h > bound) return;
  // Collect the moves that can still reach the bound, most promising first.
  const cm = S1M[depth];
  const ch = S1H[depth];
  let nc = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (face === prevFace && lastFace === OPP[face]) continue;
    const ntw = twistMove[tw * 18 + m];
    const nfl = flipMove[fl * 18 + m];
    const nsl = sliceMove[sl * 18 + m];
    const hh = h1Of(ntw, nfl, nsl);
    if (depth + 1 + hh > bound) continue;
    cm[nc] = m;
    ch[nc] = hh;
    nc++;
  }
  for (let i = 1; i < nc; i++) {
    const mm = cm[i];
    const hh = ch[i];
    let j = i - 1;
    while (j >= 0 && ch[j] > hh) {
      cm[j + 1] = cm[j];
      ch[j + 1] = ch[j];
      j--;
    }
    cm[j + 1] = mm;
    ch[j + 1] = hh;
  }
  for (let i = 0; i < nc; i++) {
    const m = cm[i];
    const face = (m / 3) | 0;
    const ntw = twistMove[tw * 18 + m];
    const nfl = flipMove[fl * 18 + m];
    const nsl = sliceMove[sl * 18 + m];
    const mc = MCP[m];
    const me = MEP[m];
    const pc = CPD[depth];
    const pe = EPD[depth];
    const nc2 = CPD[depth + 1];
    const ne = EPD[depth + 1];
    for (let j = 0; j < 8; j++) nc2[j] = pc[mc[j]];
    for (let j = 0; j < 12; j++) ne[j] = pe[me[j]];
    PATH[depth] = m;
    phase1(ntw, nfl, nsl, depth + 1, bound, face, lastFace);
    if (ABORT) return;
  }
}

// Completes a phase-1 state (its cubie permutation is maintained in CPD/EPD at
// this depth) with phase 2, looking only for a total shorter than the best so
// far (or any solution when none exists yet). Only a tight probe is run: the
// phase-2 bound is the best-total limit, but never more than the heuristic
// plus PROBE_SLACK. A state whose completion is that short is what improves
// the total by a lot; a state needing a longer completion is skipped cheaply
// (its search tree at a tight bound is small), so the budget visits many more
// states instead of being spent proving mediocre states have no short finish.
const PROBE_SLACK = 4;
function tryPhase2(depth) {
  const cp = cpermOf(CPD[depth]);
  const ep8 = eperm8Of(EPD[depth]);
  const sp = spermOf(EPD[depth]);
  const h2 = cpPrun[cp] > epsPrun[ep8 * 24 + sp] ? cpPrun[cp] : epsPrun[ep8 * 24 + sp];
  const limit = BEST === null ? 22 - depth : BESTLEN - 1 - depth;
  if (h2 > limit) return;
  const lastFace = depth > 0 ? (PATH[depth - 1] / 3) | 0 : -1;
  const prevFace = depth > 1 ? (PATH[depth - 2] / 3) | 0 : -1;
  P2NODES = 0;
  P2ABORT = false;
  if (!phase2(cp, ep8, sp, 0, Math.min(limit, h2 + PROBE_SLACK), lastFace, prevFace, depth)) return;
  // Shorten the completion just found, one move at a time: each attempt that
  // succeeds is a cheap dive, and the one that fails proves this state cannot
  // do shorter. Only runs for the few states that improve the best total.
  while (!ABORT && !P2ABORT) {
    const cur = BESTLEN - depth;
    if (cur <= h2) break;
    if (!phase2(cp, ep8, sp, 0, cur - 1, lastFace, prevFace, depth)) break;
  }
}

// Solves one cube. budget is the node budget for this cube.
// Returns { moves, used } with moves an array of move numbers (or null).
// Search plan (nested iterative deepening, all budgets in nodes):
//   * Phase 1 is searched by IDA*: its depth bound grows from the phase-1
//     heuristic, so the bound stays tight and the tree stays small. Every
//     G1 state first reached at that bound is completed by phase 2, with one
//     depth-first search bounded by the best total so far (and a per-state
//     node cap). The best total found is kept.
export function solveCube(facelets, budget) {
  const c = fromFacelets(facelets);
  if (!c) return { moves: null, used: 0 };
  const tw0 = twistOf(c.co);
  const fl0 = flipOf(c.eo);
  const sl0 = sliceOf(c.ep);
  for (let i = 0; i < 8; i++) CPD[0][i] = c.cp[i];
  for (let i = 0; i < 12; i++) EPD[0][i] = c.ep[i];
  BEST = null;
  BESTLEN = 99;
  NODES = 0;
  CAP = budget;
  ABORT = false;
  const h1 = h1Of(tw0, fl0, sl0);
  for (let b1 = h1; b1 <= 13; b1++) {
    if (BEST !== null && b1 >= BESTLEN) break;
    if (ABORT) break;
    phase1(tw0, fl0, sl0, 0, b1, -1, -1);
  }
  return { moves: BEST, used: NODES };
}

export function totalNodeBudget() {
  return TOTAL_NODES;
}

// ================= driver (entry point) =================
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPrunTables();

const ids = readdirSync(I, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
let pool = TOTAL_NODES;
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  const budget = Math.floor(pool / (ids.length - i));
  let moves = null;
  let used = 0;
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const r = solveCube(facelets, budget);
    moves = r.moves;
    used = r.used;
  } catch {
    moves = null;
  }
  pool -= used;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves === null ? '\n' : moves.map(moveName).join(' ') + '\n');
}
