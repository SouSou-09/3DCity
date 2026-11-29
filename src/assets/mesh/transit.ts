import { MeshBuilder, V3 } from './builder';
import { CAR_SIZE, block, part, shell, skin, wheel } from './vehicles';

const PAINT = 'vehicle/paint';
const GLASS = 'vehicle/glass';
const STEEL = 'vehicle/steel';
const FLOOR = 'vehicle/transit-floor';
const SEAT = 'vehicle/transit-seat';
const SIGN = 'vehicle/dest-sign';

/** Where a passenger goes in a bus or a railcar: the foot of the seat (or the spot to stand on) and the way they face, in the model's frame. */
export interface TransitPlace {
  x: number;
  y: number;
  z: number;
  fx: number;
  fz: number;
  stand?: boolean;
}
export interface TransitSpec {
  kind: 'bus' | 'train';
  len: number;
  wid: number;
  hgt: number;
  places: TransitPlace[];
}
/** The buses and railcars by model id, with where their passengers sit and stand. */
export const TRANSIT = new Map<string, TransitSpec>();

type Hole = { x0: number; x1: number; y0: number; y1: number; glass: boolean };
/**
 * One side of a body from x0 to x1 and y0 to y1 with its windows and doors cut out, at z = sd * hw.
 * The outside is `mat`, the inside a lining; the panes face both ways.
 */
function wall(b: MeshBuilder, mat: string, sd: number, hw: number, x0: number, x1: number, y0: number, y1: number, holes: Hole[]): void {
  const z = sd * hw;
  const zi = sd * (hw - 0.04);
  const out = (xa: number, xb: number, ya: number, yb: number): void => {
    if (xb - xa < 1e-3 || yb - ya < 1e-3) return;
    skin(b, mat, [[xa, ya, z], [xb, ya, z], [xb, yb, z], [xa, yb, z]], sd > 0 ? 'right' : 'left');
    part(b, 'liner', [[xa, ya, zi], [xb, ya, zi], [xb, yb, zi], [xa, yb, zi]], sd > 0 ? 'left' : 'right');
  };
  const hs = [...holes].sort((p, q) => p.x0 - q.x0);
  let x = x0;
  for (const h of hs) {
    out(x, h.x0, y0, y1);
    out(h.x0, h.x1, y0, h.y0);
    out(h.x0, h.x1, h.y1, y1);
    const pts: [V3, V3, V3, V3] = [[h.x0, h.y0, sd * (hw - 0.02)], [h.x1, h.y0, sd * (hw - 0.02)], [h.x1, h.y1, sd * (hw - 0.02)], [h.x0, h.y1, sd * (hw - 0.02)]];
    if (h.glass) for (const q of [1, -1]) skin(b, GLASS, pts, [0, 0, sd * q]);
    else part(b, 'dark', pts, sd > 0 ? 'right' : 'left');
    x = h.x1;
  }
  out(x, x1, y0, y1);
}
/** Panes between x0 and x1, about `step` apart, leaving out the doors. */
function panes(x0: number, x1: number, step: number, y0: number, y1: number, doors: [number, number][]): Hole[] {
  const out: Hole[] = [];
  const cuts = [x0, ...doors.flat().filter((d) => d > x0 && d < x1), x1].sort((a, c) => a - c);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, c] = [cuts[i], cuts[i + 1]];
    if (doors.some(([d0, d1]) => a >= d0 - 1e-6 && c <= d1 + 1e-6)) continue;
    const n = Math.max(1, Math.round((c - a) / step));
    const w = (c - a) / n;
    for (let k = 0; k < n; k++) if (w > 0.35) out.push({ x0: a + k * w + 0.07, x1: a + (k + 1) * w - 0.07, y0, y1, glass: true });
  }
  return out;
}
const sign = (b: MeshBuilder, x: number, y: number, w: number, h: number, dir: 1 | -1, zc = 0, side = 0): void => {
  const p = b.part(SIGN);
  const uv: [number, number][] = [[0, 0], [p.mw, 0], [p.mw, p.mh], [0, p.mh]];
  if (side) {
    const z = side * zc;
    const [xa, xb] = side > 0 ? [x - w / 2, x + w / 2] : [x + w / 2, x - w / 2];
    b.quadFacing(SIGN, [xa, y - h / 2, z], [xb, y - h / 2, z], [xb, y + h / 2, z], [xa, y + h / 2, z], [0, 0, side], uv);
    return;
  }
  const [za, zb] = dir > 0 ? [w / 2, -w / 2] : [-w / 2, w / 2];
  b.quadFacing(SIGN, [x, y - h / 2, za], [x, y - h / 2, zb], [x, y + h / 2, zb], [x, y + h / 2, za], [dir, 0, 0], uv);
};

interface BusOpts {
  len: number;
  wid: number;
  hgt: number;
  wheelR: number;
  axles: [number, number];
  /** Doors on the kerb side (+z), from x0 to x1. */
  doors: [number, number][];
}
/** A low-floor bus, nose to +x, standing on the ground; its doors are on the right, the driver sits on the left. */
function bus(b: MeshBuilder, o: BusOpts): TransitPlace[] {
  const [L, hw, H] = [o.len / 2, o.wid / 2, o.hgt];
  const [clear, fl, sill, head] = [0.3, 0.36, 1.08, H - 0.42];
  const places: TransitPlace[] = [];
  // Sides: the windows, and on the right the glazed doors down to the floor.
  for (const sd of [1, -1]) {
    const doors = sd > 0 ? o.doors : [];
    const holes = panes(-L + 0.35, L - 0.25, 1.45, sill, head, doors);
    for (const [d0, d1] of doors) holes.push({ x0: d0 + 0.04, x1: d1 - 0.04, y0: fl + 0.04, y1: head + 0.08, glass: true });
    wall(b, PAINT, sd, hw, -L, L, clear, H - 0.04, holes);
    for (const [d0, d1] of doors) part(b, 'black', [[(d0 + d1) / 2 - 0.02, fl, sd * (hw + 0.003)], [(d0 + d1) / 2 + 0.02, fl, sd * (hw + 0.003)], [(d0 + d1) / 2 + 0.02, head + 0.08, sd * (hw + 0.003)], [(d0 + d1) / 2 - 0.02, head + 0.08, sd * (hw + 0.003)]], 'right');
    // The black band the windows sit in, and the route number over the front door.
    part(b, 'black', [[-L + 0.3, sill - 0.05, sd * (hw + 0.004)], [L - 0.2, sill - 0.05, sd * (hw + 0.004)], [L - 0.2, sill, sd * (hw + 0.004)], [-L + 0.3, sill, sd * (hw + 0.004)]], sd > 0 ? 'right' : 'left');
    if (sd > 0) sign(b, L - 2.2, head + 0.2, 1.3, 0.2, 1, hw + 0.006, 1);
  }
  // Front: bumper, lamps, the tall windscreen and the sign above it.
  const zf = hw - 0.05;
  skin(b, PAINT, [[L, clear, zf], [L, clear, -zf], [L, 0.98, -zf], [L, 0.98, zf]], 'front');
  for (const q of [1, -1]) skin(b, GLASS, [[L + 0.02, 0.98, zf - 0.05], [L + 0.02, 0.98, -zf + 0.05], [L - 0.08, head + 0.04, -zf + 0.05], [L - 0.08, head + 0.04, zf - 0.05]], [q, 0, 0]);
  skin(b, PAINT, [[L - 0.08, head + 0.04, zf], [L - 0.08, head + 0.04, -zf], [L - 0.1, H - 0.04, -zf], [L - 0.1, H - 0.04, zf]], 'front');
  sign(b, L - 0.085, head + 0.2, 1.7, 0.24, 1);
  block(b, 'black', [L + 0.04, clear + 0.14, 0], [0.06, 0.14, hw], 'd');
  for (const sd of [1, -1]) part(b, 'head-rect', [[L + 0.005, 0.62, sd * (hw - 0.12)], [L + 0.005, 0.62, sd * (hw - 0.52)], [L + 0.005, 0.8, sd * (hw - 0.52)], [L + 0.005, 0.8, sd * (hw - 0.12)]].map((_p, i, a) => (sd > 0 ? a[i] : a[[1, 0, 3, 2][i]])) as [V3, V3, V3, V3], 'front');
  part(b, 'plate-white', [[L + 0.1, 0.33, 0.17], [L + 0.1, 0.33, -0.17], [L + 0.1, 0.5, -0.17], [L + 0.1, 0.5, 0.17]], 'front');
  for (const sd of [1, -1]) shell(b, 'vehicle/paint', [L + 0.1, head - 0.1, sd * (hw + 0.12)], [0.04, 0.16, 0.08]);
  // Back: the engine grille, lamps and a small window.
  skin(b, PAINT, [[-L, clear, -zf], [-L, clear, zf], [-L, H - 0.04, zf], [-L, H - 0.04, -zf]], 'back');
  for (const q of [1, -1]) skin(b, GLASS, [[-L - 0.01, head - 0.6, -zf + 0.25], [-L - 0.01, head - 0.6, zf - 0.25], [-L - 0.01, head, zf - 0.25], [-L - 0.01, head, -zf + 0.25]], [-q, 0, 0]);
  part(b, 'grille-bars', [[-L - 0.01, 0.55, -0.8], [-L - 0.01, 0.55, 0.8], [-L - 0.01, 1.0, 0.8], [-L - 0.01, 1.0, -0.8]], 'back');
  for (const sd of [1, -1]) part(b, 'tail-tall', [[-L - 0.01, 0.6, sd * (hw - 0.1)], [-L - 0.01, 0.6, sd * (hw - 0.26)], [-L - 0.01, 1.3, sd * (hw - 0.26)], [-L - 0.01, 1.3, sd * (hw - 0.1)]], 'back');
  block(b, 'black', [-L - 0.04, clear + 0.14, 0], [0.06, 0.14, hw], 'd');
  // Roof, with the air conditioning on it.
  skin(b, PAINT, [[-L, H - 0.04, hw], [L - 0.1, H - 0.04, hw], [L - 0.1, H - 0.04, -hw], [-L, H - 0.04, -hw]], 'up');
  shell(b, PAINT, [-L * 0.25, H + 0.1, 0], [1.3, 0.14, hw * 0.75]);
  // The shadow, the dark under the floor and the wheels.
  b.quad('vehicle/shadow', [-L - 0.25, 0.012, hw + 0.25], [L + 0.25, 0.012, hw + 0.25], [L + 0.25, 0.012, -hw - 0.25], [-L - 0.25, 0.012, -hw - 0.25], [[0, 0], [1, 0], [1, 1], [0, 1]], 1, [0, 1, 0]);
  part(b, 'dark', [[-L + 0.1, clear, -hw + 0.05], [L - 0.1, clear, -hw + 0.05], [L - 0.1, clear, hw - 0.05], [-L + 0.1, clear, hw - 0.05]], 'down');
  for (const ax of o.axles)
    for (const sd of [1, -1]) {
      part(b, 'dark', [[ax - o.wheelR - 0.1, 0.05, sd * (hw - 0.3)], [ax + o.wheelR + 0.1, 0.05, sd * (hw - 0.3)], [ax + o.wheelR + 0.1, o.wheelR * 2 + 0.1, sd * (hw - 0.3)], [ax - o.wheelR - 0.1, o.wheelR * 2 + 0.1, sd * (hw - 0.3)]], sd > 0 ? 'right' : 'left');
      wheel(b, 'truck', ax, o.wheelR, sd * (hw - 0.3), sd * (hw + 0.01));
      if (ax === o.axles[0]) wheel(b, 'truck', ax, o.wheelR, sd * (hw - 0.6), sd * (hw - 0.31));
    }
  // --- Inside: floor and ceiling, the driver's place, the seats and the poles. ---
  b.quadFacing(FLOOR, [-L + 0.05, fl, -hw + 0.05], [L - 0.05, fl, -hw + 0.05], [L - 0.05, fl, hw - 0.05], [-L + 0.05, fl, hw - 0.05], [0, 1, 0], [[0, 0], [o.len, 0], [o.len, o.wid], [0, o.wid]]);
  part(b, 'liner', [[-L + 0.05, H - 0.12, -hw + 0.05], [L - 0.1, H - 0.12, -hw + 0.05], [L - 0.1, H - 0.12, hw - 0.05], [-L + 0.05, H - 0.12, hw - 0.05]], 'down');
  const xd = L - 1.15;
  block(b, 'seat-black', [xd, fl + 0.25, -hw + 0.55], [0.25, 0.25, 0.25], 'd');
  block(b, 'seat-black', [xd - 0.24, fl + 0.7, -hw + 0.55], [0.05, 0.35, 0.24], 'd');
  block(b, 'black', [L - 0.35, sill - 0.12, -hw + 0.6], [0.3, 0.2, 0.45], 'd');
  block(b, 'black', [L - 0.6, sill + 0.05, -hw + 0.55], [0.02, 0.2, 0.2], 'd');
  const seat = (x: number, z: number, w: number, back: boolean): void => {
    shell(b, SEAT, [x + 0.02, fl + 0.42, z], [0.22, 0.05, w]);
    block(b, 'dark', [x + 0.02, fl + 0.19, z], [0.18, 0.18, w - 0.05], 'd');
    if (back) shell(b, SEAT, [x - 0.2, fl + 0.75, z], [0.04, 0.3, w]);
  };
  const busy = (x: number, sd: number): boolean => (sd > 0 ? o.doors : []).some(([d0, d1]) => x > d0 - 0.45 && x < d1 + 0.45) || o.axles.some((a) => Math.abs(a - x) < o.wheelR + 0.15 && sd !== 0 && false);
  for (const sd of [1, -1])
    for (let x = -L + 0.75; x < xd - (sd < 0 ? 0.9 : 0.2); x += 0.8) {
      if (busy(x, sd)) continue;
      // Pairs of seats facing forward; the front of the low floor keeps a space for wheelchairs and prams on the right.
      if (sd > 0 && x > o.doors[o.doors.length - 1][0] - 2.2 && x < o.doors[o.doors.length - 1][0]) continue;
      seat(x, sd * (hw - 0.55), 0.45, true);
      for (const zz of [hw - 0.33, hw - 0.77]) places.push({ x: x + 0.05, y: fl, z: sd * zz, fx: 1, fz: 0 });
    }
  for (let x = -L + 1.2; x < L - 1.8; x += 1.6) block(b, 'chrome', [x, (fl + H) / 2, 0.35], [0.02, (H - fl) / 2 - 0.1, 0.02], 'ud');
  // Standing in the aisle, and in the space by the doors.
  for (let x = -L + 1.0, k = 0; x < L - 1.8; x += 0.55, k++) places.push({ x, y: fl, z: k % 2 ? 0.22 : -0.18, fx: k % 3 ? 1 : 0, fz: k % 3 ? 0 : 1, stand: true });
  for (const [d0, d1] of o.doors) for (const x of [d0 + 0.3, d1 - 0.3]) places.push({ x, y: fl, z: hw - 0.75, fx: 0, fz: -1, stand: true });
  block(b, 'chrome', [0, H - 0.3, 0.35], [L - 1.2, 0.015, 0.015], '');
  return places;
}

interface CarOpts {
  len: number;
  /** A driving cab at +x. */
  cab?: boolean;
  panto?: boolean;
  /** Painted all over rather than stainless with a coloured band. */
  painted?: boolean;
}
/** A commuter railcar, nose (or the end with the cab) to +x, standing on the rail heads at y = 0. */
function railcar(b: MeshBuilder, o: CarOpts): TransitPlace[] {
  const [L, hw] = [o.len / 2, 1.45];
  const [y0, fl, sill, head, H] = [0.95, 1.15, 1.95, 2.95, 3.6];
  const body = o.painted ? PAINT : STEEL;
  const places: TransitPlace[] = [];
  const doorX = [-7.35, -2.45, 2.45, 7.35].map((c) => c * (o.len / 20)).map((c) => (o.cab && c > 0 ? c - 0.4 : c));
  const doors: [number, number][] = doorX.map((c) => [c - 0.65, c + 0.65]);
  const x1 = o.cab ? L - 2.1 : L;
  for (const sd of [1, -1]) {
    const holes = panes(-L + 0.5, x1 - 0.3, 1.6, sill, head, doors);
    for (const [d0, d1] of doors) holes.push({ x0: d0 + 0.1, x1: d1 - 0.1, y0: sill - 0.05, y1: head, glass: true });
    wall(b, body, sd, hw, -L, L, y0, H, holes);
    const z = sd * (hw + 0.004);
    // The colour band and the joints of the doors.
    const band = o.painted ? 'black' : null;
    for (const [ya, yb] of [[1.62, 1.86], [3.12, 3.24]]) {
      const pts: [V3, V3, V3, V3] = [[-L, ya, z], [L, ya, z], [L, yb, z], [-L, yb, z]];
      if (band) part(b, band, pts, sd > 0 ? 'right' : 'left');
      else skin(b, PAINT, pts, sd > 0 ? 'right' : 'left');
    }
    for (const [d0, d1] of doors) {
      const c = (d0 + d1) / 2;
      for (const x of [d0, c, d1]) part(b, 'dark', [[x - 0.012, y0 + 0.05, z], [x + 0.012, y0 + 0.05, z], [x + 0.012, H - 0.15, z], [x - 0.012, H - 0.15, z]], sd > 0 ? 'right' : 'left');
    }
    sign(b, 0, 3.0, 1.1, 0.17, 1, hw + 0.006, sd);
  }
  // Roof: slopes up from the sides to a flat crown, with the coolers on it.
  for (const sd of [1, -1]) skin(b, body, [[-L, H, sd * hw], [L, H, sd * hw], [L, H + 0.25, sd * 0.7], [-L, H + 0.25, sd * 0.7]], [0, 1, sd * 0.5]);
  skin(b, body, [[-L, H + 0.25, 0.7], [L, H + 0.25, 0.7], [L, H + 0.25, -0.7], [-L, H + 0.25, -0.7]], 'up');
  for (const x of [-L * 0.45, L * 0.45]) shell(b, STEEL, [x, H + 0.42, 0], [1.4, 0.17, 0.8]);
  if (o.panto) {
    // The pantograph, folded up against the wire: the frame on its insulators, the arms and the head.
    const px = o.cab ? -L * 0.2 : 0;
    for (const sd of [1, -1]) block(b, 'dark', [px, H + 0.33, sd * 0.45], [0.7, 0.05, 0.05], 'd');
    for (const sd of [1, -1]) {
      b.beam(STEEL, [px - 0.6, H + 0.38, sd * 0.4], [px + 0.3, H + 1.15, sd * 0.3], 0.05, 0.05);
      b.beam(STEEL, [px + 0.3, H + 1.15, sd * 0.3], [px - 0.2, H + 1.75, sd * 0.25], 0.04, 0.04);
    }
    block(b, 'dark', [px - 0.2, H + 1.78, 0], [0.06, 0.03, 0.85], '');
  }
  // Ends: the cab with its windscreen, lamps and sign, or the gangway to the next car.
  for (const end of [1, -1]) {
    const x = end * L;
    const dir = end > 0 ? 'front' : 'back';
    const face = (ya: number, yb: number, za: number, zb: number, m: string, d = 0): void => skin(b, m, [[x + d, ya, end * zb], [x + d, ya, end * za], [x + d, yb, end * za], [x + d, yb, end * zb]], dir);
    if (end > 0 && o.cab) {
      face(y0, 2.05, -hw, hw, body);
      face(2.95, H, -hw, hw, body);
      face(2.05, 2.95, -hw, -hw + 0.12, body);
      face(2.05, 2.95, hw - 0.12, hw, body);
      for (const q of [1, -1]) skin(b, GLASS, [[x + 0.01, 2.05, hw - 0.12], [x + 0.01, 2.05, -hw + 0.12], [x + 0.01, 2.95, -hw + 0.12], [x + 0.01, 2.95, hw - 0.12]], [q, 0, 0]);
      sign(b, x + 0.015, 3.15, 1.2, 0.2, 1);
      for (const sd of [1, -1]) part(b, 'head-rect', [[x + 0.012, 1.45, sd * 1.15], [x + 0.012, 1.45, sd * 0.8], [x + 0.012, 1.65, sd * 0.8], [x + 0.012, 1.65, sd * 1.15]].map((_p, i, a) => (sd > 0 ? a[i] : a[[1, 0, 3, 2][i]])) as [V3, V3, V3, V3], 'front');
      part(b, 'black', [[x + 0.02, 0.45, hw - 0.2], [x + 0.02, 0.45, -hw + 0.2], [x + 0.02, y0, -hw + 0.2], [x + 0.02, y0, hw - 0.2]], 'front');
      // The cab: the desk and the driver's seat, behind a screen.
      block(b, 'black', [x - 0.45, fl + 0.8, -0.5], [0.3, 0.12, 0.8], 'd');
      block(b, 'seat-black', [x - 1.0, fl + 0.45, -0.7], [0.25, 0.05, 0.25], 'd');
      part(b, 'dark', [[x - 2.05, fl, hw - 0.05], [x - 2.05, fl, -hw + 0.05], [x - 2.05, H - 0.05, -hw + 0.05], [x - 2.05, H - 0.05, hw - 0.05]], 'front');
    } else {
      face(y0, H, -hw, -0.55, body);
      face(y0, H, 0.55, hw, body);
      face(2.85, H, -0.55, 0.55, body);
      part(b, 'black', [[x + end * 0.25, y0, end * 0.55], [x + end * 0.25, y0, end * -0.55], [x + end * 0.25, 2.85, end * -0.55], [x + end * 0.25, 2.85, end * 0.55]], dir);
      for (const sd of [1, -1]) part(b, 'rubber', [[x, y0, sd * 0.55], [x + end * 0.25, y0, sd * 0.55], [x + end * 0.25, 2.85, sd * 0.55], [x, 2.85, sd * 0.55]].map((_p, i, a) => (sd * end > 0 ? a[i] : a[[1, 0, 3, 2][i]])) as [V3, V3, V3, V3], sd > 0 ? 'right' : 'left');
    }
    block(b, 'dark', [x + end * 0.25, 0.85, 0], [0.25, 0.08, 0.12], 'd');
  }
  // Under the floor: the boxes of equipment, the bogies and their wheels.
  part(b, 'dark', [[-L, y0, -hw], [L, y0, -hw], [L, y0, hw], [-L, y0, hw]], 'down');
  block(b, 'dark', [0, 0.72, 0], [L * 0.38, 0.22, hw - 0.3], 'd');
  for (const bx of [-L * 0.7, L * 0.7]) {
    block(b, 'dark', [bx, 0.55, 0], [1.35, 0.17, 1.0], '');
    for (const sd of [1, -1]) {
      block(b, 'black', [bx, 0.5, sd * 1.02], [1.25, 0.14, 0.04], 'd');
      for (const ax of [bx - 1.05, bx + 1.05]) wheel(b, 'steel', ax, 0.43, sd * 0.72, sd * 0.84);
    }
  }
  // --- Inside: floor, ceiling and lamps, long benches between the doors, the straps and the poles. ---
  const xi = o.cab ? L - 2.1 : L - 0.05;
  b.quadFacing(FLOOR, [-L + 0.05, fl, -hw + 0.04], [xi, fl, -hw + 0.04], [xi, fl, hw - 0.04], [-L + 0.05, fl, hw - 0.04], [0, 1, 0], [[0, 0], [o.len, 0], [o.len, 2.9], [0, 2.9]]);
  part(b, 'liner', [[-L + 0.05, H - 0.1, -hw + 0.04], [xi, H - 0.1, -hw + 0.04], [xi, H - 0.1, hw - 0.04], [-L + 0.05, H - 0.1, hw - 0.04]], 'down');
  for (const sd of [1, -1]) part(b, 'indicator', [[-L + 0.3, H - 0.11, sd * 0.62], [xi - 0.3, H - 0.11, sd * 0.62], [xi - 0.3, H - 0.11, sd * 0.5], [-L + 0.3, H - 0.11, sd * 0.5]], 'down');
  const ends = [-L + 0.2, ...doors.flat(), xi - 0.1];
  for (let i = 0; i + 1 < ends.length; i += 2) {
    const [a, c] = [ends[i] + 0.1, ends[i + 1] - 0.1];
    if (c - a < 0.9) continue;
    for (const sd of [1, -1]) {
      shell(b, SEAT, [(a + c) / 2, fl + 0.42, sd * (hw - 0.3)], [(c - a) / 2, 0.06, 0.25]);
      shell(b, SEAT, [(a + c) / 2, fl + 0.78, sd * (hw - 0.08)], [(c - a) / 2, 0.3, 0.04]);
      block(b, 'dark', [(a + c) / 2, fl + 0.18, sd * (hw - 0.35)], [(c - a) / 2 - 0.1, 0.18, 0.15], 'd');
      const n = Math.floor((c - a) / 0.48);
      for (let k = 0; k < n; k++) places.push({ x: a + (k + 0.5) * ((c - a) / n), y: fl, z: sd * (hw - 0.6), fx: 0, fz: -sd });
    }
    for (let x = a + 0.3, k = 0; x < c; x += 0.5, k++) places.push({ x, y: fl, z: k % 2 ? 0.35 : -0.35, fx: 0, fz: k % 2 ? -1 : 1, stand: true });
  }
  for (const sd of [1, -1]) {
    block(b, 'chrome', [(-L + xi) / 2, H - 0.42, sd * 0.68], [(xi + L) / 2 - 0.3, 0.015, 0.015], '');
    for (let x = -L + 0.6; x < xi - 0.3; x += 0.5) block(b, 'black', [x, H - 0.6, sd * 0.68], [0.05, 0.08, 0.012], 'ud');
  }
  for (const [d0, d1] of doors) for (const x of [d0 - 0.08, d1 + 0.08]) for (const sd of [1, -1]) block(b, 'chrome', [x, (fl + H) / 2, sd * (hw - 0.6)], [0.018, (H - fl) / 2 - 0.1, 0.018], 'ud');
  for (const [d0, d1] of doors) for (const x of [d0 + 0.35, d1 - 0.35]) for (const sd of [1, -1]) places.push({ x, y: fl, z: sd * 0.9, fx: 0, fz: -sd, stand: true });
  return places;
}

const BUSES: [string, string, BusOpts][] = [
  ['bus-city', '路線バス 大型', { len: 11, wid: 2.5, hgt: 3.1, wheelR: 0.48, axles: [-2.55, 3.05], doors: [[4.15, 5.2], [-1.0, 0.25]] }],
  ['bus-midi', '路線バス 中型', { len: 9, wid: 2.35, hgt: 3.0, wheelR: 0.45, axles: [-2.0, 2.3], doors: [[3.15, 4.2], [-0.9, 0.2]] }],
  ['bus-mini', 'コミュニティバス', { len: 7, wid: 2.1, hgt: 2.95, wheelR: 0.4, axles: [-1.6, 1.75], doors: [[-0.55, 0.45]] }],
];
const CARS: [string, string, CarOpts][] = [
  ['train-cab', '通勤電車 先頭車', { len: 20, cab: true }],
  ['train-car', '通勤電車 中間車', { len: 20 }],
  ['train-panto', '通勤電車 中間車 パンタグラフ付', { len: 20, panto: true }],
  ['train-old-cab', '通勤電車 塗装車 先頭車', { len: 20, cab: true, painted: true }],
  ['train-old-car', '通勤電車 塗装車 中間車', { len: 20, panto: true, painted: true }],
];

export function addTransit(add: (id: string, label: string, fn: (b: MeshBuilder) => void) => void): void {
  for (const [id, label, o] of BUSES) add(id, label, (b) => void bus(b, o));
  for (const [id, label, o] of CARS) add(id, label, (b) => void railcar(b, o));
}
// The places in them are known without building the models.
for (const [id, , o] of BUSES) TRANSIT.set(`transit/${id}`, { kind: 'bus', len: o.len, wid: o.wid, hgt: o.hgt, places: bus(new MeshBuilder(), o) });
for (const [id, , o] of CARS) TRANSIT.set(`transit/${id}`, { kind: 'train', len: o.len, wid: 2.9, hgt: 3.9, places: railcar(new MeshBuilder(), o) });
for (const [id, t] of TRANSIT) CAR_SIZE.set(id, { len: t.len, wid: t.wid, hgt: t.hgt });
