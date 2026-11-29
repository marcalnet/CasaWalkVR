// The areas (js/zones.js; the next-build asks, section 5): left, centre, right.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ZONES, TOOLS, scaleCentre, walkCentre, followBody, areaOf, bodyAreaOf, sideOf, edgeSpot, keepFromEyes, dampTowards, yawTo, angleDiff, aboveStack, DOORS_CLEAR } from '../js/zones.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const deg = THREE.MathUtils.radToDeg;

test('the scale model\'s centre: the span of what must stay clear plus 5°, at least 20° and at most 40° about ahead, 25-50° on the tools\' side (25% wider: the user, 29 Nov)', () => {
	const head = V(0, 1.6, 0), plinth = V(0, 1.24, -1.2);
	assert.ok(Math.abs(yawTo(head, plinth)) < 1e-9, 'ahead: the plinth\'s centre');
	const small = scaleCentre(head, plinth, [V(-0.1, 1.3, -1.2), V(0.1, 1.3, -1.2)]);
	assert.ok(Math.abs(deg(small.left) - 25) < 1e-6 && Math.abs(deg(small.right) + 20) < 1e-6, 'a small model: 25° on the tools\' side, 20° on the main hand\'s');
	const mirrored = scaleCentre(head, plinth, [V(-0.1, 1.3, -1.2), V(0.1, 1.3, -1.2)], [], -1);
	assert.ok(Math.abs(deg(mirrored.left) - 20) < 1e-6 && Math.abs(deg(mirrored.right) + 25) < 1e-6, 'Main hand: Left: the tools\' side is the right');
	const wide = scaleCentre(head, plinth, [V(-0.8, 1.3, -1), V(0.5, 1.3, -1)]);
	const leftSpan = deg(Math.atan2(0.8, 1)) + 5, rightSpan = deg(Math.atan2(0.5, 1)) + 5;
	assert.ok(Math.abs(deg(wide.left) - Math.min(40, leftSpan) * 1.25) < 1e-6 && Math.abs(-deg(wide.right) - Math.min(40, rightSpan)) < 1e-6, `its span plus 5°, at most 50° (tools) and 40° (${deg(wide.left).toFixed(1)}, ${deg(wide.right).toFixed(1)})`);
	// The keys (the levels stack) count in full, past 40° if need be (the UX review's S1: the levels stack at about 35-46° to the left), never past 47° (build 247's C7b).
	const keyEdge = V(-0.75 * Math.sin(THREE.MathUtils.degToRad(43)), 1.0, -0.75 * Math.cos(THREE.MathUtils.degToRad(43)));
	const keyed = scaleCentre(head, plinth, [V(-0.1, 1.3, -1.2), V(0.1, 1.3, -1.2)], [keyEdge, V(0.1, 1.0, -0.6)]);
	assert.ok(Math.abs(deg(keyed.left) - 47) < 1e-6 && Math.abs(deg(keyed.right) + 20) < 1e-6, `a key edge at 43°: the centre reaches 47°, not 48° (${deg(keyed.left).toFixed(1)})`);
	const nearer = V(-0.75 * Math.sin(THREE.MathUtils.degToRad(40)), 1.0, -0.75 * Math.cos(THREE.MathUtils.degToRad(40)));
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, [V(-0.1, 1.3, -1.2), V(0.1, 1.3, -1.2)], [nearer]).left) - 45) < 1e-6, 'a key edge at 40°: 45°');
	// Build 326's B9: the keys widen the tools' side only (the levels now sit on the main hand's side, where no tool waits).
	const mainKey = V(0.75 * Math.sin(THREE.MathUtils.degToRad(43)), 1.0, -0.75 * Math.cos(THREE.MathUtils.degToRad(43)));
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, [V(-0.1, 1.3, -1.2), V(0.1, 1.3, -1.2)], [mainKey]).right) + 20) < 1e-6, 'a level key at 43° on the main hand\'s side: that side stays the model\'s span (20°)');
	// The B9 addendum: on the main hand's side Walk in → counts (mainKeys), the levels never; mirrored with the main hand.
	const walkEdge = (a, sx) => V(sx * 0.75 * Math.sin(THREE.MathUtils.degToRad(a)), 1.0, -0.75 * Math.cos(THREE.MathUtils.degToRad(a)));
	const pts = [V(-0.1, 1.3, -1.2), V(0.1, 1.3, -1.2)];
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, pts, [mainKey, walkEdge(14, 1)], 1, [walkEdge(14, 1)]).right) + 20) < 1e-6, 'Walk in → at 14° and a level at 43°: the main side stays 20° (Walk in → + 5° is under the floor)');
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, pts, [mainKey, walkEdge(30, 1)], 1, [walkEdge(30, 1)]).right) + 35) < 1e-6, 'a Walk in → edge at 30°: the main side reaches 35°, the level at 43° still not counted');
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, pts, [walkEdge(43, -1), walkEdge(30, -1)], -1, [walkEdge(30, -1)]).left) - 35) < 1e-6, 'Main hand: Left: mirrored (the main side the left, Walk in → only)');
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, pts, [walkEdge(43, -1), walkEdge(30, -1)], -1, [walkEdge(30, -1)]).right) + 25) < 1e-6, '... and the tools\' side (the right) counts every key on it: none there');
	// Rule 1, amended (the Designer, 29 Nov): with the stack shown, the main side's edge stops 5° short of its nearest edge, never under 20°.
	const widePts = [V(-0.8, 1.3, -1), V(0.8, 1.3, -1)], stack37 = [walkEdge(37, 1), walkEdge(48, 1)];
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, widePts, [], 1, [], []).right) + 40) < 1e-6, 'a wide home, no stack: the main side at the 40° cap');
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, widePts, [], 1, [], stack37).right) + 32) < 1e-6, 'the stack from 37°: the main side stops at 32°');
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, widePts, [], 1, [], stack37).left) - 50) < 1e-6, '... the tools\' side unchanged');
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, pts, [], 1, [], [walkEdge(22, 1)]).right) + 20) < 1e-6, 'never under 20°');
	assert.ok(Math.abs(deg(scaleCentre(head, plinth, widePts, [], -1, [], stack37.map((p) => V(-p.x, p.y, p.z))).left) - 32) < 1e-6, 'mirrored: a left main hand, the stack on the left');
});

test('the B9 addendum: the main hand\'s keys waiting at the edge stay 3° above the levels stack as seen, raised along the view, at the same distance; clear of it sideways, unchanged', () => {
	const head = V(0, 1.6, 0), r = THREE.MathUtils.degToRad;
	assert.ok(Math.abs(deg(DOORS_CLEAR) - 3) < 1e-9);
	const at = (yawDeg, belowDeg, d) => V(-Math.sin(r(yawDeg)) * Math.cos(r(belowDeg)) * d, 1.6 - Math.sin(r(belowDeg)) * d, -Math.cos(r(yawDeg)) * Math.cos(r(belowDeg)) * d);
	const below = (p) => deg(Math.atan2(head.y - p.y, Math.hypot(p.x, p.z)));
	// A stack to the right (yaws -37° to -48°), its top 32° below the eyes, at 0.6 m.
	const stack = [at(-37, 32, 0.6), at(-48, 32, 0.6), at(-37, 50, 0.6), at(-48, 50, 0.6)];
	const box = { left: 0.035, right: 0.117, below: 0.035 };
	const t = at(-35, 25, 0.5), d0 = t.distanceTo(head), yaw0 = yawTo(head, t);
	aboveStack(head, t, box, stack);
	const lowest = below(t) + deg(Math.atan2(box.below, d0));
	assert.ok(Math.abs(lowest - (32 - 3)) < 1e-6, `raised: their lowest point 3° above the top (${lowest.toFixed(2)}° below the eyes)`);
	assert.ok(Math.abs(t.distanceTo(head) - d0) < 1e-9 && Math.abs(angleDiff(yaw0, yawTo(head, t))) < 1e-9, 'along the view: same distance, same direction sideways');
	const high = at(-35, 12, 0.5), h0 = high.clone();
	assert.ok(aboveStack(head, high, box, stack).equals(h0), 'already 3° above: unchanged');
	const aside = at(-15, 30, 0.5), a0 = aside.clone();
	assert.ok(aboveStack(head, aside, box, stack).equals(a0), 'clear of the stack sideways (with 3° to spare): unchanged');
	const tall = [at(-37, 14, 0.6), at(-48, 14, 0.6), at(-37, 50, 0.6)], up = at(-35, 25, 0.5);
	aboveStack(head, up, box, tall);
	assert.ok(Math.abs(below(up) - 10) < 1e-6, `a stack reaching 14° below the eyes: raised only to the band's top, 10° below (${below(up).toFixed(2)}°)`);
	// The ruling before A2: the lift fades in over the 3° sideways, a smoothstep, so it never steps.
	const liftAt = (gapDeg) => { const p = at(-37 + gapDeg + deg(Math.atan2(box.right, 0.5)), 35, 0.5), b0 = below(p); aboveStack(head, p, box, stack); return b0 - below(p); }; // (the keys' right edge gapDeg left of the stack's nearest edge, -37°)
	const full = liftAt(-1), half = liftAt(1.5), out = liftAt(3.2);
	assert.ok(full > 4 && Math.abs(half - full / 2) < 0.3 && out === 0, `overlapping: the full lift (${full.toFixed(2)}°); 1.5° apart: half of it (${half.toFixed(2)}°); 3.2° apart: none`);
	assert.ok(liftAt(0.5) > liftAt(1) && liftAt(1) > liftAt(2) && liftAt(2) > liftAt(2.9), 'it falls smoothly with the gap');
	const none = at(-35, 30, 0.5), n0 = none.clone();
	assert.ok(aboveStack(head, none, box, []).equals(n0), 'no stack (a home of one level): unchanged');
	// Mirrored: a left main hand, the stack to the left.
	const mstack = stack.map((p) => V(-p.x, p.y, p.z)), m = at(35, 25, 0.5);
	aboveStack(head, m, { left: 0.117, right: 0.035, below: 0.035 }, mstack);
	assert.ok(Math.abs(below(m) + deg(Math.atan2(0.035, m.distanceTo(head))) - 29) < 1e-6, 'mirrored: the same rise');
});

test('inside: the body follows the head slowly (still within ±25°, and for 2 s past it (D7); a 0.8 s pull then; never 90° behind; held while in use); the centre 25° on the tools\' side and 20° on the main hand\'s about it', () => {
	const r = THREE.MathUtils.degToRad, f = 1 / 72;
	let body = followBody(null, 0, f);
	assert.equal(body.yaw, 0, 'it starts where the head looks');
	for (let i = 0; i < 72; i++) body = followBody(body, r(20), f);
	assert.equal(body.yaw, 0, 'looking 20° aside: the body stays');
	for (let i = 0; i < 72 * 1.5; i++) body = followBody(body, r(60), f);
	assert.equal(body.yaw, 0, 'looking 60° aside (at the tools) for 1.5 s: the body stays (D7: a look and a reach fit in 2 s)');
	for (let i = 0; i < 72; i++) body = followBody(body, 0, f);
	for (let i = 0; i < 72 * 1.5; i++) body = followBody(body, r(60), f);
	assert.equal(body.yaw, 0, '... back, then 1.5 s again: the wait starts again');
	for (let i = 0; i < 72 * 1.5; i++) body = followBody(body, r(60), f);
	assert.ok(deg(body.yaw) > 1, 'held 3 s: it follows');
	body = followBody(null, 0, f);
	body = followBody(body, r(120), f);
	assert.ok(Math.abs(deg(body.yaw) - 30) < 1e-6, 'a quick 120° turn: never more than 90° behind, at once');
	for (let i = 0; i < 72 * 6; i++) body = followBody(body, r(120), f);
	assert.ok(Math.abs(deg(angleDiff(body.yaw, r(120)))) < 1.01 && !body.following, 'turned to face it: the body faces the same way within a few seconds');
	body = followBody(null, 0, f);
	for (let i = 0; i < 72 * 5; i++) body = followBody(body, r(60), f, true);
	assert.equal(body.yaw, 0, 'a tip within reach of a key or a tool (hold): the body doesn\'t move, however long');
	body = followBody(body, r(60), f);
	assert.equal(body.yaw, 0, '... let go: the 2 s wait starts again');
	body = followBody({ yaw: 0, following: false, away: 0 }, r(120), f, true);
	assert.ok(Math.abs(deg(body.yaw) - 30) < 1e-6, `held, with the head turned 120°: still never more than 90° behind (${deg(body.yaw).toFixed(1)}°), so letting go never jumps (the Tester's review)`);
	const after = followBody(body, r(120), f);
	assert.ok(Math.abs(deg(after.yaw) - deg(body.yaw)) < 1e-6, '... and the first frame after the hold doesn\'t move it');
	const c = walkCentre(0);
	assert.ok(Math.abs(deg(c.left) - 25) < 1e-9 && Math.abs(deg(c.right) + 20) < 1e-9);
	const m = walkCentre(0, -1);
	assert.ok(Math.abs(deg(m.left) - 20) < 1e-9 && Math.abs(deg(m.right) + 25) < 1e-9, 'Main hand: Left: mirrored');
});

test('which area a hand is in, with 5° of hysteresis (it enters the centre at the edge, leaves 5° outside); height doesn\'t matter', () => {
	const c = walkCentre(0), r = THREE.MathUtils.degToRad;
	assert.equal(areaOf(r(35), c), 'left');
	assert.equal(areaOf(r(-35), c), 'right');
	assert.equal(areaOf(r(-22), c), 'right', 'the main hand\'s side keeps build 326\'s 20°');
	assert.equal(areaOf(r(22), c), 'centre', 'build 326\'s left edge (20°) is the centre now');
	assert.equal(areaOf(r(27), c, 'centre'), 'centre', 'just outside: still the centre');
	assert.equal(areaOf(r(31), c, 'centre'), 'left', 'more than 5° outside: out');
	assert.equal(areaOf(r(27), c, 'left'), 'left', 'from outside: enters only at the edge');
	assert.ok(ZONES.HYST > 0);
});

test('the waiting tools: at the edge, 3° inside the fan\'s area, 10-35° below eye level, 0.40-0.60 m away; never at the face; a damped glide', () => {
	const head = V(0, 1.6, 0), c = walkCentre(0);
	const p = edgeSpot(head, c, 1, V(0.1, 1.6, -0.2));
	const yaw = deg(yawTo(head, p)), d = p.distanceTo(head), below = deg(Math.asin((head.y - p.y) / d));
	assert.ok(Math.abs(yaw - 28) < 1e-6, `the left edge plus 3° (${yaw.toFixed(1)}°)`);
	assert.ok(Math.abs(d - 0.4) < 1e-9 && Math.abs(below - 10) < 1e-6, `the hand near the face, level: clamped to 0.40 m and 10° below (${d.toFixed(2)} m, ${below.toFixed(1)}°)`);
	const right = edgeSpot(head, walkCentre(0, -1), -1, V(0, 0.5, -1));
	assert.ok(Math.abs(deg(yawTo(head, right)) + 28) < 1e-6 && Math.abs(right.distanceTo(head) - 0.6) < 1e-9, 'Main hand: Left: the right edge, 0.60 m at most');
	const near = keepFromEyes(V(0, 1.6, -0.1), head);
	assert.ok(Math.abs(near.distanceTo(head) - TOOLS.EYES) < 1e-9, 'pushed out to 0.30 m, never hidden');
	const pos = V(0, 0, 0), vel = V(0, 0, 0), to = V(1, 0, 0);
	let over = 0;
	for (let i = 0; i < 72; i++) { dampTowards(pos, vel, to, 1 / 72); over = Math.max(over, pos.x - 1); }
	assert.ok(pos.x > 0.98 && over <= 1e-9, `there within a second, no overshoot (${pos.x.toFixed(3)})`);
});

test('the orb never hides a live key: covers when nearer and within the radii plus 1°; clear only beyond plus 3°; a live key always wins', async () => {
	const { SIGHT, covers: orbCovers } = await import('../js/zones.js');
	SIGHT.ORB_R = 0.035; // (a main hand's key, 7 cm across: the rule the orb had, build 215's C8)
	const eye = V(0, 1.6, 0), key = V(0, 1.0, -0.4); // (the waist door, ahead and below)
	const onLine = eye.clone().lerp(key, 0.6);
	assert.ok(orbCovers(eye, onLine, SIGHT.ORB_R, key, 0.17), 'on the line to the key: covers');
	assert.ok(!orbCovers(eye, key.clone().add(V(0, 0, -0.3)), SIGHT.ORB_R, key, 0.17), 'behind the key: never');
	// Just past the edge: covers only if it covered already (2° of hysteresis).
	const dO = onLine.distanceTo(eye), dK = key.distanceTo(eye);
	const edge = Math.asin(SIGHT.ORB_R / dO) + Math.asin(0.17 / dK) + THREE.MathUtils.degToRad(2);
	const toKey = key.clone().sub(eye).normalize(), axis = toKey.clone().cross(V(0, 1, 0)).normalize();
	const dir = toKey.clone().applyAxisAngle(axis, edge), at = eye.clone().addScaledVector(dir, dO);
	assert.ok(!orbCovers(eye, at, SIGHT.ORB_R, key, 0.17, false) && orbCovers(eye, at, SIGHT.ORB_R, key, 0.17, true), 'between +1° and +3°: it keeps what it was');
});

test('inside, the areas are by the body, in metres (build 215, C7): more than 12 cm left or right of its centre line (15 cm on the tools\' side: 25% wider, the user, 29 Nov), from the base of the neck; a side is left only within 8 cm (10 cm)', () => {
	assert.deepEqual([ZONES.NECK_DOWN, ZONES.NECK_BACK, ZONES.SIDE, ZONES.SIDE_OUT], [0.15, 0.08, 0.12, 0.08]);
	const head = V(0, 1.6, 0), r = THREE.MathUtils.degToRad;
	// By the hip, out to the side at arm's length, at the shoulder, held ahead: one area each side, whatever the angle from the eyes.
	const spots = { hip: [0.22, 0.95, 0.05], arm: [0.6, 1.35, -0.1], shoulder: [0.2, 1.45, -0.15], ahead: [0.19, 1.2, -0.5] }; // (held ahead: 19 cm aside; 15 cm, a side in build 326, is the centre since it is 25% wider)
	for (const yaw of [0, r(90), r(-150)]) {
		const turn = (x, y, z) => V(x * Math.cos(yaw) + z * Math.sin(yaw), y, -x * Math.sin(yaw) + z * Math.cos(yaw)); // (the body turned: its left stays its left)
		for (const [name, [x, y, z]] of Object.entries(spots)) {
			assert.equal(bodyAreaOf(sideOf(head, yaw, turn(-x, y, z))), 'left', `${name}, left (yaw ${yaw.toFixed(2)})`);
			assert.equal(bodyAreaOf(sideOf(head, yaw, turn(x, y, z))), 'right', `${name}, right`);
		}
		assert.equal(bodyAreaOf(sideOf(head, yaw, turn(-0.05, 1.3, -0.4))), 'centre', 'in front of you');
		assert.equal(bodyAreaOf(sideOf(head, yaw, turn(0.05, 1.3, -0.4))), 'centre');
	}
	// The hysteresis: into the left past 15 cm, out of it only within 10 cm; the same on the right.
	assert.equal(bodyAreaOf(0.13, 'centre'), 'centre', 'a side in build 326, the centre now');
	assert.equal(bodyAreaOf(0.16, 'centre'), 'left');
	assert.equal(bodyAreaOf(0.11, 'left'), 'left', 'within 15 cm but beyond 10: still left');
	assert.equal(bodyAreaOf(0.09, 'left'), 'centre');
	assert.equal(bodyAreaOf(-0.09, 'right'), 'right', 'the main hand\'s side: build 326\'s 12 and 8 cm');
	assert.equal(bodyAreaOf(-0.13, null), 'right');
	assert.equal(bodyAreaOf(-0.13, null, -1), 'centre', 'Main hand: Left: the right is the tools\' side, 15 cm');
	assert.equal(bodyAreaOf(0.13, null, -1), 'left');
	// The line starts 8 cm behind the eyes, so a hand right at the eyes' side counts as beside the body.
	assert.ok(Math.abs(sideOf(head, 0, V(-0.2, 1.6, 0.08)) - 0.2) < 1e-9, 'level with the neck, 20 cm left');
});
