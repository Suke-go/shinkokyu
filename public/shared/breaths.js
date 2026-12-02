// Breaths the radar app logged with a session, and the stretches among them that look suspicious: the body may
// have moved, or the counting may have gone wrong. Pure ESM; runs in browser and Node.
// Same rule and numbers as radar/export.py (support, SUPPORT_MIN, FEW); `moved` needs the raw frames and is only there.

export const SUPPORT_MIN = 3; // a breath with less support than this is odd
export const FEW = 10; // with fewer breaths than this there is nothing to compare a breath with

// events -> [{t0, t1, period (s), depth (mm)}] on the clock `off` gives (UTC ms), in the order they ended
export function breathsOf(events, off = (t) => t) {
  const out = [];
  for (const e of events) {
    if (e.type !== 'breath') continue;
    let d;
    try { d = JSON.parse(e.data); } catch { continue; }
    if (!(d.period > 0) || !(d.depth > 0)) continue;
    const t1 = off(e.t);
    out.push({ t0: t1 - d.period * 1000, t1, period: d.period, depth: d.depth });
  }
  return out.sort((a, b) => a.t1 - b.t1);
}

const median = (v) => { const a = [...v].sort((x, y) => x - y), n = a.length; return n ? (a[(n - 1) >> 1] + a[n >> 1]) / 2 : NaN; };

// How many other stretches of the session look like each breath's own. A stretch is the breath with the one before
// and the one after, each marked by (log length, log depth) in units of that mark's usual spread in the session
// (robust, at least 10 %). Two stretches are compared with an RBF kernel on the mean squared difference of their
// marks, exp(-d2 / 2); the support of a breath is that similarity summed over all other breaths.
export function support(breaths) {
  const n = breaths.length;
  const marks = [(b) => Math.log(b.period), (b) => Math.log(b.depth)].map((f) => {
    const v = breaths.map(f), m = median(v), spread = Math.max(1.4826 * median(v.map((x) => Math.abs(x - m))), 0.1);
    return v.map((x) => x / spread);
  });
  const follows = (i) => i >= 0 && i < n - 1 && Math.abs(breaths[i + 1].t0 - breaths[i].t1) < 500; // i+1 begins where i ends
  const stretch = breaths.map((_, i) => {
    const before = follows(i - 1) ? i - 1 : i, after = follows(i) ? i + 1 : i; // no neighbour: the breath stands in for it
    return [before, i, after].flatMap((j) => marks.map((m) => m[j]));
  });
  return stretch.map((a, i) => {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      let d2 = 0;
      for (let k = 0; k < a.length; k++) d2 += (a[k] - stretch[j][k]) ** 2;
      sum += Math.exp(-d2 / a.length / 2);
    }
    return sum;
  });
}

// -> { support: [per breath, or null when there are too few], spans: [{t0, t1, kind, note}] }
//   odd        breaths whose stretch looks like almost nothing else in the session
//   uncounted  a pause between counted breaths longer than two usual breaths
export function suspicious(breaths) {
  const sup = breaths.length >= FEW ? support(breaths) : breaths.map(() => null);
  const spans = [];
  breaths.forEach((b, i) => {
    if (sup[i] != null && sup[i] < SUPPORT_MIN) spans.push({ t0: b.t0, t1: b.t1, kind: 'odd', note: `${b.period.toFixed(1)} 秒・${b.depth.toFixed(1)} mm` });
  });
  const usual = median(breaths.map((b) => b.period));
  for (let i = 1; i < breaths.length; i++) {
    const pause = (breaths[i].t0 - breaths[i - 1].t1) / 1000;
    if (pause > 2 * usual) spans.push({ t0: breaths[i - 1].t1, t1: breaths[i].t0, kind: 'uncounted', note: `${Math.round(pause)} 秒` });
  }
  spans.sort((a, b) => a.t0 - b.t0);
  const merged = []; // stretches of one kind that touch become one
  for (const s of spans) {
    const last = merged.findLast((m) => m.kind === s.kind);
    if (last && s.t0 - last.t1 <= 500) { last.t1 = Math.max(last.t1, s.t1); last.note += '、' + s.note; }
    else merged.push({ ...s });
  }
  return { support: sup, spans: merged };
}
