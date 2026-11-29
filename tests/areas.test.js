// The one areas model (js/zones.js; presence.md §10, P9): one centre of 50° each side of ahead, both places; groups placed
// by their inner edge; places add obstacles. One table of hands, played at the scale model and inside: the same answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AREAS, aheadOf, centreOf, restPlace, innerYaw, spotAt, yawTo, angleDiff } from '../js/zones.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const deg = THREE.MathUtils.radToDeg, rad = THREE.MathUtils.degToRad;
const eyes = V(0.3, 1.6, -0.2);
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a.toFixed(3)}, wanted ${b.toFixed(3)} ± ${tol}`);
/** A point at `bearing` (° from ahead, + left), `below` (°), `dist` (m) from the eyes along the floor, ahead being `a` (rad). */
const at = (a, bearing, below, dist) => spotAt(eyes, a + rad(bearing), rad(below), dist);
/** The two places, each giving the same ahead in its own way: the model by its focus (the plinth's middle), inside by the body. */
const places = (a) => ({
	model: { ahead: aheadOf(eyes, at(a, 0, 30, 1.3), 123) }, // (a focus: the body's yaw is ignored)
	inside: { ahead: aheadOf(eyes, null, a) },
});

test('ahead: to the focus if the place has one, else the body\'s direction', () => {
	near(aheadOf(eyes, V(eyes.x, 1.2, eyes.z - 1), 0.7), 0, 1e-9, 'the focus straight ahead');
	near(aheadOf(eyes, V(eyes.x - 1, 1.2, eyes.z), 0), Math.PI / 2, 1e-9, 'the focus to the left');
	near(aheadOf(eyes, null, 0.7), 0.7, 1e-12, 'no focus: the body');
});

test('the centre: 50° each side; an obstacle moves its side to 3° beyond itself, 55° at most, never under 50°', () => {
	for (const a of [0, rad(40), rad(-170)]) {
		const c = centreOf(a, eyes, []);
		near(deg(angleDiff(a, c.left)), 50, 1e-9, 'the left edge'); near(deg(angleDiff(a, c.right)), -50, 1e-9, 'the right edge');
		near(deg(angleDiff(a, centreOf(a, eyes, [at(a, 49, 30, 0.6)]).left)), 52, 1e-6, 'a stack corner at 49° on the left: 52°');
		near(deg(angleDiff(a, centreOf(a, eyes, [at(a, 49, 30, 0.6)]).right)), -50, 1e-6, '... the right unchanged');
		near(deg(angleDiff(a, centreOf(a, eyes, [at(a, -48, 30, 0.6)]).right)), -51, 1e-6, 'a corner at 48° on the right: 51°');
		near(deg(angleDiff(a, centreOf(a, eyes, [at(a, 70, 30, 0.6)]).left)), 55, 1e-6, 'a corner at 70°: capped at 55°');
		near(deg(angleDiff(a, centreOf(a, eyes, [at(a, 14, 30, 0.6), at(a, -38, 20, 0.7)]).left)), 50, 1e-6, 'Walk in → (14°) and the plate (38°): inside, nothing moves');
		near(deg(angleDiff(a, centreOf(a, eyes, [at(a, 40, 30, 0.6)], rad(30)).left)), 43, 1e-6, '?centre=30 with a corner at 40°: 43°');
	}
	const c = centreOf(0, eyes, [V(eyes.x + 0.01, 1.0, eyes.z)]);
	near(deg(c.left), 50, 1e-9, 'a point under the eyes (no steady bearing) moves no edge');
});

test('the inner edge as seen: a group facing the eyes reaches `inner` metres towards the centre', () => {
	const p = V(eyes.x, 1.3, eyes.z - 0.5);
	near(deg(innerYaw(eyes, p, 0.1, 1)), -deg(Math.atan2(0.1, 0.5)), 1e-9, 'a group on the left: its inner edge to the viewer\'s right');
	near(deg(innerYaw(eyes, p, 0.1, -1)), deg(Math.atan2(0.1, 0.5)), 1e-9, 'a group on the right: to the viewer\'s left');
});

// The table: each hand by its bearing from ahead (+ the group's own side), below eye level, distance; fresh or not; the
// group and the answer wanted. `side` +1: the group's side is the left; every case also runs mirrored (side -1).
const KEYS = { inner: 0.035 }, TOOLSG = { inner: 0.17 };
const CASES = [
	{ what: 'a hand held in front', hand: [0, 30, 0.45], g: KEYS, want: 'wait' },
	{ what: 'a hand resting ready, 45° out', hand: [45, 30, 0.5], g: KEYS, want: 'wait' },
	{ what: 'a hand crossed to the other side', hand: [-40, 25, 0.45], g: TOOLSG, want: 'wait' },
	{ what: 'the keys\' hand well out (75°)', hand: [75, 30, 0.5], g: KEYS, want: 'ride' },
	{ what: 'the tools\' hand at 65° (the fan would reach inside)', hand: [65, 30, 0.5], g: TOOLSG, want: 'wait' },
	{ what: 'the tools\' hand at 90° (a controller at the hip)', hand: [90, 45, 0.5], g: TOOLSG, want: 'ride' },
	{ what: 'a hand far out but not fresh', hand: [80, 30, 0.5], fresh: false, g: KEYS, want: 'wait' },
	{ what: 'no hand to read', hand: null, g: KEYS, want: 'wait' },
];
/** The group's place over a hand at bearing b: 15 cm above it (as the code's anchor). */
const over = (a, side, [b, below, dist]) => { const w = at(a, side * b, below, dist); return { wrist: w, at: w.clone().add(V(0, 0.15, 0)) }; };
/** A hand whose place over it (where the group would ride) is at bearing b, `below`, `dist`: what waiting reads. */
const placeAt = (a, side, [b, below, dist]) => { const p = at(a, side * b, below, dist); return { wrist: p.clone().add(V(0, -0.15, 0)), at: p }; };

test('one table of hands, both places, both sides: ride or wait, and a waiting group\'s inner edge on the centre\'s edge', () => {
	for (const a of [0, rad(35), rad(-120)]) {
		const answers = {};
		for (const [place, { ahead }] of Object.entries(places(a))) {
			near(ahead, a, 1e-9, `${place}: ahead`);
			const centre = centreOf(ahead, eyes, []);
			for (const side of [1, -1]) for (const c of CASES) {
				const hand = c.hand ? { ...over(a, side, c.hand), fresh: c.fresh ?? true } : null;
				const r = restPlace({ side, centre, eyes, hand, inner: c.g.inner });
				assert.equal(r.mode, c.want, `${place}, side ${side}: ${c.what}`);
				const edge = side > 0 ? centre.left : centre.right, out = deg(side * angleDiff(edge, r.inner));
				if (r.mode === 'wait') near(out, 0, 0.01, `${place}, side ${side}, ${c.what}: the inner edge on the centre's edge`);
				else assert.ok(out >= deg(AREAS.HYST), `${place}, side ${side}, ${c.what}: riding, its inner edge 5° or more outside (${out.toFixed(1)}°)`);
				(answers[`${side} ${c.what}`] ??= []).push(deg(angleDiff(ahead, yawTo(eyes, r.at))), r.at.y);
			}
		}
		for (const [k, [mb, my, ib, iy]] of Object.entries(answers)) { near(mb, ib, 1e-6, `the same bearing at the model and inside (${k})`); near(my, iy, 1e-9, `the same height (${k})`); }
	}
});

test('where they wait (the Designer\'s ruling, 29 Nov): 0.5 m from the eyes along the floor, at every height; the height of its place over the hand, held to 10-35° below; the keys at 54°; no hand: 25° below, or its last', () => {
	const centre = centreOf(0, eyes, []), flat = (p) => Math.hypot(p.x - eyes.x, p.z - eyes.z);
	const keys = restPlace({ side: -1, centre, eyes, hand: { ...placeAt(0, -1, [0, 25, 0.55]), fresh: true }, inner: 0.035 });
	near(-deg(yawTo(eyes, keys.at)), 54, 0.2, '← Back\'s middle (presence.md §10.3: 54°)');
	near(flat(keys.at), 0.5, 1e-9, '0.5 m along the floor');
	near(deg(keys.below), 25, 1e-9, 'at the height of its place over the hand (not the wrist: the Designer, 29 Nov)');
	const nearHand = restPlace({ side: 1, centre, eyes, hand: { ...placeAt(0, 1, [10, 60, 0.3]), fresh: true }, inner: 0.17 });
	near(flat(nearHand.at), 0.5, 1e-9, 'a hand 0.3 m away: still 0.5 m along the floor'); near(deg(nearHand.below), 35, 1e-9, '60° below: held to 35°');
	const high = restPlace({ side: -1, centre, eyes, hand: { ...placeAt(0, -1, [10, 0, 0.9]), fresh: true }, inner: 0.035 });
	near(flat(high.at), 0.5, 1e-9, 'a hand 0.9 m away: 0.5 m'); near(deg(high.below), 10, 1e-9, 'level with the eyes: 10° below');
	// Riding to waiting as the hand crosses the edge: a slide to the side, no drop (the place over the hand is read, both modes).
	const h = { ...placeAt(0, -1, [62, 25, 0.5]), fresh: true }, rideWait = [restPlace({ side: -1, centre, eyes, hand: h, inner: 0.035, was: 'ride' })];
	rideWait.push(restPlace({ side: -1, centre, eyes, hand: { ...placeAt(0, -1, [52, 25, 0.5]), fresh: true }, inner: 0.035, was: 'ride' }, { at: new THREE.Vector3() }));
	assert.deepEqual(rideWait.map((r) => r.mode), ['ride', 'wait'], 'crossing in: ride, then wait');
	near(rideWait[1].at.y, rideWait[0].at.y, 1e-9, '... at the same height');
	const none = restPlace({ side: -1, centre, eyes, hand: null, inner: 0.035 });
	near(deg(none.below), 25, 1e-9, 'no hand: 25° below'); near(flat(none.at), 0.5, 1e-9, '... 0.5 m along the floor');
	const last = restPlace({ side: -1, centre, eyes, hand: null, inner: 0.035, last: { below: rad(15) } });
	near(deg(last.below), 15, 1e-9, 'no hand, its last height');
	// Any reach, any height: the inner edge on the edge (I5 by construction).
	for (const inner of [0, 0.05, 0.17, 0.25]) for (const b of [10, 22, 35]) {
		const r = restPlace({ side: 1, centre, eyes, hand: null, inner, last: { below: rad(b) } });
		near(deg(angleDiff(centre.left, r.inner)), 0, 0.01, `reach ${inner} m, ${b}° below`);
	}
	const wide = centreOf(0, eyes, [at(0, -49, 30, 0.6)]);
	near(-deg(yawTo(eyes, restPlace({ side: -1, centre: wide, eyes, hand: null, inner: 0.035 }).at)), 56, 0.2, 'beside the widest stack (edge 52°): ← Back at 56°');
});

test('the zero check (the Designer, 29 Nov): waiting 10°, 22° and 35° below, with the measured reaches, the marker\'s middle at a bearing under 80° and each group\'s bearing changes by less than 0.5°', () => {
	const centre = centreOf(0, eyes, []);
	const bearings = { tools: [], keys: [], marker: [] };
	for (const b of [10, 22, 35]) {
		const t = restPlace({ side: 1, centre, eyes, hand: null, inner: AREAS.REACH.tools, last: { below: rad(b) } }).at.clone();
		const k = restPlace({ side: -1, centre, eyes, hand: null, inner: AREAS.REACH.keys, last: { below: rad(b) } }).at.clone();
		const f = V(t.x - eyes.x, 0, t.z - eyes.z).normalize(), right = V(-f.z, 0, f.x), marker = t.clone().addScaledVector(right, -0.115); // (the marker, 11.5 cm to the fan's outer side as seen: tool-fan.js SPACING)
		bearings.tools.push(deg(yawTo(eyes, t))); bearings.keys.push(-deg(yawTo(eyes, k)));
		const bearing = deg(yawTo(eyes, marker)), fromAhead = deg(V(0, 0, -1).angleTo(marker.clone().sub(eyes))); // (its bearing; from straight ahead, its drop counted too: 79.8-81.1°)
		bearings.marker.push(bearing);
		assert.ok(bearing < 80, `${b}° below: the marker's middle at a bearing of ${bearing.toFixed(1)}° (${fromAhead.toFixed(1)}° from straight ahead)`);
	}
	for (const g of ['tools', 'keys']) assert.ok(Math.max(...bearings[g]) - Math.min(...bearings[g]) < 0.5, `${g}: the same bearing at every height (${bearings[g].map((v) => v.toFixed(2)).join(', ')}°)`);
	near(bearings.keys[0], 54, 0.3, '← Back at 54°'); near(bearings.tools[0], 66, 0.6, 'the camera at 66°');
});

test('riding has 5° of hysteresis: it starts 5° outside and stops at the edge, so a hand on the line never flips it', () => {
	const centre = centreOf(0, eyes, []);
	// A hand where the keys' inner edge is 3° outside the edge: waiting from waiting, riding from riding.
	const find = (outDeg) => { // (the bearing of the hand that puts the inner edge outDeg outside)
		for (let b = 40; b < 90; b += 0.01) { const h = over(0, -1, [b, 30, 0.5]); if (-deg(angleDiff(centre.right, innerYaw(eyes, h.at, 0.035, -1))) >= outDeg) return h; }
		throw new Error('none');
	};
	const h = { ...find(3), fresh: true };
	assert.equal(restPlace({ side: -1, centre, eyes, hand: h, inner: 0.035, was: 'wait' }).mode, 'wait', '3° outside, waiting: stays waiting');
	assert.equal(restPlace({ side: -1, centre, eyes, hand: h, inner: 0.035, was: 'ride' }).mode, 'ride', '3° outside, riding: stays riding');
	const h6 = { ...find(5.5), fresh: true };
	assert.equal(restPlace({ side: -1, centre, eyes, hand: h6, inner: 0.035, was: 'wait' }).mode, 'ride', '5.5° outside: starts riding');
});
