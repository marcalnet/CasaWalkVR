// The meter's readings (build 215's C4, the user's decisions): the screen's value and unit on two lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readingParts } from '../js/measure.js';

test('the screen: the value on one line, its unit on the next; nothing hit: a dash', () => {
	assert.deepEqual(readingParts(0.87, 'cm'), { value: '87', unit: 'cm' }, 'under a metre: centimetres');
	assert.deepEqual(readingParts(2.454, 'cm'), { value: '2.45', unit: 'm' }, 'from a metre: metres, two places');
	assert.deepEqual(readingParts(12.34, 'cm'), { value: '12.3', unit: 'm' }, 'from ten metres: one place');
	assert.deepEqual(readingParts(3.77, 'ftin'), { value: '12\' 4½"', unit: 'ft in' }, 'imperial: feet and inches to the quarter');
	assert.deepEqual(readingParts(null, 'cm'), { value: '—', unit: '' }, 'no dot: a dash');
	assert.deepEqual(readingParts(Number.NaN, 'ftin'), { value: '—', unit: '' });
});

// Build 247's A2, the Tester's finding: a label on a line measured on a wall's face sat in the wall's plane, half hidden by
// it; pulled 5 cm towards the eyes it still went behind the wall past about 9° off head-on. It now stands out along the
// wall's normal just far enough that no corner goes behind the wall's plane, at any view angle.
test('a wall line\'s label: no corner behind the wall at any view angle; across a room, no surface', async () => {
	const THREE = await import('three');
	const { labelOffset, surfaceOf } = await import('../js/laser-meter.js');
	const n = new THREE.Vector3(0, 0, 1); // (the wall's face, towards the viewer)
	const h = 0.2, w = h * 256 / 80, lift = 0.1;
	for (const deg of [0, 9, 30, 60, 85]) for (const pitch of [-40, 0, 30]) {
		const cam = new THREE.Euler(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(deg), 0, 'YXZ');
		const r = new THREE.Vector3(1, 0, 0).applyEuler(cam), u = new THREE.Vector3(0, 1, 0).applyEuler(cam);
		const d = labelOffset(n, r, u, w, h, lift);
		let low = Infinity;
		for (const sx of [-1, 1]) for (const v of [lift, lift + h]) low = Math.min(low, d + r.dot(n) * sx * w / 2 + u.dot(n) * v);
		assert.ok(low >= -1e-9, `${deg}° turned, ${pitch}° pitched: lowest corner ${low.toFixed(4)} m in front of the wall`);
		if (deg === 0 && pitch === 0) assert.ok(d < 1e-9, 'head-on: on the wall');
	}
	const a = new THREE.Vector3(0, 0, 1), b = new THREE.Vector3(0.1, 0, 0.99).normalize();
	assert.ok(surfaceOf(a, b)?.distanceTo(a.clone().add(b).normalize()) < 1e-9, 'both ends on one wall: its normal');
	assert.equal(surfaceOf(a, new THREE.Vector3(0, 0, -1)), null, 'opposite walls: no surface (towards the eyes instead)');
	assert.equal(surfaceOf(a, null), null);
});
