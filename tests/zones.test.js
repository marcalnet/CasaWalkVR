// The areas (js/zones.js): left, centre, right; the body's direction; never at the face. The one areas model: tests/areas.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ZONES, TOOLS, centreOf, followBody, areaOf, keepFromEyes, dampTowards, angleDiff } from '../js/zones.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const deg = THREE.MathUtils.radToDeg;

test('inside: the body follows the head slowly (still within ±25°, and for 2 s past it (D7); a 0.8 s pull then; never 90° behind; held while in use)', () => {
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
});

test('which area a hand is in, with 5° of hysteresis (it enters the centre at the edge, leaves 5° outside); height doesn\'t matter (one centre, 50° each side: presence.md §10)', () => {
	const c = centreOf(0, V(0, 1.6, 0)), r = THREE.MathUtils.degToRad;
	assert.equal(areaOf(r(60), c), 'left');
	assert.equal(areaOf(r(-60), c), 'right');
	assert.equal(areaOf(r(45), c), 'centre', 'a hand resting ready, 45° out: the centre');
	assert.equal(areaOf(r(52), c, 'centre'), 'centre', 'just outside: still the centre');
	assert.equal(areaOf(r(56), c, 'centre'), 'left', 'more than 5° outside: out');
	assert.equal(areaOf(r(52), c, 'left'), 'left', 'from outside: enters only at the edge');
	assert.ok(ZONES.HYST > 0);
});

test('never at the face: pushed out to 0.30 m, never hidden; a damped glide without overshoot', () => {
	const head = V(0, 1.6, 0);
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
