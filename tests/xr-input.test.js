import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHandSource, nextPinch, pinchValue, PINCH_ON, PINCH_OFF } from '../js/xr-input.js';

// Milestone C0.1: bare hands are not controllers, so a pinch (which the Quest
// reports as a select, with a controller-like gamepad) never acts as a trigger.
test('hands, gaze and transient pinches are told apart from controllers', () => {
	const pad = (axes) => ({ mapping: 'xr-standard', buttons: [{}, {}], axes: new Array(axes).fill(0) });
	const touch = { targetRayMode: 'tracked-pointer', profiles: ['meta-quest-touch-plus', 'oculus-touch-v3', 'generic-trigger-squeeze-thumbstick'], gamepad: pad(4) };
	assert.equal(isHandSource(touch), false);
	assert.equal(isHandSource({ ...touch, profiles: [] }), false); // a controller with no profile list yet
	assert.equal(isHandSource({ ...touch, hand: {} }), true); // hand joints
	assert.equal(isHandSource({ targetRayMode: 'tracked-pointer', profiles: ['oculus-hand', 'generic-hand', 'generic-hand-select'], gamepad: pad(0) }), true);
	assert.equal(isHandSource({ targetRayMode: 'tracked-pointer', profiles: [], gamepad: pad(0) }), true); // no thumbstick: not a controller
	assert.equal(isHandSource({ targetRayMode: 'tracked-pointer', profiles: [], gamepad: null }), true);
	assert.equal(isHandSource({ targetRayMode: 'transient-pointer', profiles: [], gamepad: null }), true); // Vision Pro gaze-and-pinch
	assert.equal(isHandSource({ targetRayMode: 'gaze', profiles: [] }), true);
	assert.equal(isHandSource(null), false);
});

// Milestone C0 groundwork: a pinch starts when the tips nearly meet and ends
// only once they are clearly apart, so a shaky pinch never clicks twice.
test('pinch: hysteresis between starting and ending', () => {
	assert.ok(PINCH_ON < PINCH_OFF);
	let held = false;
	const seq = [0.06, 0.03, 0.02, 0.014, 0.02, 0.029, 0.025, 0.031, 0.02, 0.016, 0.012];
	const out = seq.map((d) => (held = nextPinch(held, d)));
	assert.deepEqual(out, [false, false, false, true, true, true, true, false, false, false, true]);
	assert.equal(pinchValue(0.2), 0);
	assert.equal(pinchValue(PINCH_ON), 1);
	assert.equal(pinchValue(0.005), 1);
	const mid = pinchValue(0.04);
	assert.ok(mid > 0 && mid < 1);
});

// The "Pick up your controllers" note (C0.1) is only for hands without joints;
// tracked hands wear the orb and press keys (C0.2).
test('the note shows only for bare hands without joints, and only without controllers', async () => {
	const { XRInput } = await import('../js/xr-input.js');
	const make = (list) => Object.assign(Object.create(XRInput.prototype), { controllers: list });
	const hand = (joints, tracked = joints) => ({ source: { hand: joints ? {} : null }, isHand: true, isController: false, touch: { tracked } });
	const pad = { source: {}, isHand: false, isController: true, touch: { tracked: true } };
	assert.equal(make([hand(false), hand(false)]).handsOnly(), true);
	assert.equal(make([hand(true), hand(true)]).handsOnly(), false);
	assert.equal(make([hand(false), pad]).handsOnly(), false);
	assert.deepEqual(make([hand(true), hand(true, false), pad]).wearers().map((c) => c.isHand), [true, false]);
});

// Build 215's A1 and A2: the Quest went on reporting a hand it did not see, frozen at its last pose; it was drawn in
// the face, wore the orb and the tools, and aimed at the ceiling. A bare hand counts only once seen moving, and not
// while it holds perfectly still, in the room or with the head.
test('a hand the headset froze is not tracked; a real one, trembling, is', async () => {
	const THREE = await import('three');
	const { staleStep, freshStale, STALE } = await import('../js/interaction.js'); // (freshness moved into the rulebook unchanged, §17 step 6)
	const V = (x, y, z) => new THREE.Vector3(x, y, z);
	const dt = 1 / 72;
	// Reported, never seen moving (the hand at the waist since Enter VR): never live.
	let s = freshStale(), live = false;
	for (let t = 0; t < 1; t += dt) live = staleStep(s, V(0.2, 1.2, -0.4), V(0.2, -0.4, -0.4), t);
	assert.equal(live, false, 'frozen from the start: not tracked');
	// A real hand: it trembles by a tenth of a millimetre (far above STALE.MOVE), and is live from its first move.
	s = freshStale();
	const lives = [];
	for (let i = 0; i < 60; i++) { const j = 1e-4 * Math.sin(i * 2.1); lives.push(staleStep(s, V(0.2 + j, 1.2, -0.4), V(0.2 + j, -0.4, -0.4 + j), i * dt)); }
	assert.ok(lives.slice(1).every(Boolean), 'trembling: tracked from the first move');
	// It freezes: still tracked for STALE.AFTER, then not; moving again, at once.
	const at = 60 * dt;
	assert.equal(staleStep(s, s.room.clone(), s.head.clone(), at + STALE.AFTER / 2), true, 'a moment of stillness is not a freeze');
	assert.equal(staleStep(s, s.room.clone(), s.head.clone(), at + STALE.AFTER + 0.01), false, `held still ${STALE.AFTER} s: frozen`);
	assert.equal(staleStep(s, V(0.25, 1.2, -0.4), V(0.25, -0.4, -0.4), at + 1), true, 'moved: tracked again');
	// Frozen with the head (the room moving under it as the head turns): the same.
	const head = s.head.clone();
	for (let t = 0; t <= STALE.AFTER + 0.05; t += dt) live = staleStep(s, V(0.25 + t, 1.2, -0.4), head, at + 1 + dt + t);
	assert.equal(live, false, 'held still with the head: frozen');
});

// The stale-input checks, S1-S10 (in the code's words at the top of js/xr-input.js): nothing acts on what the headset no longer sees.
/** A connected controller entry as XRInput keeps it, its gamepad's buttons settable (pressed by name). */
async function rig() {
	const THREE = await import('three');
	const { XRInput } = await import('../js/xr-input.js'), { freshLost } = await import('../js/interaction.js');
	const names = ['trigger', 'grip', null, 'stickPress', 'a', 'b'];
	const buttons = names.map(() => ({ pressed: false, value: 0 }));
	const press = (name, v) => { const b = buttons[names.indexOf(name)]; b.pressed = v; b.value = v ? 1 : 0; };
	let estimated = false;
	const source = { handedness: 'right', gripSpace: {}, gamepad: { buttons, axes: [0, 0, 0, 0] } };
	const frame = { getPose: () => ({ emulatedPosition: estimated }) };
	const input = Object.create(XRInput.prototype);
	input.renderer = { xr: { getFrame: () => frame, getReferenceSpace: () => ({}) } };
	const c = { index: 0, source, handedness: 'right', isController: true, isHand: false, grip: new THREE.Object3D(), line: { visible: true }, dot: { visible: false },
		tipOffset: new THREE.Vector3(), touch: { kind: null, tracked: false, tip: new THREE.Vector3(), radius: 0.01, select: { value: 0, held: false, down: false, up: false, lost: false, blocked: true } },
		state: { trigger: false, grip: false, stickPress: false, a: false, b: false, stick: new THREE.Vector2(), down: {}, up: {} }, claim: {}, lost: false, lostRec: freshLost(), mask: {}, gestures: [] };
	input.controllers = [c];
	return { input, c, press, hide: (v) => { estimated = v; } };
}

test('S5: a controller out of sight is lost after LOST.AFTER; its press ends with no up edge; seen again, it waits to be let go', async (t) => {
	const { LOST, lostStep, freshLost } = await import('../js/interaction.js');
	const r = freshLost();
	assert.equal(lostStep(r, true, 0) || lostStep(r, true, 5), false, 'never seen really tracked (a runtime that marks every pose estimated): never lost');
	assert.equal(lostStep(r, false, 0), false, 'seen');
	assert.equal(lostStep(r, true, 0), false, 'a moment out of sight is not lost');
	assert.equal(lostStep(r, true, LOST.AFTER - 0.01), false);
	assert.equal(lostStep(r, true, LOST.AFTER + 0.01), true, `out of sight ${LOST.AFTER} s: lost`);
	assert.equal(lostStep(r, false, 1), false, 'seen again: found at once');
	assert.equal(lostStep(r, true, 1.1), false, 'and the count starts again');

	let now = 0;
	t.mock.method(performance, 'now', () => now * 1000);
	const { input, c, press, hide } = await rig();
	const frame = (dt = 1 / 72) => { now += dt; input.update(); };
	frame(); // (seen really tracked)
	press('trigger', true); frame();
	assert.ok(c.state.trigger && c.state.down.trigger && input.active().includes(c), 'pressed in sight');
	hide(true); frame(); frame(LOST.AFTER + 0.01);
	assert.ok(c.lost && !c.state.trigger && !c.state.up.trigger, 'lost: the trigger reads as let go, with no up edge (nothing acts on release)');
	assert.ok(!input.active().includes(c) && !c.touch.tracked && !c.line.visible, 'lost: not active, no touch, no laser');
	frame();
	assert.ok(!c.state.down.trigger && !c.state.up.trigger, 'nothing while lost');
	hide(false); frame();
	assert.ok(!c.lost && input.active().includes(c), 'seen again: active');
	assert.ok(!c.state.trigger && !c.state.down.trigger, 'the trigger held since before is no new press');
	press('trigger', false); frame();
	assert.ok(!c.state.up.trigger, 'letting it go is no release either');
	press('trigger', true); frame();
	assert.ok(c.state.trigger && c.state.down.trigger, 'a new press counts');
});

test('S6: block() (back from Meta\'s menu): buttons held from before read as let go, no edges, until released', async () => {
	const { input, c, press } = await rig();
	press('a', true); input.update();
	assert.ok(c.state.a && c.state.down.a);
	press('a', false); press('trigger', true); // (under the menu: let go of A, pressed the trigger)
	input.block();
	input.update();
	assert.ok(!c.state.trigger && !c.state.down.trigger && !c.state.up.a, 'the trigger pressed under the menu is not a press; A let go meanwhile is no release');
	assert.ok(!c.touch.select.held && !c.touch.select.down, 'the controller tip\'s press (the trigger) is no press either');
	press('trigger', false); input.update(); press('trigger', true); input.update();
	assert.ok(c.state.down.trigger, 'pressed again: a press');
});

test('S3: a controller put down wakes when a button changes, not only when it moves', async () => {
	const { buttonChanged } = await import('../js/xr-input.js');
	const st = (down = {}, up = {}) => ({ down, up });
	assert.equal(buttonChanged(st()), false);
	for (const k of ['trigger', 'grip', 'stickPress', 'a', 'b']) {
		assert.equal(buttonChanged(st({ [k]: true })), true, `${k} pressed`);
		assert.equal(buttonChanged(st({}, { [k]: true })), true, `${k} let go`);
	}
});
