/**
 * Finding a printed page again on a photo of it, whatever side the photo was taken from. Small patterns of the print ("spots": the corner
 * of a letter with what is around it) are told apart by 256 comparisons of brightness, which stay the same when the picture is turned,
 * darker or smaller (the method is known as ORB). Where enough spots of the photo agree on one view, that is the page. Plain arithmetic on
 * grey pictures, about half a second a photo.
 */
export type Grey = { w: number; h: number; px: Uint8Array };
/** A view: 3 × 3, row by row. It takes a point of one picture to its place on another, as seen from any side. */
export type View = readonly number[];
type Pt = readonly [number, number];

/** What was found on a picture: places in pixels of the picture as given, which way each points, how large it is, and its 256 bits. */
export type Spots = { n: number; x: Float32Array; y: Float32Array; turn: Float32Array; size: Float32Array; bits: Int32Array };

const LEVELS = 8;
const STEP = 1.2;
/** How far around its middle a spot looks. */
const R = 15;
const MARGIN = R + 4;
const TURNS = 30;

/** The sixteen places around a pixel that are compared with it. */
const RING: readonly Pt[] = [[0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3], [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3]];

/** The pairs of places compared, for each of thirty directions: always the same ones, drawn once by a fixed rule. */
const PAIRS = ((): Int8Array[] => {
  let seed = 20260612;
  const next = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const place = (): Pt => {
    for (;;) {
      const [r, a] = [Math.sqrt(-2 * Math.log(1 - next() * 0.999999)) * 6.2, 2 * Math.PI * next()];
      if (r <= R - 1) return [r * Math.cos(a), r * Math.sin(a)];
    }
  };
  const pairs = Array.from({ length: 256 }, () => [place(), place()] as const);
  return Array.from({ length: TURNS }, (_, t) => {
    const [c, s] = [Math.cos((2 * Math.PI * t) / TURNS), Math.sin((2 * Math.PI * t) / TURNS)];
    return Int8Array.from(pairs.flatMap((p) => p.flatMap(([x, y]) => [Math.round(x * c - y * s), Math.round(x * s + y * c)])));
  });
})();

/** A copy with each pixel the mean of the `2r + 1` around it, across and down. */
function blurred(g: Grey, r: number): Grey {
  const { w, h } = g;
  const pass = (from: Uint8Array, n: number, lines: number, step: number, next: number): Uint8Array => {
    const to = new Uint8Array(from.length);
    const size = 2 * r + 1;
    for (let l = 0; l < lines; l++) {
      const at = l * next;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += from[at + Math.min(n - 1, Math.max(0, i)) * step]!;
      for (let i = 0; i < n; i++) {
        to[at + i * step] = (sum / size + 0.5) | 0;
        sum += from[at + Math.min(n - 1, i + r + 1) * step]! - from[at + Math.max(0, i - r) * step]!;
      }
    }
    return to;
  };
  return { w, h, px: pass(pass(g.px, w, h, 1, w), h, w, w, 1) };
}

/** The same picture with light and contrast evened out: neither a shadow over half the page nor a pale photo hides print. */
export function evened(g: Grey, r = 24): Grey {
  const around = blurred(blurred(g, r), r).px;
  const off = new Uint8Array(g.px.length);
  for (let i = 0; i < off.length; i++) off[i] = Math.min(255, 3 * Math.abs(g.px[i]! - around[i]!));
  const usual = blurred(blurred({ w: g.w, h: g.h, px: off }, r), r).px;
  const px = new Uint8Array(g.px.length);
  for (let i = 0; i < px.length; i++) px[i] = Math.max(0, Math.min(255, 150 + ((g.px[i]! - around[i]!) * 90) / Math.max(12, usual[i]!)));
  return { w: g.w, h: g.h, px };
}

/** The picture `k` times smaller (each pixel the mean of what it covers). */
export function smaller(g: Grey, k: number): Grey {
  if (k <= 1) return g;
  const { px } = g;
  const [w, h] = [Math.max(1, Math.round(g.w / k)), Math.max(1, Math.round(g.h / k))];
  const [kx, ky] = [g.w / w, g.h / h];
  const [first, part] = [new Int32Array(w + 1), new Float32Array(w + 1)];
  for (let x = 0; x <= w; x++) {
    first[x] = Math.min(g.w - 1, Math.floor(x * kx));
    part[x] = x * kx - first[x]!;
  }
  const before = new Int32Array(g.w + 1);
  const sum = new Float32Array(w * h);
  for (let y = 0; y < g.h; y++) {
    for (let x = 0, at = y * g.w; x < g.w; x++) before[x + 1] = before[x]! + px[at + x]!;
    // A line of the picture goes into the one or two lines it lies on.
    const top = Math.min(h - 1, Math.floor(y / ky));
    const over = Math.min(1, Math.max(0, y + 1 - (top + 1) * ky));
    for (let line = top; line <= Math.min(h - 1, top + (over > 0 ? 1 : 0)); line++) {
      const weight = (line === top ? 1 - over : over) / (kx * ky);
      let left = part[0]! * px[y * g.w]!;
      for (let x = 0, to = line * w; x < w; x++) {
        const i = first[x + 1]!;
        const right = before[i]! + part[x + 1]! * px[y * g.w + i]!;
        sum[to + x]! += (right - left) * weight;
        left = right;
      }
    }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = sum[i]! + 0.5;
  return { w, h, px: out };
}

/** How much of a corner a place is, and not an edge (Harris). */
function cornered(px: Uint8Array, at: number, w: number): number {
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let j = -3; j <= 3; j++) {
    for (let p = at + j * w - 3, end = p + 7; p < end; p++) {
      const gx = 2 * (px[p + 1]! - px[p - 1]!) + px[p + 1 - w]! - px[p - 1 - w]! + px[p + 1 + w]! - px[p - 1 + w]!;
      const gy = 2 * (px[p + w]! - px[p - w]!) + px[p + w - 1]! - px[p - w - 1]! + px[p + w + 1]! - px[p - w + 1]!;
      xx += gx * gx;
      yy += gy * gy;
      xy += gx * gy;
    }
  }
  return xx * yy - xy * xy - 0.04 * (xx + yy) * (xx + yy);
}

/** Corners on one size of the picture, the strongest of each part of it: `x, y, strength` one after another. */
function cornersOf(g: Grey, want: number, least: number): number[] {
  const { w, h, px } = g;
  const ring = RING.map(([x, y]) => y * w + x);
  const [r0, r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11, r12, r13, r14, r15] = ring as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  const says = Uint8Array.from({ length: 511 }, (_, i) => (i - 255 < -least ? 1 : i - 255 > least ? 2 : 0));
  const score = new Float32Array(w * h);
  const found: number[] = [];
  for (let y = MARGIN; y < h - MARGIN; y++) {
    for (let x = MARGIN; x < w - MARGIN; x++) {
      const at = y * w + x;
      const v = 255 - px[at]!;
      let d = says[px[at + r0]! + v]! | says[px[at + r8]! + v]!;
      if (d === 0) continue;
      d &= (says[px[at + r2]! + v]! | says[px[at + r10]! + v]!) & (says[px[at + r4]! + v]! | says[px[at + r12]! + v]!) & (says[px[at + r6]! + v]! | says[px[at + r14]! + v]!);
      if (d === 0) continue;
      d &= (says[px[at + r1]! + v]! | says[px[at + r9]! + v]!) & (says[px[at + r3]! + v]! | says[px[at + r11]! + v]!) & (says[px[at + r5]! + v]! | says[px[at + r13]! + v]!) & (says[px[at + r7]! + v]! | says[px[at + r15]! + v]!);
      if (d === 0) continue;
      let run = 0;
      let longest = 0;
      for (let i = 0; i < 25; i++) {
        run = (says[px[at + ring[i & 15]!]! + v]! & d) !== 0 ? run + 1 : 0;
        if (run > longest) longest = run;
      }
      if (longest < 9) continue;
      const s = cornered(px, at, w);
      if (s <= 0) continue;
      score[at] = s;
      found.push(at);
    }
  }
  const tops = found.filter((at) => {
    const s = score[at]!;
    return s > score[at - 1]! && s >= score[at + 1]! && s > score[at - w]! && s >= score[at + w]! && s > score[at - w - 1]! && s >= score[at + w + 1]! && s > score[at - w + 1]! && s >= score[at + w - 1]!;
  });
  tops.sort((a, b) => score[b]! - score[a]!);
  // Spread over the page: a picture or a heading would take them all.
  const [cols, rows] = [8, 10];
  const each = Math.ceil((1.6 * want) / (cols * rows));
  const taken = new Int32Array(cols * rows);
  const kept: number[] = [];
  for (const at of tops) {
    if (kept.length >= 3 * want) break;
    const [x, y] = [at % w, Math.floor(at / w)];
    const cell = Math.floor((y * rows) / h) * cols + Math.floor((x * cols) / w);
    if (taken[cell]! >= each) continue;
    taken[cell]!++;
    kept.push(x, y, score[at]!);
  }
  return kept;
}

/** The spots of a picture, about `want` of them. */
export function spotsOf(picture: Grey, want = 2000): Spots {
  const sizes = Array.from({ length: LEVELS }, (_, i) => STEP ** i).filter((k) => Math.min(picture.w, picture.h) / k > 4 * MARGIN);
  const share = sizes.reduce((sum, k) => sum + 1 / k, 0);
  const [xs, ys, turns, scales, all]: [number[], number[], number[], number[], number[]] = [[], [], [], [], []];
  // The half-width of the round patch at each row of it.
  const wide = Array.from({ length: R + 1 }, (_, j) => Math.floor(Math.sqrt(R * R - j * j)));
  for (const k of sizes) {
    const g = smaller(picture, k);
    const soft = blurred(blurred(g, 2), 2).px;
    const [kx, ky] = [picture.w / g.w, picture.h / g.h];
    const corners = cornersOf(g, Math.ceil(want / k / share), 14);
    for (let c = 0; c < corners.length; c += 3) {
      const [x, y] = [corners[c]!, corners[c + 1]!];
      const at = y * g.w + x;
      // It points to where its patch is brightest.
      let mx = 0;
      let my = 0;
      for (let j = -R; j <= R; j++) {
        const reach = wide[Math.abs(j)]!;
        let line = 0;
        for (let i = -reach; i <= reach; i++) {
          const v = g.px[at + j * g.w + i]!;
          line += v;
          mx += i * v;
        }
        my += j * line;
      }
      const turn = Math.atan2(my, mx);
      const pairs = PAIRS[((Math.round((turn * TURNS) / (2 * Math.PI)) % TURNS) + TURNS) % TURNS]!;
      for (let word = 0; word < 8; word++) {
        let bits = 0;
        for (let b = 0; b < 32; b++) {
          const p = (word * 32 + b) * 4;
          if (soft[at + pairs[p + 1]! * g.w + pairs[p]!]! < soft[at + pairs[p + 3]! * g.w + pairs[p + 2]!]!) bits |= 1 << b;
        }
        all.push(bits);
      }
      xs.push((x + 0.5) * kx);
      ys.push((y + 0.5) * ky);
      turns.push(turn);
      scales.push(k);
    }
  }
  return { n: xs.length, x: Float32Array.from(xs), y: Float32Array.from(ys), turn: Float32Array.from(turns), size: Float32Array.from(scales), bits: Int32Array.from(all) };
}

const ones = (v0: number): number => {
  let v = v0 - ((v0 >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

/** The spots of `a` that are clearly one spot of `b`: their two numbers, one after another. */
export function pairsOf(a: Spots, b: Spots): Int32Array {
  const out: number[] = [];
  const [x, y] = [a.bits, b.bits];
  for (let i = 0; i < a.n; i++) {
    let best = 257;
    let second = 257;
    let who = -1;
    const p = i * 8;
    for (let j = 0, q = 0; j < b.n; j++, q += 8) {
      let d = ones(x[p]! ^ y[q]!) + ones(x[p + 1]! ^ y[q + 1]!) + ones(x[p + 2]! ^ y[q + 2]!);
      if (d >= second) continue;
      d += ones(x[p + 3]! ^ y[q + 3]!) + ones(x[p + 4]! ^ y[q + 4]!) + ones(x[p + 5]! ^ y[q + 5]!) + ones(x[p + 6]! ^ y[q + 6]!) + ones(x[p + 7]! ^ y[q + 7]!);
      if (d < best) {
        second = best;
        best = d;
        who = j;
      } else if (d < second) second = d;
    }
    if (who >= 0 && best <= 72 && best < 0.82 * second) out.push(i, who);
  }
  return Int32Array.from(out);
}

export const seen = (v: View, x: number, y: number): Pt => {
  const z = v[6]! * x + v[7]! * y + v[8]!;
  return [(v[0]! * x + v[1]! * y + v[2]!) / z, (v[3]! * x + v[4]! * y + v[5]!) / z];
};

/** Solves `n` equations in `n` unknowns, given row by row with the right side last. */
export function solved(m: Float64Array, n: number): Float64Array | undefined {
  const w = n + 1;
  for (let c = 0; c < n; c++) {
    let top = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r * w + c]!) > Math.abs(m[top * w + c]!)) top = r;
    if (Math.abs(m[top * w + c]!) < 1e-12) return undefined;
    if (top !== c) for (let k = c; k < w; k++) [m[c * w + k], m[top * w + k]] = [m[top * w + k]!, m[c * w + k]!];
    for (let r = c + 1; r < n; r++) {
      const f = m[r * w + c]! / m[c * w + c]!;
      if (f !== 0) for (let k = c; k < w; k++) m[r * w + k]! -= f * m[c * w + k]!;
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let sum = m[r * w + n]!;
    for (let k = r + 1; k < n; k++) sum -= m[r * w + k]! * x[k]!;
    x[r] = sum / m[r * w + r]!;
  }
  return x;
}

/** The view that takes each `from` nearest to its `to`; four pairs at least. */
export function viewThrough(from: readonly Pt[], to: readonly Pt[]): View | undefined {
  if (from.length < 4) return undefined;
  // In units of about one: pixels squared would drown the last two unknowns.
  const [kf, kt] = [from, to].map((l) => 1 / Math.max(1, ...l.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))))) as [number, number];
  let bend = [0, 0];
  let v: number[] | undefined;
  for (let round = 0; round < 3; round++) {
    const m = new Float64Array(72);
    from.forEach(([x0, y0], i) => {
      const [x, y, u, t] = [x0 * kf, y0 * kf, to[i]![0] * kt, to[i]![1] * kt];
      const weight = 1 / (bend[0]! * x + bend[1]! * y + 1) ** 2;
      for (const row of [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -t * x, -t * y, t]]) {
        for (let r = 0; r < 8; r++) for (let c = 0; c < 9; c++) m[r * 9 + c]! += weight * row[r]! * row[c]!;
      }
    });
    const s = solved(m, 8);
    if (s === undefined) return v;
    bend = [s[6]!, s[7]!];
    v = [(s[0]! * kf) / kt, (s[1]! * kf) / kt, s[2]! / kt, (s[3]! * kf) / kt, (s[4]! * kf) / kt, s[5]! / kt, s[6]! * kf, s[7]! * kf, 1];
  }
  return v;
}

/** The view back. */
export function backOf(v: View): View {
  const [a, b, c, d, e, f, g, h, i] = v as [number, number, number, number, number, number, number, number, number];
  const m = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
  return m.map((x) => x / (a * m[0]! + b * m[3]! + c * m[6]!));
}

/** A view a camera can have of a page: not turned over, nowhere behind it, and not squeezed to a line. */
function possible(v: View, w: number, h: number): boolean {
  const corners = [[0, 0], [w, 0], [w, h], [0, h]] as const;
  const z = corners.map(([x, y]) => v[6]! * x + v[7]! * y + v[8]!);
  if (z.some((x) => x <= 0.15)) return false;
  const at = corners.map(([x, y]) => seen(v, x, y));
  const turns = at.map((p, i) => {
    const [q, r] = [at[(i + 1) % 4]!, at[(i + 2) % 4]!];
    return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
  });
  const area = turns.reduce((s, t) => s + t, 0) / 4;
  return turns.every((t) => t > 0.12 * area) && area > 0;
}

/**
 * The view that takes the photo onto the page, and how many spots agree on it. One pair of spots already tells how the page is turned and
 * how large it is there; the pairs that agree with it roughly give the view, which then takes in more and more of the others.
 */
export function viewOf(photo: Spots, page: Spots, side: number): { view: View; n: number } | undefined {
  const pairs = pairsOf(photo, page);
  const n = pairs.length / 2;
  if (n < 8) return undefined;
  const at = (i: number): { x: number; y: number; u: number; v: number; turn: number; k: number } => {
    const [p, q] = [pairs[2 * i]!, pairs[2 * i + 1]!];
    return { x: photo.x[p]!, y: photo.y[p]!, u: page.x[q]!, v: page.y[q]!, turn: page.turn[q]! - photo.turn[p]!, k: page.size[q]! / photo.size[p]! };
  };
  const all = Array.from({ length: n }, (_, i) => at(i));
  const near = 0.07 * side;
  const groups = all.map((m) => {
    const [c, s] = [Math.cos(m.turn) * m.k, Math.sin(m.turn) * m.k];
    return all.flatMap((o, j) => {
      const turned = Math.abs(((o.turn - m.turn + 5 * Math.PI) % (2 * Math.PI)) - Math.PI);
      if (turned > 0.5 || o.k > 1.75 * m.k || m.k > 1.75 * o.k) return [];
      const [dx, dy] = [o.x - m.x, o.y - m.y];
      return Math.hypot(m.u + dx * c - dy * s - o.u, m.v + dx * s + dy * c - o.v) < near ? [j] : [];
    });
  });
  let best: { view: View; n: number } | undefined;
  const tried = new Set<string>();
  for (const group of [...groups].sort((a, b) => b.length - a.length).slice(0, 12)) {
    const key = group.join();
    if (group.length < 6 || tried.has(key)) continue;
    tried.add(key);
    const got = grown(all, group, side);
    if (got !== undefined && got.n > (best?.n ?? 0)) best = got;
  }
  return best;
}

/** From a group of pairs that agree roughly: four of them at a time, the view most agree on, then all that agree with it. */
function grown(all: readonly { x: number; y: number; u: number; v: number }[], group: readonly number[], side: number): { view: View; n: number } | undefined {
  const agree = (v: View, among: readonly number[], off: number): number[] => among.filter((i) => {
    const m = all[i]!;
    const [x, y] = seen(v, m.x, m.y);
    return Math.hypot(x - m.u, y - m.v) < off;
  });
  const through = (l: readonly number[]): View | undefined => viewThrough(l.map((i) => [all[i]!.x, all[i]!.y]), l.map((i) => [all[i]!.u, all[i]!.v]));
  const fine = side / 150;
  let seed = 7;
  const pick = (): number => group[Math.floor(((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x80000000) * group.length)]!;
  let best: number[] = [];
  for (let t = 0; t < 400; t++) {
    const four = [...new Set([pick(), pick(), pick(), pick()])];
    if (four.length < 4) continue;
    const v = through(four);
    if (v === undefined || !possible(v, side, side)) continue;
    const got = agree(v, group, fine);
    if (got.length > best.length) best = got;
    if (best.length > 0.8 * group.length && t > 60) break;
  }
  if (best.length < 6) return undefined;
  const every = all.map((_, i) => i);
  let view: View | undefined;
  for (const off of [3 * fine, 2.5 * fine, 2 * fine, 1.5 * fine, 1.2 * fine]) {
    const v = through(best);
    if (v === undefined) break;
    const more = agree(v, every, off);
    if (more.length < 6) break;
    [view, best] = [v, more];
  }
  return view === undefined ? undefined : { view, n: best.length };
}
