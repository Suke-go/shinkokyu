import assert from 'node:assert/strict';
import { breathsOf, support, suspicious, SUPPORT_MIN } from './breaths.js';

// 60 steady breaths (3 s, 2 mm, a few per cent of jitter), with: two breaths counted as one (#20), a movement (#40),
// and a minute of deep, slow breaths (#45-56), which is a lasting change and supports itself
const jitter = (i, k) => Math.sin(i * 12.9898 + k) * 0.5; // deterministic, within +-0.5
const period = Array.from({ length: 60 }, (_, i) => 3 + 0.3 * jitter(i, 1));
const depth = Array.from({ length: 60 }, (_, i) => 2 * Math.exp(0.2 * jitter(i, 2)));
period[20] = 7.5;
depth[40] = 9;
for (let i = 45; i < 57; i++) { period[i] = 6 + 0.6 * jitter(i, 3); depth[i] = 5 * Math.exp(0.2 * jitter(i, 4)); }
let t = 0;
const events = period.map((p, i) => ({ type: 'breath', t: (t += p * 1000), data: JSON.stringify({ period: p, depth: depth[i] }) }));
events.push({ type: 'keydown', t: 5 }, { type: 'breath', t: 9, data: 'not json' });

const breaths = breathsOf(events);
assert.equal(breaths.length, 60);
assert.ok(Math.abs(breaths[1].t0 - breaths[0].t1) < 1e-6);
const sup = support(breaths);
assert.ok(sup[20] < SUPPORT_MIN && sup[40] < SUPPORT_MIN, `${sup[20]} ${sup[40]}`);
assert.ok(sup.slice(47, 55).every((s) => s > SUPPORT_MIN), String(sup.slice(45, 57))); // the deep breaths support each other
const apart = new Set([19, 20, 21, 39, 40, 41, ...Array.from({ length: 14 }, (_, i) => 44 + i)]);
assert.ok(sup.every((s, i) => apart.has(i) || s > SUPPORT_MIN), String(sup.map((s) => s.toFixed(1))));

// spans: the odd breaths, merged where they touch; a pause of more than two usual breaths
const gap = breaths.filter((_, i) => i < 5 || i > 7); // three breaths went uncounted
const { spans, support: s2 } = suspicious(gap);
assert.equal(s2.length, gap.length);
const pause = spans.find((s) => s.kind === 'uncounted');
assert.ok(pause && Math.abs((pause.t1 - pause.t0) / 1000 - (period[5] + period[6] + period[7])) < 1e-6);
const odd = spans.filter((s) => s.kind === 'odd');
assert.ok(odd.some((s) => s.t0 <= breaths[20].t0 && s.t1 >= breaths[20].t1) && odd.some((s) => s.t0 <= breaths[40].t0 && s.t1 >= breaths[40].t1));
assert.ok(spans.every((s, i) => !i || s.t0 >= spans[i - 1].t0));

// too few breaths: nothing to compare with
assert.deepEqual(suspicious(breaths.slice(0, 6)).support, [null, null, null, null, null, null]);
console.log('breaths.test.js: all passed');
