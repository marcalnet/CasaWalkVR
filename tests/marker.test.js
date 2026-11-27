// The marker (js/marker-tool.js): strokes grow as the nib moves, one draw call
// each; one ink, dark grey; undo and clear; a lost hand ends a stroke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MarkerTool } from '../js/marker-tool.js';
import { MARKER_INK } from '../js/tool-models.js';

function fakeXR() {
	const centerer = new THREE.Group(), anchor = new THREE.Group();
	anchor.add(centerer);
	const annotations = new THREE.Group();
	centerer.add(annotations);
	return { anchor, centerer, tools: { annotations }, soundLevel: 'off', sound: { play() {} }, haptics: { play() {} } };
}

test('drawing: a stroke grows from the nib; finished strokes merge into one mesh, in the one dark grey ink; undo and clear', () => {
	const xr = fakeXR(), m = new MarkerTool(xr), c = { isController: true };
	xr.mode = 'walk'; // (inside: strokes stay and merge)
	m.take(c);
	const nib = m.object; // (moving the whole marker moves its nib)
	m.trigger(c, 'down');
	for (let i = 0; i <= 50; i++) { nib.position.set(i * 0.01, 1, 0); nib.updateMatrixWorld(true); m.update(1 / 72); }
	m.trigger(c, 'up');
	assert.equal(xr.tools.annotations.children.length, 1, 'one stroke, one mesh');
	const s = m.strokes[0];
	assert.ok(s.n > 40, `points along 50 cm: ${s.n}`);
	m.trigger(c, 'down'); nib.position.x += 0.1; nib.updateMatrixWorld(true); m.update(1 / 72); nib.position.y += 0.1; nib.updateMatrixWorld(true); m.update(1 / 72); m.trigger(c, 'up');
	assert.equal(m.strokes.length, 2);
	assert.ok(m.merged.inside.material === m.material && '#' + m.material.color.getHexString() === MARKER_INK.toLowerCase(), 'both strokes in the one mesh, dark grey');
	assert.equal(xr.tools.annotations.children.length, 1);
	assert.ok(m.undo());
	assert.equal(m.strokes.length, 1);
	assert.ok(m.clear());
	assert.equal(xr.tools.annotations.children.length, 0);
});

test('a stroke ends on a jump (a fade, a layer change) and when the holding hand is lost', () => {
	const xr = fakeXR(), m = new MarkerTool(xr), c = { isController: true };
	m.take(c);
	m.trigger(c, 'down');
	m.object.position.set(0, 1, 0); m.object.updateMatrixWorld(true); m.update(1 / 72);
	m.object.position.x += 0.05; m.object.updateMatrixWorld(true); m.update(1 / 72);
	xr.modes = { walk: { fade: { t: 0 } } }; // a teleport starts
	m.update(1 / 72);
	assert.equal(m.drawing, null, 'the teleport ended the stroke');
	xr.modes = { walk: { fade: null } };
	const h = { isHand: true, touch: { tracked: true } };
	m.putBack(); m.take(h);
	m.trigger(h, 'down');
	assert.ok(m.drawing);
	m.gesture(h, { type: 'lost' });
	assert.equal(m.drawing, null, 'a lost hand (its gesture event) ends it');
	m.trigger(h, 'down');
	h.touch.tracked = false;
	m.update(1 / 72);
	assert.equal(m.drawing, null, 'a lost hand ends it');
});

test('20 strokes cost one mesh; the nib jumping ends a stroke', () => {
	const xr = fakeXR(), m = new MarkerTool(xr), c = { isController: true };
	xr.mode = 'walk';
	m.take(c);
	for (let k = 0; k < 20; k++) {
		m.trigger(c, 'down');
		for (let i = 0; i <= 10; i++) { m.object.position.set(i * 0.01, 1 + k * 0.05, 0); m.object.updateMatrixWorld(true); m.update(1 / 72); }
		m.trigger(c, 'up');
	}
	assert.equal(m.strokes.length, 20);
	assert.equal(xr.tools.annotations.children.length, 1, 'one mesh for all the finished strokes');
	m.trigger(c, 'down');
	m.object.position.set(0, 1, 0); m.object.updateMatrixWorld(true); m.update(1 / 72);
	m.object.position.set(0.02, 1, 0); m.object.updateMatrixWorld(true); m.update(1 / 72);
	m.object.position.set(1, 1, 0); m.object.updateMatrixWorld(true); m.update(1 / 72); // (a jump of a metre)
	assert.equal(m.drawing, null, 'the jump ended the stroke');
});

test('strokes drawn at the scale model never show inside; strokes drawn inside show in both places (build 247\'s A1)', () => {
	const xr = fakeXR(), m = new MarkerTool(xr), c = { isController: true };
	const draw = (y) => {
		m.trigger(c, 'down');
		for (let i = 0; i <= 10; i++) { m.object.position.set(i * 0.01, y, 0); m.object.updateMatrixWorld(true); m.update(1 / 72); }
		m.trigger(c, 'up');
	};
	m.take(c);
	xr.mode = 'dollhouse'; draw(1);
	xr.mode = 'walk'; m.fit();
	assert.equal(m.strokes[0].place, 'scale');
	assert.equal(m.merged.scale.visible, false, 'inside: the scale model\'s doodle is hidden');
	draw(1.2);
	assert.equal(m.strokes[1].place, 'inside');
	assert.ok(m.merged.inside.visible !== false);
	assert.ok(m.undo() && m.strokes.length === 1 && m.strokes[0].place === 'scale', 'undo inside takes the inside stroke, never the hidden one');
	assert.equal(m.undo(), false, 'nothing left to undo inside');
	xr.mode = 'dollhouse'; m.fit();
	assert.equal(m.merged.scale.visible, true, 'back at the scale model it shows again');
});

test('strokes at the scale model fade away about 10 s after they are drawn, oldest first; strokes inside stay (build 247\'s B6)', async () => {
	const { FADE } = await import('../js/marker-tool.js');
	const xr = fakeXR(), m = new MarkerTool(xr), c = { isController: true };
	const draw = (y) => {
		m.trigger(c, 'down');
		for (let i = 0; i <= 10; i++) { m.object.position.set(i * 0.01, y, 0); m.object.updateMatrixWorld(true); m.update(1 / 72); }
		m.trigger(c, 'up');
	};
	m.take(c);
	xr.mode = 'walk'; draw(1.2); // (one inside; never a jump between strokes: a jump ends a stroke)
	xr.mode = 'dollhouse'; draw(1);
	m.fit(4); draw(1.1); // (a second, 4 s later)
	const [inside, first, second] = m.strokes;
	const alpha = (t) => m.merged.scale.geometry.attributes.color.array[t.at * 6 * 4 + 3];
	assert.ok(m.merged.scale && first.place === 'scale' && second.place === 'scale', 'both in the scale model\'s one mesh');
	m.fit(FADE.KEEP - 4 + FADE.OUT / 2);
	assert.ok(alpha(first) > 0 && alpha(first) < 1, `the oldest fading (${alpha(first).toFixed(2)})`);
	assert.equal(alpha(second), 1, 'the newer one still whole');
	m.fit(FADE.OUT);
	assert.ok(!m.strokes.includes(first) && alpha(second) === 1, 'the oldest gone, the newer one still whole');
	m.fit(4);
	assert.deepEqual(m.strokes, [inside], 'both gone; the stroke inside stays');
	assert.ok(!m.merged.scale && m.merged.inside.parent, 'the scale model\'s mesh gone; the inside strokes\' mesh untouched');
});

// The stale-input checks (S5's emulator run): the nib's place from the last stroke is no jump. A stroke started after the
// marker was moved elsewhere ended on its first frame (nothing drawn until a second press).
test('a stroke started after the marker moved elsewhere draws: the last stroke\'s nib is no jump', () => {
	const xr = fakeXR(), m = new MarkerTool(xr), c = { isController: true };
	xr.mode = 'walk';
	m.take(c);
	m.trigger(c, 'down');
	for (let i = 0; i <= 5; i++) { m.object.position.set(i * 0.01, 1, 0); m.object.updateMatrixWorld(true); m.update(1 / 72); }
	m.trigger(c, 'up');
	m.object.position.set(1, 1.2, 0.5); m.object.updateMatrixWorld(true); m.update(1 / 72); // (moved a metre away, not drawing)
	m.trigger(c, 'down');
	for (let i = 0; i <= 5; i++) { m.object.position.set(1 + i * 0.01, 1.2, 0.5); m.object.updateMatrixWorld(true); m.update(1 / 72); }
	assert.ok(m.drawing && m.drawing.n >= 2, 'the new stroke draws');
});
