// The headset experience without a headset (js/xr.js and its parts): built
// in Node with a stand-in renderer and the example home, so the menus, mode
// changes, leaving VR and the tool claims are checked on every `npm test`.
// The emulated headset session (scripts/xr-test.js) checks the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { unzipSync } from 'fflate';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { parseHome, buildHome } from '../js/sh3d.js';
import { prepareObjText } from '../js/formats.js';
import { optimiseModel, unmergedModel } from '../js/optimise.js';
import { readoutText } from '../js/hand-readout.js';
import { devFlags } from '../js/dev.js';
import { XRExperience } from '../js/xr.js';
import { HOLD } from '../js/xr-tools.js';

const FILE = path.resolve(import.meta.dirname, '../examples/example-home.sh3d');

/** An XRExperience with the example home, a pretend session and two pretend controllers. nomerge: the model as loaded (?nomerge). */
async function setup({ nomerge = false, file = FILE } = {}) {
	const entries = unzipSync(new Uint8Array(fs.readFileSync(file)));
	const home = parseHome(new TextDecoder().decode(entries['Home.xml']));
	const built = await buildHome(home, { loadModel: async (ref) => new OBJLoader().parse(prepareObjText(new TextDecoder().decode(entries[ref])).replace(/^\s*mtllib.*$/gm, '')) });
	const { group, layers } = nomerge ? unmergedModel(built.root) : optimiseModel(built.root);
	const scene = new THREE.Scene(), rig = new THREE.Group(), camera = new THREE.PerspectiveCamera(), anchor = new THREE.Group(), centerer = new THREE.Group();
	rig.add(camera); anchor.add(centerer); centerer.add(group); scene.add(rig, anchor);
	camera.position.set(0, 1.6, 0);
	camera.updateMatrixWorld(true);
	let ended = 0;
	const renderer = { xr: { getController: () => new THREE.Group(), getControllerGrip: () => new THREE.Group(), getHand: () => Object.assign(new THREE.Group(), { joints: {} }) } };
	const x = new XRExperience({ renderer, scene, camera, rig, anchor, centerer, onEnd: () => ended++ });
	const b = built.bounds;
	centerer.position.set(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
	x.setModel({ group, layers, storeys: built.storeys, storeyNames: built.storeyNames, bounds: b, observer: built.observer, multiLevel: home.storeys.length > 1, plan: built.plan });
	// A pretend session with two controllers (buttons as in the xr-standard mapping).
	x.session = { end: () => x.handleEnd() };
	x.headLive = true; // (the pretend session's camera is the head from the start: no page view to replace, js/xr.js takeHead)
	x.sessionMode = 'ar';
	x.pause.tipsOn = false; // (no tips but in the pause's own tests: they would hold every move)
	x.fan.meter.m.units = 'cm'; // (whatever this machine's region: the meter's checks read metres)
	const pads = {};
	for (const [i, hand] of [[0, 'left'], [1, 'right']]) {
		const c = x.input.controllers[i];
		pads[hand] = { buttons: Array.from({ length: 6 }, () => ({ pressed: false })), axes: [0, 0, 0, 0] };
		c.source = { gamepad: pads[hand], handedness: hand };
		c.handedness = hand;
		c.isController = true;
		x.input.hands[hand] = c;
	}
	x.setMode('dollhouse', { measure: false });
	x.stepPresence(10); // (the pretend session is already running: the place's own things fully in, as after Enter VR's move; js/presence.js)
	const BUTTON = { trigger: 0, grip: 1, stick: 3, a: 4, b: 5 };
	const press = (hand, name, v = true) => { pads[hand].buttons[BUTTON[name]].pressed = v; };
	const frame = (dt = 1 / 72) => x.update(dt);
	// Moving between layers takes a few frames (the dive or surface transition).
	const settle = () => { for (let i = 0; i < 240 && x.layerFx; i++) frame(); }; // (the tunnel zoom takes 1.6 s, then the fade lifts)
	// (After a move the tools arrive once the place is lit, a delay and their rest later (build 326's D11): a test waits for them as a person would.)
	const arrive = () => { for (let i = 0; i < 72 * 4 && (x.fan.arriving || x.fan.alpha < 1 || x.fan.popOf() < 1 || (x.ui.wrist.holder && x.ui.wrist.alpha < 1)); i++) frame(); }; // (and popped in, D11a, the main hand's keys with them)
	const go = (id) => { x.menuAction(id); settle(); arrive(); };
	return { x, ended: () => ended, press, frame, settle, go, arrive, hands: x.input.hands };
}

const shape = (rows) => rows.map((r) => r.map((c) => [c.id, c.type, c.label, ...(c.options ?? []).map((o) => o.label)].join(':')).join(' | '));

test('?nomerge (the model as loaded, for debugging): the headset takes it, shadows are set on every mesh, in and back work', async () => {
	const { x, go } = await setup({ nomerge: true });
	const meshes = [];
	x.model.layers.main.traverse((m) => { if (m.isMesh) meshes.push(m); });
	assert.ok(meshes.length > 10 && x.model.layers.main.children.some((c) => !c.isMesh), 'the layers hold the pieces\' groups, not merged meshes');
	assert.ok(meshes.every((m) => m.receiveShadow), 'every mesh, however deep, gets its shadow flags');
	go('in');
	assert.equal(x.mode, 'walk');
	go('back');
	assert.equal(x.mode, 'dollhouse');
});

test('the pause with no tip left (§1, revised): a steady place is the plain fade\'s short dark; an unsteady one shows the void, the rings and the place\'s name past 0.3 s, and fades in at 3 s', async () => {
	const { x, frame: step } = await setup();
	const { PAUSE } = await import('../js/pause.js');
	let clock = 0; // (the cap counts real seconds: here they pass with the frames)
	x.pause.clock = () => clock;
	const frame = (dt = 1 / 72) => { clock += dt; step(dt); };
	frame();
	// Steady: Walk in, then ten even frames after the move and it lifts; nothing shows.
	x.menuAction('in');
	let shown = false, n = 0;
	while (x.layerFx && !x.pause.fx.pause && n++ < 400) frame();
	n = 0;
	while (x.pause.fx?.pause && n++ < 400) { frame(1 / 36); shown ||= x.pause.group.visible; }
	assert.ok(!shown && n <= 11 && x.mode === 'walk', `steady: lifted after ${n} frames, nothing shown`);
	while (x.layerFx) frame();
	// Unsteady (every other frame over 3.5 refreshes): the void and the rings with the room's name, then in at the cap.
	x.menuAction('back');
	n = 0;
	while (x.layerFx && !x.pause.fx.pause && n++ < 400) frame();
	let t = 0, at = null;
	while (x.pause.fx?.pause && t < 10) {
		const dt = (n++ % 2) ? 1 / 16 : 1 / 72; // (every other frame over 3.5 refreshes: never ready)
		frame(dt); t += dt;
		if (at === null && x.pause.group.visible) at = { t, floor: x.pause.floor.visible };
	}
	assert.ok(at && at.t > PAUSE.GAP && at.t < PAUSE.GAP + 0.05 && at.floor, `past the 0.3 s gap: the void and the rings (${JSON.stringify(at)})`);
	assert.ok(Math.abs(t - PAUSE.READY_LIMIT) < 1 / 16 + 1e-6, `the cap: in at 3 s, within a frame (${t.toFixed(2)} s)`);
	assert.equal(x.pause.last.capped, true);
	while (x.layerFx) frame();
	// The cap is real seconds (the audit's S7): a stall of 1.4 s (one frame, its dt capped at 0.1 s) counts as 1.4 s.
	x.menuAction('in');
	n = 0;
	while (x.layerFx && !x.pause.fx.pause && n++ < 400) frame();
	frame(1 / 72); frame(1 / 36);
	clock += 1.4; step(0.1); // (the stall)
	t = 0;
	while (x.pause.fx?.pause && t < 3) { const dt = (n++ % 2) ? 1 / 16 : 1 / 72; frame(dt); t += dt; }
	assert.ok(t < 3 - 1.4 + 0.1, `in by 3 s of real time, the stall counted in full (${(t + 1.4 + 0.1).toFixed(2)} s)`);
	while (x.layerFx) frame();
	x.menuAction('back');
	while (x.layerFx) frame();
	while (x.layerFx) frame();
	assert.equal(x.mode, 'dollhouse');
	// Inside, the name is the room's.
	x.menuAction('in');
	n = 0;
	while (x.layerFx && !x.pause.fx.pause && n++ < 400) frame();
	t = 0;
	while (x.pause.fx?.pause && t < 1) { const dt = (n++ % 2) ? 1 / 16 : 1 / 72; frame(dt); t += dt; }
	assert.ok(x.roomHere() && x.pause.tipLabel.text === x.roomHere() && x.pause.tipLabel.mesh.visible, `Walk in: the room's name where the tip would be ("${x.pause.tipLabel.text}")`);
	while (x.layerFx) frame();
});

test('leaving VR leaves nothing stuck: mid walk-in the gallery\'s scale, a Shadows switch still switching on (the audit\'s S5, C2)', async () => {
	const { x, frame, hands } = await setup();
	frame();
	// Mid walk-in: the tunnel zoom scales the gallery up; the session ends.
	x.menuAction('in');
	for (let i = 0; i < 60 && x.stage.scale.x <= 1.05; i++) frame();
	assert.ok(x.stage.scale.x > 1.05, `the tunnel scales the gallery (${x.stage.scale.x.toFixed(2)})`);
	x.handleEnd();
	assert.equal(x.stage.scale.x, 1, 'back to its size');
	// Shadows switching on: the session ends.
	const { x: y, frame: f2 } = await setup();
	f2();
	y.lighting ??= { shadows: false, time: 'morning', setShadows(v) { this.shadows = v; }, refresh() {}, setTime() {}, nextTime() {} }; // (no lighting in these tests: a stand-in)
	y.menuAction('shadows');
	assert.equal(y.shadowsBusy, true, 'Shadows switching on');
	y.handleEnd();
	assert.equal(y.shadowsBusy, false, 'the switch is free again');
});

test('the settings wing: the same three tabs at both layers (How to move, View, General), no Close key (the foot says how to close), every target big enough to touch, 34 cm tall', async () => {
	const { x } = await setup();
	for (const p of Object.values(x.menus)) {
		assert.deepEqual(p.tabs.map((t) => t.label), ['How to move', 'View', 'General']);
		assert.deepEqual(p.tabs.map((t) => t.id), ['move', 'view', 'general']);
		assert.equal(p.lead, undefined, 'no How to move key: it is a tab');
		assert.deepEqual(shape(p.tabs[0].rows), ['guide:drawn:'], 'How to move: the guide alone');
		assert.deepEqual(shape(p.tabs[1].rows), ['light:choice:Time of day:Morning:Noon:Sunset:Night', 'shadows:switch:Shadows',
			'depth:switch:Depth shading', 'view:switch:Passthrough', 'seethrough:switch:Transparent walls']);
		assert.deepEqual(shape(p.tabs[2].rows), ['height:choice:Height:Yours:1.4 m:1.7 m:2.0 m', 'mainHand:choice:Main hand:Right:Left',
			'units:choice:Units:m · cm:ft · in', 'sound:switch:Sound'], 'General: Height, Main hand, Units, Sound (New visitor went: build 215, B4; Units came with the simpler tools, C10)');
		assert.ok(!p.get('lens'), 'no lens to choose: the camera has one, 24 mm');
		assert.ok(p.size.h / p.size.w * p.mesh.geometry.parameters.width <= 0.34 + 1e-6, `34 cm tall at most (harmony conflict 13): ${(p.size.h / p.size.w * p.mesh.geometry.parameters.width * 100).toFixed(1)} cm`);
		assert.equal(p.actions, undefined, 'no action rows on the board: the doors are on the wrist');
		assert.ok(!p.rects().some((r) => /close/i.test(r.id)) && !p.hint, 'no close row and no close line on the card: the Close key under it says it (build 326\'s D4)');
		assert.ok(!p.get('levels'), 'Levels is not on the board: a stack of keys beside the doors');
		// Touch targets: at least 4 cm (the wing is 40 cm wide).
		const m = p.mesh.geometry.parameters.width / p.size.w;
		for (const r of p.rects()) assert.ok(Math.min(r.w, r.h) * m >= 0.04 - 1e-9, `${r.id} ${r.value ?? ''}: ${(Math.min(r.w, r.h) * m * 100).toFixed(1)} cm`);
	}
	assert.equal(x.menus.dollhouse.title, 'Settings', 'one title at both layers');
	assert.equal(x.menus.walk.title, 'Settings');
	// Scale-model settings are greyed out inside; the boards are the same size whatever the tab.
	assert.ok(Object.values(x.menus).every((p) => !p.get('figure') && !p.get('photo') && !p.get('recentre') && !p.get('exit')), 'no figure, Photo, Recentre or Exit VR');
	const h = x.menus.dollhouse.size.h;
	for (const tab of ['general', 'move']) { x.menus.dollhouse.setTab(tab); assert.equal(x.menus.dollhouse.size.h, h, tab); }
	x.menus.dollhouse.setTab('view');
});

test('the main hand\'s keys (build 215, C8): ← Back (round, held 1 s) and Settings, the same at both layers; Walk in → is on the plinth only', async () => {
	const { keysFor, BACK_HOLD, KEYS } = await import('../js/wrist-menu.js');
	const doll = keysFor('dollhouse'), inside = keysFor('walk');
	assert.deepEqual(Object.fromEntries(Object.entries(doll).map(([k, v]) => [k, [v.id, v.look, v.label, v.caption ?? '', v.hold ?? 0]])), {
		back: ['back', 'outline', '\u2190 Back', 'Leave VR', BACK_HOLD], settings: ['settings', 'plain', 'Settings', 'and help', 0],
		report: ['report', 'plain', 'Report', '', 1], // (development only, with ?record or ?rules: §16.3b)
	});
	assert.equal(BACK_HOLD, 1);
	assert.deepEqual([inside.back.id, inside.back.caption, inside.settings.id], ['back', 'Scale model', 'settings'], 'inside: the same two keys');
	const { x } = await setup();
	assert.ok(x.ui.wrist.keys.back.round && x.ui.wrist.keys.settings.round && x.ui.wrist.keys.back.w === 0.07, 'both round, 7 cm');
	assert.ok(KEYS.ABOVE === 0.15 && Math.abs(KEYS.APART - 0.082) < 1e-9, '15 cm over the hand, 8.2 cm apart');
	assert.ok(!x.ui.wrist.orb && !x.ui.wrist.cross, 'no orb, no arc');
});

test('B / Y with nothing open: a light tick on the press; held 1 s it is ← Back (the ring fills on the ← Back key); a short press does nothing; let go early, the ring drains', async () => {
	const { x, press, frame, settle, go, arrive, ended, hands } = await setup();
	hands.left.grip.visible = hands.right.grip.visible = true;
	go('in');
	const felt = [], play = x.haptics.play.bind(x.haptics);
	x.haptics.play = (c, name) => { felt.push(name); return play(c, name); };
	press('right', 'b'); frame();
	assert.deepEqual(felt, ['tick'], 'the press: a light tick at once (the hold has begun: the UX review\'s S4)');
	for (let i = 0; i < 9; i++) frame(); press('right', 'b', false); frame();
	assert.ok(x.mode === 'walk' && !x.layerFx, 'a short press: nothing');
	const ring = () => x.ui.wrist.keys.back.ring;
	press('right', 'b'); for (let i = 0; i < 40; i++) frame();
	assert.ok(ring()?.group.visible && ring().shown > 0.4, 'the ring fills on ← Back');
	assert.equal(hands.right.claim.b, 'hand keys', 'held, B is the main hand\'s keys\' at the gate (rung 3, step 7(c))');
	{ // (and its fill is drawn as seen from the front: swept clockwise, one-sided, it never was: build 247's A4)
		const f = ring().fill, p = f.geometry.attributes.position, i = f.geometry.index, v = (n) => new THREE.Vector3().fromBufferAttribute(p, i.getX(n));
		const facesYou = new THREE.Triangle(v(0), v(1), v(2)).getNormal(new THREE.Vector3()).z > 0;
		assert.ok(facesYou || f.material.side !== THREE.FrontSide, 'the fill faces the eyes (or is two-sided)');
	}
	press('right', 'b', false); frame();
	for (let i = 0; i < 20; i++) frame();
	assert.ok(x.mode === 'walk' && ring().shown === 0, 'let go early: it drains back, nothing happens');
	press('right', 'b'); for (let i = 0; i < 80; i++) frame(); press('right', 'b', false); frame(); settle();
	assert.equal(x.mode, 'dollhouse', 'held 1 s: back to the scale model');
	arrive(); // (← Back shown again with the tools: hidden, B does nothing, D11)
	press('right', 'b'); for (let i = 0; i < 80; i++) frame(); press('right', 'b', false); frame(); settle();
	assert.equal(ended(), 1, 'at the scale model, held: it leaves VR (one key, one behaviour)');
});

test('the held ← Back key fills from the first contact (the asks 3.2; the UX review\'s C2): a tip resting on its face, never pushed in, presses it at 1 s', async () => {
	const { x, frame, hands, ended } = await setup();
	const { TOUCH } = await import('../js/touch.js');
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.right.grip.position.set(0.3, 1.1, -0.35);
	for (let i = 0; i < 20; i++) frame(); // (the keys over the right controller)
	const k = x.ui.wrist.keys.back;
	const put = (depth) => { // (the left controller's tip `depth` in front of the key's face: negative is pushed in)
		k.group.updateMatrixWorld(true);
		const at = k.group.localToWorld(new THREE.Vector3(0, 0, 0.006 + TOUCH.RADIUS + depth));
		const c = hands.left;
		c.grip.updateMatrixWorld(true);
		const tip = c.touch.tip.clone();
		c.grip.position.add(x.rig.worldToLocal(at.clone()).sub(x.rig.worldToLocal(tip)));
	};
	put(0.03); frame(); put(0.03); frame();
	for (let d = 0.03; d > 0.002; d -= 0.004) { put(d); frame(); } // (coming in from the front)
	let n = 0;
	for (; n < 110 && !x.layerFx && !ended(); n++) { put(-0.002); frame(); } // (resting on it: in contact, never past the 8 mm click)
	assert.ok(x.layerFx || ended(), `pressed after ${(n / 72).toFixed(2)} s in contact`);
	assert.ok(n / 72 >= 0.95 && n / 72 <= 1.1, `about 1 s (${(n / 72).toFixed(2)} s)`);
});

test('Meta\'s menu over a fingertip resting on ← Back (the Tester\'s finding on S6): back from the menu, still resting, the hold starts again; it never finishes the time from before', async () => {
	const { x, frame, hands, ended } = await setup();
	const { TOUCH } = await import('../js/touch.js');
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.right.grip.position.set(0.3, 1.1, -0.35);
	for (let i = 0; i < 20; i++) frame();
	const k = x.ui.wrist.keys.back;
	const put = (depth) => {
		k.group.updateMatrixWorld(true);
		const at = k.group.localToWorld(new THREE.Vector3(0, 0, 0.006 + TOUCH.RADIUS + depth));
		const c = hands.left;
		c.grip.updateMatrixWorld(true);
		c.grip.position.add(x.rig.worldToLocal(at.clone()).sub(x.rig.worldToLocal(c.touch.tip.clone())));
	};
	put(0.03); frame(); put(0.03); frame();
	for (let d = 0.03; d > 0.002; d -= 0.004) { put(d); frame(); }
	for (let n = 0; n < 0.8 * 72; n++) { put(-0.002); frame(); } // (0.8 s of the 1 s hold)
	assert.ok(!x.layerFx && !ended(), 'not yet');
	x.setHidden(true); frame(); x.setHidden(false);
	let n = 0;
	for (; n < 110 && !x.layerFx && !ended(); n++) { put(-0.002); frame(); }
	assert.ok(n / 72 > 0.5, `back from the menu, still resting: it did not finish the 0.2 s left (pressed after ${(n / 72).toFixed(2)} s)`);
});

test('the main hand\'s keys float over it (build 215, C8): 15 cm up, ← Back on its axis, Settings to its outer side, facing the eyes; in the centre they wait at the right edge; a reaching left tip never moves them; one touch on Settings opens the wing, and they are gone while it is open (P9); B closes it; the left hand\'s keys mirror', async () => {
	const { x, frame, hands, press } = await setup();
	const w = x.ui.wrist;
	x.model.storeys = 1; x.modes.dollhouse.buildLevels(); // (no levels stack: over it the keys rise clear of it, the ruling before A2, tested on its own)
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.45, 0.9, 0.05);
	hands.right.grip.position.set(0.5, 1.1, -0.15); // (well out to the right, 73°: the keys ride it outside the centre, presence.md §10)
	for (let i = 0; i < 40; i++) frame();
	const grip = hands.right.grip.getWorldPosition(new THREE.Vector3()), right = x.viewAxes().right;
	const back = w.keys.back.group.getWorldPosition(new THREE.Vector3()), set = w.keys.settings.group.getWorldPosition(new THREE.Vector3());
	assert.ok(w.wearer === hands.right && w.group.visible, 'over the right controller');
	assert.ok(Math.abs(back.y - grip.y - 0.15) < 0.01 && Math.hypot(back.x - grip.x, back.z - grip.z) < 0.01, `← Back 15 cm straight over the grip (${(back.y - grip.y).toFixed(3)} up)`);
	const seenRight = back.clone().sub(x.headWorld()).cross(new THREE.Vector3(0, 1, 0)).normalize(); // (your right as you look at them, 73° out)
	assert.ok(set.clone().sub(back).dot(seenRight) > 0.07, `Settings to the outer side (your right as seen; 8.2 cm): ${set.clone().sub(back).dot(seenRight).toFixed(3)}`);
	const toEye = x.headWorld().sub(w.group.getWorldPosition(new THREE.Vector3())).normalize(), face = new THREE.Vector3(0, 0, 1).transformDirection(w.group.matrixWorld);
	assert.ok(face.dot(toEye) > 0.99, 'facing the eyes');
	// The right hand over the model (the centre): they glide to the right edge and wait there.
	hands.right.grip.position.set(0.0, 1.2, -0.6);
	for (let i = 0; i < 72; i++) frame();
	assert.equal(w.mode, 'edge', 'waiting at the edge');
	// A reaching left tip (within 25 cm of a key): they stay put while the right hand moves.
	hands.right.grip.position.set(0.5, 1.1, -0.15); for (let i = 0; i < 72; i++) frame();
	const still = w.group.position.clone();
	for (const k of [0.3, 0.25, 0.2, 0.15]) { hands.left.grip.position.copy(x.rig.worldToLocal(w.keys.back.group.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(-k, 0, 0.05)))); frame(); } // (coming: the keys hold still for a hand that comes, the Designer's K1)
	assert.ok(w.reach, 'the left tip within reach');
	// One touch on Settings: the wing opens; again: it closes.
	const { TOUCH } = await import('../js/touch.js');
	const tap = () => { const k = w.keys.settings; for (const d of [0.04, 0.02, 0.005, -0.01, -0.01, 0.04, 0.06]) { k.group.updateMatrixWorld(true); const at = k.group.localToWorld(new THREE.Vector3(0, 0, 0.006 + TOUCH.RADIUS + d)); hands.left.grip.position.add(x.rig.worldToLocal(at).sub(x.rig.worldToLocal(hands.left.touch.tip.clone()))); frame(); } };
	tap();
	assert.ok(x.ui.menu, 'one touch on Settings opens the wing');
	assert.ok(w.group.position.distanceTo(still) < 0.02, 'the reaching hand never moved them');
	hands.left.grip.position.set(-0.45, 0.9, 0.05); for (let i = 0; i < 18; i++) frame();
	assert.ok(!w.live && !w.group.visible, `with the wing open the keys are gone, faded in 0.2 s and inert at once (P9, presence.md §9.3; alpha ${w.alpha.toFixed(2)})`);
	press('right', 'b'); frame(); press('right', 'b', false); frame();
	assert.ok(!x.ui.menu, 'B closes it');
	for (let i = 0; i < 18; i++) frame();
	assert.ok(w.live && w.group.visible, 'the keys back');
	// Inside: ← Back's caption says where it goes.
	x.ui.closeAll(); x.menuAction('in'); for (let i = 0; i < 240 && x.layerFx; i++) frame(); frame();
	assert.equal(w.keys.back.spec.caption, 'Scale model', 'inside, ← Back goes to the scale model');
	// A controller's aim, then the wing opened: the aim is cancelled (as a bare hand's), nothing moves on release.
	hands.left.grip.position.set(-0.45, 0.9, 0.05); hands.right.ray.position.set(0.3, 1.2, -0.3); hands.right.ray.lookAt(new THREE.Vector3(0.3, 0, -1.5));
	const pads = x.input.controllers.map((c) => c.source.gamepad);
	pads[1].buttons[0].pressed = true; frame(); frame();
	const aiming = !!x.modes.walk.tele, rig0 = x.rig.position.clone();
	x.menuAction('settings'); frame();
	pads[1].buttons[0].pressed = false; frame(); frame();
	assert.ok(aiming && !x.modes.walk.tele && x.rig.position.distanceTo(rig0) < 1e-6, 'the wing opened mid-aim: cancelled, no jump');
	x.ui.closeAll(); x.menuAction('back'); for (let i = 0; i < 240 && x.layerFx; i++) frame(); frame();
	// Main hand: Left: the keys over the left hand, Settings to its outer side (your left).
	x.menuAction({ id: 'mainHand', value: 'left' });
	hands.left.grip.position.set(-0.5, 1.1, -0.15); hands.right.grip.position.set(0.45, 0.9, 0.05);
	for (let i = 0; i < 60; i++) frame();
	const b2 = w.keys.back.group.getWorldPosition(new THREE.Vector3()), s2 = w.keys.settings.group.getWorldPosition(new THREE.Vector3());
	const seenRight2 = b2.clone().sub(x.headWorld()).cross(new THREE.Vector3(0, 1, 0)).normalize();
	assert.ok(w.wearer === hands.left && s2.clone().sub(b2).dot(seenRight2) < -0.07, `mirrored: over the left hand, Settings on your left (${w.wearer?.handedness}, ${s2.clone().sub(b2).dot(seenRight2).toFixed(3)}, side ${w.side})`);
	x.menuAction({ id: 'mainHand', value: 'right' });
});

test('the levels stack beside the doors: one key per level, ground at the bottom, the chosen one filled; one level has none', async () => {
	const { x } = await setup();
	const d = x.modes.dollhouse, key = (i) => d.doors.keys.get(`level${i}`), inn = d.doors.keys.get('in');
	assert.equal(d.levelCount, 2, 'the example home has two levels');
	assert.deepEqual([0, 1].map((i) => [key(i).spec.id, key(i).spec.look, key(i).spec.label, key(i).group.visible]), [['level:0', 'plain', 'Ground floor', true], ['level:1', 'chosen', 'First floor', true]], 'the top key means all levels');
	assert.ok(key(0).group.position.y < key(1).group.position.y, 'ground at the bottom');
	assert.ok(key(0).group.position.x > inn.group.position.x + inn.w / 2 + 0.1 && Math.abs(key(0).group.position.x - key(1).group.position.x) < 1e-9, 'a stack to the right of Walk in: the main hand\'s side (build 326\'s B9)');
	assert.ok(Math.abs(key(0).group.position.x - key(0).w / 2 - 0.30) < 1e-9 && Math.abs(key(0).group.position.x + key(0).w / 2 - 0.44) < 1e-9 && Math.abs(inn.group.position.x) < 1e-9, `the stack's inner edge 30 cm right, out of the corridor to the house, its 14 cm keys reaching 44 cm; Walk in → in the middle (build 247's C7b, C7c)`);
	assert.deepEqual([+key(0).w.toFixed(3), key(0).h, +key(1).w.toFixed(3)], [0.14, 0.05, 0.14], 'level keys 5 cm tall, one width for the stack: "Ground floor" at 1.4° needs 14 cm (build 215, C5)');
	// Another home, more than six levels with short names: the keys made again, 11 x 4 cm.
	const names = x.model.storeyNames, storeys = x.model.storeys;
	x.model.storeys = 7; x.model.storeyNames = Array.from({ length: 7 }, (_, i) => `Level ${i}`); d.buildLevels();
	assert.ok([...Array(7).keys()].every((i) => Math.abs(key(i).w - 0.11) < 1e-9 && key(i).h === 0.04 && key(i).group.visible && key(i).face.geometry.parameters.height === 0.04), 'seven levels: 11 x 4 cm keys, made again');
	assert.ok(key(0).group.position.y < key(6).group.position.y);
	assert.ok(Math.abs(key(0).group.position.x - key(0).w / 2 - 0.30) < 1e-9, 'the same inner edge with 11 cm keys (a wider stack grows outward)');
	x.model.storeys = storeys; x.model.storeyNames = names; d.buildLevels();
	assert.ok(Math.abs(key(0).w - 0.14) < 1e-6 && !key(2).group.visible, 'back to two: 14 cm again, the others hidden');
	assert.ok(d.levelTitle.mesh.visible && d.levelTitle.text === 'Levels');
	x.menuAction({ id: 'levels', value: 0 });
	assert.equal(x.maxStorey, 0);
	assert.deepEqual([key(0).spec.look, key(1).spec.look], ['chosen', 'plain'], 'the level chosen is filled');
	x.menuAction({ id: 'levels', value: 1 });
	assert.equal(x.maxStorey, null);
	// A one-level home has no stack.
	x.model.storeys = 1; d.buildLevels();
	assert.ok(d.levelCount === 0 && !key(0).group.visible && !d.levelTitle.mesh.visible);
});

test('the levels out of the laser\'s way to the house (build 247\'s C7b, C7c): from either hand at chest or waist height, a laser to any near-half room\'s middle or floor never meets a level key first (Walk in →, in the middle, may: counted); Walk in → 5° or more under the Settings wing; the levels mirror with the main hand', async (t) => {
	const { x, frame, hands } = await setup();
	const d = x.modes.dollhouse, V = THREE.Vector3, ray = new THREE.Raycaster();
	ray.layers.enableAll(); // (as the app's lasers: the keys are on the interface layer, js/photo.js INTERFACE_LAYER)
	hands.left.grip.position.set(-0.45, 1.0, -0.1); hands.right.grip.position.set(0.45, 1.0, -0.1);
	for (let i = 0; i < 20; i++) frame();
	const plan = x.model.plan;
	const corridor = (label) => {
		x.scene.updateMatrixWorld(true);
		const eye = x.headWorld(), faces = d.doors.list.filter((k) => k.out && k.group.visible).map((k) => k.face);
		const { pointable } = x.targets();
		const mid = x.centerer.localToWorld(new V((x.model.bounds.min.x + x.model.bounds.max.x) / 2, 0, (x.model.bounds.min.z + x.model.bounds.max.z) / 2));
		const rooms = plan.rooms.map((r) => {
			const m = r.points.reduce((a, p) => [a[0] + p[0] / r.points.length, a[1] + p[1] / r.points.length], [0, 0]);
			return { name: r.name || '(unnamed)', room: true, p: x.centerer.localToWorld(new V(m[0], r.floorY + 0.02, m[1])) };
		}).filter((r) => r.p.distanceTo(eye) < mid.distanceTo(eye)); // (the near half: nearer the eyes than the model's middle)
		assert.ok(rooms.length >= 3, `${label}: rooms in the near half (${rooms.length})`);
		// Besides the rooms' middles, a 5 cm grid (as seen) over the near half of the house's floor (C7b, check 9).
		const B = x.model.bounds, step = 0.05 / x.centerer.getWorldScale(new V()).x;
		for (let mx = B.min.x; mx <= B.max.x; mx += step) for (let mz = B.min.z; mz <= B.max.z; mz += step) {
			const p = x.centerer.localToWorld(new V(mx, B.min.y + 0.02, mz));
			if (p.distanceTo(eye) < mid.distanceTo(eye)) rooms.push({ name: `floor (${(p.x - eye.x).toFixed(2)}, ${(p.z - eye.z).toFixed(2)})`, p });
		}
		const bad = [];
		let counted = 0, walkIn = 0, allRays = 0, roomRays = 0, roomWalkIn = 0;
		// Each hand from chest to waist height (0.30-0.70 m below the eyes, every 5 cm), 10-25 cm ahead (at least 15 cm behind the
		// doors' depth, 0.40 m: a hand further forward is reaching for the keys, and a dot on the key beside it is honest; C7b, check 6),
		// 15 and 30 cm to its side.
		for (const side of [-1, 1]) for (let h = 0.30; h <= 0.701; h += 0.05) for (const ahead of [0.1, 0.175, 0.25]) for (const out of [0.15, 0.3]) {
			const from = new V(eye.x + side * out, eye.y - h, eye.z - ahead);
			for (const r of rooms) {
				const inward = Math.abs(r.p.x - eye.x) <= out - 0.05; // (C7b, check 8: a hand counts for the targets at least 5 cm nearer the middle; a target straight ahead of the hand, or further out, may meet the key in front of it)
				ray.set(from, r.p.clone().sub(from).normalize());
				const key = ray.intersectObjects(faces, false)[0], house = ray.intersectObjects(pointable, false)[0];
				if (!house) continue; // (a ray that never reaches the house aims at nothing)
				const first = key && key.distance < house.distance;
				if (first && key.object.userData.key?.slot === 'in') walkIn++; // (C7c: Walk in → in the middle may take a low aim at a near room; both step inside: counted over every target)
				allRays++;
				if (r.room) { roomRays++; if (first && key.object.userData.key?.slot === 'in') roomWalkIn++; } // (the rooms' middles on their own: the Designer's measure)
				if (!inward) continue;
				counted++;
				if (first && key.object.userData.key?.slot !== 'in') bad.push(`${side < 0 ? 'L' : 'R'} ${h.toFixed(2)} below, ${ahead} ahead, ${out} out → ${r.name}: ${key.object.userData.key?.slot}`);
			}
		}
		assert.ok(counted >= 2000, `${label}: lasers to the house counted (${counted})`);
		assert.deepEqual(bad.slice(0, 12), [], `${label}: no laser to the house meets a level key first (${bad.length} of ${counted})`);
		t.diagnostic(`${label}: ${walkIn} of ${allRays} lasers to the house meet Walk in → first; to the rooms' middles, ${roomWalkIn} of ${roomRays} (${(100 * roomWalkIn / Math.max(1, roomRays)).toFixed(1)}%) (C7c: counted, not a rule)`);
		const inn = d.doors.keys.get('in'), sideOf = x.stage.worldToLocal(inn.face.getWorldPosition(new V())).x;
		const lv = d.doors.keys.get('level0'), lvSide = x.stage.worldToLocal(lv.face.getWorldPosition(new V())).x;
		return { inX: sideOf, levelsX: lvSide };
	};
	const right = corridor('Main hand: Right');
	{ // Stacks of long names (14 cm keys), 2, 4, 6 and 7 levels (up to 36 cm tall), grow outward, never into the corridor (C7b, checks 5 and 9).
		const names = x.model.storeyNames, storeys = x.model.storeys, long = ['Ground floor', 'Mezzanine le', 'First floor', 'Second floor', 'Third floor', 'Upper floor', 'Attic floors'];
		for (const n of [2, 4, 6, 7]) {
			x.model.storeys = n; x.model.storeyNames = long.slice(0, n);
			d.buildLevels(); for (let i = 0; i < 3; i++) frame();
			const k0 = d.doors.keys.get('level0');
			assert.ok(Math.abs(d.levelW - 0.14) < 1e-6 && Math.abs(Math.abs(k0.group.position.x) - k0.w / 2 - 0.30) < 1e-9, `${n} long names: 14 cm keys, the inner edge at 30 cm`);
			corridor(`${n} long level names`);
		}
		x.model.storeys = storeys; x.model.storeyNames = names; d.buildLevels(); frame();
	}
	assert.ok(Math.abs(right.inX) < 1e-6 && right.levelsX > 0.3, `Walk in → in the middle, the levels on the main hand's side, the right (build 326's B9) (${JSON.stringify(right)})`);
	// The Settings wing (B9) at its place beside the plinth: its lowest corner 5° or more above Walk in →'s top edge, as seen.
	x.menuAction('settings'); for (let i = 0; i < 5; i++) frame();
	x.scene.updateMatrixWorld(true);
	{
		const eye = x.headWorld(), panel = x.menus.dollhouse.mesh, g = panel.geometry.parameters, inn = d.doors.keys.get('in');
		const below = (p) => Math.atan2(eye.y - p.y, Math.hypot(p.x - eye.x, p.z - eye.z)) * 180 / Math.PI;
		const wingLow = Math.max(...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => below(panel.localToWorld(new V(sx * g.width / 2, sy * g.height / 2, 0))))));
		const inTop = Math.min(...[-1, 1].map((sx) => below(inn.face.localToWorld(new V(sx * inn.w / 2, inn.h / 2, 0)))));
		assert.ok(inTop - wingLow >= 5, `the wing ends ${(inTop - wingLow).toFixed(1)}° above Walk in → (the wing's lowest corner ${wingLow.toFixed(1)}° down, Walk in's top ${inTop.toFixed(1)}° down)`);
	}
	// The main-hand switch: they swap sides at once while faded behind the open wing, and never travel.
	x.menus.dollhouse.setTab('general'); x.menus.dollhouse.draw(); frame();
	x.menuAction({ id: 'mainHand', value: 'left' }); frame();
	const swapped = x.stage.worldToLocal(d.doors.keys.get('level0').face.getWorldPosition(new V())).x;
	assert.ok(swapped < -0.3 && d.doorAlpha < 1, `the levels swapped at once to the new main hand's side, faded (x ${swapped.toFixed(2)}, alpha ${d.doorAlpha.toFixed(2)})`);
	for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame();
	x.ui.closeMenu(); for (let i = 0; i < 30; i++) frame();
	const left = corridor('Main hand: Left');
	assert.ok(Math.abs(left.inX) < 1e-6 && left.levelsX < -0.3 && d.doorAlpha === 1, `mirrored: Walk in → in the middle, the levels on the left, shown again (${JSON.stringify(left)})`);
	x.menuAction({ id: 'mainHand', value: 'right' });
	for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame();
});

test('S12 (build 326\'s B1): the tools resting over a bare hand never snap when its place jumps (they glide, at most 5 cm a frame, and arrive); a teleport (the rig moved) still carries them at once; over a controller they follow it as before', async () => {
	const { TOOLS } = await import('../js/zones.js');
	const { x, frame, hands, go } = await setup();
	const fan = x.fan, L = hands.left, R = hands.right, V = THREE.Vector3;
	L.grip.visible = R.grip.visible = true;
	R.grip.position.set(0.45, 0.9, 0.05);
	L.grip.position.set(-0.5, 1.2, -0.05); // (out to the left, 84°: the tools ride it outside the centre, presence.md §10)
	for (let i = 0; i < 60; i++) frame();
	const at = () => x.rig.worldToLocal(fan.group.getWorldPosition(new V()));
	// A controller: it is reported where it is, so the tools follow it at once (a 25 cm move here: the test's own jump).
	let b = at(); L.grip.position.set(-0.5, 1.25, 0.2); frame();
	assert.ok(!fan.gliding && at().distanceTo(b) > 0.2, `over a controller: carried at once (${(at().distanceTo(b) * 100).toFixed(0)} cm)`);
	L.grip.position.set(-0.5, 1.2, -0.05); for (let i = 0; i < 30; i++) frame();
	// The left hand becomes a bare hand (tracked; its wrist where the test puts it).
	const own = x.input.updateTouch;
	x.input.updateTouch = function (c) { if (c === L) { c.touch.tracked = true; c.touch.tip.copy(c.wrist.position); return; } return own.call(this, c); };
	L.isHand = true; L.isController = false; L.wrist.position.set(-0.5, 1.2, -0.05);
	for (let i = 0; i < 60; i++) frame();
	assert.equal(fan.mode, 'home', 'resting over the bare left hand');
	const jumpTo = (p) => {
		let last = at(), most = 0;
		L.wrist.position.copy(p);
		for (let i = 0; i < 72; i++) { frame(); const now = at(); most = Math.max(most, now.distanceTo(last)); last = now; }
		return most;
	};
	const most = jumpTo(new V(-0.5, 1.25, 0.2)); // (25 cm back in one frame: still well to the left)
	assert.equal(fan.mode, 'home');
	assert.ok(most <= TOOLS.JUMP + 1e-6, `glided: at most ${(most * 100).toFixed(1)} cm in a frame`);
	assert.ok(fan.rested && !fan.gliding, 'arrived over the hand within a second');
	// A hand moving fast but really (4 cm a frame): carried, no glide.
	let lag = 0;
	for (let k = 1; k <= 5; k++) { L.wrist.position.x -= 0.04; frame(); lag = Math.max(lag, fan.gliding ? 1 : 0); }
	assert.equal(lag, 0, 'a real move under 5 cm a frame: carried rigidly');
	// Inside, the rig moved (a teleport): the tools go with it at once.
	go('in'); L.wrist.position.set(-0.5, 1.1, 0.0); for (let i = 0; i < 72; i++) frame();
	assert.equal(fan.mode, 'home', 'inside: over the left hand');
	const before = at();
	x.rig.position.x += 2; x.rig.position.z -= 1; x.rig.updateMatrixWorld(true); frame();
	assert.ok(!fan.gliding && at().distanceTo(before) < 0.01, `a teleport (the rig 2.2 m away): carried at once, no glide (${(at().distanceTo(before) * 100).toFixed(1)} cm in the rig)`);
	x.input.updateTouch = own; L.isHand = false; L.isController = true;
});

test('S12 and the model: a bare hand holding the model lets go once it is no longer fresh (frozen, or reported in the wrong place): the model stays where it was, never carried by a jumped pose', async () => {
	const { x, frame } = await setup();
	frame();
	const d = x.modes.dollhouse, c = x.input.hands.right;
	d.grab = { c, kind: 'hand', p0: new THREE.Vector3(), qPrev: new THREE.Quaternion(), raw: 0, turn: 0 }; // (as startGrab leaves it, enough for the check)
	c.isHand = true; c.isController = false;
	const own = x.input.updateTouch; let fresh = true;
	x.input.updateTouch = function (e) { if (e === c) { e.touch.tracked = fresh; return; } return own.call(this, e); };
	const at = d.doll.pos.clone();
	fresh = false; frame();
	assert.equal(d.grab, null, 'the hand went Arriving: the grab let go');
	assert.ok(d.doll.pos.distanceTo(at) < 0.01, 'the model where it was');
	x.input.updateTouch = own; c.isHand = false; c.isController = true;
});

test('build 326\'s D11: after a move the tools are hidden and inert; once the place is lit they wait 1.5 s and their rest, then pop in (opacity 1, 0.25 s each on the spring, 40 ms apart) with one soft sound; a grip on them before takes nothing; a teleport inside hides nothing (D11, D11a)', async () => {
	const { TOOLS_ARRIVE, TOOLS_POP } = await import('../js/zones.js');
	const { x, frame, hands, press, settle } = await setup();
	assert.deepEqual(TOOLS_ARRIVE, { DELAY: 1.5, EXTRA: 1.0, FADE: 0.3 });
	const fan = x.fan;
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.1, 1.3, -0.45); hands.right.grip.position.set(0.3, 0.8, 0);
	for (let i = 0; i < 20; i++) frame();
	assert.ok(fan.alpha === 1 && !fan.arriving, 'before any move: shown');
	const tipTo = (name) => {
		const at = fan.slots.find((s) => s.name === name).home.getWorldPosition(new THREE.Vector3());
		hands.right.grip.position.copy(x.rig.worldToLocal(at.clone().add(new THREE.Vector3(0, 0.01, 0.045))));
		hands.right.grip.rotation.set(0, 0, 0); hands.right.ray.position.copy(hands.right.grip.position);
	};
	const played = []; const ownPlay = x.sound.play.bind(x.sound); x.sound.play = (n, g, pan) => { played.push([n, pan]); return ownPlay(n, g, pan); };
	x.soundLevel = 'effects';
	// Walk in: from the move's first frame hidden; after the move, hidden until 1.5 s after the place is lit.
	x.menuAction('in'); frame();
	assert.ok(fan.arriving, 'the move\'s first frame: arriving');
	settle();
	let t = 0;
	const step = () => { frame(); t += 1 / 72; }; // (every frame after the move counted: the arrival's clock)
	// Inside the hidden 1.5 s (the place lit): B held 1.1 s, then a grip on the hidden meter.
	press('right', 'b'); for (let i = 0; i < 80; i++) step(); press('right', 'b', false); step();
	assert.ok(x.mode === 'walk' && !x.layerFx && !x.ui.backHold && fan.arriving, `B held while ← Back is hidden: nothing (mode ${x.mode}; hidden still: ${!!fan.arriving}) (the Lead, F4: hidden means no interaction, shortcuts included)`);
	tipTo('meter'); step(); step();
	press('right', 'grip'); step(); press('right', 'grip', false); step();
	assert.ok(fan.arriving, `(${t.toFixed(2)} s: still hidden at the grip)`);
	assert.ok(!x.tools.held, `a grip on a hidden tool takes nothing (${x.tools.held?.tool?.name ?? 'none'})`);
	assert.ok(!fan.hot, `nor touches it (${fan.hot?.name ?? 'none'})`);
	hands.right.grip.position.set(0.3, 0.8, 0); hands.right.ray.position.copy(hands.right.grip.position);
	for (; t < 1.4;) { step(); assert.ok(fan.alpha === 0 && !fan.group.visible && !x.ui.wrist.group.visible, `lit ${t.toFixed(2)} s: the tools and the main hand's keys still hidden`); }
	hands.right.grip.position.set(0.3, 0.8, 0); hands.right.ray.position.copy(hands.right.grip.position);
	// Then: they rest, and fade in over 0.3 s.
	// D11a: they pop in place, opacity 1, each scaling 0 → 1 over 0.25 s about its own middle, 40 ms apart from the centre outward.
	let shownAt = null; const firstAt = {}, fullAt = {};
	for (let i = 0; i < 72 * 3 && Object.keys(fullAt).length < 3; i++) {
		step();
		if (shownAt === null && fan.alpha > 0) { shownAt = t; assert.equal(fan.alpha, 1, 'opacity 1 at once (no fade)'); }
		for (const s of fan.slots) { const k = s.home.scale.x; if (shownAt !== null && firstAt[s.name] === undefined && k > 1e-3) firstAt[s.name] = t; if (shownAt !== null && fullAt[s.name] === undefined && Math.abs(k - 1) < 1e-6 && t > shownAt) fullAt[s.name] = t; }
	}
	assert.ok(shownAt !== null && shownAt >= TOOLS_ARRIVE.DELAY - 1e-6, `they appear ${shownAt?.toFixed(2)} s after the place is lit (1.5 s at least)`);
	const starts = Object.values(firstAt).sort((p, q) => p - q);
	assert.ok(starts.length === 3 && Math.abs(starts[1] - starts[0] - TOOLS_POP.STAGGER) < 0.02 && Math.abs(starts[2] - starts[1] - TOOLS_POP.STAGGER) < 0.02, `three pops ${TOOLS_POP.STAGGER * 1000} ms apart (${starts.map((v) => v.toFixed(3))})`);
	const arrive = played.filter(([n]) => n === 'arrive');
	assert.ok(arrive.length === 1 && arrive[0][1] < 0, `one soft 'arrive', to the tools' side (${JSON.stringify(arrive)})`);
		const last = Math.max(...Object.values(fullAt));
	assert.ok(last - shownAt <= TOOLS_POP.POP + 2 * TOOLS_POP.STAGGER + 0.03, `all in by ${(last - shownAt).toFixed(2)} s (0.33 s)`);
	for (let i = 0; i < 20; i++) step();
	assert.ok(x.ui.wrist.group.visible && x.ui.wrist.alpha === 1, 'the main hand\'s keys back with the tools (the user\'s extension of D11)');
	tipTo('meter'); frame(); frame();
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.ok(x.tools.held?.tool.name === 'meter', `arrived: the grip takes it (${x.tools.held?.tool?.name ?? 'none'})`);
	x.tools.putBack(); for (let i = 0; i < 30; i++) frame();
	// The pop's inert part, pure: under 0.8 a tool is not live; the keys pop with the first.
	const sl = fan.slots[0]; sl.popAt = fan.keysPopAt = fan.t; assert.ok(!fan.live(sl) && fan.popOf(null) < 0.8, 'just popping: not live, the keys too');
	sl.popAt = fan.t - 0.2; assert.ok(fan.live(sl), 'past 0.8: live'); sl.popAt = fan.keysPopAt = null;
	// A teleport inside moves the rig only: the tools stay shown.
	hands.right.grip.position.set(0.3, 0.8, 0); hands.right.ray.position.copy(hands.right.grip.position);
	x.rig.position.x += 1.5; x.rig.updateMatrixWorld(true); frame();
	assert.ok(!fan.arriving && fan.alpha === 1, 'a teleport hides nothing');
	assert.equal(played.filter(([n]) => n === 'arrive').length, 1, 'and plays no arrival');
});

test('build 326\'s D11, the Tester\'s finding: with the fan hand absent when the arrival is due, the tools stay hidden and silent (no flash at the old place\'s spot) and EXTRA isn\'t counted; the main hand\'s keys pop in on time with the one sound; the hand back, the tools pop in over it, silently', async () => {
	const { TOOLS_ARRIVE } = await import('../js/zones.js');
	const { x, frame, hands, settle } = await setup();
	const fan = x.fan, w = x.ui.wrist;
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.5, 1.2, -0.05); hands.right.grip.position.set(0.3, 0.8, 0); // (the fan hand out to the left: the tools ride it, presence.md §10)
	for (let i = 0; i < 20; i++) frame();
	assert.ok(fan.alpha === 1 && !fan.arriving, 'before any move: shown');
	const played = []; const ownPlay = x.sound.play.bind(x.sound); x.sound.play = (n, g, pan) => { played.push([n, pan]); return ownPlay(n, g, pan); };
	x.soundLevel = 'effects';
	// The fan hand goes (a controller put down, a bare hand out of view), past the tools' lost hold, then Walk in.
	const ownHands = fan.hands.bind(fan); let gone = true;
	fan.hands = () => { const h = ownHands(); if (gone) h.fan = null; return h; };
	for (let i = 0; i < 72 * 1.5; i++) frame();
	assert.ok(fan.alpha === 0, 'the fan hand gone: the tools faded (as today)');
	x.menuAction('in'); settle();
	assert.ok(x.mode === 'walk' && fan.arriving, 'in, arriving');
	let t = 0, keysAt = null;
	const step = () => { frame(); t += 1 / 72; };
	for (; t < TOOLS_ARRIVE.DELAY + TOOLS_ARRIVE.EXTRA + 1;) {
		step();
		assert.ok(fan.alpha === 0 && !fan.group.visible && fan.slots.every((s) => !s.popAt), `lit ${t.toFixed(2)} s, the fan hand absent: no tool shown, none popping (alpha ${fan.alpha})`);
		if (keysAt === null && w.group.visible) keysAt = t;
	}
	assert.ok(fan.arriving && fan.arriving.extra === 0, 'still arriving, EXTRA not counted while the hand is away');
	assert.ok(keysAt !== null && keysAt >= TOOLS_ARRIVE.DELAY - 1e-6 && keysAt < TOOLS_ARRIVE.DELAY + 0.1, `the main hand's keys pop in on time without the tools (${keysAt?.toFixed(2)} s)`);
	assert.ok(w.live && !fan.keysWaiting, '← Back and Settings live');
	let arrive = played.filter(([n]) => n === 'arrive');
	assert.ok(arrive.length === 1 && arrive[0][1] > 0, `one soft 'arrive', to the keys' side, none for the hidden tools (${JSON.stringify(arrive)})`);
	// The hand back: the tools pop in over it, with no second sound.
	gone = false;
	let shownAt = null;
	for (let i = 0; i < 72 * 3 && shownAt === null; i++) { step(); if (fan.alpha > 0) shownAt = t; }
	assert.ok(shownAt !== null && !fan.arriving, 'the hand back: the tools arrive');
	const wrist = x.input.wristOf(hands.left).getWorldPosition(new THREE.Vector3());
	const at = fan.group.getWorldPosition(new THREE.Vector3());
	assert.ok(at.distanceTo(wrist) < 0.35, `they pop in over the fan hand (${(at.distanceTo(wrist) * 100).toFixed(1)} cm from its wrist)`);
	for (let i = 0; i < 40; i++) step();
	assert.ok(fan.alpha === 1 && fan.slots.every((s) => s.home.scale.x === 1), 'in, all three');
	arrive = played.filter(([n]) => n === 'arrive');
	assert.equal(arrive.length, 1, 'one arrival, one sound');
	fan.hands = ownHands;
});

test('build 326\'s D11, the user\'s extension: a tool held through a move is hidden in it, never used, and stays held; as the move ends it is back in the same hand at once, over 0.3 s, usable from half of it', async () => {
	const { x, frame, hands, press, settle } = await setup();
	const fan = x.fan;
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.1, 1.3, -0.45); hands.right.grip.position.set(0.3, 0.8, 0);
	for (let i = 0; i < 72; i++) frame(); // (at rest at the centre's edge)
	const at = fan.slots.find((s) => s.name === 'meter').home.getWorldPosition(new THREE.Vector3());
	hands.right.grip.position.copy(x.rig.worldToLocal(at.clone().add(new THREE.Vector3(0, 0.01, 0.045)))); hands.right.grip.rotation.set(0, 0, 0); hands.right.ray.position.copy(hands.right.grip.position);
	frame(); frame(); press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held?.tool.name, 'meter', 'taken');
	const meter = x.tools.held.tool;
	x.menuAction('in');
	let hidden = true, n = 0;
	while (x.layerFx && n++ < 400) { frame(); if (n > 2 && x.layerFx) hidden &&= !meter.object.visible; } // (only frames still in the move: the last one ends it)
	assert.ok(hidden && x.tools.held?.tool === meter, 'in the move: hidden, still held');
	assert.ok(meter.object.visible && x.tools.held?.tool === meter && x.tools.held.c === hands.right, 'the move over: back in the same hand at once, with no delay');
	assert.ok(fan.arriving, '(while the resting tools still wait to arrive)');
	// Back over 0.3 s (the Designer's D11): no press before it is half back; from then on, as before.
	const h = x.tools.held;
	assert.ok(h.back !== null && h.back < 0.15, `coming back (${h.back?.toFixed(3)} s of 0.3)`);
	press('right', 'trigger'); frame();
	assert.ok(!h.pressed, 'a trigger in its first half: nothing');
	press('right', 'trigger', false); frame();
	for (let i = 0; i < 30; i++) frame();
	assert.ok(h.back === null || h.back === undefined, 'back in full');
	if (h.mode === 'use') { press('right', 'trigger'); frame(); assert.ok(h.pressed, 'then the trigger works'); press('right', 'trigger', false); frame(); }
});

test('P9, the one areas model at the plinth (presence.md §10.8, D3\'s zero checks): homes of 1, 3, 6 and 8 levels, both main hands, the main hand swept from the middle out to its side at four heights: the keys never within 3° of a level key or the Levels title as seen, always full size (K2), never resting inside the centre; the tools waiting never inside it either; a hand at a level never flips between areas', async () => {
	const { x, frame, hands } = await setup();
	const { innerYaw, angleDiff } = await import('../js/zones.js');
	const { WRIST } = await import('../js/theme.js');
	const d = x.modes.dollhouse, w = x.ui.wrist, fanG = x.fan, V = THREE.Vector3, deg = THREE.MathUtils.radToDeg;
	const names = x.model.storeyNames, storeys = x.model.storeys;
	hands.left.grip.visible = hands.right.grip.visible = true;
	const bad = [], flips = [], areasAtLevels = new Set();
	let samples = 0, waiting = 0;
	const seen = (pts) => { const e = x.headWorld(), yaws = pts.map((p) => Math.atan2(-(p.x - e.x), -(p.z - e.z))), downs = pts.map((p) => Math.atan2(e.y - p.y, Math.hypot(p.x - e.x, p.z - e.z)));
		return { y0: Math.min(...yaws), y1: Math.max(...yaws), d0: Math.min(...downs), d1: Math.max(...downs) }; };
	const stack = () => { // (each level key's and the title's rectangle as seen)
		const out = [], rect = (o, w2, h2) => seen([[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => o.localToWorld(new V(a * w2, b * h2, 0))));
		for (let i = 0; i < d.levelCount; i++) { const k = d.doors.keys.get(`level${i}`); if (k?.group.visible) out.push(rect(k.group, k.w / 2, k.h / 2)); }
		const t = d.levelTitle.mesh; if (out.length && t.visible) out.push(rect(t, t.geometry.parameters.width / 2, t.geometry.parameters.height / 2));
		return out; };
	const near3 = () => { const m = THREE.MathUtils.degToRad(3 - 0.5), items = stack(); // (3° clear (CLEAR), less I5's 0.5° of measuring slack: the keys' square tilts to face the eyes)
		const mine = Object.values(w.keys).filter((k) => k.group.visible && k !== w.keys.report).map((k) => { k.group.updateWorldMatrix(true, false); const h = WRIST.key / 2;
			return seen([[-h, -h], [h, -h], [-h, h], [h, h]].map(([a, b]) => k.group.localToWorld(new V(a / k.group.scale.x, b / k.group.scale.y, 0)))); });
		return items.some((it) => mine.some((k) => k.y0 < it.y1 + m && k.y1 > it.y0 - m && k.d0 < it.d1 + m && k.d1 > it.d0 - m)); };
	const inside = (group, reach, side) => { const c = x.areas.centre, edge = side > 0 ? c.left : c.right; return -deg(side * angleDiff(edge, innerYaw(x.headWorld(), group.getWorldPosition(new V()), reach, side))); };
	for (const main of ['right', 'left']) {
		if (x.mainHand !== main) { x.menuAction({ id: 'mainHand', value: main }); for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame(); x.ui.closeMenu(); for (let i = 0; i < 30; i++) frame(); }
		const sx = main === 'right' ? 1 : -1, fan = main === 'right' ? hands.left : hands.right, mine = main === 'right' ? hands.right : hands.left;
		fan.grip.position.set(-sx * 0.25, 1.0, -0.2); // (the tool hand resting ready, in the centre: the tools wait at the edge)
		for (const n of [1, 3, 6, 8]) {
			x.model.storeys = n; x.model.storeyNames = Array.from({ length: n }, (_, i) => `Level ${i}`); d.buildLevels(); for (let i = 0; i < 10; i++) frame();
			for (const y of [0.85, 1.0, 1.15, 1.3]) for (const out of [0, 0.1, 0.2, 0.3, 0.38, 0.45, 0.55]) {
				mine.grip.position.set(sx * out, y, -0.4);
				for (let i = 0; i < 72; i++) frame(); // (a second: the glide settles)
				if (!w.group.visible || w.alpha < 0.5) continue;
				samples++;
				const at = `${main} main, ${n} levels, hand ${out} out, ${y} high`;
				if (near3()) { const it = stack(), c = x.areas.centre;
					bad.push(`${at}: the keys within 3° of the stack (${w.mode}; the stack ${deg(Math.min(...it.map((r) => r.y0))).toFixed(1)}..${deg(Math.max(...it.map((r) => r.y1))).toFixed(1)}°, the edge ${deg(c.right - c.ahead).toFixed(1)}°)`); }
				if (Object.values(w.keys).some((k) => Math.abs(k.group.scale.x - 1) > 1e-6)) bad.push(`${at}: a key not full size`);
				if (w.settled && !w.reach && inside(w.group, w.reachToCentre(-sx), -sx) > 0.5) bad.push(`${at}: the keys rest ${inside(w.group, w.reachToCentre(-sx), -sx).toFixed(1)}° inside the centre (${w.mode})`);
				if (fanG.mode === 'edge' && fanG.rested && !fanG.lock) { waiting++; if (inside(fanG.group, fanG.reachToCentre(sx), sx) > 0.5) bad.push(`${at}: the waiting tools ${inside(fanG.group, fanG.reachToCentre(sx), sx).toFixed(1)}° inside the centre`); }
			}
			// A hand at a level key (pressing it, a little unsteady), come from its own side or from the centre: settled, its area never changes.
			if (n >= 2) for (const k of [d.doors.keys.get('level0'), d.doors.keys.get(`level${n - 1}`)]) for (const from of [[sx * 0.6, 1.3, -0.2], [0, 1.2, -0.5]]) {
				mine.grip.position.set(...from); for (let f = 0; f < 72; f++) frame();
				const at = x.rig.worldToLocal(k.face.getWorldPosition(new V()).add(new V(0, 0, 0.05)));
				mine.grip.position.copy(at); const i = x.input.controllers.indexOf(mine), seenA = new Set();
				for (let f = 0; f < 12; f++) frame(); // (arriving)
				const seq = []; for (let f = 0; f < 72; f++) { mine.grip.position.x = at.x + Math.sin(f / 5) * 0.03; frame(); seenA.add(x.areas?.hands[i]); if (seq.at(-1)?.[0] !== x.areas?.hands[i]) seq.push([x.areas?.hands[i], f]); }
				if (seenA.size !== 1) flips.push(`${main} main, ${n} levels, at ${k.slot} from ${from}: ${JSON.stringify(seq)}`);
				else areasAtLevels.add(`${[...seenA][0] === main ? 'own' : [...seenA][0]}`);
			}
		}
	}
	assert.ok(samples > 100 && waiting > 20, `enough samples to count (${samples}, the tools waiting in ${waiting})`);
	assert.deepEqual(bad.slice(0, 6), []);
	assert.ok(flips.length === 0, `a hand at a level never flips between areas: ${flips.join(' | ')} (settled: ${[...areasAtLevels]})`);
	x.model.storeys = storeys; x.model.storeyNames = names; d.buildLevels();
	if (x.mainHand !== 'right') { x.menuAction({ id: 'mainHand', value: 'right' }); for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame(); }
});

test('the scale plate stands on the off hand\'s front corner, opposite the levels stack (the Designer, after build 326\'s B9: the stack hid its ratio), both main hands', async () => {
	const { x, frame } = await setup();
	const d = x.modes.dollhouse, V = THREE.Vector3;
	for (const main of ['right', 'left', 'right']) {
		x.menuAction({ id: 'mainHand', value: main }); for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame(); x.ui.closeMenu(); for (let i = 0; i < 30; i++) frame();
		const plate = x.stage.worldToLocal(x.plate.mesh.getWorldPosition(new V())).x, stack = x.stage.worldToLocal(d.doors.keys.get('level0').face.getWorldPosition(new V())).x;
		assert.ok(Math.sign(plate) === -Math.sign(stack) && Math.sign(stack) === (main === 'right' ? 1 : -1), `${main} main hand: the levels at ${stack.toFixed(2)}, the plate at ${plate.toFixed(2)}`);
	}
	x.setPlinth(1.0, 0.8); frame(); // (a new home's plinth: placed again on the off hand's side)
	assert.ok(x.stage.worldToLocal(x.plate.mesh.getWorldPosition(new V())).x < 0, 'a new plinth with a right main hand: the plate on the left');
});

test('under the veil the doors catch up with the head, with no glide; they take no laser, touch or press there; I11 waits only while it is fully opaque (the fuzz\'s finding, 28 Nov)', async () => {
	const { x, frame } = await setup();
	const { Veil } = await import('../js/veil.js');
	const v = new Veil(new THREE.Object3D());
	assert.equal(v.opaque(), false);
	v.set('layer', 0.99); assert.equal(v.opaque(), false, 'fading: some of the place shows through');
	v.set('layer', 1); assert.equal(v.opaque(), true);
	v.set('flash', 0.5); assert.equal(v.opaque(), true, 'the strongest request decides');
	v.set('layer', 0); assert.equal(v.opaque(), false);
	const d = x.modes.dollhouse, V = THREE.Vector3;
	frame();
	const base = x.stage.worldToLocal(x.headWorld());
	d.placeDoors(base.y, base.z); frame();
	// The pause's dark (a pretend move between places, the veil at full strength): the eyes rise 35 cm and lean in.
	let padRuns = 0;
	const update = d.doors.update.bind(d.doors);
	d.doors.update = (...a) => { padRuns++; return update(...a); };
	let fx = { pause: { t: 0 } };
	Object.defineProperty(x, 'layerFx', { get: () => fx, configurable: true }); // (a getter on XRExperience: stubbed on the instance)
	x.veil.set('layer', 1);
	const e = x.stage.localToWorld(base.clone().add(new V(0, 0.35, -0.10)));
	x.camera.position.copy(x.rig.worldToLocal(e)); x.camera.updateMatrix(); x.camera.updateMatrixWorld(true);
	frame();
	assert.ok(!d.doorGlide && d.doorsInside(x.headWorld()) && Math.abs(d.doorGroup.position.y - (base.y + 0.35 - 0.5)) < 0.06, `caught up at once, no glide: ${d.doorGroup.position.y.toFixed(3)}`);
	assert.equal(padRuns, 0, 'inert under the veil: the doors\' keys never run (no laser, touch or press)');
	// The veil starts to clear: the first visible frame shows them in their place, not gliding.
	x.veil.set('layer', 0.9); fx = null;
	frame();
	assert.ok(!d.doorGlide && d.doorsInside(x.headWorld()), 'the first visible frame: in their place');
	assert.ok(padRuns > 0, 'the place shows: the keys run again');
	x.veil.set('layer', 0); delete d.doors.update; delete x.layerFx;
	x.camera.position.set(0, 1.6, 0); x.camera.updateMatrix();
});

test('the doors and level keys: never a corner past 60° below the eyes, the head up to 8 cm higher and leaning 10 cm forward (build 247, C7)', async () => {
	const { x, frame } = await setup();
	const { belowEyes } = await import('../js/dollhouse-doors.js');
	const d = x.modes.dollhouse, V = THREE.Vector3;
	frame();
	const base = x.stage.worldToLocal(x.headWorld());
	d.placeDoors(base.y, base.z); // (placed for this head: the lift's eyes may differ by a few cm)
	const start = d.doorGroup.position.clone();
	/** Puts the head at base + (0, up, -forward) in stage space, for a few frames. */
	const headAt = (up, forward) => {
		const w = x.stage.localToWorld(base.clone().add(new V(0, up, -forward)));
		x.camera.position.copy(x.rig.worldToLocal(w)); x.camera.updateMatrix(); x.camera.updateMatrixWorld(true);
		for (let i = 0; i < 3; i++) frame();
	};
	/** The lowest corner of any shown door or level key, degrees below the eyes. */
	const lowest = () => {
		const head = x.headWorld(); let worst = -90, what = '';
		for (const k of d.doors.list) {
			if (!k.group.visible) continue;
			for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
				const deg = belowEyes(head, k.face.localToWorld(new V(sx * k.w / 2, sy * k.h / 2, 0)));
				if (deg > worst) { worst = deg; what = k.slot; }
			}
		}
		return { worst, what };
	};
	// As placed: the centre about 51° below the eyes and 0.64 m from them.
	const c = x.stage.localToWorld(d.doorGroup.position.clone()), h0 = x.headWorld();
	assert.ok(Math.abs(belowEyes(h0, c) - 51.3) < 0.5 && Math.abs(c.distanceTo(h0) - 0.64) < 0.01, `the centre ${belowEyes(h0, c).toFixed(1)}° below, ${c.distanceTo(h0).toFixed(2)} m away`);
	assert.ok(d.doorGroup.visible && d.levelCount === 2 && lowest().worst <= 60, `as placed: ${JSON.stringify(lowest())}`);
	// Every way to the far corner of the range, in 1 cm steps: rising first, leaning first, both together.
	const paths = [
		(t) => [Math.min(1, 2 * t) * 0.08, Math.max(0, 2 * t - 1) * 0.10],
		(t) => [Math.max(0, 2 * t - 1) * 0.08, Math.min(1, 2 * t) * 0.10],
		(t) => [t * 0.08, t * 0.10],
	];
	for (const [n, path] of paths.entries()) {
		headAt(0, 0); d.placeDoors(base.y, base.z); frame();
		for (let i = 0; i <= 20; i++) {
			const [up, fwd] = path(i / 20);
			headAt(up, fwd);
			const l = lowest();
			assert.ok(l.worst <= 60, `path ${n}, ${(up * 100).toFixed(0)} cm higher, ${(fwd * 100).toFixed(0)} cm forward: ${l.what}'s corner at ${l.worst.toFixed(1)}°`);
		}
	}
	// Back upright: the doors come back where they were (once their 0.25 s glide ends), within the touch shell.
	headAt(0, 0); for (let i = 0; i < 20; i++) frame();
	assert.ok(d.doorGroup.position.distanceTo(start) < 0.08 + 1e-6, `back: ${d.doorGroup.position.toArray().map((v) => v.toFixed(3))}`);
	const back = x.stage.localToWorld(d.doorGroup.position.clone());
	assert.ok(back.distanceTo(x.headWorld()) < 0.70, 'within the touch shell again');
	x.camera.position.set(0, 1.6, 0); x.camera.updateMatrix();
});

test('every re-place of the doors glides there: 0.25 s, smoothstep; a press begun mid-glide holds it until let go (build 247\'s C7, the Designer, 28 Nov)', async () => {
	const { x, frame } = await setup();
	const d = x.modes.dollhouse, V = THREE.Vector3;
	frame();
	const base = x.stage.worldToLocal(x.headWorld());
	d.placeDoors(base.y, base.z); frame();
	const from = d.doorGroup.position.clone();
	const w = x.stage.localToWorld(base.clone().add(new V(0, 0.10, 0))); // (the eyes 10 cm higher: past the 8 cm follow)
	x.camera.position.copy(x.rig.worldToLocal(w)); x.camera.updateMatrix(); x.camera.updateMatrixWorld(true);
	frame();
	const to = d.doorGlide?.to.clone();
	assert.ok(to && Math.abs(to.y - from.y - 0.10) < 1e-6, 'a re-place 10 cm up, gliding');
	const k = (p) => (p.y - from.y) / (to.y - from.y);
	for (let i = 0; i < 8; i++) frame(); // (8 frames of 1/72 s after the one that re-placed, which glides one frame too: t = 0.5)
	assert.ok(Math.abs(k(d.doorGroup.position) - 0.5) < 0.03, `half way at 0.125 s (smoothstep): ${k(d.doorGroup.position).toFixed(3)}`);
	const held = d.doorGroup.position.clone(); // (a press begins: the pad's answer says pressing, js/keys.js; the doors' follow is stepped alone)
	for (let i = 0; i < 30; i++) d.followDoors({ pressing: true }, 1 / 72);
	assert.ok(d.doorGroup.position.distanceTo(held) < 1e-9 && d.doorGlide, 'held where it was while pressing');
	for (let i = 0; i < 20; i++) d.followDoors({ pressing: false }, 1 / 72);
	assert.ok(d.doorGroup.position.distanceTo(to) < 1e-9 && !d.doorGlide, 'let go: it finishes, and stops there');
	// Standing up 40 cm (the doors seen 66° below from the new eyes): the glide would start past −60°, so it ends at once at its end place.
	const eyesAt = (dy) => { const e = x.stage.localToWorld(base.clone().add(new V(0, dy, 0))); x.camera.position.copy(x.rig.worldToLocal(e)); x.camera.updateMatrix(); x.camera.updateMatrixWorld(true); };
	eyesAt(0.40);
	assert.ok(!d.doorsInside(x.headWorld()), 'from the new eyes, the doors where they are now are past −60°');
	frame();
	assert.ok(!d.doorGlide && d.doorsInside(x.headWorld()) && Math.abs(d.doorGroup.position.y - (from.y + 0.40)) < 0.05, `snapped to its end place (40 cm higher) in one frame: ${d.doorGroup.position.y.toFixed(3)}`);
	// A press holds them while the eyes go 15 cm lower: on release they are placed again that frame, inside (I11's press exception).
	eyesAt(0); for (let i = 0; i < 40; i++) frame();
	const pressedAt = d.doorGroup.position.clone();
	eyesAt(0.55);
	for (let i = 0; i < 10; i++) d.followDoors({ pressing: true }, 1 / 72);
	assert.ok(d.doorGroup.position.distanceTo(pressedAt) < 1e-9 && d.doorPress && !d.doorsInside(x.headWorld()), 'pressed: nothing moves, though past −60° from the eyes');
	const buttons = x.ui.buttons; x.ui.buttons = () => true; d.update(1 / 72); x.ui.buttons = buttons; // (the wing takes the buttons: the doors don't run this frame)
	assert.ok(!d.doorPress, 'doorPress is this frame\'s keys.js `pressing`: false when the doors don\'t run, never last frame\'s');
	d.followDoors({ pressing: false }, 1 / 72);
	assert.ok(!d.doorPress && d.doorsInside(x.headWorld()), 'the first frame after the press: inside');
	x.camera.position.set(0, 1.6, 0); x.camera.updateMatrix();
});

test('a tool covers a key as itself (C7d, the Designer\'s third ruling): its drawn half-width and its label, each a disc at full size; never the 6 cm disc', async () => {
	const { x, frame } = await setup();
	const { covers, SIGHT } = await import('../js/zones.js');
	const fan = x.fan, V = THREE.Vector3;
	frame();
	const head = x.headWorld();
	for (const s of fan.slots) {
		const [tool, label] = fan.discsOf(s);
		assert.ok(tool.r > 0.02 && tool.r < 0.055 && label.r > 0.005 && label.r < tool.r, `${s.name}: drawn ${(tool.r * 100).toFixed(1)} cm, label ${(label.r * 100).toFixed(1)} cm`);
		// A small key straight behind the tool, then moved sideways until only the old 6 cm disc would cover it: not covered now.
		const dir = tool.p.clone().sub(head), far = head.clone().add(dir.clone().multiplyScalar(1.6)), side = new V().crossVectors(dir, new V(0, 1, 0)).normalize();
		assert.ok(fan.coverOf(s, head, [{ p: far, r: 0.01, slot: 'k' }]), `${s.name}: a key behind it is covered`);
		let k = null;
		for (let d = 0; d < 0.3 && !k; d += 0.002) { const p = far.clone().addScaledVector(side, d); if (covers(head, tool.p, SIGHT.TOOL_R, p, 0.01) && !covers(head, label.p, label.r, p, 0.01) && !covers(head, tool.p, tool.r, p, 0.01)) k = p; }
		assert.ok(k && !fan.coverOf(s, head, [{ p: k, r: 0.01, slot: 'k' }]), `${s.name}: a key only the 6 cm disc would reach is clear`);
		// Making room never makes it clear: the discs are the full-size tool's.
		s.home.scale.setScalar(0.5);
		const [half] = fan.discsOf(s);
		assert.ok(Math.abs(half.r - tool.r) < 1e-9, `${s.name}: the same disc at half size`);
		s.home.scale.setScalar(1);
	}
	// The label is a disc of its own: a key behind the label only is covered.
	const s = fan.slots[1], [, label] = fan.discsOf(s), behind = head.clone().add(label.p.clone().sub(head).multiplyScalar(1.6));
	assert.equal(fan.coverOf(s, head, [{ p: behind, r: 0.01, slot: 'k' }])?.slot, 'k', 'a key behind the label is covered');
});

test('a tall levels stack never goes into the plinth: 2 to 7 levels, the head up to 15 cm forward and 5 cm lower; never a corner past 60° below: raised, not held back (the Tester, on 4f9be8a)', async () => {
	const { x, frame } = await setup();
	const { belowEyes, overPlinth } = await import('../js/dollhouse-doors.js');
	const d = x.modes.dollhouse, V = THREE.Vector3, s20 = Math.sin(20 * Math.PI / 180), c20 = Math.cos(20 * Math.PI / 180);
	// Pure: a key wholly in front of the plinth may reach below its top; one over the plinth is raised just enough.
	const P = { front: -0.45, top: 1.24 };
	assert.equal(overPlinth(1.30, -0.40, [[-0.176, 0.176]], P), 1.30, 'not leaning: a tall stack reaches below the top only in front of the plinth');
	assert.equal(overPlinth(1.39, -0.55, [[-0.045, 0.045]], P), 1.39, 'Walk in → over the plinth, over its top');
	const up = overPlinth(1.30, -0.55, [[-0.176, 0.176]], P);
	assert.ok(Math.abs(up - (1.24 + 0.176 * c20)) < 1e-9, `leaning 15 cm, a 35 cm stack wholly over the plinth: raised to ${up.toFixed(3)}`);
	const part = overPlinth(1.30, -0.47, [[-0.176, 0.176]], P), from = (-0.47 + 0.45 - 0.02) / s20;
	assert.ok(Math.abs(part - (1.24 - from * c20)) < 1e-9 && part > 1.30, `half over the plinth: raised to ${part.toFixed(3)}`);
	frame();
	const base = x.stage.worldToLocal(x.headWorld());
	const headAt = (down, forward) => {
		const w = x.stage.localToWorld(base.clone().add(new V(0, -down, -forward)));
		x.camera.position.copy(x.rig.worldToLocal(w)); x.camera.updateMatrix(); x.camera.updateMatrixWorld(true);
		for (let i = 0; i < 3; i++) frame();
	};
	const names = x.model.storeyNames, storeys = x.model.storeys;
	const long = ['Ground floor', 'Mezzanine le', 'First floor', 'Second floor', 'Third floor', 'Upper floor', 'Attic floors'];
	const front = -(x.plinthDistance - x.plinthSize.D / 2), top = x.plinthH, halfW = x.plinthSize.W / 2;
	let raised = 0;
	for (const n of [2, 3, 4, 5, 6, 7]) for (const named of [false, true]) {
		x.model.storeys = n; x.model.storeyNames = named ? long.slice(0, n) : names.slice(0, n);
		headAt(0, 0); d.buildLevels(); d.placeDoors(base.y, base.z); frame();
		for (const down of [0, 0.05]) for (let cm = 0; cm <= 15; cm++) {
			headAt(down, cm / 100);
			const head = x.headWorld();
			for (const k of d.doors.list) {
				if (!k.group.visible) continue;
				// Each key's two upright edges, sampled every tenth of its height (the face is flat: its deepest point below the top is on an edge).
				for (const sx of [-1, 1]) for (let j = 0; j <= 10; j++) {
					const w = k.face.localToWorld(new V(sx * k.w / 2, (j / 10 - 0.5) * k.h, 0)), p = x.stage.worldToLocal(w.clone());
					const inside = p.y < top - 1e-6 && p.z < front - 1e-6 && Math.abs(p.x) < halfW;
					assert.ok(!inside, `${n} levels${named ? ' (long names)' : ''}, eyes ${down * 100} cm lower, ${cm} cm forward: ${k.slot} at (${p.toArray().map((v) => v.toFixed(3))}) is inside the plinth`);
					const deg = belowEyes(head, w);
					assert.ok(deg <= 60, `${n} levels, eyes ${down * 100} cm lower, ${cm} cm forward: ${k.slot}'s corner ${deg.toFixed(1)}° below the eyes`);
				}
			}
			if (d.doorGroup.position.y > d.doorEyes - 0.50 + 1e-6) raised++;
		}
	}
	assert.ok(raised > 0, 'some tall stack was raised over the plinth');
	x.model.storeys = storeys; x.model.storeyNames = names; d.buildLevels();
	headAt(0, 0); x.camera.position.set(0, 1.6, 0); x.camera.updateMatrix();
});

test('the tip\'s demonstration lands 2.5 times the eyes\' height ahead (2.5 m at least), its ring above Skip as seen for every height; the outer floor ring there (the Designer, after D2)', async () => {
	const { demoReach, PAUSE } = await import('../js/pause.js');
	const deg = THREE.MathUtils.radToDeg;
	for (const eyeH of [1.2, 1.6, 1.85]) {
		const d = demoReach(eyeH), mid = deg(Math.atan2(eyeH, d)), near = deg(Math.atan2(eyeH, d - 0.5)); // (the demo's ring: 0.5 m at most across its radius)
		assert.ok(Math.abs(d - 2.5 * eyeH) < 1e-9 && Math.abs(mid - 21.8) < 0.1, `eyes ${eyeH} m: ${d.toFixed(2)} m ahead, its middle ${mid.toFixed(1)}° down`);
		assert.ok(near <= PAUSE.SKIP.below - 9, `eyes ${eyeH} m: the ring's near edge ${near.toFixed(1)}° down, over Skip's top (about ${PAUSE.SKIP.below - 5}°)`);
	}
	assert.equal(demoReach(0.5), 2.5, 'never nearer than 2.5 m');
	assert.ok(!PAUSE.RINGS.some(([r]) => r > 1), 'only the near ring is fixed; the outer one follows the demonstration');
	const { x, frame } = await setup();
	frame();
	x.pause.placeTip('Hall');
	const eye = x.camera.position.y;
	assert.ok(Math.abs(x.pause.floor.outer.scale.x - demoReach(eye)) < 1e-9, `the outer ring at ${x.pause.floor.outer.scale.x.toFixed(2)} m, where the demonstration lands`);
});

test('the pause, pure: which tip (in order, once a session, per input kind), ready, the practice arc', async () => {
	const { nextTip, tipKey, isReady, practiceArc, PAUSE } = await import('../js/pause.js');
	const { SessionStore } = await import('../js/session-store.js');
	const newRecord = () => new SessionStore();
	const { loopAt } = await import('../js/tip-demo.js');
	assert.deepEqual([0, 0.6, 1.5, 2.0, 2.4, 2.9].map((t) => { const m = loopAt(t); return [+m.pinch.toFixed(1), +m.arc.toFixed(1), m.blue]; }),
		[[0, 0, false], [0.2, 0, false], [1, 0.8, false], [1, 1, true], [0.3, 0.3, false], [0, 0, false]], 'the demonstration\'s loop: pinch, arc grows, ring blue, hand opens');
	const r = newRecord();
	assert.equal(nextTip('in', r, 'hands').id, 'teleport', 'Walk in: the teleport first');
	r.tips.seen.add(tipKey('teleport', 'hands'));
	assert.equal(nextTip('in', r, 'hands').id, 'turn', 'each tip at most once a session: then the turn');
	r.tips.learnt.add(tipKey('turn', 'hands'));
	assert.equal(nextTip('in', r, 'hands').id, 'portal', 'a learnt tip is never shown');
	r.tips.seen.add(tipKey('portal', 'hands'));
	assert.equal(nextTip('in', r, 'hands'), null, 'none left: a plain fade');
	assert.equal(nextTip('in', r, 'controllers').id, 'teleport', 'learnt with hands: still shown once for controllers');
	assert.equal(nextTip('enter', newRecord(), 'hands').id, 'walkin');
	assert.equal(nextTip('back', newRecord(), 'controllers').id, 'grab');
	assert.equal(nextTip('out', newRecord(), 'hands'), null, 'leaving VR: never a tip');
	const { TIPS } = await import('../js/xr-menus.js'), { gestureAt } = await import('../js/tip-demo.js');
	assert.deepEqual(Object.values(TIPS).flat().map((t) => t.demo), ['door', 'pinch', 'flick', 'touch', 'grab'], 'every tip has its looping demonstration');
	assert.ok(gestureAt('grab', 1.5).k === 1 && gestureAt('grab', 1.5).turn > 0.5 && gestureAt('grab', 2.95).k === 0, 'grab: the hand closes, turns, opens');
	assert.ok(gestureAt('touch', 1.8).disc === 1 && gestureAt('touch', 0.2).disc === 0, 'touch: the disc opens where the fingertip arrives');
	assert.ok(Math.abs(gestureAt('flick', 1.1).turn - 0.6) < 1e-9 && gestureAt('flick', 2).turn === 0, 'flick: aside and back');
	const all = newRecord(), ids = Array.from({ length: 6 }, () => nextTip('in', all, 'hands', { all: true }).id);
	assert.deepEqual(ids, ['walkin', 'teleport', 'turn', 'portal', 'grab', 'walkin'], '?tips: every tip in turn, never retired');
	// Ready (§1, revised 27 Nov): steady, not fast. Ten frames each at most 3.5 refreshes (49 ms at 72 Hz), none 100 ms or more.
	assert.ok(!isReady([0.01, 0.01]) && isReady(Array(10).fill(1 / 72)), 'ten even frames at 72 Hz: ready');
	const fps36 = Array(10).fill(1 / 36);
	assert.ok(isReady(fps36), 'an even 36 fps counts as ready after 10 frames (slow but steady)');
	const spiked = [...fps36, 0.1]; // (a 150 ms spike reads 0.1: the frame clock caps a frame there)
	assert.ok(!isReady(spiked), 'a 150 ms spike: not ready');
	const after = [...spiked];
	for (let i = 1; i <= 10; i++) { after.push(1 / 36); assert.equal(isReady(after), i >= 10, `the spike restarts the count: ${i} steady frames after it`); }
	assert.ok(isReady([1, 2, 1, 1, 2, 1, 2, 1, 1, 2].map((k) => k / 72)), 'one- and two-refresh frames mixed (a home between 36 and 72 fps): ready (the audit\'s S6)');
	assert.ok(isReady(Array(10).fill(3 / 72)) && !isReady(Array(10).fill(4 / 72)), 'three refreshes are steady, four are not');
	assert.ok(isReady(Array(10).fill(2 / 90), 1 / 90) && !isReady(Array(10).fill(4 / 90), 1 / 90), 'at 90 Hz, its own interval');
	assert.ok(!isReady(Array(10).fill(0.2)), 'an even 5 fps is never ready: the cap ends it');
	assert.equal(PAUSE.READY_LIMIT, 3, 'never stuck: 3 s from the first draw at most');
	// The tip at its size (the UX review's S7): capitals 1.2° at 1.4 m, 60 cm wide at most; the looping hand 8° or more under its lower edge.
	const { DEMO } = await import('../js/tip-demo.js');
	const deg = (r) => r * 180 / Math.PI, edge = PAUSE.BELOW + deg(Math.atan(PAUSE.TIP_H / 2 / PAUSE.AHEAD));
	assert.ok(DEMO.BELOW - edge >= 8, `the hand ${(DEMO.BELOW - edge).toFixed(1)}° under the tip's lower edge`);
	assert.ok(Math.abs(PAUSE.TIP_H * 768 / 112 - 0.6) < 0.001, 'the label can widen to 60 cm, no further');
	const { land } = practiceArc(new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(0, -0.3, -1), 0);
	assert.ok(land && Math.abs(land.y) < 1e-9 && land.z < -1, `the practice arc lands ahead on the floor (${land?.z.toFixed(2)} m)`);
});

test('the pause: Walk in with a tip (the dark, the floor ring, the room\'s name, the tip, the hand); shown for its words (build 215, C9); ← Back: the grab tip; none left: a plain fade', async () => {
	const { x, frame } = await setup();
	const P = x.pause, { PAUSE, tipTime } = await import('../js/pause.js');
	P.tipsOn = true;
	frame();
	x.menuAction('in');
	let n = 0;
	for (; n < 400 && !P.fx?.pause; n++) frame();
	const p = P.fx?.pause;
	assert.ok(p && x.mode === 'walk', 'after the tunnel: inside, in the pause');
	assert.equal(p.tip.id, 'teleport');
	assert.ok(P.group.visible && P.floor.visible && x.veil.amount('layer') === 1, 'the dark, the tip and the floor ring');
	assert.ok(P.demo.playing || !P.demo.hands, 'the looping demonstration');
	const t0 = n;
	for (; n < 1400 && P.fx?.pause && !P.fx.pause.ending; n++) frame();
	const shown = (n - t0) / 72, want = tipTime(p.tip.controllers, x.roomHere());
	assert.ok(Math.abs(p.shownFor - want) < 1e-9 && want >= PAUSE.SHOWN_MIN, `its time from its words and the room's name: ${want.toFixed(1)} s`);
	assert.ok(shown >= PAUSE.TIP_IN + want - 0.05 && shown < PAUSE.TIP_IN + want + 0.2, `shown ${shown.toFixed(2)} s (fade in, then ${want.toFixed(1)} s)`);
	for (let i = 0; i < 200 && P.fx; i++) frame();
	assert.ok(!P.fx && x.veil.amount('layer') === 0 && !P.group.visible && !P.floor.visible, 'then the room fades in');
	assert.ok(!x.scene.getObjectByName('first-target') && !P.attached, 'the first time inside: no first-target ring (the user\'s Q4), and the pause\'s content out of the scene (P2)');
	x.menuAction('back');
	for (let i = 0; i < 100 && !P.fx?.pause; i++) frame();
	assert.equal(P.fx?.pause?.tip.id, 'grab', '← Back: the grab tip (unseen, unlearnt)');
	for (let i = 0; i < 600 && P.fx; i++) frame();
	assert.ok(!P.attached && x.mode === 'dollhouse', 'at the scale model: the pause\'s content out of the scene');
	x.menuAction('in');
	for (let i = 0; i < 400 && !P.fx?.pause; i++) frame();
	assert.equal(P.fx?.pause?.tip.id, 'turn', 'the next Walk in: the next tip');
});

test('the pause: practising the teleport (hold the trigger, an arc onto the floor ring, let go) ends it at once and learns it; only Skip skips, shown from 2.0 s (build 326\'s D2; build 215, C9)', async () => {
	const { x, frame, press } = await setup();
	const P = x.pause;
	P.tipsOn = true;
	frame();
	x.menuAction('in');
	for (let n = 0; n < 400 && !P.fx?.pause; n++) frame();
	for (let i = 0; i < 72; i++) frame(); // (1 s in)
	const hands = x.input.hands;
	hands.right.ray.position.set(0.2, 1.3, -0.2);
	hands.right.ray.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.4); // (pointing down ahead)
	hands.right.ray.updateMatrixWorld(true);
	press('right', 'trigger'); for (let i = 0; i < 36; i++) frame(); // 0.5 s
	assert.ok(P.arc.visible, 'the practice arc onto the floor');
	press('right', 'trigger', false); frame();
	assert.ok(P.fx?.pause?.ending?.learnt, 'let go: the tip ends at once, learnt');
	assert.ok(P.record.tips.learnt.has('teleport:controllers'));
	for (let i = 0; i < 200 && P.fx; i++) frame();
	// Enter VR: the dark from the first frame, the walk-in tip; a quick pull before 2.0 s does nothing, after it skips.
	x.store.start(); P.enter(); // (as Enter VR does: a fresh session)
	assert.ok(P.fx.pause && !P.fx.pause.tip && x.veil.amount('layer') === 1 && !P.group.visible, 'Enter VR: the dark from the first frame, no tip before the head has a pose (the audit\'s B1)');
	frame(); frame();
	assert.ok(!P.fx.pause.tip, 'still no pose: still choosing');
	x.camera.position.set(3, 1.6, 2); x.camera.rotation.set(0, 1, 0); x.camera.updateMatrix(); // (the head somewhere else, turned)
	x.viewerMatrix = () => x.camera.matrix.clone(); // (the headset's pose now)
	frame(); frame();
	assert.ok(P.fx.pause?.tip.id === 'walkin' && P.fx.pause.kind === 'controllers', 'the walk-in tip, in the controllers\' words');
	const ahead = P.group.position.clone().sub(x.camera.position).setY(0);
	assert.ok(Math.abs(ahead.length() - 1.4) < 0.15 && ahead.normalize().dot(new THREE.Vector3(-Math.sin(1), 0, -Math.cos(1))) > 0.99, `placed 1.4 m in front of the head (${ahead.length().toFixed(2)} m)`);
	x.camera.position.set(0, 1.6, 0); x.camera.rotation.set(0, 0, 0); x.camera.updateMatrix();
	press('right', 'trigger'); frame(); press('right', 'trigger', false); frame();
	assert.ok(!P.fx.pause.ending && !P.skipGroup.visible, 'too soon to skip: no Skip yet');
	for (let i = 0; i < 150; i++) frame();
	press('right', 'trigger'); frame(); press('right', 'trigger', false); frame();
	assert.ok(!P.fx.pause.ending, 'after 2.0 s a pull at nothing no longer skips: only Skip does (build 326\'s D2)');
	for (let i = 0; i < 30; i++) frame();
	assert.ok(P.skipGroup.visible && P.skipAlpha === 1 && P.skipKey.spec.label === 'Skip \u2192' && x.photoHidden.has(P.skipGroup), 'Skip shown from 2.0 s, never in photos');
	{ // Skip: 0.50 m from the eyes at 35° below, ahead.
		const at = P.skipKey.group.getWorldPosition(new THREE.Vector3()), to = at.clone().sub(x.camera.getWorldPosition(new THREE.Vector3()));
		const below = THREE.MathUtils.radToDeg(Math.atan2(-to.y, Math.hypot(to.x, to.z)));
		assert.ok(Math.abs(to.length() - 0.5) < 0.02 && Math.abs(below - 35) < 1, `0.50 m, 35° below (${to.length().toFixed(2)} m, ${below.toFixed(1)}°)`);
	}
	// The laser on Skip, then the trigger: skipped (seen, not learnt); the trigger never started the practice aim.
	const R = hands.right, key = P.skipKey.group.getWorldPosition(new THREE.Vector3());
	R.ray.position.set(0.1, 1.3, -0.1); R.ray.updateMatrixWorld(true);
	R.ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), x.rig.worldToLocal(key.clone()).sub(R.ray.position).normalize()); R.ray.updateMatrixWorld(true);
	for (let i = 0; i < 20; i++) frame();
	assert.ok(P.skipPad.hover[R.index]?.k === P.skipKey && R.line.visible, 'the laser rests on Skip, and shows');
	press('right', 'trigger'); frame();
	assert.ok(!P.fx?.pause?.aim, 'a trigger on Skip is Skip\'s, never the practice aim');
	press('right', 'trigger', false); frame();
	assert.ok(P.fx.pause.ending && !P.fx.pause.ending.learnt, 'Skip pressed: skipped, seen, not learnt');
	for (let i = 0; i < 200 && P.fx; i++) frame();
	assert.ok(!P.fx && x.veil.amount('layer') === 0, 'the room fades in');
});
test('the pause: a tool held into it keeps its own trigger; that press never also practises, skips or learns a tip (one press, one owner; the Tester\'s finding on 1aa0e4e)', async () => {
	const { x, frame, press } = await setup();
	const P = x.pause, hands = x.input.hands;
	const got = [];
	const tool = { name: 'test', object: new THREE.Group(), trigger: (c, e) => got.push(e), putBack: () => {}, clear: () => {} };
	x.tools.add(tool);
	P.tipsOn = true;
	frame();
	hands.right.grip.position.x += 0.01; hands.left.grip.position.x -= 0.01; frame(); // (both in use: proved real)
	x.tools.take(tool, hands.right);
	x.menuAction('in');
	for (let n = 0; n < 400 && !P.fx?.pause; n++) frame();
	for (let i = 0; i < 180; i++) frame(); // (2.5 s in: past SKIP_AFTER)
	assert.ok(P.fx?.pause?.tip && x.tools.held?.c === hands.right, 'in the pause, the tool still held');
	hands.right.ray.position.set(0.2, 1.3, -0.2);
	hands.right.ray.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.4); // (pointing down ahead, as a practice aim would)
	hands.right.ray.updateMatrixWorld(true);
	press('right', 'trigger'); for (let i = 0; i < 36; i++) frame();
	assert.equal(hands.right.claim.trigger, 'tool', 'the held tool owns its trigger in the pause');
	assert.ok(!P.fx.pause.aim && !P.arc.visible, 'no practice aim from the tool\'s press');
	press('right', 'trigger', false); frame();
	assert.ok(P.fx?.pause && !P.fx.pause.ending, 'letting go neither skips nor learns the tip');
	assert.ok(!P.record.tips.learnt.has('teleport:controllers'));
	// The other controller, free, still practises: the pause is its own there.
	hands.left.ray.position.set(-0.2, 1.3, -0.2);
	hands.left.ray.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.4);
	hands.left.ray.updateMatrixWorld(true);
	press('left', 'trigger'); frame();
	assert.ok(P.fx.pause.aim?.c === hands.left && hands.left.claim.trigger === 'pause', 'the free hand\'s press is the pause\'s');
	press('left', 'trigger', false); frame();
	x.tools.putBack();
});

test('the simpler tools (the user\'s decision, 27 Nov 2026; build-215 asks C10): no options row and no stick stepping; one 24 mm lens (build 247\'s B2; 28 mm before), one dark grey ink; no ring on a tool: in use mode the tool switches on (the camera\'s screen, the meter\'s beam, the marker\'s aim dot), with a tick, and no glow (build 326\'s B6)', async () => {
	const { x, frame, press, hands } = await setup();
	const cam = x.fan.camera, meter = x.fan.meter, marker = x.fan.marker, fan = x.fan;
	hands.right.grip.visible = hands.left.grip.visible = true;
	hands.left.grip.position.set(-0.45, 0.9, 0.05); // (the other hand away)
	const c = hands.right, moveTo = (p) => { c.ray.position.copy(x.rig.worldToLocal(p.clone())); c.grip.position.copy(c.ray.position); frame(); frame(); };
	c.ray.position.set(0.25, 1.15, -0.35); c.grip.position.copy(c.ray.position);
	for (let i = 0; i < 20; i++) frame();
	assert.ok(x.tools.tools.every((t) => !t.object.getObjectByName('control-cue')), 'no ring on any tool');
	// No options: no row, no stick stepping, no lens or colour to choose.
	const { LENS, lensFov } = await import('../js/street-camera.js');
	assert.ok(LENS === 24 && Math.abs(cam.view.fov - lensFov(24)) < 1e-9, 'one lens, 24 mm');
	assert.ok(!x.dial && !cam.option && !meter.option && !marker.option && x.tools.tools.every((t) => !t.controls && !t.control), 'no tool offers options, nor a stick press');
	// The camera taken by the fan: dock mode, off: its screen dark, no red frame, no glow.
	moveTo(fan.restWorld(0).add(new THREE.Vector3(0, 0, 0.05)));
	x.tools.take(cam, c); frame(); frame();
	assert.equal(x.tools.held.mode, 'dock');
	const { COLOURS } = await import('../js/theme.js');
	assert.ok(!cam.screen.material.map && '#' + cam.screen.material.color.getHexString() === COLOURS.text.toLowerCase() && !cam.guide.group.visible, 'in the dock: the screen dark, no red frame');
	assert.deepEqual(x.tools.buttons(), ['trigger', 'a'], 'the held tool\'s buttons: the trigger and A');
	press('right', 'stick'); frame(); press('right', 'stick', false); frame();
	assert.ok(Math.abs(cam.view.fov - lensFov(LENS)) < 1e-9, 'the stick press changes nothing');
	// Away from the others: use mode, on: the tick and a haptic tick, the screen shows the view, the frame is out (no glow: build 326's B6).
	const played = [], felt = [];
	const play = x.sound.play.bind(x.sound), feel = x.haptics.play.bind(x.haptics);
	x.sound.play = (n, ...a) => { played.push(n); return play(n, ...a); }; x.haptics.play = (k, n) => { felt.push(n); return feel(k, n); };
	moveTo(fan.dockAt().add(new THREE.Vector3(0.45, 0, 0)));
	assert.equal(x.tools.held.mode, 'use');
	assert.ok(played.includes('tick') && felt.includes('tick'), `entering use mode: a tick and a haptic tick (${played}, ${felt})`);
	for (let i = 0; i < 30; i++) frame();
	assert.ok(cam.on && cam.guide.group.visible && (!cam.target || cam.screen.material.color.getHex() === 0xffffff), 'on: the frame out, the screen showing the view (in a browser: its picture; Node has no render target)');
	{ // (build 326's B6: no glow on a tool in use, the halo, rim and tint gone: the user read the orange as a glitch. Each tool shows it is on by itself)
		const glowing = []; x.scene.traverse((o) => { if (/^tool-(glow|halo)$/.test(o.name)) glowing.push(o.name); });
		assert.deepEqual(glowing, [], 'no glow and no halo anywhere');
		assert.ok(cam.object.getObjectByProperty('isMesh', true).material.emissive?.r === 0, 'no tint');
	}
	// Back to the dock: the screen goes dark again.
	moveTo(fan.restWorld(0).add(new THREE.Vector3(0, 0, 0.05)));
	for (let i = 0; i < 30; i++) frame();
	assert.ok(!cam.screen.material.map, 'back in the dock: the screen dark');
	x.sound.play = play; x.haptics.play = feel;
	// The meter: in the dock no beam, no dot, "—"; in use, the beam.
	x.tools.take(meter, c); frame(); frame();
	assert.ok(x.tools.held.mode === 'dock' && !meter.beam.visible && !meter.dot.visible && !meter.hit && meter.screen.lit === false, 'the meter in the dock: no beam, no dot, its screen dark (build 247\'s C1)');
	moveTo(fan.dockAt().add(new THREE.Vector3(0.45, 0, 0)));
	assert.ok(x.tools.held.mode === 'use' && meter.beam.visible, 'in use: its beam');
	// The marker: in use, its aim dot where the nib points (1.0° across as seen, the ink at 85%, a white rim: build 345's D8), when it points at something.
	x.tools.take(marker, c); moveTo(fan.dockAt().add(new THREE.Vector3(0.45, 0, 0)));
	const dot = marker.aimDot;
	assert.ok(dot && dot.material.opacity === 0.85 && dot.getObjectByName('marker-aim-rim') && x.photoHidden.has(dot), 'the aim dot: the ink at 85%, its white rim, never in photos');
	x.tools.putBack();
	assert.ok(!dot.visible, 'put back: no aim dot');
	x.store.start();
});

test('the framing guide: while the camera is held, a red frame where the photo\'s edges fall (its depth 0.3-8 m), 3:2 for the lens; hidden while the shutter fires; never in photos', async () => {
	const { x, frame, hands } = await setup();
	const { frameAt, GUIDE } = await import('../js/framing-guide.js');
	const { LENS, lensFov } = await import('../js/street-camera.js');
	const cam = x.fan.camera, g = cam.guide;
	hands.right.grip.visible = true;
	frame();
	assert.ok(!g.group.visible, 'not while the camera rests in the fan');
	for (let i = 0; i < 72; i++) frame(); // (the tools settle where they wait)
	hands.right.grip.position.copy(x.rig.worldToLocal(x.fan.dockAt())); hands.right.ray.position.copy(hands.right.grip.position); // (the hand at the tools: in the dock)
	x.tools.take(cam, hands.right);
	for (let i = 0; i < 10; i++) frame();
	assert.ok(!g.group.visible, 'held in the dock (near the others): off, no frame (build-215 asks C10 §5)');
	hands.right.grip.position.copy(x.rig.worldToLocal(x.fan.dockAt().add(new THREE.Vector3(0.45, 0, 0)))); hands.right.ray.position.copy(hands.right.grip.position);
	for (let i = 0; i < 30; i++) frame();
	assert.ok(x.tools.held.mode === 'use' && g.group.visible && g.alpha === 1, 'in use mode: the frame shows');
	assert.ok(g.dist >= GUIDE.NEAR && g.dist <= GUIDE.FAR, `its depth ${g.dist.toFixed(2)} m`);
	const pos = g.outline.geometry.attributes.position.array, xs = [], ys = [];
	for (let i = 0; i < pos.length; i += 3) { xs.push(pos[i]); ys.push(pos[i + 1]); }
	const { hw, hh } = frameAt(g.dist, lensFov(LENS));
	assert.ok(Math.abs(Math.max(...xs) - hw) < 1e-6 && Math.abs(Math.max(...ys) - hh) < 1e-6 && Math.abs(hw / hh - 1.5) < 1e-9, 'the photo\'s 3:2 frame at that depth');
	assert.ok(x.photoHidden.has(g.group), 'never in a photo');
	assert.ok(GUIDE.WIDTH === 0.003 && g.group.children.length === 1 && !g.lines, 'the outline alone, 3 mm at 1 m: no lines from the lens (the UX review\'s C5)');
	let shotFrom = null;
	x.capturePhoto = ({ eye }) => { shotFrom = eye; };
	cam.shoot();
	assert.ok(shotFrom && shotFrom.equals(g.poseMatrix()), 'the photo is shot from the frame\'s own smoothed pose');
	for (let i = 0; i < 20; i++) frame();
	assert.ok(g.alpha === 0, 'hidden while the shutter fires and the print pops');
	for (let i = 0; i < 40; i++) frame();
	assert.ok(g.alpha === 1, 'back after 0.4 s');
	x.tools.putBack();
	for (let i = 0; i < 30; i++) frame();
	assert.ok(!g.group.visible, 'put back: gone');
});

test('Shadows switched on says it works ("Shadows …") before the pause, then settles; off at once', async () => {
	const { x, frame } = await setup();
	x.lighting = { shadows: false, time: 'morning', setShadows(v) { this.shadows = v; }, fit() {}, refresh() {} };
	frame();
	x.menuAction('shadows');
	const cell = () => x.menus.dollhouse.get('shadows');
	assert.ok(x.shadowsBusy && cell().label === 'Shadows \u2026' && !x.lighting.shadows, 'first the busy label, shadows not yet on');
	for (let i = 0; i < 20; i++) frame();
	assert.ok(!x.shadowsBusy && x.lighting.shadows && cell().label === 'Shadows' && cell().value === true, 'then on, the label settled');
	x.menuAction('shadows');
	assert.ok(!x.lighting.shadows && cell().value === false, 'off: at once');
	x.lighting = null;
});

test('shared headsets: Height is per session (never stored, "Yours" at every Enter VR); no New visitor (build 215, B4: leaving VR and entering again starts over)', async () => {
	const { x, frame } = await setup();
	const { readSetting, writeSetting, SETTINGS } = await import('../js/settings.js');
	assert.equal(SETTINGS.height.scope, 'session');
	assert.ok(Object.entries(SETTINGS).every(([k, v]) => k === 'height' || !v.scope), 'every other setting is remembered');
	writeSetting('height', 1.7);
	assert.equal(readSetting('height'), 0, 'never stored: always "Yours" on reading');
	frame();
	assert.ok(!x.menus.walk.get('newVisitor') && !x.menus.dollhouse.get('newVisitor') && !x.newVisitor, 'New visitor is gone (the user\'s decision)');
	assert.equal(x.ui.doneLabel, undefined, 'and its done line');
});

test('which tab the wing opens on (the next-build asks 3.3): How to move the first time at each place in a session, then the last other tab used there (View at first)', async () => {
	const { x, go } = await setup();
	x.ui.openMenu();
	assert.equal(x.menu.tab, 'move', 'the scale model, first opening: How to move');
	x.ui.closeMenu(); x.ui.openMenu();
	assert.equal(x.menu.tab, 'view', 'then View');
	x.menu.setTab('general'); x.ui.closeMenu(); x.ui.openMenu();
	assert.equal(x.menu.tab, 'general', 'then the tab last used here');
	x.menu.setTab('move'); x.ui.closeMenu(); x.ui.openMenu();
	assert.equal(x.menu.tab, 'general', 'How to move is not "a settings tab used": still General');
	x.ui.closeMenu();
	go('in');
	x.ui.openMenu();
	assert.equal(x.menu, x.menus.walk);
	assert.equal(x.menu.tab, 'move', 'inside, first opening: How to move');
	x.ui.closeMenu(); x.ui.openMenu();
	assert.equal(x.menu.tab, 'view', 'inside keeps its own last tab');
	x.ui.closeMenu();
	go('back');
	x.ui.openMenu();
	assert.equal(x.menu.tab, 'general', 'back at the scale model: its own');
	x.ui.closeMenu();
	x.store.start(); // (a new session: Enter VR)
	x.ui.openMenu();
	assert.equal(x.menu.tab, 'move');
});

test('Main hand: the wrist menu and the tool fan flip together, remembered', async () => {
	const { x } = await setup();
	assert.equal(x.ui.wrist.side, 'right');
	x.menuAction({ id: 'mainHand', value: 'left' });
	assert.equal(x.toolFan, 'right');
	assert.equal(x.ui.wrist.side, 'left');
	assert.equal(x.menus.dollhouse.get('mainHand').value, 'left');
	x.menuAction({ id: 'mainHand', value: 'right' });
	assert.equal(x.ui.wrist.side, 'right');
});

test('Sound: one switch (on: the effects)', async () => {
	const { x } = await setup();
	x.menuAction({ id: 'sound', value: false });
	assert.equal(x.soundLevel, 'off');
	assert.equal(x.sound.level, 'off');
	assert.equal(x.menus.walk.get('sound').value, false, 'the switch shows off');
	x.menuAction('sound'); // (pressed: it flips)
	assert.equal(x.sound.level, 'effects');
	assert.equal(x.menus.dollhouse.get('sound').value, true);
	x.menuAction({ id: 'sound', value: 'off' }); // (an old value still works)
	assert.equal(x.soundLevel, 'off');
	x.menuAction({ id: 'sound', value: true });
});

test('settings keep the board open; the doors move one layer at a time', async () => {
	const { x, ended, go } = await setup();
	const stays = (id, value) => { x.ui.openMenu(); x.menuAction(value === undefined ? id : { id, value }); return x.menu !== null; };
	for (const [id, v] of [['light', 'noon'], ['shadows'], ['depth'], ['seethrough'], ['seethrough'], ['levels', 0], ['levels', 1], ['view', 'ar'], ['sound', 'effects']]) {
		assert.equal(stays(id, v), true, id);
	}
	assert.equal(x.seeThroughAmount, 0);
	x.menuAction('seethrough');
	assert.equal(x.seeThroughAmount, 0.75, 'See-through is one switch: on is 75%');
	x.menuAction('seethrough');
	assert.equal(x.seeThroughAmount, 0);
	x.ui.closeMenu();
	assert.equal(x.menu, null);
	// In: the scale model → inside (the board closes).
	x.ui.openMenu();
	go('in');
	assert.ok(x.mode === 'walk' && x.menu === null && !x.layerFx);
	for (const [id, v] of [['height', 1.7], ['height', 0]]) assert.equal(stays(id, v), true, id);
	x.ui.closeMenu();
	go('in');
	assert.equal(x.mode, 'walk', 'In does nothing inside: you are as deep as it goes');
	// Back: inside → the scale model, then the scale model → leaving VR. No key skips a layer.
	go('back');
	assert.ok(x.mode === 'dollhouse' && ended() === 0);
	go('back');
	assert.ok(x.mode === null && ended() === 1);
});

test('the interface is never in a photo; what the tools make is', async () => {
	const { x } = await setup();
	const hidden = x.photoHidden;
	for (const o of [...Object.values(x.menus).map((p) => p.mesh), x.ui.wrist.group, x.veil.mesh, x.arrival.mesh, x.modes.walk.arc.dots, x.modes.walk.arc.ring,
		...x.modes.dollhouse.markers, ...x.input.controllers.flatMap((c) => [c.ray, c.grip])]) assert.ok(hidden.has(o), o.name || o.type);
	assert.ok(!hidden.has(x.tools.annotations) && x.tools.annotations.parent === x.centerer, 'measurements and drawings live in model space and show in photos');
});

test('the interface lives on its own layer: the headset shows it, a photo\'s camera does not, lasers still hit it', async () => {
	const { x } = await setup();
	const { INTERFACE_LAYER } = await import('../js/photo.js');
	const board = x.menus.dollhouse.mesh;
	assert.ok(board.layers.isEnabled(INTERFACE_LAYER) && !board.layers.isEnabled(0), 'the board is on the interface layer only');
	assert.ok(x.camera.layers.isEnabled(INTERFACE_LAYER) && x.camera.layers.isEnabled(0), 'the headset sees the model and the interface');
	const photoCamera = new THREE.PerspectiveCamera();
	assert.ok(!board.layers.test(photoCamera.layers), 'a new camera (a photo, the viewfinder) leaves it out');
	assert.ok(x.tools.annotations.layers.test(photoCamera.layers) && x.model.layers.walls.layers.test(photoCamera.layers), 'the model and what the tools made are in photos');
	// Added later under the interface (a ring on a key, a print): moved onto its layer before any photo.
	const ring = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.2), new THREE.MeshBasicMaterial());
	x.ui.wrist.group.add(ring);
	x.markInterface();
	assert.ok(ring.layers.isEnabled(INTERFACE_LAYER) && !ring.layers.test(photoCamera.layers));
	// A laser still hits the board.
	x.scene.updateMatrixWorld(true);
	board.visible = true;
	const at = board.getWorldPosition(new THREE.Vector3());
	x.raycaster.set(at.clone().add(new THREE.Vector3(0, 0, 1).applyQuaternion(board.getWorldQuaternion(new THREE.Quaternion()))), new THREE.Vector3(0, 0, -1).applyQuaternion(board.getWorldQuaternion(new THREE.Quaternion())));
	x.raycaster.far = 5;
	assert.ok(x.raycaster.intersectObject(board, false).length > 0, 'the laser hits the board');
	board.visible = false;
});

test('leaving VR in the middle of a walk leaves nothing behind', async () => {
	const { x, ended, go, frame } = await setup();
	go('in');
	x.ui.openMenu();
	const c = x.input.controllers[0];
	frame();
	assert.ok(x.ui.wrist.holder, 'the keys float over a hand');
	const walk = x.modes.walk;
	Object.assign(walk, { tele: { c, via: 'trigger' }, fade: { t: 0, action: () => { throw new Error('a stale teleport ran'); } } });
	walk.arc.dots.visible = true;
	x.veil.set('teleport', 1);
	x.photoPending = true;
	x.tools.annotations.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
	x.end();
	assert.deepEqual([x.mode, x.menu, walk.tele, walk.fade, x.modes.dollhouse.grab, x.pendingRecentre, x.photoPending], [null, null, null, null, null, false, false]);
	const shown = [walk.arc.dots, walk.arc.ring, x.veil.mesh, x.walkSky, x.showroom, x.stage, ...x.modes.dollhouse.markers, ...Object.values(x.menus).map((p) => p.mesh)].filter((o) => o.visible);
	assert.deepEqual(shown.map((o) => o.name || o.type), []);
	assert.ok(!x.ui.wrist.group.visible && !x.ui.wrist.holder);
	assert.equal(x.rig.position.length() + x.anchor.position.length() + x.lift, 0);
	assert.ok(x.model.layers.ground.visible && ended() === 1);
	assert.equal(x.tools.annotations.children.length, 0, 'measurements and drawings are cleared');
});

test('going back to the dollhouse while a teleport fades drops the teleport', async () => {
	const { x, press, frame, settle, go, hands } = await setup();
	go('in');
	let jumped = false;
	x.modes.walk.fade = { t: 0, action: () => { jumped = true; } };
	frame();
	assert.ok(x.veil.amount('teleport') > 0 && x.veil.mesh.visible, 'fading out');
	x.menuAction('back'); // (← Back while the fade is under way: B is held 0.6 s now, longer than the fade)
	settle();
	assert.equal(x.mode, 'dollhouse');
	assert.ok(!x.veil.mesh.visible && x.modes.walk.fade === null, 'the view is not left half dark');
	go('in');
	for (let i = 0; i < 30; i++) frame();
	assert.ok(!jumped, 'the old teleport does not run on the next walk');
	assert.ok(hands.right);
});

test('holding the model: rolling the hand from palm down to palm up never turns or jumps it', async () => {
	const { x, press, frame, hands } = await setup();
	const d = x.modes.dollhouse, grip = hands.right.grip;
	grip.position.set(0.1, 1.0, -0.4); grip.rotation.set(0, 0, 0);
	frame();
	press('right', 'grip'); frame();
	const yaw0 = d.doll.yaw;
	let last = yaw0, worst = 0;
	// A roll about the hand's forward axis, and a pitch, each through 200°, a step a frame.
	for (const axis of ['z', 'x']) {
		for (let i = 0; i <= 100; i++) {
			grip.rotation.set(0, 0, 0); grip.rotation[axis] = THREE.MathUtils.degToRad(2 * i);
			frame();
			worst = Math.max(worst, Math.abs(d.doll.yaw - last)); last = d.doll.yaw;
		}
	}
	assert.ok(worst < THREE.MathUtils.degToRad(1), `largest turn in one frame: ${THREE.MathUtils.radToDeg(worst).toFixed(1)}°`);
	assert.ok(Math.abs(d.doll.yaw - yaw0) < THREE.MathUtils.degToRad(2) && d.level(), 'no turn about the vertical, still level');
	press('right', 'grip', false); frame();
});

test('the plinth faces where you look, even looking straight down or up', async () => {
	const { headHeading } = await import('../js/dollhouse-landing.js');
	const m = (pitch, yaw) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
	for (const yaw of [0, 1, -2.5]) for (const pitch of [0, -0.8, -Math.PI / 2 + 1e-4, -Math.PI / 2, 0.8, Math.PI / 2]) {
		const h = headHeading(m(pitch, yaw));
		assert.ok(Math.abs(Math.atan2(Math.sin(h - yaw), Math.cos(h - yaw))) < 1e-3, `pitch ${pitch.toFixed(2)}, yaw ${yaw}: got ${h.toFixed(3)}`);
	}
});

test('back from inside: the plinth in front of where you now stand and look, the model level on it, its turn kept', async () => {
	const { x, frame, go } = await setup();
	const d = x.modes.dollhouse;
	d.doll.yaw = 0.7; d.apply();
	go('in');
	// Inside, you walked 1 m to the side and turned round to face behind you.
	x.camera.position.set(1, 1.6, 0.5);
	x.camera.rotation.set(0, Math.PI * 0.9, 0);
	x.camera.updateMatrix();
	for (let i = 0; i < 5; i++) frame();
	go('back');
	assert.equal(x.mode, 'dollhouse');
	const st = x.stage;
	assert.ok(Math.abs(st.position.x - 1) < 1e-6 && Math.abs(st.position.z - 0.5) < 1e-6, 'the room stands where you stand');
	assert.ok(Math.abs(st.rotation.y - Math.PI * 0.9) < 1e-6, 'and faces where you look');
	assert.ok(d.level() && Math.abs(d.doll.pos.z + x.plinthDistance) < 1e-6 && Math.abs(d.doll.pos.x) < 1e-6, 'the model level, on the plinth');
	assert.ok(d.doll.zoom === 1 && Math.abs(d.doll.yaw - 0.7) < 1e-6, 'its turn kept, its scale the visit\'s one');
	x.camera.position.set(0, 0, 0); x.camera.rotation.set(0, 0, 0); x.camera.updateMatrix();
});

test('a held tool owns its hand\'s trigger, grip and A; the other hand and the menu keep theirs', async () => {
	const { x, press, frame, hands } = await setup();
	const got = [];
	const tool = { name: 'test', object: new THREE.Group(), trigger: (c, e) => got.push(`trigger ${e}`), secondary: (c, e) => got.push(`A ${e}`), putBack: () => got.push('back'), clear: () => got.push('clear') };
	x.tools.add(tool);
	assert.ok(x.photoHidden.has(tool.object), 'a tool is never in a photo');
	x.tools.take(tool, hands.right);
	frame(); hands.left.grip.position.x -= 0.01; // (the left controller in use: moved since it arrived, so proved real and its laser drawn, §12.1)
	// The right trigger goes to the tool: no step inside, whatever it points at.
	press('right', 'trigger'); frame();
	assert.equal(hands.right.claim.trigger, 'tool');
	assert.ok(!hands.right.line.visible && hands.left.line.visible, 'the hand holding a tool has no laser');
	press('right', 'trigger', false); frame();
	assert.deepEqual(got.splice(0), ['trigger down', 'trigger up']);
	assert.equal(x.mode, 'dollhouse');
	// A: a short press, then a long one (clear all).
	press('right', 'a'); frame(); press('right', 'a', false); frame();
	assert.ok(x.menu === null && !x.ui.wrist.open, 'A belongs to the tool, not the menu');
	press('right', 'a');
	for (let t = 0; t < HOLD + 0.1; t += 0.05) frame(0.05);
	press('right', 'a', false); frame();
	assert.deepEqual(got.splice(0), ['A press', 'A hold']);
	// X does nothing (A no longer opens anything: the keys always show, build 215's C8).
	press('left', 'a'); frame(); press('left', 'a', false); frame();
	assert.ok(!x.ui.menu, 'X: nothing');
	assert.equal(hands.left.claim.trigger, null);
	hands.left.grip.position.set(-0.3, 1, -0.3);
	frame();
	x.ui.closeAll();
	// Leaving VR puts it back and clears what it made.
	x.end();
	assert.deepEqual(got, ['back', 'clear']);
	assert.equal(x.tools.held, null);
});

test('mirrored: a tool in the left hand has Y as its second button', async () => {
	const { x, press, frame, go, hands } = await setup();
	const got = [];
	// (Y already held down when the tool is taken: that press is not the tool's.)
	press('left', 'b'); frame();
	x.tools.take({ secondary: (c, e) => got.push(e) }, hands.left);
	frame(); press('left', 'b', false); frame();
	assert.deepEqual(got, [], 'a press already under way when taking a tool does nothing');
	press('left', 'b'); frame(); press('left', 'b', false); frame();
	assert.deepEqual(got, ['press']);
	assert.equal(hands.left.claim.stickPress, null, 'no tool owns a stick press (the simpler tools)');
	go('in');
	x.ui.openMenu();
	frame();
	assert.ok(!hands.left.line.visible && hands.right.line.visible, 'walking with the board open: still no laser on the tool hand');
	x.ui.closeMenu();
	assert.equal(hands.left.claim.b, 'tool');
	press('right', 'a'); frame(); press('right', 'a', false); frame();
	assert.ok(!x.ui.menu, 'A opens nothing (the keys always show: build 215, C8)');
});

test('the door at the scale model: one big Walk in → (no ← Back since 26 Nov 2026); Walk in goes inside', async () => {
	const { x, go, frame, settle } = await setup();
	const d = x.modes.dollhouse.doors;
	const inn = d.keys.get('in');
	assert.ok(!d.keys.has('back'), 'no ← Back door: leaving is the wrist\'s ← Back, or the Meta button');
	assert.deepEqual([inn.spec.id, inn.spec.look], ['in', 'filled']);
	assert.ok(Math.min(inn.w, inn.h) >= 0.07, 'big enough to touch');
	// The laser presses it like any key: Walk in goes inside, as the wrist menu's does.
	assert.equal(d.press(inn, null).id, 'in');
	go('in');
	assert.equal(x.mode, 'walk');
	assert.ok(!x.stage.visible, 'inside, the plinth and its doors are gone');
	frame(); settle();
});

test('How to move: the first tab, for the input in hand, here, with the build at its foot; at most four lines a guide, in the 355 px tab', async () => {
	const { x, frame } = await setup();
	frame();
	x.menuAction('settings');
	assert.ok(x.menu?.mesh.visible && x.menu.tab === 'move', 'Settings opens on How to move the first time');
	const cell = x.menu.cells.get('guide');
	assert.equal(cell.kind, 'dollhouse-controllers');
	assert.match(cell.foot, /^Build /);
	assert.equal(cell.h, 355);
	const { GUIDES, GUIDE_MAX_LINES } = await import('../js/xr-menus.js'), { LINES } = await import('../js/guide.js');
	for (const [kind, g] of Object.entries(GUIDES)) {
		assert.ok(g.lines.length <= GUIDE_MAX_LINES, `${kind}: ${g.lines.length} lines`);
		assert.ok(!g.lines.some((l) => /: close\b|\bclose (it|the wing|the board)\b/i.test(l)), `${kind}: no close line (the wing's header says it)`); // ("Close your hand on a tool" is not one)
	}
	// Four lines fit: 128 px frames (the 548 px inner width / 4, less the gaps), 84 px to the first line, 34 px apart, the foot below.
	const size = Math.min((x.menu.size.w - 2 * 16 - 3 * 12) / 4, cell.h * 0.42);
	assert.ok(size + LINES.below + (GUIDE_MAX_LINES - 1) * LINES.step + 34 <= cell.h, `four lines: ${size + LINES.below + 3 * LINES.step + 34} px <= ${cell.h}`);
	assert.ok(LINES.px === 24 && LINES.min === 20, 'lines at 24 px, never under 20');
	assert.equal(GUIDES['dollhouse-hands'].frames[3], 'Let go: walk in');
	assert.ok(!JSON.stringify(GUIDES).includes('step inside') && !JSON.stringify((await import('../js/xr-menus.js')).TIPS).includes('step inside'), 'one verb: walk in (the UX review\'s S2)');
	x.menuAction('settings');
	assert.equal(x.menu, null, 'Settings again: closed');
});

test('the plinth doors fade out while the board is open, take no presses, and come back', async () => {
	const { x, frame } = await setup();
	const d = x.modes.dollhouse;
	frame();
	x.ui.openMenu();
	for (let i = 0; i < 20; i++) frame();
	assert.ok(!d.doorGroup.visible && d.doorAlpha === 0, 'gone while the board is open');
	x.ui.closeAll();
	for (let i = 0; i < 20; i++) frame();
	assert.ok(d.doorGroup.visible && d.doorAlpha === 1, 'back once it closes');
});

test('a new home loaded while the doors are faded: they come back whole (build 120, B1)', async () => {
	const { x, frame } = await setup();
	const d = x.modes.dollhouse;
	frame();
	const base = new Map();
	d.doorGroup.traverse((o) => { for (const m of [].concat(o.material ?? [])) base.set(m, m.opacity); });
	x.ui.openMenu();
	for (let i = 0; i < 20; i++) frame();
	assert.equal(d.doorAlpha, 0, 'faded');
	d.setModel(); // (the page opened another home: the levels are built again)
	x.ui.closeAll();
	for (let i = 0; i < 20; i++) frame();
	d.doorGroup.traverse((o) => { for (const m of [].concat(o.material ?? [])) if (base.has(m)) assert.equal(m.opacity, base.get(m), `${o.name}: back to its own opacity`); });
	x.ui.openMenu(); for (let i = 0; i < 20; i++) frame();
	d.begin(); // (a new session with the doors faded)
	assert.ok(d.doorAlpha === 1 && d.doorGroup.visible, 'a new session shows them at once');
	x.ui.closeAll();
});

test('a controller put down while a bare hand is tracked rests: no laser, no orb, not active, until it moves (build 120, B3)', async () => {
	const { x, hands } = await setup();
	const input = x.input, c = input.controllers.find((e) => e.isController);
	c.grip.visible = true;
	const hand = { isHand: true, touch: { tracked: true } }; // (a tracked bare hand)
	const step = (n) => { for (let i = 0; i < n; i++) { c.grip.updateMatrixWorld(true); input.updateResting(c); } };
	const realNow = performance.now.bind(performance);
	let t = realNow();
	performance.now = () => t;
	try {
		input.controllers.push(hand);
		step(1); t += 1000; step(1);
		assert.ok(!c.resting, 'still for 1 s: not yet');
		t += 600; step(1);
		assert.ok(c.resting && !input.active().includes(c) && !input.wearers().includes(c) && !c.line.visible, 'still for 1.6 s: put down');
		c.grip.position.x += 0.01; step(1);
		assert.ok(!c.resting && input.active().includes(c), 'picked up: at once');
		input.controllers.pop();
		t += 5000; step(1);
		assert.ok(!c.resting, 'no hand tracked: a still controller is never put down');
	} finally { performance.now = realNow; if (input.controllers.at(-1) === hand) input.controllers.pop(); }
});

test('a bare hand\'s teleport lands where the ring was 0.1 s before the release (build 120, B6)', async () => {
	const { x } = await setup();
	const w = x.modes.walk, P = (z) => new THREE.Vector3(0, 0, z);
	const tele = { age: 1, past: [{ age: 0.85, valid: true, point: P(-3) }, { age: 0.9, valid: true, point: P(-3.1) }, { age: 0.95, valid: false, point: P(-6) }, { age: 1, valid: false, point: P(-7) }] };
	const r = w.landingBefore(tele, 0.1);
	assert.ok(r.valid && r.point.z === -3.1, 'the landing from before the fingers opened, not the flick');
	assert.equal(w.landingBefore({ age: 0.05, past: [{ age: 0.05, valid: true, point: P(-1) }] }, 0.1).point.z, -1, 'a young aim: its oldest');
});

test('bare hands: an empty hand between the eyes and the model shows a faint aim and the marker before any pinch (build 120, item 5)', async () => {
	const { x, frame } = await setup();
	frame();
	const d = x.modes.dollhouse, c = x.input.hands.right, left = x.input.hands.left, leftSource = left.source;
	c.isHand = true; c.isController = false;
	left.source = null; // (bare hands only: no controller in use)
	c.touch.tracked = true;
	const head = x.headWorld(), box = d.modelBox(), mid = box.getCenter(new THREE.Vector3());
	const through = head.clone().lerp(mid, 0.4);
	c.gesture = { shape: { pinchAt: through } };
	c.gestures = [];
	x.input._gh = [c];
	const spots = [];
	d.handMoves(1 / 72, spots);
	assert.ok(!d.handRays[c.index].visible, 'one frame: not yet');
	d.handMoves(1 / 72, spots);
	const ray = d.handRays[c.index];
	assert.ok(ray.visible && ray.material.opacity < 0.5, 'two frames: a faint ray at once, no pinch');
	assert.equal(d.handAim, null, 'not an aim yet');
	// The hand leaves the zone: gone 0.2 s later.
	c.gesture.shape.pinchAt = head.clone().add(new THREE.Vector3(0.6, -0.2, 0));
	for (let i = 0; i < 10; i++) d.handMoves(1 / 72, []);
	assert.ok(ray.visible, 'lingers a moment');
	for (let i = 0; i < 10; i++) d.handMoves(1 / 72, []);
	assert.ok(!ray.visible, 'then goes');
	x.input._gh = null; c.isHand = false; c.isController = true; left.source = leftSource;
});

test('the tunnel zoom (on, subtle: build 120, M2): the room and the model scale x1.4 about the spot with a soft start and stop, the view goes black from 1.25 s, then inside; the scale model as it was', async () => {
	const { WALK_IN_ZOOM } = await import('../js/pause.js');
	assert.equal(WALK_IN_ZOOM, true, 'on since the user\'s word (26 Nov 2026)');
	const { x, frame } = await setup();
	frame();
	const spot = x.centerer.localToWorld(x.model.bounds.getCenter(new THREE.Vector3()));
	const stage0 = x.stage.position.clone(), scale0 = x.anchor.scale.x;
	let went = 0, maxScale = 0, blackAt = null;
	const scales = [];
	const P = x.pause;
	P.fx = { dir: 'in', t: 0, done: false, go: () => { went++; }, tunnel: { at: spot, stage: stage0.clone(), anchor: x.anchor.position.clone(), scale: scale0 } };
	for (let i = 0; i < 72 * 1.8 && P.fx?.tunnel; i++) {
		P.fx.t += 1 / 72; P.runTunnel(P.fx);
		if (x.veil.amount('layer') > 0 && blackAt === null) blackAt = P.fx.t;
		maxScale = Math.max(maxScale, x.stage.scale.x); scales.push(x.stage.scale.x);
	}
	assert.ok(Math.abs(maxScale - 1.4) < 0.005 && went === 1, `scaled to x${maxScale.toFixed(3)}, then inside`);
	assert.ok(blackAt > 1.24 && blackAt < 1.28, `the fade to black from ${blackAt?.toFixed(2)} s`);
	// Smootherstep: the first and last steps of the zoom are tiny (no jolt at either end).
	const steps = scales.slice(1).map((v, i) => v - scales[i]).filter((d) => d > 0);
	assert.ok(steps[0] < 1e-4 && steps.at(-1) < 1e-4 && Math.max(...steps) > 0.005, `steps ${steps[0].toExponential(1)} … ${steps.at(-1).toExponential(1)}`);
	assert.ok(x.stage.scale.x === 1 && x.stage.position.distanceTo(stage0) < 1e-9, 'the room back as it was');
	P.fx = null; x.veil.clear();
});

test('the wrist key opens the one wing and closes it; no second wing', async () => {
	const { x } = await setup();
	x.menuAction('settings');
	assert.ok(x.menu && x.ui.openPanels().length === 1, 'one wing');
	assert.equal(x.ui.guide, undefined, 'no How to move wing');
	x.menuAction('settings');
	assert.ok(!x.menu && x.ui.openPanels().length === 0, 'again: closed');
	assert.ok(!x.scene.getObjectByName('guide-wing'), 'no second wing in the scene');
});

test('the wing: on the main hand\'s side, 30° or more off straight ahead', async () => {
	const { x, frame } = await setup();
	frame();
	const angle = (panel) => { // degrees, + to the left of straight ahead (the rig looks along -Z)
		const p = panel.mesh.position, h = new THREE.Vector3().setFromMatrixPosition(x.camera.matrix);
		return THREE.MathUtils.radToDeg(Math.atan2(-(p.x - h.x), -(p.z - h.z)));
	};
	for (const main of ['right', 'left']) {
		x.menuAction({ id: 'mainHand', value: main });
		x.ui.closeAll();
		x.menuAction('settings');
		const s = angle(x.menu), side = main === 'right' ? -1 : 1;
		assert.ok(Math.sign(s) === side && Math.abs(s) >= 30, `${main}: settings ${s.toFixed(0)}`);
		x.ui.closeAll();
	}
	x.menuAction({ id: 'mainHand', value: 'right' });
});

test('B with the wing open closes it; A does nothing (build 215, C8: no orb, no arc)', async () => {
	const { x, frame } = await setup();
	frame();
	x.menuAction('settings'); x.stepPresence(0); // (the card live: presence, as the next frame steps it)
	assert.ok(x.menu);
	const wearer = x.ui.wrist.wearer;
	assert.ok(wearer, 'the keys float over a hand');
	wearer.state.down.a = true; x.ui.buttons(); wearer.state.down.a = false;
	assert.ok(x.menu, 'A: nothing');
	wearer.state.down.b = true; x.ui.buttons(); wearer.state.down.b = false;
	assert.ok(!x.menu, 'B: the wing closes');
});

test('holding the model: it follows the grip, level (turned only about the vertical); let go in the air it floats, then goes home by itself', async () => {
	const { x, press, frame, hands } = await setup();
	const d = x.modes.dollhouse;
	const home = new THREE.Vector3(0, d.doll.pos.y, -x.plinthDistance); // (the middle of the plinth)
	const grip = hands.right.grip;
	hands.left.grip.visible = grip.visible = true; // (tracked)
	grip.position.set(0.1, 1.0, -0.4);
	frame();
	press('right', 'grip'); frame();
	assert.ok(d.grab && d.grab.kind === 'controller', 'a grip held anywhere holds it');
	// Lift it 40 cm, tilt the hand 40° and turn it 30°: the model follows, smoothed, level, turned 30°.
	const yaw0 = d.doll.yaw;
	grip.position.y += 0.4;
	for (let i = 1; i <= 30; i++) { grip.rotation.set(THREE.MathUtils.degToRad(40 * i / 30), THREE.MathUtils.degToRad(30 * i / 30), 0, 'YXZ'); frame(); } // (over 0.4 s, as a hand turns)
	for (let i = 0; i < 60; i++) frame();
	assert.ok(d.doll.pos.y > home.y + 0.3, 'lifted');
	assert.ok(d.level(), 'never tilted');
	assert.ok(Math.abs(THREE.MathUtils.radToDeg(d.doll.yaw - yaw0) - 30) < 1, 'turned with the hand about the vertical');
	grip.rotation.set(0, 0, 0);
	press('right', 'grip', false); frame();
	assert.ok(!d.grab && d.floating, 'let go in the air: it floats');
	// A controller near it (within 30 cm) keeps it waiting (held: never perfectly still).
	for (let i = 0; i < 72 * 5; i++) { grip.position.x += i % 2 ? 0.004 : -0.004; frame(); }
	assert.ok(d.floating && !d.floating.going, 'a hand near it: it waits');
	// Hands away: 4 s, then the glide home (1.6 s), level again.
	grip.position.set(2, 0, 2);
	hands.left.grip.position.set(-2, 0, 2);
	for (let i = 0; i < 72 * 3.5; i++) frame();
	assert.ok(d.floating && !d.floating.going, 'still counting down');
	for (let i = 0; i < 72 * 1.5; i++) frame();
	assert.ok(d.floating?.going, 'gliding home: it takes its time (1.6 s, not cut to 0.3 s)');
	for (let i = 0; i < 72 * 1.5; i++) frame();
	assert.equal(d.floating, null, 'home');
	assert.ok(d.doll.pos.distanceTo(home) < 1e-6 && d.level(), 'back in its place, level');
	// Taking hold again while it floats cancels the return.
	grip.position.set(0.1, 1.0, -0.4); frame();
	press('right', 'grip'); frame();
	grip.position.y += 0.4;
	for (let i = 0; i < 30; i++) frame();
	press('right', 'grip', false); frame();
	assert.ok(d.floating);
	press('right', 'grip'); frame();
	assert.ok(d.grab && !d.floating, 'touched again: the countdown stops');
});

test('a held key (the held-key code kept for the wrist\'s round ← Back, next build step 5): pressed once held 0.6 s; let go early, nothing', async () => {
	const { x, ended, press, frame, settle, hands } = await setup();
	const d = x.modes.dollhouse;
	frame();
	// Points the right controller's laser at a door, from 40 cm in front of it.
	const aimAt = (slot) => {
		const k = d.doors.keys.get(slot);
		x.scene.updateMatrixWorld(true);
		const at = k.face.getWorldPosition(new THREE.Vector3());
		const n = new THREE.Vector3(0, 0, 1).transformDirection(k.face.matrixWorld);
		const from = at.clone().addScaledVector(n, 0.4);
		const ray = hands.right.ray;
		ray.position.copy(x.rig.worldToLocal(from.clone()));
		ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), at.clone().sub(from).normalize());
		ray.updateMatrixWorld(true);
	};
	// (No door is held today: Walk in → is made a held key for this test.)
	const spec = d.doors.keys.get('in').spec;
	d.doors.setSpec('in', { ...spec, hold: 0.6 });
	for (let i = 0; i < 15; i++) frame(); // (the laser rests on it first: a laser only passing over never presses)
	aimAt('in');
	for (let i = 0; i < 15; i++) frame();
	press('right', 'trigger'); for (let i = 0; i < 25; i++) frame(); // 0.35 s
	press('right', 'trigger', false); for (let i = 0; i < 10; i++) frame();
	assert.ok(x.mode === 'dollhouse' && !x.layerFx, 'let go early: nothing');
	press('right', 'trigger'); for (let i = 0; i < 50; i++) frame(); // 0.7 s
	assert.ok(x.layerFx?.dir === 'in', 'held 0.6 s: pressed');
	press('right', 'trigger', false); settle();
	assert.equal(x.mode, 'walk');
	d.doors.setSpec('in', spec);
});

test('Walk in on the plinth: the laser presses it on letting go over it', async () => {
	const { x, press, frame, settle, hands } = await setup();
	const d = x.modes.dollhouse;
	frame();
	const k = d.doors.keys.get('in');
	x.scene.updateMatrixWorld(true);
	const at = k.face.getWorldPosition(new THREE.Vector3()), n = new THREE.Vector3(0, 0, 1).transformDirection(k.face.matrixWorld);
	const from = at.clone().addScaledVector(n, 0.4), ray = hands.right.ray;
	ray.position.copy(x.rig.worldToLocal(from.clone()));
	ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), at.clone().sub(from).normalize());
	// A pull straight away (the laser just arrived, aimed through the door at the model): nothing.
	press('right', 'trigger'); frame(); press('right', 'trigger', false); frame();
	assert.equal(x.mode, 'dollhouse', 'a laser that only passes over the door never presses it');
	for (let i = 0; i < 15; i++) frame(); // (resting on it 0.2 s)
	press('right', 'trigger'); frame(); frame();
	assert.equal(x.mode, 'dollhouse', 'not on the trigger going down');
	press('right', 'trigger', false); frame(); settle();
	assert.equal(x.mode, 'walk', 'on letting go over it');
});

test('the fan shows the camera from the front, the meter and the marker from the side, each with a name tag', async () => {
	const { x } = await setup();
	const by = Object.fromEntries(x.fan.slots.map((s) => [s.name, s]));
	assert.equal(by.camera.pose.rotation.y, Math.PI, 'camera: lens towards you');
	assert.equal(by.meter.pose.rotation.y, Math.PI / 2, 'meter: side on');
	assert.ok(Math.abs(by.marker.pose.rotation.y - (Math.PI / 2 - THREE.MathUtils.degToRad(40))) < 1e-9, 'marker: side on, its cap end turned 40° towards you (build 215, B2: the ring on its back shows)');
	// The ring on the marker's back, seen from the eyes over the fan: no longer edge-on.
	const cue = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), by.marker.pose.rotation.y); // (its axis, in the fan, which faces you along +Z)
	assert.ok(cue.z > 0.6, `the ring faces you enough to see (${cue.z.toFixed(2)})`);
	assert.deepEqual(x.fan.slots.map((s) => s.label.text), ['Marker', 'Camera', 'Meter'], 'in the arc\'s order (build 247\'s B4)');
	assert.ok(x.fan.slots.every((s) => s.label.mesh.parent === s.home && s.object.parent === s.rest && s.rest.parent === s.pose), 'tags beside the tools, tools in their pose (in their rest: the marker\'s tilt, build 326\'s D6)');
});

test('the tool fan: floats over the tracked left hand, wherever it is; the right tip touches a tool, the grip takes it, swaps, puts back', async () => {
	const { x, press, frame, hands } = await setup();
	const fan = x.fan;
	// The left controller held up in front of you, the right one down at your side.
	hands.left.grip.visible = hands.right.grip.visible = true; // (tracked)
	hands.left.grip.position.set(-0.1, 1.3, -0.45);
	hands.right.grip.position.set(0.3, 0.8, 0);
	for (let i = 0; i < 72; i++) frame(); // (the left hand in the centre: the tools glide to its edge and rest there; a reach locks them only once at rest)
	assert.ok(fan.group.visible && fan.alpha === 1 && fan.rested, 'shown, resting at the edge');
	// The right controller's tip on the meter.
	const tipTo = (name) => {
		const s = fan.slots.find((s) => s.name === name);
		const at = s.home.getWorldPosition(new THREE.Vector3());
		// (the tip is 4.5 cm in front of the grip, in its own space: put the grip so the tip lands on the tool)
		hands.right.grip.position.copy(x.rig.worldToLocal(at.clone().add(new THREE.Vector3(0, 0.01, 0.045))));
		hands.right.grip.rotation.set(0, 0, 0);
		hands.right.ray.position.copy(hands.right.grip.position); // (the ray and the grip move together: a held tool rides the ray)
	};
	tipTo('meter'); frame(); frame();
	assert.equal(fan.hot?.name, 'meter', 'touched: it lifts');
	const doll = x.modes.dollhouse;
	press('right', 'grip'); frame();
	press('right', 'grip', false); frame();
	assert.equal(x.tools.held?.tool.name, 'meter', 'the grip takes it');
	assert.ok(!doll.grab, 'a squeeze that takes a tool never grabs the model');
	// Swap: the marker, the same way.
	tipTo('marker'); frame(); frame();
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held?.tool.name, 'marker', 'taking another swaps them');
	assert.equal(fan.slots.find((s) => s.name === 'meter').held, false, 'the meter is back in its place');
	// The street camera (milestone D): taken like the others; its trigger is the shutter.
	for (let i = 0; i < 30; i++) frame(); // (the meter glides home first: while one glides, a grip takes nothing, C5.3)
	tipTo('camera'); frame(); frame();
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held?.tool.name, 'camera', 'the camera is taken too');
	assert.equal(x.tools.held.mode, 'dock', 'every take starts in dock mode (build 215, C1)');
	let shots = 0;
	press('right', 'trigger'); frame(); press('right', 'trigger', false); frame(); // (in dock mode the trigger does nothing)
	hands.right.grip.position.set(0.35, 1.25, -0.25); hands.right.ray.position.copy(hands.right.grip.position); frame(); frame(); // (away from the fan: use mode)
	assert.equal(x.tools.held.mode, 'use', 'away from the fan: use mode');
	x.capturePhoto = (o) => { shots++; assert.ok(o.width / o.height === 1.5 && Math.abs(o.fov - 53.1) < 0.1, '3:2, the 24 mm lens'); };
	press('right', 'trigger'); frame(); press('right', 'trigger', false); frame();
	assert.equal(shots, 1, 'the trigger is the shutter');
	x.menuAction({ id: 'lens', value: 50 });
	assert.ok(Math.abs(x.fan.camera.view.fov - 53.1) < 0.1, 'no lens setting: always 24 mm');
	// A squeeze away from the fan puts the held tool back.
	hands.right.grip.position.set(0.3, 0.8, 0); frame(); frame();
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held, null, 'put back');
	// Hand lowered: the tools stay over it (no raise, no watch pose since the next build's step 1).
	hands.left.grip.position.set(-0.3, 0.7, 0);
	for (let i = 0; i < 30; i++) frame();
	const anchor = hands.left.grip.getWorldPosition(new THREE.Vector3());
	assert.ok(fan.group.visible && fan.alpha === 1 && fan.group.position.y > anchor.y, 'still over the hand, lowered');
});

test('bare hands, Quest 2: a pinch held aims; opening it on white goes nowhere; a hand holding a tool never aims', async () => {
	const { x, go } = await setup();
	go('in');
	const c = x.input.hands.right;
	c.isHand = true; c.isController = false; // (this entry plays a bare hand)
	c.gesture = { shape: { pinchAt: new THREE.Vector3(0.25, 1.15, -0.35) } }; // (palm down, chest height, in front)
	x.input._gh = [c]; // (this frame's bare hands)
	c.touch.tracked = true;
	const tool = { name: 'test', object: new THREE.Group(), trigger: () => {} };
	x.tools.take(tool, c);
	c.gestures = [{ type: 'pinch' }];
	x.modes.walk.handMoves(1 / 72);
	assert.equal(x.modes.walk.tele, null, 'the hand holding a tool never aims');
	assert.equal(x.aimBlock(c, c.gesture.shape.pinchAt), 'tool');
	x.tools.putBack();
	x.modes.walk.handMoves(1 / 72);
	assert.equal(x.modes.walk.tele?.via, 'hand', 'with no tool in that hand, the pinch aims');
	c.gestures = [];
	x.modes.walk.handMoves(1 / 72);
	const at = x.rig.position.clone();
	c.gestures = [{ type: 'pinchEnd' }];
	x.modes.walk.handMoves(1 / 72);
	assert.ok(x.modes.walk.tele === null && !x.modes.walk.fade && x.rig.position.equals(at), 'let go before the ring is blue: nothing moves');
	// Dropped below the waist while aiming: cancelled.
	c.gestures = [{ type: 'pinch' }];
	x.modes.walk.handMoves(1 / 72);
	assert.equal(x.modes.walk.tele?.via, 'hand');
	c.gesture.shape.pinchAt.y = x.headWorld().y - 1;
	c.gestures = [];
	x.modes.walk.handMoves(1 / 72);
	assert.equal(x.modes.walk.tele, null, 'the hand dropped: cancelled');
	// The wing open: a pinch is not a teleport.
	c.gesture.shape.pinchAt.y = 1.15;
	x.ui.openMenu();
	c.gestures = [{ type: 'pinch' }];
	x.modes.walk.handMoves(1 / 72);
	assert.ok(x.modes.walk.tele === null, 'the wing is open: no aim');
	x.ui.closeMenu();
});

test('a pinch within 15 cm of a door\'s face is the door\'s, not a teleport; further away it may aim', async () => {
	const { x } = await setup();
	const d = x.modes.dollhouse, k = d.doors.keys.get('in');
	x.scene.updateMatrixWorld(true);
	const at = (z, y = 0) => k.group.localToWorld(new THREE.Vector3(0, y, z));
	assert.ok(d.doors.near(at(0.1), 0.15), '10 cm in front of Walk in →');
	assert.ok(!d.doors.near(at(0.2), 0.15), '20 cm in front: free');
	assert.ok(!d.doors.near(at(0.05, 0.25), 0.15), '25 cm above its middle (20 cm above its edge): free');
	assert.equal(x.aimBlock({ index: 1 }, at(0.1)), 'key');
});

test('the veil round the eyes: the strongest request shows; a flash during a fade never lightens it', async () => {
	const { x } = await setup();
	const v = x.veil;
	v.set('teleport', 0.6);
	v.set('flash', 0.3, 0xffffff);
	assert.ok(v.mesh.visible && v.mesh.material.opacity === 0.6 && v.mesh.material.color.getHex() === 0x000000, 'the darker fade wins');
	v.set('teleport', 0);
	assert.ok(v.mesh.material.opacity === 0.3 && v.mesh.material.color.getHex() === 0xffffff, 'the flash, alone');
	v.set('flash', 0);
	assert.ok(!v.mesh.visible, 'nothing asked: nothing shown');
	let spheres = 0;
	x.camera.traverse((o) => { if (o.isMesh && o.geometry.type === 'SphereGeometry' && o.geometry.parameters.radius < 1) spheres++; }); // (the walk sky is a sphere too, far out)
	assert.equal(spheres, 1, 'one sphere round the eyes');
});

test('the safety net: an error in a frame shows the card; errors every frame end the session', async () => {
	const { x, ended } = await setup();
	x.safety.begin(); x.safety.log = () => {};
	const real = x.modes.dollhouse.update;
	x.modes.dollhouse.update = () => { throw new Error('boom'); };
	x.frame(1 / 72);
	assert.ok(x.ui.errorNote.mesh.visible, 'the card shows');
	for (let i = 0; i < 300 && !ended(); i++) x.frame(1 / 72);
	assert.equal(ended(), 1, 'the session ended');
	assert.ok(x.safety.failed && x.safety.lastError.message === 'boom');
	assert.ok(!x.ui.errorNote.mesh.visible, 'nothing left showing after the end');
	x.modes.dollhouse.update = real;
});

test('Meta\'s menu over the app: no input is read, a held model is let go', async () => {
	const { x, press, frame, hands } = await setup();
	const d = x.modes.dollhouse;
	hands.right.grip.position.set(0.1, 1.0, -0.4);
	frame(); press('right', 'grip'); frame();
	assert.ok(d.grab);
	x.setHidden(true);
	assert.ok(!d.grab, 'let go (over the plinth: it settles)');
	press('right', 'grip', false); frame(); press('right', 'grip'); frame();
	assert.ok(!d.grab, 'a grip behind the menu holds nothing');
	x.setHidden(false);
	press('right', 'grip', false); frame(); press('right', 'grip'); frame();
	assert.ok(d.grab, 'shown again: input works');
});

test('Meta\'s menu over the app: nothing of yours stays drawn frozen (hands, controllers, orb, tools, wrist menu, fan), vibration stops', async () => {
	const { x, frame } = await setup();
	let stopped = 0;
	const stop = x.haptics.stop.bind(x.haptics);
	x.haptics.stop = () => { stopped++; stop(); };
	frame();
	x.ui.wrist.group.visible = true; x.fan.group.visible = true;
	for (const v of x.handViews) v.group.visible = true;
	x.setHidden(true);
	frame();
	assert.ok(stopped > 0, 'the vibration stopped');
	assert.ok(!x.ui.wrist.group.visible, 'the main hand\'s keys hidden');
	assert.ok(!x.fan.group.visible, 'the fan hidden');
	assert.ok(x.handViews.every((v) => !v.group.visible), 'hands hidden');
	assert.ok(x.input.controllers.every((c) => !c.ray.visible && !c.grip.visible && !c.wrist.visible), 'controllers and their tools hidden');
	x.setHidden(false);
	frame();
	assert.ok(x.input.controllers.every((c) => c.ray.visible && c.grip.visible && c.wrist.visible), 'back again');
});

test('the safety net: an error during a move between layers ends the session cleanly', async () => {
	const { x, ended } = await setup();
	x.safety.begin(); x.safety.log = () => {};
	x.goLayer('in', () => { throw new Error('half-way in'); });
	for (let i = 0; i < 300 && !ended(); i++) x.frame(1 / 72);
	assert.equal(ended(), 1, 'the session ended');
	assert.equal(x.safety.lastError.message, 'half-way in');
});

test('the development switches (js/dev.js) and the ?hands readout: only with ?hands; palm angle, pinch, and ready, aiming or what blocks it', async () => {
	const f = devFlags('?x=1&hands&plinth=10');
	assert.ok(f.hands && !f.stats && !f.test && !devFlags('').hands && !devFlags('?nomerge').hands);
	const { x, go } = await setup();
	go('in');
	const c = x.input.hands.right;
	c.isHand = true; c.isController = false;
	const eye = x.headWorld().y;
	c.gesture = { shape: { normal: new THREE.Vector3(0, -1, 0), pinch: 0.012, pinchAt: new THREE.Vector3(0.2, eye - 0.45, -0.35) } };
	assert.match(readoutText(x, c), /^R · palm \d+° to eyes · pinch 1\.2 cm · pinched$/, 'palm down, pinched: it would aim');
	c.gesture.shape.pinch = 0.05;
	assert.match(readoutText(x, c), /· ready: pinch$/);
	c.gesture.shape.pinch = 0.012;
	c.gesture.shape.normal.copy(x.headWorld().sub(c.gesture.shape.pinchAt).normalize()); // (the palm straight at the eyes)
	assert.match(readoutText(x, c), /palm 0° to eyes .* palm towards you$/);
	c.gesture.shape.pinchAt.y = eye - 1;
	c.gesture.shape.normal.set(0, -1, 0);
	assert.match(readoutText(x, c), /below the waist$/);
	c.gesture.shape.pinchAt.y = eye - 0.45;
	x.ui.openMenu();
	assert.match(readoutText(x, c), /blocked: board$/);
	x.ui.closeMenu();
	x.modes.walk.tele = { c, via: 'hand' };
	assert.match(readoutText(x, c), /aiming$/);
	x.modes.walk.tele = null;
});

test('the laser meter: two triggers measure a line in model space; A undoes, holding A clears', async () => {
	const { x, frame } = await setup();
	const meter = x.fan.meter, c = x.input.hands.right;
	x.tools.take(meter, c);
	frame();
	// Where the dot is (in the world), at the scale model's zoom: 1.6 m apart in the home.
	const s = x.anchor.scale.x;
	const at = (mx) => x.centerer.localToWorld(new THREE.Vector3(mx, 0.75, 0));
	meter.hit = at(0); meter.trigger(c, 'down');
	meter.hit = at(1.6); meter.trigger(c, 'down');
	assert.equal(meter.m.lines.length, 1);
	assert.equal(meter.m.lines[0].label, '1.60 m', 'real metres, whatever the zoom');
	assert.ok(s < 0.2, 'the scale model is small');
	assert.ok(x.tools.annotations.getObjectByName('practice-measurements'), 'drawn in model space (at the scale model: a practice line, D12)');
	{ // (build 247's B5: the measured line twice as wide, 8 mm to the eye, its snapped end's dot 3x its radius; the dashes 4 mm, 2 cm on, 2 cm off)
		const { LINE_R, DASH } = await import('../js/laser-meter.js');
		const box = new THREE.Box3().setFromBufferAttribute(x.tools.annotations.getObjectByName('practice-measurements').geometry.attributes.position);
		assert.ok(LINE_R === 0.004 && Math.abs((box.max.z - box.min.z) * s / (6 * LINE_R) - 1) < 0.08, `the line 8 mm thick to the eye (its end dot, 10 sides round ${((box.max.z - box.min.z) * s * 1000).toFixed(1)} mm)`);
		assert.ok(DASH.r === 0.002 && DASH.on === 0.02 && DASH.off === 0.02 && meter.dashes.geometry.parameters.radiusTop === DASH.r, 'the dashes: 4 mm, 2 cm on, 2 cm off');
	}
	meter.secondary(c, 'press');
	assert.equal(meter.m.lines.length, 0, 'A: undo');
	meter.hit = at(0); meter.trigger(c, 'down'); meter.hit = at(1); meter.trigger(c, 'down');
	meter.hit = at(2); meter.trigger(c, 'down'); meter.hit = at(3); meter.trigger(c, 'down');
	meter.secondary(c, 'hold');
	assert.equal(meter.m.lines.length + meter.marks.length, 0, 'hold A: clear all');
	meter.hit = null; meter.trigger(c, 'down');
	assert.equal(meter.m.pending, null, 'pointing at nothing: no point');
	x.tools.putBack();
});

test('measurements: walls and floors hide the labels; at the scale model a hidden storey hides its lines, and no line has a label there (build 247\'s A2; build 345\'s D2)', async () => {
	const { x, frame, go } = await setup();
	const meter = x.fan.meter, c = x.input.hands.right;
	x.tools.take(meter, c);
	frame();
	assert.equal(x.mode, 'dollhouse');
	assert.notEqual(meter.labels.mesh.material.depthTest, false, 'the labels are depth tested: walls and floors hide them');
	const at = (mx) => x.centerer.localToWorld(new THREE.Vector3(mx, 0.75, 0));
	meter.hit = at(0); meter.hitStorey = 0; meter.trigger(c, 'down');
	meter.hit = at(1); meter.hitStorey = 0; meter.trigger(c, 'down');
	meter.hit = at(2); meter.hitStorey = 0; meter.trigger(c, 'down');
	meter.hit = at(3); meter.hitStorey = 1; meter.trigger(c, 'down');
	assert.deepEqual(meter.marks.map((k) => k.storey), [0, 1], 'a line\'s storey: the higher of its two points\'');
	const lines = () => meter.practiceMesh ? meter.practiceMesh.geometry.attributes.position.count : 0; // (made at the scale model: practice lines, D12)
	assert.ok(meter.labels.items.length === 0 && !meter.labels.mesh.visible, 'at the scale model: the lines, no labels (D2)');
	const both = lines();
	x.maxStorey = 0; meter.fit();
	assert.ok(lines() > 0 && lines() < both, 'the upper storey hidden: its line goes');
	assert.equal(meter.marks.length, 2, '(kept, only hidden)');
	x.maxStorey = null; meter.fit();
	assert.equal(lines(), both, 'shown again');
	go('in'); frame();
	assert.ok(meter.labels.items.length === 0 && !meter.practiceMesh, 'inside: the scale model\'s practice lines are not there (D12)');
	meter.hit = at(0); meter.hitStorey = 0; meter.trigger(c, 'down');
	meter.hit = at(1); meter.hitStorey = 0; meter.trigger(c, 'down');
	frame();
	assert.ok(meter.labels.items.length === 1 && meter.labels.mesh.visible, 'inside: a line measured there, with its label');
	meter.clear();
	x.tools.putBack();
});

test('a controller holds the marker by its middle (build 247\'s A3: it hung from its cap); the camera and the meter by their back', async () => {
	const { x, frame, hands } = await setup();
	const c = hands.right, fan = x.fan;
	c.grip.visible = hands.left.grip.visible = true;
	c.grip.position.set(0.3, 1.2, -0.4); c.ray.position.copy(c.grip.position);
	frame();
	const along = (tool, name) => { // (how far ahead of the laser's start a point of the held tool is, along the laser)
		x.tools.take(tool, c); for (let i = 0; i < 40; i++) frame();
		c.ray.updateMatrixWorld(true);
		const p = c.ray.worldToLocal(tool.object.getObjectByName(name).getWorldPosition(new THREE.Vector3()));
		x.tools.putBack(); frame();
		return -p.z;
	};
	const mid = along(fan.marker, 'grip'), nib = along(fan.marker, 'tip');
	assert.ok(mid > 0 && mid < 0.01, `the marker's middle just in front of the controller (${(mid * 100).toFixed(1)} cm)`);
	assert.ok(nib > 0.07, `its nib ahead, along the laser (${(nib * 100).toFixed(1)} cm)`);
	assert.ok(along(fan.camera, 'grip') > 0.02, 'the camera: its back at the controller, its grip further out');
});

test('the marker: hold the trigger and move to draw, in its one ink; the stick press does nothing; A undoes', async () => {
	const { x, press, frame, hands } = await setup();
	const marker = x.fan.marker, c = hands.right;
	c.grip.position.set(0.2, 1.2, -0.4); c.ray.position.copy(c.grip.position);
	frame();
	x.tools.take(marker, c);
	frame();
	press('right', 'trigger'); frame();
	for (let i = 0; i < 30; i++) { c.ray.position.x -= 0.01; frame(); } // (a controller carries its tool along its pointing ray)
	press('right', 'trigger', false); frame();
	assert.equal(marker.strokes.length, 1, 'one stroke');
	assert.ok(marker.strokes[0].n > 5, `drawn along the way: ${marker.strokes[0].n} points`);
	press('right', 'stick'); frame(); press('right', 'stick', false); frame();
	assert.equal(marker.strokes.length, 1, 'the stick press: nothing');
	press('right', 'a'); frame(); press('right', 'a', false); frame();
	assert.equal(marker.strokes.length, 0, 'A: undo');
	x.tools.putBack();
});

test('Vision Pro look-and-pinch: a pinch on a room steps inside; inside, on the floor, teleports; never presses a held key', async () => {
	const { act } = await import('../js/transient-pointer.js');
	const { x, ended, frame, settle } = await setup();
	frame();
	const head = x.headWorld();
	// A held key needs its hold: a single pinch on it does nothing (Walk in → made one for this check).
	const doors = x.modes.dollhouse.doors, spec = doors.keys.get('in').spec;
	doors.setSpec('in', { ...spec, hold: 0.6 });
	const door = doors.keys.get('in').face.getWorldPosition(new THREE.Vector3());
	assert.equal(act(x, head, door.clone().sub(head)), null);
	assert.equal(ended(), 0);
	doors.setSpec('in', spec);
	// A room of the scale model.
	const room = x.modes.walk.spots().find((s) => s.kind === 'room');
	const at = x.centerer.localToWorld(new THREE.Vector3(room.x, room.y, room.z));
	assert.equal(act(x, head, at.clone().sub(head)), 'inside');
	settle();
	assert.equal(x.mode, 'walk');
	// Inside: the floor a little ahead.
	const h2 = x.headWorld();
	assert.equal(act(x, h2, new THREE.Vector3(0, -1, -0.25)), 'teleport', 'the floor just ahead');
	assert.equal(act(x, h2, new THREE.Vector3(0, 1, 0)), null, 'the ceiling: nothing');
});

test('20 measurements and 20 strokes cost a handful of draw calls', async () => {
	const { x, frame } = await setup();
	const meter = x.fan.meter, marker = x.fan.marker, c = x.input.hands.right;
	frame();
	const at = (mx, my) => x.centerer.localToWorld(new THREE.Vector3(mx, my, 0));
	for (let i = 0; i < 20; i++) { meter.hit = at(0, i * 0.1); meter.trigger(c, 'down'); meter.hit = at(1 + i * 0.05, i * 0.1 + 0.3); meter.trigger(c, 'down'); }
	x.tools.take(marker, c);
	for (let k = 0; k < 20; k++) {
		marker.trigger(c, 'down');
		for (let i = 0; i <= 8; i++) { marker.object.position.set(i * 0.01, k * 0.02, 0); marker.object.updateMatrixWorld(true); marker.update(1 / 72); }
		marker.trigger(c, 'up');
	}
	x.tools.putBack();
	frame();
	let meshes = 0;
	x.tools.annotations.traverse((o) => { if (o.isMesh && o.visible) meshes++; });
	assert.equal(meter.m.lines.length, 20);
	assert.equal(marker.strokes.length, 20);
	assert.ok(meshes <= 3, `all of it in ${meshes} meshes (the lines, the labels, the strokes)`);
});

test('round scales only, one per visit: the plate and the model rest on 1:5, 1:10, 1:15 ... never 1:23 or 1:8; the stick turns, never zooms', async () => {
	const { roundScale, roundScaleUp, ROUND_SCALES } = await import('../js/xr-dollhouse.js');
	assert.equal(roundScale(23), 25); assert.equal(roundScale(8), 10); assert.equal(roundScale(12), 10); assert.equal(roundScale(13), 15);
	assert.equal(roundScaleUp(23.4), 25, 'the fit scale rounds up, so the model still fits'); assert.equal(roundScaleUp(25), 25);
	const { x, frame } = await setup();
	frame();
	const d = x.modes.dollhouse, ratio = () => 1 / (x.baseScale * d.doll.zoom);
	assert.ok(ROUND_SCALES.includes(Math.round(ratio())) && Math.abs(ratio() - Math.round(ratio())) < 1e-6, `on entry: 1:${ratio()}`);
	assert.equal(x.plate.text, `1:${Math.round(ratio())}`);
	// The stick up and down does nothing (zoom went on 26 Nov 2026); left and right turn the model.
	const pad = x.input.controllers[1].source.gamepad, before = ratio(), plate = x.plate.text, yaw = d.doll.yaw;
	pad.axes[3] = -1;
	for (let i = 0; i < 40; i++) frame();
	pad.axes[3] = 0;
	assert.ok(Math.abs(ratio() - before) < 1e-9 && x.plate.text === plate && d.doll.yaw === yaw, 'stick up: nothing');
	pad.axes[2] = 1;
	for (let i = 0; i < 10; i++) frame();
	pad.axes[2] = 0;
	assert.ok(d.doll.yaw !== yaw && Math.abs(ratio() - before) < 1e-9, 'stick right: it turns, at the same scale');
});

test('bare hands teleport with either empty hand; while one aims, the other\'s pinch does nothing (the first one wins)', async () => {
	const { momentBefore } = await import('../js/gestures.js');
	assert.equal(momentBefore([{ age: 0.85 }, { age: 0.9 }, { age: 1 }], 1, 0.1).age, 0.9, 'the moment 0.1 s before');
	assert.equal(momentBefore([], 1, 0.1), null);
	const { x, go } = await setup();
	go('in');
	const L = x.input.hands.left, R = x.input.hands.right;
	for (const [c, xPos] of [[L, -0.25], [R, 0.25]]) {
		c.isHand = true; c.isController = false; c.touch.tracked = true;
		c.gesture = { shape: { pinchAt: new THREE.Vector3(xPos, 1.15, -0.35) } };
		c.gestures = [];
	}
	x.input._gh = [L, R];
	assert.ok(x.emptyHand(L) && x.emptyHand(R), 'both empty: both may teleport');
	x.tools.held = { c: R, tool: {} };
	assert.ok(x.emptyHand(L) && !x.emptyHand(R), 'a hand holding a tool does not');
	x.tools.held = null;
	// The left hand pinches first: it aims; the right's pinch then does nothing.
	L.gestures = [{ type: 'pinch' }];
	x.modes.walk.handMoves(1 / 72);
	assert.equal(x.modes.walk.tele?.c, L, 'the left (not the main) hand aims');
	L.gestures = []; R.gestures = [{ type: 'pinch' }];
	x.modes.walk.handMoves(1 / 72);
	assert.equal(x.modes.walk.tele?.c, L, 'the right\'s pinch while the left aims: nothing');
	x.input._gh = null;
});

test('the areas (presence.md §10): the tools home over the left hand held well out; the hand over the model: they wait at the left edge, their inner edge on it, 0.5-0.6 m away; within reach of the other hand, they never slide away', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan, deg = THREE.MathUtils.radToDeg;
	const { angleDiff, innerYaw } = await import('../js/zones.js');
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.right.grip.position.set(0.4, 0.8, 0.1); // (the right hand at your side)
	hands.left.grip.position.set(-0.55, 1.2, -0.05); // (well out to the left, 85°: the whole fan outside the centre)
	for (let i = 0; i < 30; i++) frame();
	const L = x.input.controllers.indexOf(hands.left);
	assert.equal(x.areas.hands[L], 'left', 'the left hand in the left area');
	assert.equal(fan.mode, 'home');
	const home = fan.group.position.clone(), wrist = x.input.wristOf(hands.left).getWorldPosition(new THREE.Vector3());
	assert.ok(home.y > wrist.y + 0.1, 'home: above the hand');
	// The left hand over the model: they glide to the left edge and wait there, outside the centre.
	hands.left.grip.position.set(0, 1.2, -0.6);
	for (let i = 0; i < 72; i++) frame();
	assert.equal(x.areas.hands[L], 'centre');
	assert.equal(fan.mode, 'edge');
	const head = x.headWorld(), c = x.areas.centre, at = deg(angleDiff(c.left, innerYaw(head, fan.group.position, fan.reachToCentre(1), 1)));
	assert.ok(Math.abs(at) < 0.5, `at the edge, the fan's inner edge on it (${at.toFixed(2)}°; the edge ${deg(c.left - c.ahead).toFixed(1)}°)`);
	const d = fan.group.position.distanceTo(head);
	assert.ok(d >= 0.5 - 1e-3 && d <= 0.6 + 1e-3, `0.50-0.60 m away (${d.toFixed(2)})`);
	// The right hand reaches for them: the left hand goes back home meanwhile, but they stay put.
	const waiting = fan.group.position.clone();
	hands.right.grip.position.copy(x.rig.worldToLocal(waiting.clone().add(new THREE.Vector3(0.05, 0, 0.12))));
	frame();
	hands.left.grip.position.set(-0.55, 1.2, -0.05);
	for (let i = 0; i < 30; i++) frame();
	assert.ok(fan.reach && fan.group.position.distanceTo(waiting) < 0.01, 'within reach: they stay where the hand reaches');
	// Within reach (0.25 m, let go at 0.35 m): the tools are live keys for the hand keys' line of sight, so those never hide the tool
	// you reach for (the orb's rule, kept by the keys: build 215's C8).
	assert.ok(fan.fanBusy, 'fanBusy is the reach');
	assert.ok(x.liveKeys().filter((k) => Math.abs(k.r - 0.06) < 1e-9).length === fan.slots.filter((s) => !s.held).length, 'the tools are live keys for the keys\' sight');
	hands.right.grip.position.set(0.4, 0.8, 0.1);
	for (let i = 0; i < 72; i++) frame();
	assert.ok(!fan.reach && fan.mode === 'home' && fan.group.position.distanceTo(fan._anchor) < 0.02, 'the hand gone: home again');
});

test('a tool touched and held still ticks once, not like an alarm; touched again after a second, once more (build 215, A7)', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan, ticks = [];
	const play = x.sound.play.bind(x.sound);
	x.sound.play = (name, ...a) => { if (name === 'tick') ticks.push(fan.t); return play(name, ...a); };
	if (x.soundLevel === 'off') x.menuAction({ id: 'sound', value: true });
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.right.grip.position.set(0.4, 0.8, 0.1);
	hands.left.grip.position.set(-0.55, 1.2, -0.05);
	for (let i = 0; i < 40; i++) frame();
	// The right tip held still 3 cm from where the meter (the middle) rests, under it (the lift goes up, away from the tip).
	const meter = fan.slots.findIndex((s) => s.name === 'meter');
	const at = fan.restWorld(meter).add(new THREE.Vector3(0, -0.03, 0));
	for (let i = 0; i < 3; i++) { hands.right.grip.position.add(x.rig.worldToLocal(at.clone()).sub(x.rig.worldToLocal(hands.right.touch.tip.clone()))); frame(); }
	for (let i = 0; i < 72 * 3; i++) frame(); // (3 s, the tools bobbing)
	assert.equal(ticks.length, 1, `one tick in 3 s (${ticks.length})`);
	assert.equal(fan.hot?.name, 'meter', 'the meter stays touched');
	// Away and back: one more tick; away and back again at once (within a second of it): none.
	const back = () => { for (let i = 0; i < 3; i++) { hands.right.grip.position.add(x.rig.worldToLocal(fan.restWorld(meter).add(new THREE.Vector3(0, -0.03, 0))).sub(x.rig.worldToLocal(hands.right.touch.tip.clone()))); frame(); } };
	hands.right.grip.position.set(0.4, 0.8, 0.1); for (let i = 0; i < 10; i++) frame();
	back();
	assert.equal(ticks.length, 2, 'a new approach: one more');
	hands.right.grip.position.set(0.4, 0.8, 0.1); for (let i = 0; i < 10; i++) frame();
	back();
	assert.equal(ticks.length, 2, 'back again within a second of it: none');
	x.sound.play = play;
});

test('the fan over the left hand: the camera straight over it, the marker outside, the meter inside (build 247\'s B4); no tool within 10 cm of the main hand\'s keys, which wait on their own side (presence.md §10)', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan;
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.right.grip.position.set(0.4, 0.8, 0.1);
	hands.left.grip.position.set(-0.55, 1.2, -0.05); // (well out to the left, 85°: the whole fan outside the centre, the tools home over it, presence.md §10)
	for (let i = 0; i < 60; i++) frame();
	const wrist = x.input.wristOf(hands.left).getWorldPosition(new THREE.Vector3()), right = wrist.clone().sub(x.headWorld()).cross(new THREE.Vector3(0, 1, 0)).normalize(); // (your right as you look at the hand)
	const at = (name) => fan.restWorld(fan.slots.findIndex((s) => s.name === name));
	const across = (p) => p.clone().sub(wrist).dot(right); // (+: towards the right hand, as you see it; the fan faces you from the left, so its 11.5 cm read shorter)
	assert.ok(Math.abs(across(at('camera'))) < 0.01, `the camera over the hand (${across(at('camera')).toFixed(3)} m across)`);
	assert.ok(across(at('marker')) < -0.05 && across(at('meter')) > 0.05, `the marker on the outer side, the meter on the inner side: marker, camera, meter as seen (${across(at('marker')).toFixed(3)}, ${across(at('meter')).toFixed(3)})`);
	// The right hand (its keys) brought across beside the left: its keys wait on their own side (presence.md §10), far from every tool.
	hands.right.grip.position.set(-0.32, 1.05, -0.3);
	for (let i = 0; i < 60; i++) frame();
	const mine = Object.values(x.ui.wrist.keys).map((k) => k.group.getWorldPosition(new THREE.Vector3()));
	const near = Math.min(...fan.slots.flatMap((s, i) => mine.map((o) => fan.restWorld(i).distanceTo(o))));
	assert.ok(x.ui.wrist.wearer === hands.right && near >= 0.1 - 1e-3, `no tool within 10 cm of the hand's keys (${near.toFixed(3)} m)`);
});

test('Main hand: Left, the fan over the right hand mirrors: the camera over it, the marker on its outer side (your right), the meter on its inner side (build 247\'s B4; the Tester\'s finding on build 215\'s B1)', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan;
	x.menuAction({ id: 'mainHand', value: 'left' });
	assert.equal(x.toolFan, 'right');
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.4, 0.8, 0.1);
	hands.right.grip.position.set(0.55, 1.2, -0.05); // (well out to the right: the tools home over it)
	for (let i = 0; i < 60; i++) frame();
	const wrist = x.input.wristOf(hands.right).getWorldPosition(new THREE.Vector3()), right = wrist.clone().sub(x.headWorld()).cross(new THREE.Vector3(0, 1, 0)).normalize();
	const at = (name) => fan.restWorld(fan.slots.findIndex((s) => s.name === name));
	const across = (p) => p.clone().sub(wrist).dot(right); // (+: your right, the outer side of the right hand)
	assert.ok(Math.abs(across(at('camera'))) < 0.01, `the camera over the hand (${across(at('camera')).toFixed(3)} m across)`);
	assert.ok(across(at('marker')) > 0.05 && across(at('meter')) < -0.05, `the marker on the outer side (your right), the meter on the inner side (${across(at('marker')).toFixed(3)}, ${across(at('meter')).toFixed(3)})`);
	const marker = fan.slots.find((s) => s.name === 'marker');
	assert.ok(marker.pose.rotation.y < 0, 'the marker\'s pose mirrored: its cap end still turned to you');
	x.menuAction({ id: 'mainHand', value: 'right' });
	for (let i = 0; i < 3; i++) frame();
	assert.ok(marker.pose.rotation.y > 0, 'back to the right main hand: as before');
});

test('the fan: over the left controller however it is turned', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan;
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.1, 1.3, -0.45);
	hands.right.grip.position.set(0.3, 0.8, 0);
	hands.left.grip.rotation.set(0, 0, Math.PI / 2);
	for (let i = 0; i < 20; i++) frame();
	assert.ok(fan.group.visible && fan.alpha === 1, 'turned any way: the tools float over it');
	// (Until build 215's C8 the orb shrank when its own hand reached into the fan; the keys that replaced it float 15 cm over that hand.)
});

test('the plinth: one height, 1.24 m, for controllers and bare hands, 30 cm of table each side; it never moves by itself', async () => {
	const { x, frame } = await setup();
	const { PLINTH_HEIGHT: H, PLINTH_MARGIN } = await import('../js/xr-scene.js');
	const d = x.modes.dollhouse;
	frame();
	assert.equal(H, 1.24);
	assert.equal(x.plinthH, H, 'controllers: 1.24 m');
	const slabTop = () => new THREE.Box3().setFromObject(x.pedestal.children[0]).max.y; // (the top slab)
	const box = new THREE.Box3().setFromObject(x.pedestal.children[0]);
	assert.ok(Math.abs(slabTop() - H) < 1e-6, 'its top at 1.24 m');
	assert.ok(Math.abs(box.max.x - box.min.x - x.plinthSize.W) < 1e-6 && PLINTH_MARGIN === 0.3, '30 cm of table each side');
	assert.ok(Math.abs(d.doll.pos.y - H - 0.004) < 1e-6, 'the model on it');
	// The controllers put down: only bare hands. Nothing moves.
	x.input.controllers.forEach((c) => { c.source = null; });
	const handEntry = x.input.controllers[0], realTouch = x.input.updateTouch;
	x.input.updateTouch = function (c) { realTouch.call(this, c); if (c === handEntry && !c.source) { c.isHand = true; c.touch.tracked = true; } };
	for (let i = 0; i < 200; i++) frame();
	assert.ok(x.plinthH === H && Math.abs(slabTop() - H) < 1e-6, 'bare hands: the same plinth');
	x.input.updateTouch = realTouch;
});

test('going home turns the model back to its heading on the plinth, the short way (build 215, A6)', async () => {
	const { homeYaw } = await import('../js/dollhouse-hold.js');
	const q = Math.PI / 2, near = (a, b) => Math.abs(a - b) < 1e-9;
	assert.ok(near(homeYaw(q, 0), 0) && near(Math.cos(homeYaw(Math.PI, 0)), 1), 'a quarter or half turn in the air: undone');
	assert.ok(near(homeYaw(0.3, 0), 0) && near(homeYaw(-0.3, 0), 0), 'a small turn: undone too');
	assert.ok(near(homeYaw(2 * Math.PI + 0.2, 0), 2 * Math.PI), 'never the long way round: a whole turn more is the same heading');
	assert.ok(near(homeYaw(1.0, 0.4), 0.4), 'turned on the plinth first (the stick): back to that heading');
	// In a session: taken from the plinth turned 0.4, turned a quarter in the air, let go: it glides home at 0.4.
	const { x, frame } = await setup();
	frame();
	const d = x.modes.dollhouse;
	d.doll.yaw = 0.4;
	const c = x.input.hands.right;
	d.startGrab(c);
	d.doll.yaw = 0.4 + q; d.grab = null; d.floating = { wait: 0, going: null };
	d.goHome();
	for (let i = 0; i < 200; i++) frame();
	assert.ok(near(((d.doll.yaw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), 0.4), `home at its plinth heading (${d.doll.yaw.toFixed(3)})`);
});

test('a laser on a wing hovers its cell', async () => {
	const { x, frame, hands } = await setup();
	hands.right.grip.visible = true;
	frame();
	x.ui.openMenu(undefined, 'view');
	frame();
	const p = x.menu, r = p.rects().find((t) => t.id === 'seethrough');
	const g = p.mesh.geometry.parameters;
	p.mesh.updateMatrixWorld(true);
	const at = p.mesh.localToWorld(new THREE.Vector3((((r.x + r.w / 2) / p.size.w) - 0.5) * g.width, (0.5 - (r.y + r.h / 2) / p.size.h) * g.height, 0));
	// The right controller 0.4 m in front of the cell, pointing at it.
	const from = at.clone().add(new THREE.Vector3(0.1, 0.1, 0.4));
	hands.right.grip.position.copy(x.rig.worldToLocal(from));
	const dir = at.clone().sub(from).normalize(), orig = x.input.setRaycaster.bind(x.input);
	x.input.setRaycaster = (c, rc) => { if (c === x.input.controllers[1]) rc.set(from, dir); else orig(c, rc); };
	for (let i = 0; i < 5; i++) frame();
	const c = x.input.controllers[1]; x.input.setRaycaster(c, x.raycaster); const hit = x.raycaster.intersectObject(p.mesh, false)[0];
	assert.ok(x.menu.hover?.startsWith('seethrough|'), `hover=${x.menu.hover} hit=${hit?.distance} claim=${c.claim.trigger} active=${x.input.active().length} panels=${x.ui.openPanels().length} vis=${p.mesh.visible}`);
});

test('a press at empty space closes the wing (build 120, M1): a pull at the sky closes it and stays used up until let go; at the model, or with a tool in hand, nothing closes; a quick pinch the same', async () => {
	const { x, frame, press } = await setup();
	frame();
	const c = x.input.controllers[1], orig = x.input.setRaycaster.bind(x.input);
	let aim = null;
	x.input.setRaycaster = (cc, rc) => { if (cc === c && aim) { rc.set(aim.from, aim.dir); rc.far = 5; } else orig(cc, rc); };
	const head = x.headWorld().clone();
	const pull = () => { press('right', 'trigger'); frame(); };
	const letGo = () => { press('right', 'trigger', false); frame(); };
	x.menuAction('settings'); x.stepPresence(0); // (the card live: presence, as the next frame steps it)
	aim = { from: head.clone(), dir: x.modes.dollhouse.modelBox().getCenter(new THREE.Vector3()).sub(head).normalize() };
	pull();
	assert.ok(x.menu, 'at the model: nothing closes');
	letGo();
	aim = { from: head.clone(), dir: new THREE.Vector3(0, 1, 0) };
	pull();
	assert.ok(!x.menu, 'at the sky: the wing closes');
	frame();
	assert.equal(c.claim.trigger, 'card', 'the pull is used up while held (never also an aim): the card\'s, at the gate (7(d))');
	letGo(); frame();
	assert.notEqual(c.claim.trigger, 'card', 'let go: free again');
	// Bare hands: a quick pinch (gestures' tap) along the hand's aim ray.
	x.menuAction('settings'); x.stepPresence(0); // (the card live: presence, as the next frame steps it)
	const h = x.input.controllers[0], saved = { isHand: h.isHand, gesture: h.gesture, gestures: h.gestures };
	const tap = (at) => { Object.assign(h, { isHand: true, gesture: { fist: false, shape: { pinchAt: at } }, gestures: [{ type: 'tap' }] }); return x.ui.handTaps(); };
	assert.equal(tap(head.clone().add(new THREE.Vector3(0.1, -0.9, -0.3))), false, 'below the waist: nothing');
	assert.ok(x.menu, '(still open)');
	assert.equal(tap(head.clone().add(new THREE.Vector3(0, -0.05, -0.3))), true, 'in front, aimed over the model at nothing: closes');
	assert.ok(!x.menu);
	// Aimed at the card's Close key (build 326's D4: the one key a pinch at a distance presses): it closes, the hand near the card or not.
	x.menuAction('settings'); x.scene.updateMatrixWorld(true); x.stepPresence(0); // (the card live: presence, as the next frame steps it)
	const { handAimRay } = await import('../js/gestures.js');
	const axes = x.viewAxes(), key = x.ui.closeKey.face.getWorldPosition(new THREE.Vector3());
	const { origin } = handAimRay(head, axes.right, head.clone().add(new THREE.Vector3(0.1, -0.3, -0.3)), h.handedness);
	const pinchAt = origin.clone().addScaledVector(key.clone().sub(origin).normalize(), 0.3);
	assert.equal(tap(pinchAt), true, 'a quick pinch aimed at the Close key: closes');
	assert.ok(!x.menu, 'the card closed');
	x.menuAction('settings'); x.scene.updateMatrixWorld(true); x.stepPresence(0); // (the card live: presence, as the next frame steps it)
	const onKey = origin.clone().addScaledVector(key.clone().sub(origin).normalize(), key.distanceTo(origin) + 0.01); // (the pinch 1 cm past the key: within arm's reach, as in the emulator)
	assert.equal(tap(onKey), true, 'a quick pinch right at the Close key (its ray from the pinch alone would pass behind): closes');
	assert.ok(!x.menu, 'the card closed');
	Object.assign(h, saved);
});

test('harmony, live keys only (rule 4; conflict 2): an open wing fades the doors out and they guard nothing; closed, they are keys again (the arc that faded them to 30% went with the orb: build 215, C8)', async () => {
	const { CLAIM } = await import('../js/xr-targets.js');
	assert.deepEqual(CLAIM, { near: 0.15, clear: 0.25 }, 'one place for every claim');
	const { x, frame, hands } = await setup();
	hands.left.grip.visible = hands.right.grip.visible = true; // (tracked)
	frame();
	const d = x.modes.dollhouse;
	const walkIn = d.doors.keys.get('in') ?? [...d.doors.keys.values()][0];
	const doorAt = walkIn.group.getWorldPosition(new THREE.Vector3());
	assert.ok(d.doorsLive && x.nearKey(doorAt, CLAIM.near), 'live: a key');
	x.ui.openMenu();
	for (let i = 0; i < 30; i++) frame();
	assert.ok(!d.doorsLive && d.doorAlpha === 0, `the wing open: the doors out, taking no presses (${d.doorAlpha})`);
	x.ui.closeMenu();
	for (let i = 0; i < 30; i++) frame();
	assert.ok(d.doorsLive && d.doorAlpha === 1 && x.nearKey(doorAt, CLAIM.near), 'back once it closes');
});


test('harmony, conflict 5: at the scale model a bare hand steps inside on letting go once the ray has shown 0.3 s, at the landing from 0.1 s before; a quicker pinch-and-open moves nothing', async () => {
	const { x } = await setup();
	const d = x.modes.dollhouse, spot = { model: new THREE.Vector3(1, 0, 1) }, other = { model: new THREE.Vector3(5, 0, 5) };
	const a = { age: 0, past: [], spot: null };
	for (let t = 0; t < 0.4; t += 1 / 72) { a.age += 1 / 72; a.spot = a.age > 0.38 ? other : spot; a.past.push({ age: a.age, spot: a.spot }); while (a.past.length > 2 && a.age - a.past[1].age > 0.1) a.past.shift(); }
	assert.equal(d.spotBefore(a, 0.1), spot, 'the landing from 0.1 s before the release (not the flick at the end)');
});

test('the Settings card at the scale model is fixed beside the plinth (build 247\'s B9; it followed the head, A5): 60° from the standing spot towards the main hand, 0.55 m out (0.65 m with controllers), 15° below the eyes, facing the standing spot; never over the plinth lower than its top + 5 cm, the house kept 2° clear (the bearing grows to 70°, then it rises); the same wherever you look; mirrored for a left main hand; for the three homes', async () => {
	const W = await import('../js/wings.js'), { CLOSE_LIFT, CLOSE_EXT } = await import('../js/xr-ui.js');
	const caps = [];
	for (const name of ['example-home', 'pond-house', 'apartment']) for (const input of ['controllers', 'hands']) {
		const { x, frame } = await setup({ file: path.resolve(import.meta.dirname, `../examples/${name}.sh3d`) });
		if (input === 'hands') x.input.controllers.forEach((c) => { c.source = null; }); // (no controller in use: touch reach)
		frame();
		const stage = x.stage, { W: PW, D: PD } = x.plinthSize, front = -(x.plinthDistance - PD / 2), back = -(x.plinthDistance + PD / 2);
		for (const main of ['right', 'left']) {
			x.menuAction({ id: 'mainHand', value: main });
			const where = [];
			for (const look of [0, 0.7]) { // (straight ahead, then the head turned 40° to the left: the card never follows it)
				x.camera.rotation.set(0, look, 0); x.camera.updateMatrix(); x.camera.updateMatrixWorld(true);
				x.ui.closeAll();
				x.menuAction('settings');
				x.scene.updateMatrixWorld(true);
				const panel = x.menus.dollhouse, g = panel.mesh.geometry.parameters, placed = panel.placed;
				const eye = stage.worldToLocal(x.headWorld()), c = stage.worldToLocal(panel.mesh.getWorldPosition(new THREE.Vector3()));
				where.push(c.clone());
				// (Build 326's D4: the card and its Close key are placed as one rectangle; the card hangs CLOSE_LIFT over that rectangle's middle, in its own tilted plane.)
				const mid = stage.worldToLocal(panel.mesh.localToWorld(new THREE.Vector3(0, -CLOSE_LIFT, 0)));
				const reach = input === 'hands' ? 0.55 : 0.65, bearing = Math.atan2(mid.x * (main === 'right' ? 1 : -1), -mid.z);
				assert.ok(placed.plinth && Math.abs(Math.hypot(mid.x, mid.z) - reach) < 1e-6, `${name}, ${input}: ${reach} m out from the standing spot (the card and its Close key as one, D4: ${Math.hypot(mid.x, mid.z).toFixed(3)})`);
				assert.ok(bearing >= W.WING.plinth.bearing - 1e-6 && bearing <= W.WING.plinth.maxBearing + 1e-6, `${name}, ${input}, ${main} hand: at ${(bearing * 180 / Math.PI).toFixed(1)}° towards the main hand (60-70°)`);
				const rose = placed.drop < W.WING.drop - 1e-9;
				assert.ok(rose ? placed.bearing >= W.WING.plinth.maxBearing - 1e-6 : Math.abs(eye.y - mid.y - reach * Math.sin(W.WING.drop)) < 1e-6, `${name}, ${input}: 15° below the eyes (the card and its Close key's middle), rising only past 70°`);
				const n = new THREE.Vector3(0, 0, 1).transformDirection(panel.mesh.matrixWorld), to = stage.localToWorld(new THREE.Vector3(0, eye.y, 0)).sub(stage.localToWorld(mid.clone())).normalize(); // (from the rectangle's middle, D4)
				assert.ok(Math.abs(n.angleTo(to) - W.WING.tilt) < 0.02, `${name}: facing the standing spot's eye point, leaned back 20°`);
				// No part over the plinth lower than its top + 5 cm; the house 2° clear as seen from the standing spot.
				const box = x.modes.dollhouse.houseBox(), pts = [];
				for (const bx of [box.min.x, box.max.x]) for (const by of [box.min.y, box.max.y]) for (const bz of [box.min.z, box.max.z]) pts.push(stage.worldToLocal(new THREE.Vector3(bx, by, bz)));
				const hull = W.zoneHull(W.zoneOf(new THREE.Box3().setFromPoints(pts), { x: 0, y: eye.y, z: 0 }, 0));
				for (let u = -1; u <= 1; u += 0.5) for (let v = -1; v <= 1; v += 0.5) {
					const q = stage.worldToLocal(panel.mesh.localToWorld(new THREE.Vector3(u * g.width / 2, v * g.height / 2, 0)));
					assert.ok(!(Math.abs(q.x) < PW / 2 && q.z < front && q.z > back) || q.y >= x.plinthH + 0.05 - 1e-6, `${name}, ${input}, ${main} hand: a point of the card over the plinth ${((q.y - x.plinthH) * 100).toFixed(1)} cm above its top`);
					if (Math.abs(u) === 1 && Math.abs(v) === 1) assert.ok(!W.inZone(W.angleOf({ x: q.x, y: q.y, z: q.z }, { x: 0, y: eye.y, z: 0 }, 0), hull, W.WING.minMargin - 1e-6), `${name}, ${input}, ${main} hand: a corner within 2° of the house`);
				}
				if (input === 'controllers') {
					const far = c.distanceTo(new THREE.Vector3(0, eye.y, 0)), deg = 0.88 * (panel.labelPx / 32) * (0.55 / far);
					assert.ok(panel.labelPx === Math.round(32 * 1.15) && deg >= 0.7, `${name}, controllers: row text ${deg.toFixed(2)}° at ${far.toFixed(2)} m`);
				}
				if (look === 0) caps.push(`${name}, ${input}${main === 'left' ? ', left main hand' : ''}: ${(bearing * 180 / Math.PI).toFixed(0)}°${rose ? ', rose' : ''}`);
			}
			assert.ok(where[0].distanceTo(where[1]) < 1e-6, `${name}, ${input}, ${main} hand: the same place wherever the head looks`);
			assert.ok(main === 'right' ? where[0].x > 0 : where[0].x < 0, 'on the main hand\'s side');
			x.camera.rotation.set(0, 0, 0); x.camera.updateMatrix(); x.camera.updateMatrixWorld(true);
		}
		x.menuAction({ id: 'mainHand', value: 'right' });
	}
	console.log(`The Settings card at the scale model (bearing from the standing spot): ${caps.join('; ')}`);
});
test('the plinth keys (step 1.2; the Designer\'s fix, 26 Nov): within laser reach, at most 60° below the eye line and 45° of neck turn, and every key\'s top edge at least 2° under the line to the model\'s near edge, in all three homes', async () => {
	for (const name of ['example-home', 'pond-house', 'apartment']) {
		const { x, frame } = await setup({ file: path.resolve(import.meta.dirname, `../examples/${name}.sh3d`) });
		for (let i = 0; i < 4; i++) frame();
		const d = x.modes.dollhouse, eye = x.headWorld().clone();
		x.scene.updateMatrixWorld(true);
		const keys = [...d.doors.keys].filter(([, k]) => k.group.visible);
		assert.ok(keys.some(([s]) => s === 'in') && (name !== 'pond-house' || keys.some(([s]) => s.startsWith('level'))), `${name}: the doors and the level keys (${keys.map(([s]) => s)})`);
		const rows = [];
		for (const [slot, k] of keys) {
			const p = k.group.getWorldPosition(new THREE.Vector3()), to = p.clone().sub(eye);
			const top = k.group.localToWorld(new THREE.Vector3(0, k.h / 2, 0)).sub(eye); // (its top edge: the whole key stays under the line, build 215's C5 with its 11 x 5 cm level keys)
			const below = THREE.MathUtils.radToDeg(Math.atan2(-to.y, Math.hypot(to.x, to.z))), topBelow = THREE.MathUtils.radToDeg(Math.atan2(-top.y, Math.hypot(top.x, top.z))), side = THREE.MathUtils.radToDeg(Math.atan2(to.x, -to.z));
			rows.push(`${slot} ${to.length().toFixed(2)} m, ${below.toFixed(0)}° down, ${side.toFixed(0)}° across`);
			assert.ok(to.length() < 1.5, `${name} ${slot}: ${to.length().toFixed(2)} m from the eyes, well inside the 5 m laser`);
			assert.ok(below <= 60.5 && Math.abs(side) <= 45, `${name} ${slot}: within the handbook's limits (${rows.at(-1)})`);
			// The model's near edge, seen from the eyes straight towards the key: the key stays at least 2° below it.
			const box = d.houseBox(), dir = new THREE.Vector3(to.x, 0, to.z).normalize();
			const ray = new THREE.Ray(new THREE.Vector3(eye.x, box.min.y + 1e-4, eye.z), dir), hit = ray.intersectBox(box, new THREE.Vector3());
			if (hit) {
				const edge = THREE.MathUtils.radToDeg(Math.atan2(eye.y - box.min.y, Math.hypot(hit.x - eye.x, hit.z - eye.z)));
				rows[rows.length - 1] += ` (its top ${topBelow.toFixed(1)}° down, the model's near edge ${edge.toFixed(1)}° down)`;
				assert.ok(topBelow >= edge + 2, `${name} ${slot}: under the line to the model's near edge (${rows.at(-1)})`);
			}
		}
		console.log(`# ${name}: ${rows.join('; ')}`);
	}
});

test('the waiting tools never park on the levels stack (the UX review\'s S1): Pond House, the left hand over the model', async () => {
	const { x, frame, hands } = await setup({ file: path.resolve(import.meta.dirname, '../examples/pond-house.sh3d') });
	const { yawTo, angleDiff } = await import('../js/zones.js');
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.right.grip.position.set(0.4, 0.8, 0.1);
	hands.left.grip.position.set(0, 1.25, -0.6); // (over the model: the tools go and wait at the edge)
	for (let i = 0; i < 90; i++) frame();
	const fan = x.fan, head = x.headWorld(), c = x.areas.centre;
	assert.equal(fan.mode, 'edge');
	const keys = x.modes.dollhouse.doors.list.filter((k) => k.group.visible).flatMap((k) => [-1, 1].map((sx) => k.group.localToWorld(new THREE.Vector3(sx * k.w / 2, 0, 0)))), keysLeft = Math.max(...keys.map((p) => angleDiff(c.ahead, yawTo(head, p))));
	const toolsAt = angleDiff(c.ahead, yawTo(head, fan.group.position));
	assert.ok(toolsAt > keysLeft + THREE.MathUtils.degToRad(1), `the tools ${THREE.MathUtils.radToDeg(toolsAt).toFixed(1)}° left, the levels' edge ${THREE.MathUtils.radToDeg(keysLeft).toFixed(1)}°`);
});

test('a wall the arc meets under 0.6 m from you: red, nothing happens; further, the floor at its foot (the UX review\'s S3)', async () => {
	const { x, go } = await setup();
	go('in');
	const w = x.modes.walk, t = x.targets(), head = x.headWorld().clone();
	// The nearest wall round you, at chest height.
	let best = null;
	for (let k = 0; k < 16; k++) {
		const a = (k / 16) * Math.PI * 2, dir = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
		x.raycaster.set(head.clone().setY(head.y - 0.4), dir); x.raycaster.far = 6;
		const h = x.raycaster.intersectObjects(x.model.layers.walls.children, false)[0];
		if (h && (!best || h.distance < best.d)) best = { d: h.distance, dir };
	}
	assert.ok(best, 'a wall near you');
	const at = (gap) => { // (stand `gap` from that wall, and throw a short arc segment into it from the hand)
		x.rig.position.addScaledVector(best.dir, (best.d - gap)); x.rig.updateMatrixWorld(true);
		const h0 = x.headWorld(), from = h0.clone().setY(h0.y - 0.4).addScaledVector(best.dir, 0.1);
		const r = w.hitSegment(from, from.clone().addScaledVector(best.dir, gap + 0.2), t);
		x.rig.position.addScaledVector(best.dir, -(best.d - gap)); x.rig.updateMatrixWorld(true);
		return r;
	};
	const near = at(0.4), far = at(1.0);
	assert.ok(near?.wall && !near.valid && !near.land, `0.4 m from the wall: red (${JSON.stringify({ wall: near?.wall, valid: near?.valid })})`);
	assert.ok(far?.wall && far.valid && far.land, '1.0 m from it: the floor at its foot');
});

test('ladder rule 5: the tools guard the empty-space close only within 15 cm of a tool (they always show); the house box leaves the lawn out', async () => {
	const { x, frame } = await setup();
	frame();
	x.menuAction('settings');
	const c = x.input.controllers[1], head = x.headWorld().clone();
	x.raycaster.set(head, new THREE.Vector3(0, 1, 0)); x.raycaster.far = 5;
	x.fan.group.visible = true; x.fan.alpha = 1;
	x.claims = x.claimSnapshot();
	const tool = x.claims.tools[0];
	assert.ok(tool, 'the tools are in the snapshot');
	assert.equal(x.ui.notEmpty(c, [tool.clone().add(new THREE.Vector3(0, 0.1, 0))]), 'fan', 'a press 10 cm from a tool: the tools\' (never closes the wing)');
	assert.equal(x.ui.notEmpty(c, [tool.clone().add(new THREE.Vector3(0, 0.6, 0))]), null, '60 cm away: empty space, it closes');
	x.fan.alpha = 0; x.fan.group.visible = false; x.claims = null;
	// The house box (example home: no lawn) is within the whole box.
	const d = x.modes.dollhouse, house = d.houseBox(), all = d.modelBox();
	assert.ok(all.containsBox(house.expandByScalar(-1e-6)), 'the house is inside the model');
});

test('a home without a Sweet Home 3D visitor walks in at the clear middle of the room nearest its middle (build 215, D)', async () => {
	const { roomAt, edgeDistance } = await import('../js/rooms.js');
	const { x, frame } = await setup();
	frame();
	const plan = x.model.plan;
	assert.ok(plan?.rooms?.length, 'the example home has rooms');
	x.model.observer = null;
	const { modelPt, yaw } = x.modes.walk.walkInPoint();
	const room = roomAt(plan, modelPt.x, modelPt.y, modelPt.z);
	assert.ok(room?.name, `in a named room (${room?.name ?? 'none'})`);
	assert.ok(edgeDistance(modelPt.x, modelPt.z, room.points) >= 0.35, 'clear of its walls');
	assert.ok(Number.isFinite(yaw), 'facing along it');
});

test('sticky tools (build 215, C1 and C2), controllers: a take starts in dock mode, where the trigger does nothing; away, in use mode, it fires and the ring lights; the magnet takes it home to its own place only', async () => {
	const { x, press, frame, hands } = await setup();
	const fan = x.fan, meter = fan.meter, c = hands.right;
	hands.left.grip.visible = c.grip.visible = true;
	hands.left.grip.position.set(-0.55, 1.2, -0.05);
	c.grip.position.set(0.4, 0.8, 0.1); c.ray.position.copy(c.grip.position);
	for (let i = 0; i < 40; i++) frame();
	const place = (name) => fan.restWorld(fan.slots.findIndex((s) => s.name === name));
	const moveTo = (p) => { c.ray.position.copy(x.rig.worldToLocal(p.clone())); c.grip.position.copy(c.ray.position); frame(); frame(); };
	moveTo(place('meter').add(new THREE.Vector3(0, 0, 0.05)));
	x.tools.take(meter, c); frame();
	assert.equal(x.tools.held.mode, 'dock', 'taken: dock mode');
	press('right', 'trigger'); frame(); press('right', 'trigger', false); frame();
	assert.ok(!meter.m.pending, 'in dock mode the trigger does nothing (taking never fires it)');
	// Away from the fan: use mode; the trigger measures; it switches on.
	moveTo(fan.dockAt().add(new THREE.Vector3(0.45, 0, 0)));
	assert.equal(x.tools.held.mode, 'use', 'more than 25 cm away: use mode');
	assert.ok(meter.beam.visible, 'on: its beam (no glow since build 326\'s B6)');
	meter.hit = new THREE.Vector3(0, 1, -1); meter.trigger(c, 'down'); // (a point, as the trigger gives it where the dot is)
	assert.ok(meter.m.pending, 'in use mode the trigger measures');
	// The held tool 15 cm from its own place: nothing; within 12.5 cm of it: it glides home, never into another tool's place.
	// (A tool held at its neighbour's place, 11.5 cm away, is within 12.5 cm of its own since build 247's B3: it goes to its own.)
	const toolTo = (p) => { for (let i = 0; i < 3; i++) moveTo(c.ray.getWorldPosition(new THREE.Vector3()).add(p.clone().sub(meter.object.getWorldPosition(new THREE.Vector3())))); };
	toolTo(place('meter').add(new THREE.Vector3(0, 0.15, 0)));
	assert.equal(x.tools.held?.tool.name, 'meter', '15 cm from its own place: still held');
	toolTo(place('meter').add(new THREE.Vector3(0, 0, 0.06)));
	assert.ok(!x.tools.held, 'within 12.5 cm of its own place: back');
	for (let i = 0; i < 30; i++) frame();
	const slot = fan.slots.find((s) => s.name === 'meter');
	assert.ok(meter.object.parent === slot.rest && meter.object.position.length() < 1e-6 && Math.abs(meter.object.scale.x - meter.object.userData.fanScale) < 1e-6, 'glided into its place');
	// A tool just taken never snaps back (not armed until used).
	moveTo(place('marker').add(new THREE.Vector3(0, 0, 0.04)));
	x.tools.take(fan.marker, c); frame(); frame();
	assert.equal(x.tools.held?.tool.name, 'marker', 'just taken, at its own place: stays in the hand');
	x.tools.putBack();
});

test('sticky tools, bare hands (build 215, C1 and C2): the pinch is the trigger in use mode only; tracking lost, the tool never drops (it fades after 1 s and comes back)', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan, cam = fan.camera, c = hands.right;
	hands.left.grip.visible = true; hands.left.grip.position.set(-0.55, 1.2, -0.05);
	for (let i = 0; i < 40; i++) frame();
	Object.assign(c, { isHand: true, isController: false });
	c.touch.tracked = true;
	let shots = 0;
	x.capturePhoto = () => { shots++; };
	x.tools.take(cam, c);
	const own = x.tools.placeHold.bind(x.tools);
	x.tools.placeHold = (h, dt) => c.touch.tracked ? true : own(h, dt); // (no joints here: the test moves the hold group itself, standing in for the hold frame; lost, the real path)
	const sel = c.touch.select, pinch = () => { sel.down = true; x.tools.update(1 / 72); sel.down = false; sel.up = true; x.tools.update(1 / 72); sel.up = false; };
	// (The hold group, where the fan puts it: by the dock first, then far from it.)
	c.hold.position.copy(x.rig.worldToLocal(fan.dockAt().add(new THREE.Vector3(0.05, 0, 0))));
	x.tools.update(1 / 72);
	assert.equal(x.tools.held.mode, 'dock');
	pinch();
	assert.equal(shots, 0, 'a pinch in dock mode fires nothing');
	c.hold.position.copy(x.rig.worldToLocal(fan.dockAt().add(new THREE.Vector3(0.5, 0, 0))));
	x.tools.update(1 / 72);
	assert.equal(x.tools.held.mode, 'use');
	pinch();
	assert.equal(shots, 1, 'in use mode the pinch takes the photo');
	assert.ok(!cam.hint && !cam.lensLabel && !cam.object.getObjectByName('camera-hint') && !cam.object.getObjectByName('lens-label'), 'nothing written on the camera\'s back (build 215, C5: How to move and the use-mode ring say how)');
	// Tracking lost for 3 s: still in the hand; faded after 1 s; back with the hand.
	c.touch.tracked = false;
	for (let t = 0; t < 3; t += 1 / 72) x.tools.update(1 / 72);
	assert.equal(x.tools.held?.tool.name, 'camera', 'still in the hand after 3 s');
	assert.equal(cam.object.visible, false, 'faded');
	x.tools.putBack();
	Object.assign(c, { isHand: false, isController: true });
});

test('the meter (build 247, C1): a lit 3.1 x 1.9 cm screen in a 3.4 x 2.2 cm bezel, within the flat of its top (C4\'s 6 cm overhung the back); after the first point a dashed line runs to the dot, gone with the second; labels 20 cm, 10 cm over their line', async () => {
	const { x, frame, hands, go } = await setup();
	go('in'); // (labels are inside's only: build 345's D2)
	const meter = x.fan.meter, c = hands.right;
	c.ray.position.set(0.2, 1.3, -0.35); c.grip.position.copy(c.ray.position);
	frame();
	x.tools.take(meter, c); frame(); frame();
	const g = meter.screen.mesh.geometry.parameters;
	assert.ok(Math.abs(g.width - 0.031) < 1e-9 && Math.abs(g.height - 0.019) < 1e-9, 'the lit screen: 3.1 x 1.9 cm');
	const { buildMeter, METER_FLAT_TOP, METER_BEZEL, METER_SIZE } = await import('../js/tool-models.js');
	const model = buildMeter(), bb = new THREE.Box3(), v = new THREE.Vector3(); // (the bezel: all that stands above the case's top; the parts are merged)
	model.updateMatrixWorld(true);
	model.traverse((m) => { if (!m.isMesh) return; const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (v.y > METER_SIZE.h / 2 + 3e-4) bb.expandByPoint(v); } });
	assert.ok(Math.abs(bb.max.x - bb.min.x - METER_BEZEL[0]) < 1e-4 && Math.abs(bb.max.z - bb.min.z - METER_BEZEL[1]) < 1e-4 && METER_BEZEL[0] === 0.034 && METER_BEZEL[1] === 0.022, 'the bezel: 3.4 x 2.2 cm');
	meter.screen.mesh.updateMatrix();
	const sb = new THREE.Box3().setFromBufferAttribute(meter.screen.mesh.geometry.attributes.position).applyMatrix4(meter.screen.mesh.matrix); // (in the meter's own frame)
	assert.ok(sb.min.z >= METER_FLAT_TOP[0] - 1e-6 && sb.max.z <= METER_FLAT_TOP[1] + 1e-6 && sb.min.z >= bb.min.z && sb.max.z <= bb.max.z && Math.abs(sb.max.x) <= METER_BEZEL[0] / 2, 'the screen within the bezel, within the flat of the top: no overhang');
	assert.ok(sb.min.y > bb.max.y && sb.min.y - bb.max.y < 0.001, 'just proud of the bezel');
	assert.equal(meter.screen.lit, true, 'in use: lit');
	// A first point, then the dot elsewhere: the dashed line between them; the second point: gone, a line with its label.
	meter.hit = x.centerer.localToWorld(new THREE.Vector3(0.5, 1, 0.5)); meter.trigger(c, 'down');
	assert.ok(meter.m.pending, 'the first point waits');
	meter.drawDashes(x.centerer.localToWorld(new THREE.Vector3(1.5, 1, 0.5)));
	const first = x.centerer.localToWorld(new THREE.Vector3(0.5, 1, 0.5)), dot = x.centerer.localToWorld(new THREE.Vector3(1.5, 1, 0.5));
	const n = Math.ceil(first.distanceTo(dot) / 0.04);
	assert.ok(meter.dashes.visible && meter.dashes.count === Math.min(400, n), `dashed: ${meter.dashes.count} dashes of 2 cm every 4 cm (build 247\'s B5: 2 cm gaps)`);
	assert.ok(meter.dashes.material.opacity === 0.5, 'at half strength');
	meter.hit = dot.clone(); meter.trigger(c, 'down');
	meter.drawDashes(dot);
	assert.ok(!meter.dashes.visible && meter.m.lines.length === 1 && meter.labels.items.length === 1, 'the second point: solid, labelled; no dashes');
	// The label: 20 cm tall to the eye at 1:1, its lower edge 10 cm over the line's middle.
	x.anchor.scale.setScalar(1); x.anchor.updateMatrixWorld(true);
	meter.labels.face(x, 1);
	const pos = meter.labels.mesh.geometry.attributes.position.array, mid = meter.labels.items[0].at;
	const ys = [1, 4, 7, 10].map((k) => pos[k]), bottom = Math.min(...ys), height = Math.max(...ys) - bottom;
	// (Its size as labelScale gives it where it stands: 20 cm at 1:1, times any lift its angular floor asks.)
	const { labelScale } = await import('../js/laser-meter.js'), lift = labelScale(mid.clone().applyMatrix4(meter.labels.mesh.parent.matrixWorld).distanceTo(x.headWorld()), x.mode, 1);
	assert.ok(Math.abs(height - 0.2 * lift) < 0.02 && bottom - mid.y > 0.08 * lift && bottom - mid.y < 0.12 * lift, `20 cm tall at 1:1, times the floor's lift ${lift.toFixed(2)} (${height.toFixed(3)}), 10 cm over the middle, likewise (${(bottom - mid.y).toFixed(3)})`);
	x.tools.putBack();
	assert.ok(!meter.dashes.visible, 'put back: no dashes');
	meter.clear();
});

test('bringing a tool home with the fan hand\'s tip close by: the magnet takes it (the Tester\'s finding on C3)', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan, meter = fan.meter, c = hands.right;
	hands.left.grip.visible = c.grip.visible = true;
	hands.left.grip.position.set(-0.55, 1.2, -0.05);
	c.ray.position.set(0.3, 1.2, -0.35); c.grip.position.copy(c.ray.position);
	for (let i = 0; i < 30; i++) frame();
	x.tools.take(meter, c); frame(); frame();
	assert.equal(x.tools.held.mode, 'use', 'away from the fan: in use');
	// Home: the meter brought to 6 cm from its own place, the left controller's tip raised beside it (within 12 cm of the meter).
	const place = () => fan.restWorld(fan.slots.findIndex((s) => s.name === 'meter'));
	const toolTo = (p) => { for (let i = 0; i < 3; i++) { c.ray.position.add(x.rig.worldToLocal(p.clone()).sub(x.rig.worldToLocal(meter.object.getWorldPosition(new THREE.Vector3())))); c.grip.position.copy(c.ray.position); frame(); } };
	toolTo(place().add(new THREE.Vector3(0.18, 0, 0.05))); // (on its way: 19 cm from its place)
	hands.left.grip.position.copy(x.rig.worldToLocal(meter.object.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(-0.06, -0.02, 0.06))));
	frame();
	toolTo(place().add(new THREE.Vector3(0, 0, 0.06)));
	assert.ok(!x.tools.held, 'it goes home, the other tip close by');
});

// Stale input, S4 (the emulator's late run): at an input switch the new bare hand's hold frame was still where an earlier hold
// left it, near the tool's own place, and the armed magnet sent the tool home. Only a tool a fresh source placed this frame
// counts: a controller out of sight, or a hand not yet placing it, never fires the magnet.
test('the magnet acts only on a tool a fresh hand placed: a lost controller at its place keeps it; seen again, it goes home', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan, meter = fan.meter, c = hands.right;
	hands.left.grip.visible = c.grip.visible = true;
	hands.left.grip.position.set(-0.55, 1.2, -0.05);
	c.ray.position.set(0.3, 1.2, -0.35); c.grip.position.copy(c.ray.position);
	for (let i = 0; i < 30; i++) frame();
	x.tools.take(meter, c); frame(); frame();
	assert.equal(x.tools.held.mode, 'use', 'away from the fan: in use (the magnet armed)');
	const place = () => fan.restWorld(fan.slots.findIndex((s) => s.name === 'meter'));
	const lose = (on) => { const own = x.input.update.bind(x.input); x.input.update = (...a) => { const r = own(...a); c.lost = on; return r; }; };
	lose(true);
	for (let i = 0; i < 3; i++) { c.ray.position.add(x.rig.worldToLocal(place().add(new THREE.Vector3(0, 0, 0.04))).sub(x.rig.worldToLocal(meter.object.getWorldPosition(new THREE.Vector3())))); c.grip.position.copy(c.ray.position); frame(); }
	assert.ok(x.tools.held?.tool === meter, 'lost (its pose only estimated) at its own place: still held');
	assert.ok(x.tools.placedHeld() === null, 'not placed by a fresh source');
	lose(false); frame(); frame();
	assert.ok(!x.tools.held, 'seen again at its place: home');
});

test('the fan glides onto an armed tool: no put-back, not even once it rests there (the person brings a tool home: the magnet tests beside)', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan, meter = fan.meter, c = hands.right, l = hands.left;
	const V = THREE.Vector3, place = () => fan.restWorld(fan.slots.findIndex((s) => s.name === 'meter')), at = () => meter.object.getWorldPosition(new V());
	const home = new V(-0.65, 1.0, 0.05), centre = new V(-0.08, 1.3, -0.42); // (home well out to the left, the tools riding it, well clear of the edge spot: the held meter in use there)
	l.grip.visible = c.grip.visible = true;
	c.ray.position.set(0.3, 1.2, -0.35); c.grip.position.copy(c.ray.position);
	l.grip.position.copy(centre); for (let i = 0; i < 120; i++) frame(); // (the left hand in the centre: the tools wait at its left edge)
	assert.equal(fan.mode, 'edge');
	const edge = place();
	l.grip.position.copy(home); for (let i = 0; i < 120; i++) frame();
	x.tools.take(meter, c);
	for (let k = 0; k < 3; k++) { c.ray.position.add(x.rig.worldToLocal(edge.clone().add(new V(-0.03, 0, 0))).sub(x.rig.worldToLocal(at()))); c.grip.position.copy(c.ray.position); frame(); } // (just past the edge spot, on the fan's side: the reach lock stops the fan as it nears the holding hand, so its place stops within the magnet's reach of it, centre 25% wider)
	assert.equal(x.tools.held.mode, 'use', 'held where the edge spot is, in use (armed)');
	l.grip.position.copy(centre); for (let i = 0; i < 120; i++) frame(); // (the fan glides to the edge, onto the meter, and rests)
	assert.ok(at().distanceTo(place()) < 0.125, `its place came within reach (${at().distanceTo(place()).toFixed(3)} m)`);
	assert.ok(x.tools.held?.tool === meter, 'the fan came to it: still held');
	c.ray.position.x += 0.3; c.grip.position.copy(c.ray.position); for (let i = 0; i < 10; i++) frame(); // (out of reach)
	for (let k = 0; k < 4; k++) { c.ray.position.add(x.rig.worldToLocal(place().add(new V(0, 0, 0.05))).sub(x.rig.worldToLocal(at()))); c.grip.position.copy(c.ray.position); frame(); }
	for (let i = 0; i < 10 && x.tools.held; i++) frame();
	assert.equal(fan.mode, 'edge');
	assert.ok(!x.tools.held, 'brought back by the person to the tools waiting at the edge: home (checklist 21e)');
});

test('a two-handed put-back: the fan hand rises to meet the armed tool, faster than the tool moves, the fan resting: it goes home (the Tester, 27 Nov)', async () => {
	const { x, frame, hands } = await setup();
	const fan = x.fan, meter = fan.meter, c = hands.right, l = hands.left;
	const V = THREE.Vector3, place = () => fan.restWorld(fan.slots.findIndex((s) => s.name === 'meter')), at = () => meter.object.getWorldPosition(new V());
	l.grip.visible = c.grip.visible = true;
	l.grip.position.set(-0.55, 1.0, -0.05); // (well out to the left: the tools ride it, presence.md §10)
	c.ray.position.set(0.3, 1.2, -0.35); c.grip.position.copy(c.ray.position);
	for (let i = 0; i < 60; i++) frame();
	x.tools.take(meter, c); frame(); frame();
	assert.equal(x.tools.held.mode, 'use', 'away from the fan: in use (armed)');
	let home = false;
	for (let i = 0; i < 150 && !home; i++) {
		if (l.grip.position.y < 1.3) l.grip.position.y += 0.01; // (the fan hand rises: its place moves 1 cm a frame)
		const gap = x.rig.worldToLocal(place()).sub(x.rig.worldToLocal(at()));
		c.ray.position.addScaledVector(gap, 0.05); c.grip.position.copy(c.ray.position); // (the tool comes 5% of the way a frame)
		frame();
		home = !x.tools.held;
	}
	assert.equal(fan.mode, 'home');
	assert.ok(home, 'both hands meeting: it goes home');
});

// Build 247's A2 (the Tester's review of the probe): what a wall label's probe found is kept on its measurement, and one label
// is probed a frame, so a frame never casts more than 5 rays, not even as a zoom redraws every label.
test('wall labels: at most one label probed a frame (5 rays), a new one first; a redraw (a zoom) keeps what was found', async () => {
	const { x, go } = await setup();
	go('in'); // (labels are inside's only: build 345's D2)
	const m = x.fan.meter, n = new THREE.Vector3(0, 0, 1);
	for (let i = 0; i < 10; i++) m.addLine({ a: { x: i * 0.3, y: 1, z: 0 }, b: { x: i * 0.3 + 0.2, y: 1, z: 0 }, label: `${i} m` }, 0, n);
	const own = THREE.Raycaster.prototype.intersectObjects;
	let rays = 0;
	THREE.Raycaster.prototype.intersectObjects = function (...a) { rays++; return own.apply(this, a); };
	try {
		const per = [];
		for (let i = 0; i < 12; i++) { rays = 0; m.fit(); per.push(rays); }
		assert.ok(Math.max(...per) <= 5 && per[0] === 5, `rays a frame: ${per}`);
		assert.ok(m.marks.every((k) => k.clear !== undefined), 'each label probed within 10 frames');
		m.redraw(); rays = 0; m.fit();
		assert.ok(rays <= 5 && m.marks.every((k) => k.clear !== undefined), 'a redraw keeps every finding (one label in turn again)');
	} finally { THREE.Raycaster.prototype.intersectObjects = own; }
});

test('the plinth\'s distance (build 215, C6): its front edge 45 cm from where you stand, a model at most 1.2 m across, all of it below the eyes, 45° down and 45° across at most, the same standing or seated; the doors and levels 3 cm or more in front of the plinth', async () => {
	const { PLINTH_FRONT_GAP, PLINTH_MARGIN } = await import('../js/xr-scene.js'), { DOLLHOUSE_SIZE } = await import('../js/xr.js');
	assert.deepEqual([PLINTH_FRONT_GAP, DOLLHOUSE_SIZE], [0.45, 1.2]);
	const rows = [];
	for (const name of ['example-home', 'pond-house', 'apartment']) for (const eyes of [1.6, 1.15]) {
		const { x, frame } = await setup({ file: path.resolve(import.meta.dirname, `../examples/${name}.sh3d`) });
		x.camera.position.y = eyes; x.camera.updateMatrix(); x.camera.updateMatrixWorld(true);
		x.modes.dollhouse.measureLift(x.camera.matrix); // (the lift puts the eyes where a 2 m person's are, standing or seated)
		for (let i = 0; i < 8; i++) frame();
		x.scene.updateMatrixWorld(true);
		const d = x.modes.dollhouse, eye = x.headWorld().clone(), stand = x.rig.getWorldPosition(new THREE.Vector3());
		const plinth = new THREE.Box3().setFromObject(x.pedestal), front = plinth.max.z, house = d.houseBox();
		const size = house.getSize(new THREE.Vector3());
		assert.ok(Math.max(size.x, size.z) <= 1.2 + 1e-3, `${name}: ${size.x.toFixed(2)} x ${size.z.toFixed(2)} m, 1.2 m across at most`);
		assert.ok(Math.abs(stand.z - front - PLINTH_FRONT_GAP) < 1e-3, `${name}: the plinth's front edge ${(stand.z - front).toFixed(2)} m ahead`);
		// Every corner of the model below the eyes, from about 18° (its far top) to about 41° (its near foot), and within 45° either side.
		let lo = Infinity, hi = -Infinity, side = 0;
		for (const px of [house.min.x, house.max.x]) for (const py of [house.min.y, house.max.y]) for (const pz of [house.min.z, house.max.z]) {
			const to = new THREE.Vector3(px, py, pz).sub(eye), down = THREE.MathUtils.radToDeg(Math.atan2(-to.y, Math.hypot(to.x, to.z)));
			lo = Math.min(lo, down); hi = Math.max(hi, down); side = Math.max(side, Math.abs(THREE.MathUtils.radToDeg(Math.atan2(to.x, -to.z))));
		}
		rows.push(`${name} eyes ${eyes} m: ${lo.toFixed(0)}-${hi.toFixed(0)}° down, ${side.toFixed(0)}° across, near edge ${(stand.z - house.max.z).toFixed(2)} m`);
		assert.ok(lo > 0 && hi <= 45 && side <= 45, `${name}: the whole model in view without stepping (${rows.at(-1)})`);
		// The doors and levels: every corner of every key 3 cm or more in front of the plinth's front edge.
		const keys = [...d.doors.keys.values()].filter((k) => k.group.visible);
		const back = Math.min(...keys.flatMap((k) => [-1, 1].flatMap((sx) => [-1, 1].map((sy) => k.group.localToWorld(new THREE.Vector3(sx * k.w / 2, sy * k.h / 2, 0)).z))));
		assert.ok(back >= front + 0.03 - 1e-6, `${name}: the keys' back edge ${((back - front) * 100).toFixed(1)} cm in front of the plinth`);
		rows[rows.length - 1] += `, keys ${((back - front) * 100).toFixed(1)} cm clear`;
	}
	console.log(`# the plinth (C6): ${rows.join('; ')}`);
});

test('inside, the areas as at the scale model (presence.md §10: one model): by the angle from the eyes, 50° each side of the body\'s direction; a hand by the hip, out at arm\'s length or at the shoulder is on its side; held in front, the centre; 5° of hysteresis', async () => {
	const { x, frame, go, hands } = await setup();
	hands.left.grip.visible = hands.right.grip.visible = true;
	go('in');
	for (let i = 0; i < 10; i++) frame();
	const L = x.input.controllers.indexOf(hands.left), R = x.input.controllers.indexOf(hands.right);
	const spots = { hip: [0.22, 0.95, 0.05], 'arm\'s length': [0.6, 1.35, -0.1], shoulder: [0.2, 1.45, -0.15] }, seen = [];
	for (const [name, [sx, sy, sz]] of Object.entries(spots)) {
		hands.left.grip.position.set(-sx, sy, sz); hands.right.grip.position.set(sx, sy, sz);
		for (let i = 0; i < 6; i++) frame();
		seen.push(`${name}: ${x.areas.hands[L]} / ${x.areas.hands[R]}`);
		assert.deepEqual([x.areas.hands[L], x.areas.hands[R]], ['left', 'right'], `${name} (${seen.at(-1)})`);
	}
	// Both hands in front of you: the centre; the left one 45° out: still the centre; 56°: the left area; back to 52°: still left (it enters only at 50°).
	const at = (deg) => [-0.4 * Math.tan(THREE.MathUtils.degToRad(deg)), 1.25, -0.4];
	hands.left.grip.position.set(-0.04, 1.25, -0.4); hands.right.grip.position.set(0.04, 1.25, -0.4);
	for (let i = 0; i < 6; i++) frame();
	assert.deepEqual([x.areas.hands[L], x.areas.hands[R]], ['centre', 'centre'], 'in front of you');
	hands.left.grip.position.set(...at(45)); for (let i = 0; i < 6; i++) frame();
	assert.equal(x.areas.hands[L], 'centre', '45° left: not yet');
	hands.left.grip.position.set(...at(56)); for (let i = 0; i < 6; i++) frame();
	assert.equal(x.areas.hands[L], 'left', '56° left: the left area');
	hands.left.grip.position.set(...at(52)); for (let i = 0; i < 6; i++) frame();
	assert.equal(x.areas.hands[L], 'left', 'back to 52°: still left (it enters the centre at its edge)');
	// The scale model: the same rule (a hand 45° left at 0.4 m is in its centre there too).
	hands.left.grip.position.set(...at(45));
	go('back');
	for (let i = 0; i < 10; i++) frame();
	assert.equal(x.mode, 'dollhouse');
	assert.equal(x.areas.hands[L], 'centre', 'at the scale model: the same centre');
});

test('the main hand\'s keys never freeze on the way (the Tester\'s C8 finding): the right controller back on its side, they are over it within 0.5 s, the left one near where they passed; they never make room: full size always (K2, P9)', async () => {
	const { x, frame, hands } = await setup();
	const keys = x.ui.wrist, V = THREE.Vector3;
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.55, 1.2, -0.05); hands.right.grip.position.set(0.5, 1.1, -0.15); // (both well out: tools and keys ride, presence.md §10)
	for (let i = 0; i < 40; i++) frame();
	const over = () => keys.pos.distanceTo(keys.anchorOf(hands.right, new V()));
	assert.ok(keys.mode === 'home' && over() < 0.01, 'over the right hand');
	// The right controller crosses to the left (as to take from the fan): the keys glide to the edge of the centre.
	hands.right.grip.position.set(-0.3, 1.25, -0.35);
	for (let i = 0; i < 12; i++) frame();
	// Back on its side, and the left controller's tip right where the keys are passing.
	const passing = keys.pos.clone();
	hands.right.grip.position.set(0.5, 1.1, -0.15);
	const tipOff = hands.left.touch.tip.clone().sub(hands.left.grip.getWorldPosition(new V()));
	hands.left.grip.position.copy(x.rig.worldToLocal(passing.clone().sub(tipOff).add(new V(0, -0.05, 0.05))));
	let n = 0;
	for (; n < 36 && !(keys.mode === 'home' && over() < 0.03); n++) frame();
	assert.ok(keys.mode === 'home' && over() < 0.03, `over the right hand again within 0.5 s (${n} frames; ${over().toFixed(3)} m away, mode ${keys.mode}, reach ${keys.reach})`);
	// Settled, and wherever they go: full size, never making room (K2: presence.md §9.3).
	for (let i = 0; i < 30; i++) frame();
	assert.ok(Object.values(keys.keys).every((k) => k.group.scale.x === 1), 'full size');
	hands.left.grip.position.set(-0.55, 1.2, -0.05); for (let i = 0; i < 10; i++) frame(); // (the left tip gone from them)
	hands.right.grip.position.set(0, 1.2, -0.5); for (let i = 0; i < 72; i++) frame(); // (into the centre, in front of Walk in →: they wait at the edge)
	assert.ok(keys.mode === 'edge' && Object.values(keys.keys).every((k) => k.group.scale.x === 1) && keys.keys.back.face.material.opacity >= 0.59, `waiting at the edge: full size, full strength at rest (${keys.mode}, ${keys.keys.back.group.scale.x}, ${keys.keys.back.face.material.opacity}, reach ${keys.reach})`);
});

test('a tip\'s time from its words (build 215, C9; 2 s longer, build 247\'s B8): 3.5 s + 0.4 s a word, the room\'s name counted in, never under 6.5 s; a tip not done is over with its pause: nothing comes into the lit place (build 326\'s D1)', async () => {
	const { tipTime, PAUSE } = await import('../js/pause.js');
	assert.equal(PAUSE.SHOWN_MIN, 6.5, 'one demonstration loop (3 s) + 3.5 s');
	assert.ok(Math.abs(tipTime('Pinch, aim, let go to jump', 'Living room') - 6.7) < 1e-9, 'Walk in, 8 words: 6.7 s');
	assert.equal(tipTime('Touch a wall: see through', 'Kitchen'), 6.5, '6 words: 5.9 s, raised to 6.5 s');
	assert.equal(tipTime('Pinch a room, let go: walk in'), 6.5, 'Enter VR, 7 words: 6.3 s, raised to 6.5 s');
	assert.ok(Math.abs(tipTime('one two three four five six seven eight nine ten') - 7.5) < 1e-9, '10 words: 7.5 s');
	// Build 326's D1 (the user's option 1): a tip lives in the dark pause only. Not done there, it is over with its pause: nothing of
	// it comes into the lit place (no card, no demonstration hand, no arc), and no Skip key over the main hand, at either place.
	const { x, frame } = await setup();
	const P = x.pause, hk = x.ui.wrist.keys;
	P.tipsOn = true;
	frame();
	assert.ok(!('skip' in hk) && x.moveCard === undefined, 'no move card, no Skip key over the main hand');
	const tipThings = () => { const seen = []; x.scene.traverse((o) => { if (o.visible && /^(move-card|pause-tip|tip-demo)/.test(o.name)) seen.push(o.name); }); return seen; };
	for (const [go, tip, mode] of [['in', 'teleport', 'walk'], ['back', 'grab', 'dollhouse']]) {
		x.menuAction(go);
		for (let n = 0; n < 400 && !P.fx?.pause; n++) frame();
		assert.equal(P.fx?.pause?.tip?.id, tip, `${go}: the ${tip} tip in the pause`);
		for (let i = 0; i < 72 * 12 && P.fx; i++) frame(); // (its reading time, then the place)
		assert.ok(!P.fx && x.mode === mode, 'the pause ended by itself, not done');
		for (let i = 0; i < 10; i++) frame();
		assert.ok(!P.group.visible && !P.arc.visible && !P.demo.playing, `${mode}: nothing of the tip in the lit place (${tipThings()})`);
		assert.ok(x.store.tips.seen.has(`${tip}:controllers`) && !x.store.tips.learnt.has(`${tip}:controllers`), 'seen, not learnt');
	}
});

test('a session ended in the middle of everything leaves nothing: each part puts itself away (end()), from one list in the hub', async () => {
	const { x, frame } = await setup();
	frame();
	assert.ok(x.endingParts().filter(Boolean).every((p) => typeof p.end === 'function'), 'every part in the list has its own end()');
	// Everything at once: the wing open, a tool held, a photo's flash, a measurement, a move between places in its tunnel.
	x.menuAction('settings');
	const c = x.input.hands.right;
	x.tools.take(x.fan.meter, c);
	x.fan.meter.hit = x.centerer.localToWorld(new THREE.Vector3(0.5, 1, 0.5)); x.fan.meter.trigger(c, 'down');
	x.haptics.play(c, 'tick');
	x.menuAction('in');
	for (let i = 0; i < 30; i++) frame();
	x.ui.showPhotoResult(null); x.ui.runPhotoFx(0.01); // (the flash: 0.3 s)
	assert.ok(x.layerFx && x.tools.held && x.ui.photoFx, 'all of it going on');
	x.handleEnd();
	const left = [];
	const want = (n, ok) => ok || left.push(n);
	want('session/mode', x.session === null && x.mode === null);
	want('menu', x.menu === null && Object.values(x.menus).every((p) => !p.mesh.visible && !p.open));
	want('layers', !x.layerFx && !(x.veil.amount('layer') > 0) && !x.pause.group.visible && !x.pause.floor.visible);
	want('photo', !x.photoPending && !x.ui.photoFx);
	want('tools', !x.tools.held && x.fan.meter.m.lines.length === 0 && !x.fan.meter.m.pending);
	want('keys', !x.ui.wrist.group.visible && !x.ui.wrist.holder);
	want('hands', x.handViews.every((v) => !v.group.visible));
	want('controllers', x.input.controllers.every((k) => !k.ray.visible && !k.grip.visible));
	want('tweens', x.tweens.list.length === 0);
	want('rooms', !x.showroom.visible && !x.stage.visible && !x.walkSky.visible && x.stage.scale.x === 1);
	want('rig', x.rig.position.lengthSq() === 0 && x.rig.rotation.y === 0 && x.lift === 0);
	want('anchor', x.anchor.position.lengthSq() === 0 && x.anchor.scale.x === 1);
	assert.deepEqual(left, [], 'left behind');
});

test('the meter\'s units are a Settings choice (build-215 asks C10 §1): General, "Units", m · cm or ft · in (build 247\'s B7); every line and the screen relabelled at once; remembered', async () => {
	const { x, frame } = await setup();
	const meter = x.fan.meter, c = x.input.hands.right;
	frame();
	const at = (mx) => x.centerer.localToWorld(new THREE.Vector3(mx, 1, 0.5));
	meter.hit = at(0); meter.trigger(c, 'down'); meter.hit = at(1); meter.trigger(c, 'down');
	assert.ok(/m$/.test(meter.m.lines[0].label), `metric: ${meter.m.lines[0].label}`);
	const cell = () => x.menus.dollhouse.get('units');
	x.updateLabels();
	assert.equal(cell().value, 'cm', 'the choice shows m · cm');
	assert.deepEqual(cell().options.map((o) => o.label), ['m · cm', 'ft · in'], 'named by their symbols');
	const stored = [];
	globalThis.localStorage = { getItem: () => null, setItem: (k, v) => stored.push([k, v]), removeItem() {} };
	try {
		x.menuAction({ id: 'units', value: 'ftin' });
		assert.ok(/'/.test(meter.m.lines[0].label) && meter.m.units === 'ftin', `imperial at once: ${meter.m.lines[0].label}`);
		assert.equal(cell().value, 'ftin', 'the choice shows ft · in');
		assert.deepEqual(stored.at(-1), ['casawalk.meterUnits', 'ftin'], 'remembered (the same key, the same values)');
		x.menuAction({ id: 'units', value: 'cm' });
		assert.ok(/m$/.test(meter.m.lines[0].label), 'back to metric');
	} finally { delete globalThis.localStorage; }
	meter.clear();
});

test('no instruction tag on the camera for now (build 247\'s B1: it clashed with the fan\'s "Camera" tag)', async () => {
	const { x, frame, hands } = await setup();
	hands.right.grip.visible = hands.left.grip.visible = true;
	for (let i = 0; i < 5; i++) frame();
	assert.ok(!x.fan.camera.object.getObjectByName('camera-tag') && !x.fan.camera.tag, 'no tag on the camera');
});

test('the main-hand switch at the scale model (build 247\'s B10): the card circles to the mirrored place in 4.0 s after 0.3 s, never into the plinth; the tools fly the inner way, 20° or more from it; the keys fade across; the cell shows the new value at once, dimmed and inert, no second switch until it lands', async () => {
	const { SWITCH } = await import('../js/hand-switch.js');
	const W = await import('../js/wings.js'), { CLOSE_LIFT, CLOSE_EXT } = await import('../js/xr-ui.js');
	const { x, frame, hands } = await setup();
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.4, 1.15, -0.25); hands.right.grip.position.set(0.4, 1.15, -0.25);
	for (let i = 0; i < 40; i++) frame();
	x.menuAction('settings');
	x.menus.dollhouse.setTab('general'); x.menus.dollhouse.draw(); // (where the Main hand cell is)
	for (let i = 0; i < 5; i++) frame();
	const panel = x.menus.dollhouse, stage = x.stage, sounds = [];
	assert.ok(panel.rects().some((r) => r.id === 'mainHand'), 'the Main hand cell, live');
	const play = x.sound.play.bind(x.sound); x.sound.play = (name, ...a) => { sounds.push(name); return play(name, ...a); };
	x.soundLevel = 'all';
	const start = stage.worldToLocal(panel.mesh.getWorldPosition(new THREE.Vector3()));
	assert.ok(start.x > 0, 'the card on the right (the main hand\'s side)');
	x.menuAction({ id: 'mainHand', value: 'left' });
	assert.equal(panel.get('mainHand').value, 'left', 'the cell shows the new value at once');
	assert.ok(panel.get('mainHand').dim && !panel.rects().some((r) => r.id === 'mainHand'), 'dimmed and inert');
	x.menuAction({ id: 'mainHand', value: 'right' });
	assert.equal(x.mainHand, 'left', 'no second switch while the card travels');
	const { W: PW, D: PD } = x.plinthSize, front = -(x.plinthDistance - PD / 2), back = -(x.plinthDistance + PD / 2), g = panel.mesh.geometry.parameters;
	let minApart = Infinity, worst = Infinity, n = 0, keysGone = false;
	for (; n < 72 * 5 && x.handSwitch.busy; n++) {
		frame();
		x.scene.updateMatrixWorld(true);
		const eye = x.headWorld(), c = panel.mesh.getWorldPosition(new THREE.Vector3()), t = x.fan.group.getWorldPosition(new THREE.Vector3());
		if (x.fan.group.visible) minApart = Math.min(minApart, c.clone().sub(eye).angleTo(t.clone().sub(eye)));
		for (let u = -1; u <= 1; u += 0.5) for (let v = -1; v <= 1; v += 0.5) {
			const q = stage.worldToLocal(panel.mesh.localToWorld(new THREE.Vector3(u * g.width / 2, v * g.height / 2, 0)));
			if (Math.abs(q.x) < PW / 2 + 0.05 && q.z < front + 0.05 && q.z > back - 0.05) worst = Math.min(worst, q.y - x.plinthH);
		}
		if (n / 72 > SWITCH.DELAY + SWITCH.KEYS_OUT + 0.05 && n / 72 < SWITCH.DELAY + 1) keysGone ||= !x.ui.wrist.group.visible;
	}
	const secs = n / 72;
	assert.ok(Math.abs(secs - (SWITCH.DELAY + SWITCH.LENGTH)) < 0.05, `it lands after ${secs.toFixed(2)} s (0.3 + 4.0)`);
	assert.ok(worst >= 0.05 - 1e-6, `never within the plinth's box + 5 cm (lowest over it: ${worst === Infinity ? 'never over it' : (worst * 100).toFixed(1) + ' cm above its top'})`);
	assert.ok(minApart >= THREE.MathUtils.degToRad(20), `card and tools ${(minApart * 180 / Math.PI).toFixed(0)}° apart at the closest (20° at least)`);
	assert.ok(keysGone, 'the main hand\'s keys faded out on the way');
	console.log(`The main-hand switch: card and tools ${(minApart * 180 / Math.PI).toFixed(0)}° apart at the closest; the card ${worst === Infinity ? 'never over the plinth' : `${(worst * 100).toFixed(1)} cm over the plinth's top at the lowest`}`);
	// (Build 326's D4: the card and its Close key land as one rectangle, the card CLOSE_LIFT over its middle in its own plane.)
	const end = stage.worldToLocal(panel.mesh.localToWorld(new THREE.Vector3(0, -CLOSE_LIFT, 0))), eyeY = stage.worldToLocal(x.headWorld()).y;
	const want = W.plinthWing(1, g.width, g.height + CLOSE_EXT, { eyeY, plinth: { halfW: PW / 2, front, back, top: x.plinthH }, zone: x.ui.plinthZone(eyeY), laser: true }).centre;
	assert.ok(end.distanceTo(new THREE.Vector3(want.x, want.y, want.z)) < 0.01 && end.x < 0, `landed at B9's mirrored place, clear of the house (${end.toArray().map((v) => v.toFixed(3))})`);
	const landed = panel.mesh.position.clone();
	x.ui.placeWing(panel, x.ui.wingSide(), x.camera.matrix);
	assert.ok(panel.mesh.position.distanceTo(landed) < 0.005, 'just where Settings opens on that side (the Tester\'s finding: the house\'s margin kept)');
	assert.ok(!panel.get('mainHand').dim && panel.rects().some((r) => r.id === 'mainHand'), 'live again when it lands');
	assert.ok(sounds.includes('drift') && sounds.at(-1) === 'tick', `a soft breath of wind at the start (build 326's D8), a tick on landing (${sounds})`);
	assert.ok(!x.ui.wrist.group.visible || x.ui.wrist.alpha < 0.05, 'the card still open: the keys gone (P9, presence.md §9.3)');
	x.ui.closeMenu(); for (let i = 0; i < 40; i++) frame();
	assert.ok(x.ui.wrist.side === 'left' && x.ui.wrist.group.visible && x.ui.wrist.alpha > 0.5, 'the card closed: the keys back, on the new main hand\'s side');
	assert.ok(x.fan.mirror === -1, 'the tools over the right hand, mirrored');
	x.menuAction('settings'); for (let i = 0; i < 5; i++) frame(); // (open again: the switch is made on the card)
	x.menuAction({ id: 'mainHand', value: 'right' });
	assert.ok(x.handSwitch.busy, 'a second switch, once landed');
	x.ui.closeAll(); frame();
	assert.ok(!x.handSwitch.busy && x.mainHand === 'right' && x.ui.wrist.side === 'right', 'the card closed on the way: everything where it ends');
});

test('the photo\'s print (build 247\'s C3): rises out of the camera\'s top in 0.3 s, stands 1 cm over it facing you for 4.0 s with what became of the photo on its border, sinks in 0.5 s (0.15 s for a new shot); no note in front of the eyes', async () => {
	const { PRINT, PRINT_TEXT } = await import('../js/street-camera.js');
	const { x, frame, hands } = await setup();
	const cam = x.fan.camera, c = hands.right;
	c.grip.visible = true; c.grip.position.set(0.3, 1.2, -0.4); c.ray.position.copy(c.grip.position);
	frame();
	x.tools.take(cam, c);
	for (let i = 0; i < 30; i++) frame();
	let result = [null, { dropped: false }];
	x.capturePhoto = (o) => o.onResult?.(...result);
	cam.shoot();
	const p = cam.prints[0];
	assert.ok(p && p.m.parent === cam.object && x.photoHidden.has(p.m), 'a print on the camera, never in photos');
	assert.deepEqual(p.words, PRINT_TEXT.kept, '"On the page" / "when you leave VR"');
	const g = p.m.geometry.parameters;
	assert.ok(g.width === 0.12 && g.height === 0.104, '12 x 10.4 cm');
	for (let i = 0; i < Math.ceil(PRINT.rise * 72) + 2; i++) frame();
	assert.ok(Math.abs(p.m.position.y - (cam.topY + PRINT.above + PRINT.size[1] / 2)) < 1e-6, 'risen: its lower edge 1 cm over the camera\'s top');
	const n = new THREE.Vector3(0, 0, 1).transformDirection(p.m.matrixWorld), to = x.headWorld().sub(p.m.getWorldPosition(new THREE.Vector3())).normalize();
	assert.ok(n.dot(to) > 0.99, 'facing you');
	for (let i = 0; i < 72 * 3.8; i++) frame();
	assert.ok(cam.prints.includes(p) && !p.sinking, 'still there at 4 s');
	for (let i = 0; i < 72 * 0.8; i++) frame();
	assert.ok(!cam.prints.includes(p) && !p.m.parent, 'sunk back into the camera');
	cam.shoot(); frame();
	const first = cam.prints[0];
	result = [new Error('no'), null];
	cam.shoot();
	assert.ok(first.sinking?.length === PRINT.quick, 'a new shot: the old print sinks in 0.15 s');
	assert.deepEqual(cam.prints.at(-1).words, PRINT_TEXT.failed, 'failed: "Didn\'t work:" / "try again"');
	assert.ok(cam.prints.at(-1).error, '(its picture plain grey)');
	result = [null, { dropped: true }]; cam.shoot();
	assert.deepEqual(cam.prints.at(-1).words, PRINT_TEXT.full, 'the roll full: "Only the last 50" / "are kept"');
	assert.ok(!x.ui.photoNote, 'no note in front of the eyes');
	x.tools.putBack(); frame();
	assert.equal(cam.prints.length, 0, 'put back: the prints go');
});

test('the tools at rest (build 247\'s C5): the free main hand within 12.5 cm of a place selects its tool, which turns (90°/s); a grip takes it and only it, once within reach; another takes over only 2 cm nearer for 0.15 s; left, it finishes its turn; a taken tool\'s place shows its ghost, never a tool', async () => {
	const { GHOST } = await import('../js/tool-fan.js');
	const { x, press, frame, hands } = await setup();
	const fan = x.fan, R = hands.right;
	hands.left.grip.visible = R.grip.visible = true;
	hands.left.grip.position.set(-0.55, 1.2, -0.05); // (in its own area: the tools rest over it)
	R.grip.position.set(0.4, 0.8, 0.1); R.ray.position.copy(R.grip.position);
	for (let i = 0; i < 60; i++) frame();
	assert.equal(fan.mode, 'home');
	const slot = (name) => fan.slots.find((s) => s.name === name);
	/** The right tip `off` (world) from a tool's place. */
	const tipAt = (name, off) => {
		const s = slot(name), at = fan.restWorld(fan.slots.indexOf(s)).add(off);
		R.grip.rotation.set(0, 0, 0); R.grip.updateMatrixWorld(true);
		const delta = at.clone().sub(R.touch.tip);
		R.grip.position.add(x.rig.worldToLocal(delta.add(x.rig.localToWorld(new THREE.Vector3()))).sub(x.rig.worldToLocal(x.rig.localToWorld(new THREE.Vector3()))));
		R.ray.position.copy(R.grip.position);
	};
	const settleTip = (name, off, n = 4) => { for (let i = 0; i < n; i++) { tipAt(name, off); frame(); } };
	settleTip('camera', new THREE.Vector3(0, 0.09, 0)); // (9 cm above the camera's place: within 12.5 cm, out of a grip's 5 cm reach)
	assert.equal(fan.selected?.slot.name, 'camera', 'the camera selected');
	for (let i = 0; i < 36; i++) { tipAt('camera', new THREE.Vector3(0, 0.09, 0)); frame(); }
	const a = slot('camera').spin.angle;
	assert.ok(a > 0.4 && a < Math.PI / 2 * 0.5 + 0.05, `it turns, eased in (${(a * 180 / Math.PI).toFixed(0)}° in 0.5 s)`);
	assert.ok(slot('meter').spin.angle === 0 && slot('marker').spin.angle === 0, 'only it');
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held, null, 'a grip out of reach takes nothing');
	// The tip moved onto the meter: the camera stays selected for 0.15 s; a grip then takes nothing, not the meter.
	tipAt('meter', new THREE.Vector3(0, 0.01, 0)); frame();
	assert.ok(fan.hot?.name === 'meter' && fan.selected?.slot.name === 'camera', 'touching the meter, the camera still selected (hysteresis)');
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held, null, 'the grip follows the spin: never a different tool');
	settleTip('meter', new THREE.Vector3(0, 0.01, 0), 14);
	assert.equal(fan.selected?.slot.name, 'meter', 'after 0.15 s the meter');
	assert.ok(slot('camera').spin.angle > 0, 'the camera finishing its turn');
	for (let i = 0; i < 72 * 2.5; i++) { tipAt('meter', new THREE.Vector3(0, 0.01, 0)); frame(); }
	assert.equal(slot('camera').spin.angle, 0, 'back at rest within about 2 s, never turning back');
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held?.tool.name, 'meter', 'the grip takes the selected tool');
	assert.ok(slot('meter').spin.angle === 0 && fan.selected?.slot !== slot('meter'), 'taken: its turn forgotten');
	// The ghost: taken away, used, brought near its place.
	R.grip.position.set(0.35, 1.25, -0.25); R.ray.position.copy(R.grip.position);
	for (let i = 0; i < 20; i++) frame();
	assert.equal(x.tools.held.mode, 'use');
	const ghost = slot('meter').ghost;
	assert.ok(ghost.visible && Math.abs(ghost.material.opacity - GHOST.held) < 1e-6, 'far away: its ghost at 20% from the take (build 326\'s D5)');
	const place = fan.restWorld(fan.slots.indexOf(slot('meter')));
	const toolTo = (p) => { for (let i = 0; i < 3; i++) { R.ray.position.copy(x.rig.worldToLocal(R.ray.getWorldPosition(new THREE.Vector3()).add(p.clone().sub(x.fan.meter.object.getWorldPosition(new THREE.Vector3()))))); R.grip.position.copy(R.ray.position); frame(); } };
	toolTo(place.clone().add(new THREE.Vector3(0, 0.25, 0)));
	for (let i = 0; i < 20; i++) frame();
	assert.ok(ghost.visible && Math.abs(ghost.material.opacity - GHOST.near) < 1e-6 && !ghost.material.depthWrite && !slot('meter').outline.visible, 'within 37.5 cm: its ghost at 35%, no outline');
	assert.ok(x.photoHidden.has(fan.group) && ghost.layers.mask === fan.group.layers.mask, 'never in photos');
	x.tools.putBack(); frame();
	assert.ok(!ghost.visible, 'back in place: the ghost goes at once');
});

test('the turn tip can be done in the pause (build 247\'s C4): a flick of the right stick swings the void 45° and the turn is learnt; no card follows', async () => {
	const { x, frame } = await setup();
	const P = x.pause;
	P.tipsOn = true;
	x.store.tips.seen.add('teleport:controllers'); // (the turn tip next)
	frame();
	x.menuAction('in');
	for (let n = 0; n < 400 && !P.fx?.pause; n++) frame();
	assert.equal(P.fx?.pause?.tip?.id, 'turn');
	for (let i = 0; i < 72; i++) frame(); // (past LEARN_AFTER)
	const yaw0 = P.group.rotation.y;
	x.input.hands.right.source.gamepad.axes[2] = 0.9; frame(); x.input.hands.right.source.gamepad.axes[2] = 0; frame();
	assert.ok(x.store.tips.learnt.has('turn:controllers') && P.fx?.pause?.ending?.learnt, 'learnt: the tip ends');
	assert.ok(Math.abs(Math.abs(P.group.rotation.y - yaw0) - Math.PI / 4) < 1e-6, 'the void swung 45°');
	for (let i = 0; i < 72 * 5 && x.layerFx; i++) frame();
	assert.ok(!P.group.visible, 'learnt: nothing of it in the place');
});

test('the turn tip in the pause (the Tester\'s finding on C4): a stick already held sideways never ends it, before LEARN_AFTER or after; only a new flick of the right stick does', async () => {
	const { PAUSE } = await import('../js/pause.js');
	const { x, frame } = await setup();
	const P = x.pause, axes = x.input.hands.right.source.gamepad.axes, lefts = x.input.hands.left.source.gamepad.axes;
	P.tipsOn = true;
	x.store.tips.seen.add('teleport:controllers');
	frame();
	axes[2] = 0.9; // (held sideways from before the tip)
	x.menuAction('in');
	for (let n = 0; n < 400 && !P.fx?.pause; n++) frame();
	assert.equal(P.fx?.pause?.tip?.id, 'turn');
	while (P.fx?.pause && P.fx.pause.t < PAUSE.LEARN_AFTER + 0.3) frame();
	assert.ok(!P.fx.pause.ending && !x.store.tips.learnt.has('turn:controllers'), 'held from before: the tip stays');
	lefts[2] = 0.9; frame(); lefts[2] = 0; frame();
	assert.ok(!P.fx.pause.ending, 'the left stick is not the turn stick');
	axes[2] = 0; frame(); axes[2] = 0.9; frame(); axes[2] = 0; frame();
	assert.ok(x.store.tips.learnt.has('turn:controllers') && P.fx?.pause?.ending?.learnt, 'a new flick of the right stick: learnt');
});

test('the fan\'s claim follows the selection (the Tester\'s finding on C5): the tip on a tool not yet selected still owns the grip, so a squeeze never grabs the model', async () => {
	const { SPIN } = await import('../js/tool-fan.js');
	const { x, frame, hands } = await setup();
	const fan = x.fan, L = hands.left, R = hands.right;
	L.grip.visible = R.grip.visible = true;
	const slot = (name) => fan.slots.find((s) => s.name === name);
	const tipAt = (name) => {
		const at = fan.restWorld(fan.slots.indexOf(slot(name)));
		R.grip.rotation.set(0, 0, 0); R.grip.updateMatrixWorld(true);
		R.grip.position.add(x.rig.worldToLocal(at.clone()).sub(x.rig.worldToLocal(R.touch.tip.clone())));
		R.ray.position.copy(R.grip.position);
	};
	L.grip.position.set(-0.55, 1.2, -0.05); R.grip.position.set(0.4, 0.8, 0.1); R.ray.position.copy(R.grip.position);
	for (let i = 0; i < 60; i++) frame();
	for (let i = 0; i < 20; i++) { tipAt('camera'); frame(); }
	assert.equal(fan.selected?.slot.name, 'camera', 'the camera selected');
	let seen = false;
	for (let i = 0; i < Math.ceil(SPIN.switchAfter * 72); i++) {
		tipAt('marker'); frame();
		if (fan.hot?.name === 'marker' && fan.selected?.slot.name === 'camera') { seen = true; assert.equal(R.claim.grip, 'fan', 'the tip on the marker, the camera still selected: the grip is the fan\'s'); }
	}
	assert.ok(seen, 'the moment the selection catches up was seen');
});

test('the spin\'s rules (build 247\'s C5, the user\'s): at the scale model and inside, only with the tools at rest over the fan hand, only for the free, tracked main hand (never the hand carrying them); the turning tool is always the one a grip takes; it settles within 2 s, never turning back', async () => {
	const { SPIN } = await import('../js/tool-fan.js');
	const { x, press, frame, hands, go } = await setup();
	const fan = x.fan, L = hands.left, R = hands.right;
	L.grip.visible = R.grip.visible = true;
	const slot = (name) => fan.slots.find((s) => s.name === name);
	const tipAt = (name, off) => { // (the right tip at a tool's place + off, world)
		const at = fan.restWorld(fan.slots.indexOf(slot(name))).add(off);
		R.grip.rotation.set(0, 0, 0); R.grip.updateMatrixWorld(true);
		R.grip.position.add(x.rig.worldToLocal(at.clone()).sub(x.rig.worldToLocal(R.touch.tip.clone())));
		R.ray.position.copy(R.grip.position);
	};
	const hold = (name, off, n) => { for (let i = 0; i < n; i++) { tipAt(name, off); frame(); } };
	const leftHome = () => { L.grip.position.set(-0.55, 1.2, -0.05); };
	const away = () => { R.grip.position.set(0.4, 0.8, 0.1); R.ray.position.copy(R.grip.position); };
	leftHome(); away();
	for (let i = 0; i < 60; i++) frame();
	// The carrying hand alone, always near its tools: nothing turns.
	assert.ok(!fan.selected && fan.slots.every((s) => s.spin.angle === 0), 'the left hand under its own tools: no spin');
	// At the scale model, tools at rest on the left, the free right tip near the camera: it turns.
	hold('camera', new THREE.Vector3(0, 0.08, 0), 20);
	assert.ok(fan.mode === 'home' && fan.selected?.slot.name === 'camera' && slot('camera').spin.angle > 0, 'the scale model, tools on the left: the camera turns');
	// A frozen main hand never counts (the still-hand rule): the rule itself.
	assert.equal(fan.selectRule({ touch: { tracked: false } }, null), false, 'a hand not really tracked: no selection');
	// The tools waiting at the centre's edge: the same selection, silent (C5.3): nothing turns.
	L.grip.position.set(0.05, 1.2, -0.4); // (the left hand over the middle: the tools wait at the edge)
	for (let i = 0; i < 80; i++) frame();
	hold('meter', new THREE.Vector3(0, 0.08, 0), 20);
	assert.ok(fan.mode === 'edge' && fan.selected?.slot.name === 'meter' && slot('meter').spin.angle === 0, `the tools at the edge (${fan.mode}): the meter selected (${fan.selected?.slot.name}), silent: it doesn't turn`);
	for (let i = 0; i < 72 * 2.1; i++) frame();
	assert.ok(fan.slots.every((s) => s.spin.angle === 0), 'and the camera\'s turn finished meanwhile');
	leftHome(); away();
	for (let i = 0; i < 80; i++) frame();
	// The main hand holding a tool: no spin.
	x.tools.take(fan.meter, R); frame(); // (the meter: the marker, raised 1.7 cm since build 345's D6, would come within its magnet here and go home)
	hold('camera', new THREE.Vector3(0, 0.08, 0), 20);
	assert.ok(x.tools.held?.tool === fan.meter && !fan.selected && slot('camera').spin.angle === 0, `the main hand holding a tool: no spin (${x.tools.held?.tool?.name ?? 'none held'})`);
	x.tools.putBack(); away();
	for (let i = 0; i < 40; i++) frame();
	// Settling: deselected just after it starts (almost a whole turn left), back at rest within 2 s, never turning back.
	hold('camera', new THREE.Vector3(0, 0.08, 0), 6);
	away();
	let last = slot('camera').spin.angle, back = false, n = 0;
	for (; n < 72 * 3 && slot('camera').spin.angle > 0; n++) { frame(); const a = slot('camera').spin.angle; if (a > 0 && a < last - 1e-9) back = true; if (a > 0) last = a; }
	assert.ok(n / 72 <= SPIN.settleMax + 0.03 && !back, `settled in ${(n / 72).toFixed(2)} s, the same way round`);
	// A sweep across two tools and a grip at once: the grip takes the turning tool or nothing, never another.
	hold('camera', new THREE.Vector3(0, 0.08, 0), 20);
	tipAt('meter', new THREE.Vector3(0, 0.01, 0)); frame();
	const turning = fan.selected?.slot.name;
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.ok(!x.tools.held || x.tools.held.tool.name === turning, `swept onto the meter while the ${turning} turns: the grip takes ${x.tools.held?.tool.name ?? 'nothing'}`);
	if (x.tools.held) x.tools.putBack();
	hold('meter', new THREE.Vector3(0, 0.01, 0), 16);
	const pick = fan.selected?.slot.name;
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.ok(pick === 'meter' && x.tools.held?.tool.name === pick, `the turning tool is the one taken (${pick}, ${x.tools.held?.tool.name})`);
	x.tools.putBack(); away();
	for (let i = 0; i < 40; i++) frame();
	// Inside too.
	go('in');
	leftHome(); away();
	for (let i = 0; i < 80; i++) frame();
	hold('marker', new THREE.Vector3(0, 0.08, 0), 20);
	assert.ok(x.mode === 'walk' && fan.mode === 'home' && fan.selected?.slot.name === 'marker' && slot('marker').spin.angle > 0, `inside, tools on the left: the marker turns (${x.mode}, ${fan.mode})`);
});

test('C5.3 (the user approved, 28 Nov): at the centre\'s edge a grip takes the selected tool only; while the tools fly or one glides home, or with the card open, nothing is selected and a grip is spent', async () => {
	const { x, press, frame, hands } = await setup();
	const fan = x.fan, L = hands.left, R = hands.right;
	L.grip.visible = R.grip.visible = true;
	const slot = (name) => fan.slots.find((s) => s.name === name);
	const tipAt = (name, off) => {
		const at = fan.restWorld(fan.slots.indexOf(slot(name))).add(off);
		R.grip.rotation.set(0, 0, 0); R.grip.updateMatrixWorld(true);
		R.grip.position.add(x.rig.worldToLocal(at.clone()).sub(x.rig.worldToLocal(R.touch.tip.clone())));
		R.ray.position.copy(R.grip.position);
	};
	const hold = (name, off, n) => { for (let i = 0; i < n; i++) { tipAt(name, off); frame(); } };
	const grip = () => { press('right', 'grip'); frame(); press('right', 'grip', false); frame(); };
	const away = () => { R.grip.position.set(0.4, 0.8, 0.1); R.ray.position.copy(R.grip.position); };
	const atEdge = () => { L.grip.position.set(0.05, 1.2, -0.4); };
	const leftHome = () => { L.grip.position.set(-0.55, 1.2, -0.05); };
	leftHome(); away();
	for (let i = 0; i < 60; i++) frame();
	// At the edge, at rest: the meter selected, silently; a grip at it takes it.
	atEdge();
	for (let i = 0; i < 80; i++) frame();
	assert.ok(fan.mode === 'edge' && fan.still, 'the tools wait, still, at the centre\'s edge');
	hold('meter', new THREE.Vector3(0, 0.01, 0), 16);
	assert.equal(fan.selected?.slot.name, 'meter');
	grip();
	assert.equal(x.tools.held?.tool.name, 'meter', 'the grip took the selected tool at the edge');
	assert.deepEqual(fan.takes.at(-1), { ...fan.takes.at(-1), name: 'meter', selected: 'meter', still: true, mode: 'edge' }, 'counted as a take of the selected tool, the tools still');
	x.tools.putBack(); away();
	for (let i = 0; i < 40; i++) frame();
	// Flying home from the edge: nothing selected; a grip on a tool takes nothing, never the model, and stays spent.
	leftHome(); frame();
	let n = 0;
	for (; n < 40 && fan.still; n++) frame(); // (the glide home has begun)
	tipAt('camera', new THREE.Vector3(0, 0.01, 0)); frame();
	assert.ok(!fan.still && !fan.selected, `flying: nothing selected (still ${fan.still}, ${fan.selected?.slot.name})`);
	const takes = fan.takes.length;
	press('right', 'grip'); frame();
	assert.ok(!x.tools.held && !x.modes.dollhouse.grab, 'a grip while they fly takes nothing, and never the model');
	for (let i = 0; i < 80; i++) { tipAt('camera', new THREE.Vector3(0, 0.01, 0)); frame(); } // (held through the glide: they come to rest under it)
	assert.ok(fan.still && !x.tools.held && fan.takes.length === takes, 'the grip held through the glide is spent: it takes nothing once they rest');
	press('right', 'grip', false); frame();
	grip();
	assert.equal(x.tools.held?.tool.name, 'camera', 'let go and grip again: it takes the selected tool');
	// A tool gliding home: nothing selected, a grip takes nothing.
	x.tools.putBack(); frame();
	assert.ok(fan.slots.some((s) => s.glide) && !fan.selected && !fan.mayTake(), 'a tool gliding home: no selection, no take');
	away();
	for (let i = 0; i < 40; i++) frame();
	// With the Settings card open, the card owns both hands (§12.2): no selection.
	x.ui.openMenu();
	for (let i = 0; i < 10; i++) frame();
	assert.ok(x.boardOpen, 'the card is open');
	hold('meter', new THREE.Vector3(0, 0.01, 0), 16);
	assert.ok(!fan.selected && !fan.mayTake(), 'the card open: nothing selected');
	x.ui.closeMenu();
});

test('I5\'s reach lock asks K1\'s question (presence.md §9.3, §10.4): the main hand coming to the tools holds them over the tool hand held out in its area; a tip only near, or still, holds nothing; one hold lasts 3 s without a touch; the card ends it; inside, waiting tools stay under a hand coming to them as the head turns, and "ahead" holds', async () => {
	const { InteractionCheck } = await import('../js/interaction-check.js');
	const { x, frame, hands, go } = await setup();
	x.rules = new InteractionCheck(x);
	const fan = x.fan, L = hands.left, R = hands.right;
	L.grip.visible = R.grip.visible = true;
	const right = (p) => { R.grip.rotation.set(0, 0, 0); R.grip.position.copy(p); R.ray.position.copy(p); };
	L.grip.position.set(-0.55, 1.2, -0.05); right(new THREE.Vector3(-0.6, 0.8, 0.2));
	for (let i = 0; i < 60; i++) frame();
	const i5 = () => x.rules.breaches.filter((b) => b.id === 'I5').length;
	// The main hand's tip in front of the fan, `off` m nearer the eyes than its middle (in the rig): it comes by shrinking off.
	const near = (off) => { const at = x.rig.worldToLocal(fan.group.getWorldPosition(new THREE.Vector3())); right(at.add(new THREE.Vector3(0.02, -0.05, off))); };
	near(0.3);
	for (let i = 0; i < 10; i++) { near(0.3); frame(); }
	assert.ok(!fan.lock, 'a tip only near, not coming: no lock');
	// It comes in (2 cm a frame), then holds near while the left hand crosses into the right area, still coming slowly.
	for (let k = 0; k < 8; k++) { near(0.3 - k * 0.02); frame(); }
	assert.ok(fan.lock && fan.mode === 'home', `coming: the lock holds, the tools at home (lock ${fan.lock}, ${fan.mode})`);
	for (let k = 1; k <= 30; k++) { L.grip.position.set(-0.45 + k * 0.033, 1.2, -0.3 + k * 0.002); near(0.14 - k * 0.002); frame(); }
	const li = x.input.controllers.indexOf(L);
	assert.equal(x.areas.hands[li], 'right', 'the left hand is in the right area');
	assert.ok(fan.lock && fan.mode === 'home', 'held out to the hand coming to them: the tools stay over it (no slide)');
	assert.equal(x.rules.areaAt(fan.group.getWorldPosition(new THREE.Vector3()), x.headWorld()), 'right', 'the tools rest in the right area');
	assert.equal(i5(), 0, 'I5: carried over the tool hand under the reach lock is allowed');
	// The tip stops and draws back a little (near, not coming, not selecting): within 0.5 s the lock lets go, and they go to the centre's edge, the tip still near.
	for (let i = 0; i < 40; i++) { near(0.32); frame(); }
	assert.ok(!fan.lock && fan.reach, `the tip still, within reach: the lock gone after 0.5 s (reach ${fan.reach})`);
	for (let i = 0; i < 120; i++) { near(0.32); frame(); }
	const areaNow = () => x.rules.areaAt(fan.group.getWorldPosition(new THREE.Vector3()), x.headWorld());
	assert.ok(fan.reach && fan.mode === 'edge' && fan.rested && areaNow() !== 'right', `a tip only near holds nothing: waiting at the centre's edge (${fan.mode}, ${areaNow()})`);
	// 3 s at most: a tip that keeps creeping in front of the fan without touching (the fan hand held still) lets go by 3 s.
	right(new THREE.Vector3(-0.6, 0.8, 0.2)); L.grip.position.set(-0.55, 1.2, -0.05);
	for (let i = 0; i < 90; i++) frame();
	let on = 0;
	for (let i = 0; i < 300; i++) { near(0.3 - (i % 2) * 0.03); frame(); if (fan.lock) on++; }
	assert.ok(on > 0 && on <= Math.ceil(3 * 72) + 2, `one hold without a touch lasts 3 s at most (${on} frames held of 300)`);
	assert.ok(!fan.lock, 'after 3 s the lock is spent, the tip still there');
	// Coming again, then the hand turns to the Settings card while still near: it isn't reaching, the lock lets go.
	right(new THREE.Vector3(-0.6, 0.8, 0.2));
	for (let i = 0; i < 60; i++) frame();
	for (let k = 0; k < 8; k++) { near(0.3 - k * 0.02); frame(); }
	assert.ok(fan.lock, 'coming again: the lock');
	const at = R.grip.position.clone();
	x.ui.openMenu();
	right(at); frame();
	assert.ok(!fan.lock, 'the card open, the hand still near: the lock lets go');
	for (let i = 0; i < 120; i++) { right(at); frame(); }
	x.ui.closeMenu();
	right(new THREE.Vector3(-0.6, 0.8, 0.2)); L.grip.position.set(-0.55, 1.2, -0.05);
	for (let i = 0; i < 60; i++) frame();
	assert.equal(i5(), 0, `I5 never broke at the scale model: ${x.rules.breaches.filter((b) => b.id === 'I5').map((b) => `${b.t.toFixed(2)} ${b.why}`).join(' | ')}`);
	// Inside: the tools wait at the centre's edge, the main hand comes to them, the head turns left: they stay under the hand
	// while it comes, and "ahead" holds (build 345's D7: the body never follows while a hand comes to the tools).
	go('in');
	L.grip.position.set(0.0, 1.2, -0.4); // (the left hand in the middle: the tools wait at the edge)
	for (let i = 0; i < 120; i++) frame();
	assert.ok(fan.mode === 'edge' && fan.rested, 'inside, waiting at the centre\'s edge');
	const held = fan.group.getWorldPosition(new THREE.Vector3()), bodyWas = x.body.yaw;
	for (let k = 1; k <= 60; k++) { x.camera.rotation.set(0, k * 0.02, 0); x.camera.updateMatrix(); near(0.3 - k * 0.003); frame(); } // (the head turns 69° left, the tip coming 3 mm a frame)
	assert.ok(fan.lock && fan.group.getWorldPosition(new THREE.Vector3()).distanceTo(held) < 0.01, `under the hand coming to them they stay put (lock ${fan.lock})`);
	assert.ok(Math.abs(x.body.yaw - bodyWas) < 1e-9, `D7: the body held while the hand comes to the tools (${x.body.yaw})`);
	assert.equal(i5(), 0, `I5: allowed while the lock holds: ${x.rules.breaches.filter((b) => b.id === 'I5').map((b) => `${b.t.toFixed(2)} ${b.why}`).join(' | ')}`);
	right(new THREE.Vector3(-0.6, 0.8, 0.2));
	for (let i = 0; i < 120; i++) frame();
	assert.ok(!fan.lock && fan.mode === 'edge' && fan.rested && areaNow() !== 'right', `the reach over: back to the centre's edge (${fan.mode}, ${areaNow()})`);
	assert.equal(i5(), 0, 'I5 never broke');
	x.camera.rotation.set(0, 0, 0); x.camera.updateMatrix();
});

test('selecting before pointing (the Designer, 28 Nov): while a controller\'s tip selects a tool, its laser stands aside (no beam, no hover, the trigger presses nothing) and a grip takes the tool; the tip moved away, the laser and its hover come back', async () => {
	const { x, press, frame, hands } = await setup();
	const d = x.modes.dollhouse, fan = x.fan, L = hands.left, R = hands.right;
	L.grip.visible = R.grip.visible = true;
	L.grip.position.set(-0.55, 1.2, -0.05);
	const slot = (name) => fan.slots.find((s) => s.name === name);
	const door = d.doors.keys.get('in');
	// The tip at the tool (grip), the laser from there through Walk in → (ray), as a controller held at the tools may point.
	const place = (tipAt) => {
		R.grip.rotation.set(0, 0, 0); R.grip.updateMatrixWorld(true);
		R.grip.position.add(x.rig.worldToLocal(tipAt.clone()).sub(x.rig.worldToLocal(R.touch.tip.clone())));
		x.scene.updateMatrixWorld(true);
		const from = R.touch.tip.clone(), at = door.face.getWorldPosition(new THREE.Vector3());
		R.ray.position.copy(x.rig.worldToLocal(from.clone()));
		R.ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), at.clone().sub(from).normalize());
	};
	for (let i = 0; i < 60; i++) frame();
	const camAt = () => fan.restWorld(fan.slots.indexOf(slot('camera'))).add(new THREE.Vector3(0, 0.01, 0));
	for (let i = 0; i < 30; i++) { place(camAt()); frame(); }
	assert.equal(fan.selected?.slot.name, 'camera', 'the tip selects the camera');
	assert.ok(!R.line.visible && !d.doors.hover?.[R.index]?.k, `the laser stands aside: no beam (${R.line.visible}), no hover on the door it crosses (${d.doors.hover?.[R.index]?.k?.slot})`);
	assert.equal(R.claim.trigger, 'fan', 'its trigger is the fan\'s while it selects');
	press('right', 'trigger'); for (let i = 0; i < 5; i++) { place(camAt()); frame(); } press('right', 'trigger', false); for (let i = 0; i < 5; i++) { place(camAt()); frame(); }
	assert.ok(x.mode === 'dollhouse' && !x.layerFx, 'the trigger presses nothing: no Walk in');
	press('right', 'grip'); frame(); press('right', 'grip', false); frame();
	assert.equal(x.tools.held?.tool.name, 'camera', 'the grip takes the selected tool');
	x.tools.putBack();
	for (let i = 0; i < 40; i++) frame();
	// The tip moves away (past the selection's let-go), the laser still on the door: the beam and the hover come back.
	const away = camAt().add(new THREE.Vector3(0.25, -0.15, 0.1));
	for (let i = 0; i < 30; i++) { place(away); frame(); }
	assert.ok(!fan.selected && R.line.visible && d.doors.hover?.[R.index]?.k === door, `away from the tools: the laser is back on the door (${R.line.visible}, ${d.doors.hover?.[R.index]?.k?.slot})`);
	// A trigger already held on the door when the selection begins keeps it: no press lost or invented.
	press('right', 'trigger'); frame();
	for (let i = 0; i < 20; i++) { place(camAt()); frame(); }
	assert.ok(fan.selected && R.claim.trigger !== 'fan', 'held from before the selection: the door keeps the trigger');
	press('right', 'trigger', false); frame(); frame();
	assert.ok(R.claim.trigger === 'fan' || x.layerFx, 'let go: the laser stands aside from then on (or the door took its press)');
});

test('the open card owns both hands (§12.2, step 7(d), the Designer\'s ruling): a grip at the model closes the card, grabs nothing and is spent until let go; the next grip grabs', async () => {
	const { x, press, frame, hands } = await setup();
	const d = x.modes.dollhouse, R = hands.right;
	hands.left.grip.visible = R.grip.visible = true;
	hands.left.grip.position.set(-0.55, 1.2, -0.05);
	R.grip.position.set(0.1, 1.0, -0.6); R.ray.position.copy(R.grip.position);
	for (let i = 0; i < 20; i++) frame();
	x.ui.openMenu(); for (let i = 0; i < 5; i++) frame();
	assert.ok(x.boardOpen && R.claim.grip === 'card', `the card open: the grip is the card's (${R.claim.grip})`);
	press('right', 'grip'); frame();
	assert.ok(!x.boardOpen && !d.grab, 'the grip closes the card and grabs nothing');
	for (let i = 0; i < 10; i++) frame();
	assert.ok(!d.grab && R.mask.grip, 'held on, it stays spent (Blocked until let go): still no grab');
	press('right', 'grip', false); frame();
	assert.ok(!R.mask.grip, 'let go: it counts again');
	press('right', 'grip'); frame(); frame();
	assert.ok(d.grab?.c === R, 'the next grip grabs the model');
	press('right', 'grip', false); for (let i = 0; i < 5; i++) frame();
});

test('debugging aids (the architecture re-score, 27 Nov): ?log notes who owns a button, a hand\'s area and the hand\'s keys as they change, and warnings; ?hands shows a controller\'s owners and the keys\' state; ?off= switches one feature off', async () => {
	const { DEV } = await import('../js/dev.js');
	const { DevLog, ownership, changes } = await import('../js/dev-log.js');
	const { controllerReadoutText, keysReadoutText } = await import('../js/hand-readout.js');
	const { Pause } = await import('../js/pause.js');
	assert.deepEqual(changes({ 'R trigger': null, keys: 'over the hand' }, { 'R trigger': 'ui', keys: 'over the hand' }), ['R trigger: — → ui'], 'only what changed');
	const { x, frame, hands } = await setup();
	const own = { warn: console.warn, error: console.error };
	try {
		console.warn = console.error = () => {}; // (the log passes them on: kept quiet here)
		x.devLog = new DevLog(x);
		hands.left.grip.visible = hands.right.grip.visible = true;
		hands.right.grip.position.set(0.5, 1.1, -0.15); hands.left.grip.position.set(-0.55, 1.2, -0.05);
		for (let i = 0; i < 10; i++) frame();
		x.tools.take(x.fan.meter, hands.right);
		for (let i = 0; i < 3; i++) frame();
		console.warn('a test warning');
		const text = x.devLog.lines.join('\n');
		assert.ok(/R trigger: — → tool/.test(text) && /keys: — → (over the hand|waiting at the edge)/.test(text), `the claims and the keys as they changed:\n${text}`);
		assert.ok(/warning: a test warning$/.test(x.devLog.lines.at(-1)) && x.devLog.lines.length <= 8 && x.devLog.mesh.visible, 'a warning, the last 8 lines, the card shown');
		assert.ok('R area' in ownership(x), 'the areas watched');
		// ?hands: a controller's owners; the keys' line.
		assert.match(controllerReadoutText(x, hands.right), /^R · trigger tool · grip tool · A tool · B — · stick —$/);
		x.ui.wrist.group.visible = true; // (gone with the meter held, D1: the line as it reads when shown)
		assert.match(keysReadoutText(x.ui.wrist), /^keys · (over the hand|waiting at the edge)/);
		x.handleEnd();
		assert.ok(!x.devLog.mesh.visible && x.devLog.lines.length === 0, 'the session ends: the card hidden, the log emptied');
	} finally { console.warn = own.warn; console.error = own.error; }
	// ?off=: one feature off.
	const { x: y, frame: f, hands: h } = await setup();
	h.left.grip.visible = h.right.grip.visible = true;
	h.right.grip.position.set(0.5, 1.1, -0.15); h.left.grip.position.set(-0.55, 1.2, -0.05);
	try {
		DEV.off.add('tools');
		for (let i = 0; i < 20; i++) f();
		assert.ok(!y.fan.group.visible && y.input.controllers.every((c) => c.claim.grip === null), '?off=tools: no fan, nothing claims a grip for it');
		DEV.off.delete('tools');
		const bare = Object.create(null); console.warn = console.error = () => {}; const dl = new DevLog(y);
		assert.doesNotThrow(() => console.error(bare), 'a prototype-less object: the wrapper never throws');
		console.warn = own.warn; console.error = own.error; void dl;
		DEV.off.add('tips');
		assert.equal(new Pause(y).tipsOn, false, '?off=tips: no tips');
		DEV.off.delete('tips'); DEV.off.add('portal');
		let ran = false; const was = y.portals.update; y.portals.update = () => { ran = true; };
		f();
		assert.ok(!ran, '?off=portal: the portal never runs');
		y.portals.update = was;
	} finally { DEV.off.clear(); }
});

test('recording and replay (docs/INTERACTION_RULES.md §16.3, §17 step 4): a session\'s input played back into a fresh app gives the same state changes, frame by frame', async () => {
	const { InteractionCheck } = await import('../js/interaction-check.js');
	const { Recorder, Player, RECORD } = await import('../js/record.js');
	// The recording: two controllers arrive, move, the right grip grabs the model and lets go, the left goes out of sight and back.
	const { x, frame, press, hands } = await setup();
	for (const c of x.input.controllers) { const src = c.source; src.profiles = ['oculus-touch-v3']; src.targetRayMode = 'tracked-pointer'; c.ray.dispatchEvent({ type: 'connected', data: src }); } // (as three.js announces a session's sources)
	x.rules = new InteractionCheck(x); x.recorder = new Recorder(x); x.recorder.begin();
	const at = (c, p) => { c.grip.position.set(...p); c.grip.updateMatrix(); c.ray.position.set(...p); c.ray.updateMatrix(); }; // (as three.js sets a source's matrices each frame)
	for (let i = 0; i < 90; i++) {
		at(hands.left, [-0.45 + 0.001 * Math.sin(i / 5), 1.2, -0.3]);
		at(hands.right, [0.35 - 0.002 * i, 1.2, -0.3 - 0.001 * i]);
		press('right', 'grip', i >= 20 && i < 50);
		hands.left.grip.visible = !(i >= 60 && i < 70);
		frame(i % 7 ? 1 / 72 : 1 / 36); // (an uneven frame now and then: the replay keeps each frame's own time step)
	}
	x.recorder.end();
	const file = JSON.parse(JSON.stringify(x.recorder.result)); // (through a file: plain data only)
	assert.equal(file.version, RECORD.VERSION);
	assert.ok(file.frames.length === 90 && file.rules.log.some((l) => /R \w+ → grabbing/.test(l)) && file.rules.log.some((l) => /grabbing → \w+/.test(l)), `the recording saw the grab:\n${file.rules.log.join('\n')}`);
	assert.ok(file.frames.every((f) => f.src.length === 2 && f.head.length === 16) && file.frames[20].src[1].gp.b[1][0] === 1, 'each frame: the head, both entries, the grip down from frame 20');
	// The replay: a fresh app, its input from the file, frame by frame (its own time steps ignored).
	const { x: y, frame: f2 } = await setup();
	y.rules = new InteractionCheck(y);
	const realNow = performance.now;
	let done = false;
	y.player = new Player(y, file, () => { done = true; });
	for (let i = 0; i < 200 && !done; i++) f2(1 / 90);
	assert.ok(done && !y.player && performance.now === realNow, 'played to its end, and the clock is the real one again');
	assert.deepEqual(y.rules.log, file.rules.log, 'the same state changes at the same moments');
	assert.ok(y.input.controllers.every((c) => c.source?.replay), 'the stand-in sources stay connected until the session ends');
	assert.throws(() => new Player(y, { version: 99, frames: [] }), /version 99/, 'a recording from another format is refused');
	assert.deepEqual(JSON.parse(x.recorder.parts().join('')), file, 'the page\'s file, written frame by frame, is the same recording');
});

test('a recording\'s size (the Tester\'s finding on step 4a): ten minutes of two bare hands at 72 fps keep at most RECORD.BYTES of input, about 2 minutes; its file, written frame by frame, stays under 48 MB', async () => {
	const { Recorder, RECORD, unpack } = await import('../js/record.js');
	const M = () => ({ matrix: new THREE.Matrix4(), visible: true });
	const names = ['wrist', ...Array.from({ length: 24 }, (_, i) => `joint-${i}`)];
	const hand = (hd) => { const joints = {}; for (const n of names) joints[n] = { visible: true, position: new THREE.Vector3(0.1, 1.2, -0.3), quaternion: new THREE.Quaternion(), jointRadius: 0.008 };
		return { source: { hand: new Map(), handedness: hd, profiles: ['generic-hand'], targetRayMode: 'tracked-pointer', gamepad: null }, ray: M(), grip: M(), hand: { visible: true, joints } }; };
	const xr = { camera: { matrix: new THREE.Matrix4() }, viewerMatrix: () => new THREE.Matrix4(), input: { controllers: [hand('left'), hand('right')] }, renderer: { xr: {} }, rules: null, pendingRecentre: false, hidden: false };
	const rec = new Recorder(xr);
	rec.begin();
	for (let i = 0; i < 72 * 600; i++) {
		for (const c of xr.input.controllers) for (const j of Object.values(c.hand.joints)) j.position.x = 0.1 + 0.00002 * (i % 50); // (the values change every frame, as a hand's do)
		xr.camera.matrix.elements[13] = 1.6 + 0.00001 * (i % 30);
		rec.capture(1 / 72);
	}
	const kept = rec.frames.length, seconds = kept / 72;
	assert.ok(rec.bytes <= RECORD.BYTES && seconds > 100 && seconds < 200, `${(rec.bytes / 2 ** 20).toFixed(1)} MB kept: ${kept} frames, ${seconds.toFixed(0)} s`);
	const one = unpack(rec.frames.at(-1));
	assert.ok(one.src[1].j['joint-3'][0] === xr.input.controllers[1].hand.joints['joint-3'].position.x && one.head[13] === xr.camera.matrix.elements[13], 'packed and unpacked: the same numbers, as rounded');
	// Float32 keeps 0.01 mm only under about 128 m: what is recorded is in the headset's tracking space (a play area), never the home's.
	// The freshness rule's 0.01 mm step (js/interaction.js STALE.MOVE) survives at 0, 50 and 100 m; the times are kept as they were (64 bits).
	for (const far of [0, 50, 100]) {
		const f = { at: 3600.123456789, dt: 1 / 72, now: 86400.123456789, hidden: false, recentre: false, head: Array(16).fill(0), view: null, src: [] };
		const a = unpack(rec.pack({ ...f, head: Object.assign(Array(16).fill(0), { 12: far + 0.00001 }) })), b = unpack(rec.pack({ ...f, head: Object.assign(Array(16).fill(0), { 12: far + 0.00002 }) }));
		assert.ok(a.head[12] === far + 0.00001 && b.head[12] === far + 0.00002 && a.now === f.now && a.at === f.at && a.dt === f.dt, `${far} m: a 0.01 mm step kept (${a.head[12]}, ${b.head[12]}), the times exact`);
	}
	rec.end();
	const size = rec.parts().reduce((n, part) => n + part.length, 0);
	assert.ok(size < 48 * 2 ** 20, `its file: ${(size / 2 ** 20).toFixed(1)} MB`);
});

test('Enter VR\'s first frame (found by step 4a\'s replay): the head is the session\'s own before anything reads it; with no viewer pose yet, no areas, no tools, no keys', async () => {
	const { x, frame, hands } = await setup();
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.3, 1.1, -0.3); hands.right.grip.position.set(0.3, 1.1, -0.3);
	// As Enter VR leaves it: three.js has not drawn yet, so the camera still holds the 2D page's orbit view, metres away.
	x.headLive = false; x.fan.reset(); x.ui.wrist.reset();
	x.camera.position.set(5, 8.4, 6.3); x.camera.lookAt(0, 0, 0); x.camera.updateMatrix();
	x.viewerMatrix = () => null; // (no viewer pose yet)
	frame();
	assert.ok(!x.headLive && x.areas === null && !x.fan.group.visible && x.fan.pos === null && !x.ui.wrist.group.visible, 'no head of the session\'s yet: no areas, the tools and the keys wait unshown');
	// The first viewer pose: it goes into the camera this frame, so nothing is placed from the page's view.
	const head = new THREE.Matrix4().makeTranslation(0, 1.6, 0);
	x.viewerMatrix = () => head.clone();
	let far = 0;
	for (let i = 0; i < 40; i++) { frame(); if (x.fan.pos) far = Math.max(far, x.fan.pos.distanceTo(x.headWorld())); }
	assert.ok(x.headLive && new THREE.Vector3().setFromMatrixPosition(x.camera.matrix).distanceTo(new THREE.Vector3(0, 1.6, 0)) < 1e-6, 'the camera holds the head (its pose in the rig) from the first frame with a pose');
	assert.ok(x.fan.group.visible && far < 0.8, `the tools placed from the head and the hand, never from the page's view (at most ${far.toFixed(2)} m from the eyes)`);
	x.handleEnd();
	assert.equal(x.headLive, false, 'leaving VR: the next session waits for its own head again');
});

test('the rulebook\'s watch, the Tester\'s review of steps 2-3: the log keeps the first frame, the watch follows the ladder, a breach says where and when', async () => {
	const { InteractionCheck } = await import('../js/interaction-check.js');
	const { DevLog } = await import('../js/dev-log.js');
	const { x, frame, hands } = await setup();
	const own = { warn: console.warn, error: console.error };
	try {
		console.warn = console.error = () => {};
		x.devLog = new DevLog(x); x.rules = new InteractionCheck(x);
		x.devLog.all = ['a line from the last session'];
		// The session's first frame: the watch runs before the log's update(); its lines (S1's moment) stay, the last session's go.
		frame();
		assert.ok(!x.devLog.all.includes('a line from the last session') && x.devLog.all.some((l) => /absent → arriving/.test(l)), `the first frame kept:\n${x.devLog.all.join('\n')}`);
		// §4's ladder, with selecting before pointing (the Designer, 28 Nov: while a controller's tip selects a tool its laser stands
		// aside): a selected tool before the laser on a key or the card (rung 4) or on the model (6).
		const d = x.modes.dollhouse, R = hands.right;
		x.fan.selected = { slot: x.fan.slots[0], rival: null, since: 0 }; const was = x.fan.hands; x.fan.hands = () => ({ take: R });
		d.markers[R.index] = Object.assign(d.markers[R.index] ?? {}, { visible: true });
		assert.deepEqual(x.rules.seen(R).doing.filter((s) => s === 'selecting' || s === 'pointing'), ['selecting', 'pointing'], 'a tool in reach ranks over the laser on a room');
		R.claim.trigger = 'key';
		assert.deepEqual(x.rules.seen(R).doing.filter((s) => s === 'selecting' || s === 'pointing'), ['selecting', 'pointing'], 'a tool selected ranks over the laser on a key or the card too');
		R.claim.trigger = null; d.markers[R.index].visible = false; x.fan.selected = null; x.fan.hands = was;
		// A breach says where it came from (the emulator's step, the head, the hands, the tools), and its log line names its clock.
		globalThis.__step = 'the test\'s step';
		x.rules.checkInvariants({ phase: 'normal', hands: [{ side: 'R', atOnce: 'holding and grabbing at once' }], placed: [], tools: [], fan: null, card: null, covered: null });
		const b = x.rules.breaches.at(-1);
		assert.ok(b.id === 'I4' && b.where.step === 'the test\'s step' && b.where.head.length === 3 && b.where.hands.length === 2 && b.where.hands.every((h) => h.at?.length === 3), JSON.stringify(b.where));
		assert.match(x.devLog.all.at(-1), /^[0-9.]+ s  rules: I4 R holding and grabbing at once \(frame time [0-9.]+ s\)$/, 'two clocks, labelled');
	} finally { console.warn = own.warn; console.error = own.error; delete globalThis.__step; }
});

test('the rulebook watches (docs/INTERACTION_RULES.md §17, step 2): ordinary use breaks no rule; a picture that does is caught', async () => {
	const { InteractionCheck } = await import('../js/interaction-check.js');
	const { x, frame, press, hands, settle } = await setup();
	x.rules = new InteractionCheck(x);
	frame();
	hands.left.grip.position.set(-0.55, 1.2, -0.05); hands.right.grip.position.set(0.5, 1.1, -0.15); // (moved since they arrived: proved, §12.1)
	for (let i = 0; i < 10; i++) frame();
	assert.deepEqual(x.rules.hands.map((h) => h.state), ['free', 'free'], 'two controllers, moved since they arrived: free');
	// Grab the model with the right grip, let go.
	press('right', 'grip'); frame(); frame();
	assert.equal(x.rules.hands[1].state, 'grabbing');
	press('right', 'grip', false); for (let i = 0; i < 5; i++) frame();
	assert.equal(x.rules.hands[1].state, 'free');
	// A tool in hand, then walk in and back.
	x.rules.skip(hands.right); x.tools.take(x.fan.meter, hands.right); frame(); frame(); // (a shortcut: a real take goes through the selection)
	assert.equal(x.rules.hands[1].state, 'holding');
	x.tools.putBack(); frame();
	x.menuAction('in'); settle(); x.menuAction('back'); settle();
	for (let i = 0; i < 5; i++) frame();
	assert.deepEqual(x.rules.broken, [], `no disagreement:\n${x.rules.broken.join('\n')}`);
	// A picture that breaks the rules: the hand holding a tool also grabbing the model.
	x.rules.skip(hands.right); x.tools.take(x.fan.meter, hands.right);
	x.modes.dollhouse.grab = { c: hands.right };
	x.rules.update(1 / 72);
	x.modes.dollhouse.grab = null; x.tools.putBack();
	assert.ok(x.rules.broken.some((l) => /R holding and grabbing at once$/.test(l)), x.rules.broken.join('\n'));
	// A controller seen again (a new source, as after it reconnects) that has not moved since: arriving, never acting (§12.1;
	// the proof is the rulebook's, kept by js/xr-input.js since 7(g): the watch reads it). No laser, no pointing, no grab.
	const r = x.rules = new InteractionCheck(x);
	for (const c of [hands.left, hands.right]) c.source = { ...c.source };
	frame();
	assert.ok(r.hands.every((h) => h.state === 'arriving'), `seen again, neither controller has proved itself yet: ${r.hands.map((h) => h.state)}`);
	assert.ok(!hands.left.line.visible && !hands.right.line.visible && !x.input.pointers().length, 'not yet proved: no laser, and nothing points');
	for (let i = 0; i < 5; i++) frame();
	assert.ok(r.hands.every((h) => h.state === 'arriving') && !x.modes.dollhouse.grab, 'still: still arriving');
	hands.right.grip.position.x += 0.01; frame();
	assert.ok(r.hands[1].state !== 'arriving' && r.hands[0].state === 'arriving' && hands.right.line.visible && !hands.left.line.visible, 'the right one moved: proved, its laser back; the left still waits');
	hands.left.grip.position.x -= 0.01; frame();
	assert.ok(r.hands.every((h) => h.state !== 'arriving') && hands.left.line.visible, 'both moved: both proved');
	// Connected again with the very same source (a new session: the runtime may hand back the object it had): it proves itself anew.
	hands.left.ray.dispatchEvent({ type: 'connected', data: hands.left.source }); frame();
	assert.ok(['absent', 'arriving'].includes(r.hands[0].state) && !hands.left.proved && !hands.left.line.visible, `connected again: not yet real (${r.hands[0].state}), whatever it proved before`);
	assert.ok(!hands.left.touch.tracked, 'not yet real: its tip touches nothing either');
	// In a move the mode waits: a hand that leaves takes its room's marker with it; a fresh hand's stays (the fuzz, 7(g)).
	const d = x.modes.dollhouse;
	d.markers[0].visible = d.markers[1].visible = true;
	d.dropStale();
	assert.ok(!d.markers[0].visible && d.markers[1].visible, 'the left (not yet real) loses its marker; the right keeps its own');
	d.markers[1].visible = false;
	assert.deepEqual(r.broken, [], `nothing acted before it was proved:\n${r.broken.join('\n')}`);
});

test('the rulebook\'s invariants (§17, step 3): under Meta\'s menu nothing of ours is drawn (I17); a breach is noted once, with the state changes before it', async () => {
	const { InteractionCheck } = await import('../js/interaction-check.js');
	const { x, frame, hands } = await setup();
	x.rules = new InteractionCheck(x);
	frame();
	hands.left.grip.position.set(-0.55, 1.2, -0.05); hands.right.grip.position.set(0.5, 1.1, -0.15);
	for (let i = 0; i < 10; i++) frame();
	x.setHidden(true);
	for (let i = 0; i < 5; i++) frame();
	x.setHidden(false);
	for (let i = 0; i < 5; i++) frame();
	assert.deepEqual(x.rules.broken, [], `nothing breached:\n${x.rules.broken.join('\n')}`);
	// A laser left on under the menu: I17, noted once however long it lasts.
	x.setHidden(true);
	hands.right.ray.visible = hands.right.line.visible = true; // (as if left on: setHidden hides the ray)
	for (let i = 0; i < 5; i++) frame();
	x.setHidden(false);
	const b = x.rules.breaches.filter((e) => e.id === 'I17');
	assert.ok(b.length === 1 && /a laser/.test(b[0].why) && Array.isArray(b[0].before), JSON.stringify(x.rules.breaches));
});

test('S11, one hand, one input shown: a frame time that steps back (the page\'s clock and the session\'s at Enter VR) never draws a hand beside its controller; I19 catches a hand and a controller drawn for one side', async () => {
	const { InteractionCheck } = await import('../js/interaction-check.js');
	const { frameStep } = await import('../js/xr.js');
	assert.deepEqual([frameStep(-0.6), frameStep(NaN), frameStep(1 / 72), frameStep(3)], [0, 0, 1 / 72, 0.1], 'the headset\'s frame time: never backwards, never more than 0.1 s');
	const { x, frame, hands } = await setup();
	x.rules = new InteractionCheck(x);
	frame();
	hands.left.grip.position.set(-0.55, 1.2, -0.05); hands.right.grip.position.set(0.5, 1.1, -0.15);
	for (let i = 0; i < 5; i++) frame();
	// The clock steps back 0.6 s (the emulator's shifted session clock after its steady stick walk; once 2 runs in 4).
	x.frame(-0.6);
	for (let i = 0; i < 9; i++) x.frame(1 / 72);
	assert.ok(x.handViews.every((v) => !v.group.visible && v.alpha === 0), `no hand drawn for a controller: alpha ${x.handViews.map((v) => v.alpha)}`);
	assert.ok(x.handViews.every((v) => { v.update(-0.6); return v.alpha === 0 && !v.group.visible; }), 'a hand view\'s fade never grows backwards, even stepped alone');
	assert.deepEqual(x.rules.breaches.filter((b) => b.id === 'I19'), [], 'I19 kept');
	assert.deepEqual({ ...x.clock, where: undefined }, { back: 1, atEntry: 1, elsewhere: 0, long: 0, where: undefined }, 'the held step is counted, at the session\'s first frame() (setup steps with update())');
	x.frame(-0.05);
	assert.deepEqual({ ...x.clock, where: x.clock.where.map((w) => w.frame) }, { back: 2, atEntry: 1, elsewhere: 1, long: 0, where: [11] }, 'a step back past the first frame: counted elsewhere (the emulator fails on it)');
	const seen = [], safe = x.safety.frame.bind(x.safety);
	x.safety.frame = (dt, run) => { seen.push(dt); safe(dt, run); };
	x.player = { done: false, step: () => 1 / 72 }; x.frame(-5);
	assert.equal(x.clock.back, 2, 'a recording playing back has its own clock (js/record.js): its steps are not the headset\'s');
	assert.deepEqual(seen, [0], 'under a player too, the frame time is held before anything sees it (only the count is skipped)');
	x.player = null; delete x.safety.frame;
	// What the recorder keeps is the held time step, so a replay never hands back a step below 0.
	const { Recorder } = await import('../js/record.js');
	x.recorder = new Recorder(x); x.recorder.begin();
	x.frame(-0.6); x.frame(1 / 72);
	x.recorder.end();
	assert.deepEqual(x.recorder.result.frames.map((f) => f.dt), [0, 1 / 72], 'recorded: 0 for the step back, then 1/72');
	x.recorder = null;
	// The other edge: a 5 s stall moves a fade by 0.1 s's worth at most.
	const { HAND } = await import('../js/theme.js');
	x.handViews[1].alpha = 1;
	x.frame(5);
	assert.ok(Math.abs(x.handViews[1].alpha - (1 - 0.1 / HAND.fade)) < 1e-9 && x.clock.long === 1, `a 5 s frame fades a hand by 0.1 s's worth: alpha ${x.handViews[1].alpha}`);
	for (let i = 0; i < 20; i++) x.frame(1 / 72);
	// Forced: the left hand's view drawn beside its drawn controller for 0.5 s: I19, once. (In Node the pretend controllers start hidden.)
	const pad = hands.left;
	for (let i = 0; i < 36; i++) { pad.grip.visible = pad.body.visible = true; x.handViews[0].alpha = 1; x.handViews[0].group.visible = true; x.rules.update(1 / 72); }
	const b = x.rules.breaches.filter((e) => e.id === 'I19');
	assert.ok(b.length === 1 && /left side/.test(b[0].why), JSON.stringify(x.rules.breaches.map((e) => `${e.id} ${e.why}`)));
	x.handViews[0].hide(); x.rules.update(1 / 72);
	// A timer per side (the Tester's nit): both sides doubled 0.2 s, then the left clears: the right's 0.2 s more makes 0.4 s, caught.
	const right = hands.right, n0 = x.rules.breaches.filter((e) => e.id === 'I19').length;
	const show = (i, pad) => { pad.grip.visible = pad.body.visible = true; x.handViews[i].alpha = 1; x.handViews[i].group.visible = true; };
	for (let i = 0; i < 14; i++) { show(0, pad); show(1, right); x.rules.update(1 / 72); }
	x.handViews[0].hide();
	for (let i = 0; i < 14; i++) { show(1, right); x.rules.update(1 / 72); }
	const r = x.rules.breaches.filter((e) => e.id === 'I19').slice(n0);
	assert.ok(r.length === 1 && /right side for 0\.[34]/.test(r[0].why), JSON.stringify(r));
	x.handViews[1].hide();
});

test('a press held through a loss (S5, I14): the app reads it as let go until released and pressed again; the watch agrees, and catches the app when its block is broken', async () => {
	const { InteractionCheck } = await import('../js/interaction-check.js');
	for (const broken of [false, true]) {
		const { x, frame, hands } = await setup();
		x.rules = new InteractionCheck(x);
		if (broken) x.input.block = () => {}; // (the fuzz's XR_FUZZ_BREAK=block)
		frame();
		hands.left.grip.position.set(-0.55, 1.2, -0.05); hands.right.grip.position.set(0.5, 1.1, -0.15);
		for (let i = 0; i < 10; i++) frame();
		const R = hands.right, pad = R.source.gamepad;
		pad.buttons[0].pressed = true; frame(); // (the trigger down, then tracking lost with it held)
		R.ray.dispatchEvent({ type: 'disconnected' }); for (let i = 0; i < 5; i++) frame();
		R.ray.dispatchEvent({ type: 'connected', data: { gamepad: pad, handedness: 'right', profiles: [] } }); // (back, the trigger still down: js/xr-input.js's own 'connected')
		R.grip.position.x += 0.01;
		let read = false;
		for (let i = 0; i < 5; i++) { frame(); read ||= R.state.trigger || R.state.down.trigger; }
		const i14 = x.rules.breaches.filter((b) => b.id === 'I14');
		if (broken) { assert.ok(read && i14.length === 1 && /R trigger held from before/.test(i14[0].why), `the block skipped: read as pressed, and caught\n${JSON.stringify(i14)}`); continue; }
		assert.equal(read, false, 'back with the trigger down: never read as pressed');
		assert.equal(i14.length, 0, 'the watch agrees: nothing to catch');
		pad.buttons[0].pressed = false; frame();
		assert.equal(R.state.up.trigger, false, 'let go: no up edge either (it never went down)');
		pad.buttons[0].pressed = true; frame();
		assert.ok(R.state.trigger && R.state.down.trigger, 'pressed again: a press');
	}
});

test('build 326\'s B4, after build 345\'s D2: a line measured inside keeps one line and one label through visits; back at the scale model it shows as its line only, no label; inside again, its label', async () => {
	const { x, frame, go, hands } = await setup();
	const meter = x.fan.meter, c = hands.right;
	go('in'); for (let i = 0; i < 30; i++) frame();
	assert.equal(x.mode, 'walk');
	x.tools.take(meter, c); frame();
	meter.hit = x.centerer.localToWorld(new THREE.Vector3(0.5, 1, 0.5)); meter.trigger(c, 'down');
	meter.hit = x.centerer.localToWorld(new THREE.Vector3(2.2, 1, 0.5)); meter.trigger(c, 'down');
	x.tools.putBack(); for (let i = 0; i < 5; i++) frame();
	assert.ok(meter.marks.length === 1 && meter.labels.items.length === 1, 'inside: one line, one label');
	for (let visit = 0; visit < 3; visit++) { go('back'); for (let i = 0; i < 30; i++) frame(); go('in'); for (let i = 0; i < 30; i++) frame(); }
	go('back'); for (let i = 0; i < 30; i++) frame();
	assert.equal(x.mode, 'dollhouse');
	assert.ok(meter.marks.length === 1 && !!meter.linesMesh && meter.labels.items.length === 0 && !meter.labels.mesh.visible, `after three visits, at the scale model: its line, no label (${meter.marks.length}, ${meter.labels.items.length})`);
	assert.ok(!x.present['measure-labels'].on, 'presence: labels are inside\'s only');
	go('in'); for (let i = 0; i < 30; i++) frame();
	assert.ok(meter.labels.items.length === 1 && meter.labels.mesh.visible && meter.labels.mesh.geometry.drawRange.count === 6, 'inside again: one label, one quad');
});

test('build 326\'s D5: the ghost from the take at 20%, 35% once the magnet arms, each over 0.2 s; gone at once when its tool is back', async () => {
	const { ghostStep, GHOST } = await import('../js/tool-fan.js');
	assert.deepEqual([GHOST.held, GHOST.near, GHOST.fade], [0.2, 0.35, 0.2]);
	const s = { held: true, ghostOn: false, ghost: { material: { opacity: 0 }, visible: false } }, dt = 1 / 72;
	const run = (secs) => { for (let i = 0; i < Math.round(secs * 72); i++) s.ghostA = ghostStep(s, dt); };
	run(0.05); assert.ok(s.ghostA > 0 && s.ghostA < GHOST.held && s.ghost.visible, 'fading in');
	run(0.1); assert.ok(s.ghostA < GHOST.held - 0.03, `over 0.2 s, not quicker (0.15 s: ${(s.ghostA * 100).toFixed(0)}%; the Tester's review)`);
	run(0.3); assert.equal(s.ghostA, GHOST.held, 'at 20%');
	s.ghostOn = true; run(0.05); assert.ok(s.ghostA > GHOST.held && s.ghostA < GHOST.near, 'the magnet arms: brightening');
	run(0.3); assert.equal(s.ghostA, GHOST.near, 'at 35%');
	s.ghostOn = false; run(0.3); assert.equal(s.ghostA, GHOST.held, 'away again: back to 20%');
	s.held = false; s.ghostA = ghostStep(s, dt); assert.ok(s.ghostA === 0 && !s.ghost.visible, 'back in place: gone at once');
});

test('build 326\'s D6: the marker rests in the fan with its nib 45° down, its middle where it was; the camera and meter untilted; spun, it stays tilted', async () => {
	const { FAN_TILT } = await import('../js/tool-fan.js');
	const { x, frame } = await setup();
	frame();
	const fan = x.fan, s = fan.slots.find((k) => k.name === 'marker'), V = THREE.Vector3;
	assert.ok(Math.abs(FAN_TILT.marker + Math.PI / 4) < 1e-9 && !FAN_TILT.camera && !FAN_TILT.meter);
	for (const k of fan.slots) if (k.name !== 'marker') assert.ok(k.rest.quaternion.equals(new THREE.Quaternion()) && k.rest.position.x === 0 && k.rest.position.z === 0, `${k.name}: no tilt (only build 345's D6 raise)`);
	const nibDir = () => { s.object.updateWorldMatrix(true, false); return new V(0, 0, -1).transformDirection(s.object.matrixWorld).transformDirection(new THREE.Matrix4().copy(fan.group.matrixWorld).invert()); }; // (in the fan's own frame: the fan pitches to face you)
	const down = () => THREE.MathUtils.radToDeg(Math.asin(-nibDir().y));
	assert.ok(Math.abs(down() - 45) < 0.5, `the nib 45° down (${down().toFixed(1)}°)`);
	s.spin.angle = 1.2; fan.place(x.headWorld());
	assert.ok(Math.abs(down() - 45) < 0.5, `spinning about the vertical, still 45° down (${down().toFixed(1)}°)`);
	s.spin.angle = 0; fan.place(x.headWorld());
	// Its middle where it was: the tilt turns about the pen's own middle.
	const mid = () => { s.object.updateWorldMatrix(true, true); return new THREE.Box3().setFromObject(s.object, true).getCenter(new V()); };
	const { FAN_RAISE } = await import('../js/tool-fan.js');
	const tilted = mid(); const q = s.rest.quaternion.clone(), p = s.rest.position.clone();
	s.rest.quaternion.identity(); s.rest.position.set(0, FAN_RAISE.marker, 0); // (flat, with build 345's D6 raise: the tilt alone compared)
	const flat = mid(); s.rest.quaternion.copy(q); s.rest.position.copy(p);
	assert.ok(tilted.distanceTo(flat) < 0.005, `its middle stays (${(tilted.distanceTo(flat) * 1000).toFixed(1)} mm: the pivot is its box's middle; an axis-aligned box of a turned, uneven pen shifts a little)`);
});

test('build 345\'s D6: the marker rests 1.7 cm higher, the meter 7 mm (its ghost and its place with it, its tag where it was); turning while selected, at every 10°, no tool\'s drawn shape comes within 8 mm of its own name tag', async () => {
	const { FAN_RAISE } = await import('../js/tool-fan.js');
	const { x, frame } = await setup();
	frame();
	const fan = x.fan, V = THREE.Vector3;
	assert.deepEqual(FAN_RAISE, { marker: 0.017, meter: 0.007 });
	const m = fan.slots.find((k) => k.name === 'marker'), i = fan.slots.indexOf(m);
	assert.ok(m.ghost.parent === m.rest, 'its ghost rises with it (in its rest)');
	const place = fan.restWorld(i), flat = fan.group.localToWorld(fan.slotAt(i, new V()));
	assert.ok(Math.abs(fan.group.worldToLocal(place.clone()).y - fan.group.worldToLocal(flat.clone()).y - 0.017) < 1e-6, 'its touch and magnet place 1.7 cm up the fan');
	const lowest = (s) => { // (the drawn shape's lowest point in its place's own frame, which faces you)
		s.home.updateWorldMatrix(true, true);
		const inv = new THREE.Matrix4().copy(s.home.matrixWorld).invert(), v = new V();
		let y = Infinity;
		s.object.traverse((o) => { if (!o.isMesh || !o.geometry?.attributes.position) return; const pos = o.geometry.attributes.position, mw = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld); for (let k = 0; k < pos.count; k++) y = Math.min(y, v.fromBufferAttribute(pos, k).applyMatrix4(mw).y); });
		return y;
	};
	const bad = [];
	for (const s of fan.slots) {
		const tagTop = s.label.mesh.position.y + s.label.mesh.geometry.parameters.height * s.label.mesh.scale.y / 2;
		for (let deg = 0; deg < 360; deg += 10) {
			s.spin.angle = THREE.MathUtils.degToRad(deg); fan.place(x.headWorld());
			const gap = lowest(s) - tagTop;
			if (gap < 0.008) bad.push(`${s.name} at ${deg}°: ${(gap * 1000).toFixed(1)} mm`);
		}
		s.spin.angle = 0; fan.place(x.headWorld());
	}
	assert.deepEqual(bad, [], 'each tool clear of its tag by 8 mm at every angle of its turn');
});

test('build 326\'s D7: a bare hand\'s hint for the tool it holds, in use mode only; full until its first use (4 s at most), then quiet (60%, 1.5 s); none with a controller; never in photos', async () => {
	const { HINT, hintAlpha } = await import('../js/tool-hint.js');
	assert.deepEqual(HINT.words, { meter: 'Pinch: measure', marker: 'Pinch: draw' }, 'the camera\'s waits for B5');
	assert.ok(hintAlpha(0, 4) === 0 && Math.abs(hintAlpha(0.15, 4) - 0.5) < 1e-9 && hintAlpha(2, 4) === 1 && Math.abs(hintAlpha(4.15, 4) - 0.5) < 1e-9 && hintAlpha(4.31, 4) === 0, 'in 0.3 s, held, out 0.3 s');
	assert.ok(Math.abs(hintAlpha(1, 4, 0.15) - 0.5) < 1e-9, 'ended early: out over 0.3 s');
	const { x, frame, hands } = await setup();
	frame();
	const hint = x.toolHint, meter = x.fan.meter, c = hands.right;
	assert.ok(x.photoHidden.has(hint.label.mesh), 'never in photos');
	// A controller holding the meter in use mode: no hint.
	x.tools.take(meter, c); x.tools.held.mode = 'use'; hint.update(1 / 72);
	assert.ok(!hint.show && !hint.label.mesh.visible, 'a controller: no hint');
	x.tools.putBack(); hint.update(1 / 72);
	// A bare hand (pretend: the hint reads only who holds what, and its mode).
	const bare = { isHand: true };
	x.tools.held = { tool: meter, c: bare, mode: 'dock', pressed: false };
	hint.update(1 / 72);
	assert.ok(!hint.show, 'in the dock: no hint (a pinch does nothing there)');
	x.tools.held.mode = 'use';
	for (let i = 0; i < 72; i++) hint.update(1 / 72);
	assert.ok(hint.show && !hint.show.quiet && hint.label.text === 'Pinch: measure' && hint.label.mesh.material.opacity > 0.99, 'use mode: "Pinch: measure", full');
	x.tools.held.pressed = true; hint.update(1 / 72); x.tools.held.pressed = false;
	assert.ok(x.store.toolsUsed.has('meter'), 'its first pinch: used');
	for (let i = 0; i < 30; i++) hint.update(1 / 72);
	assert.ok(!hint.show && !hint.label.mesh.visible, 'and the hint has gone');
	x.tools.held.mode = 'dock'; hint.update(1 / 72); x.tools.held.mode = 'use'; hint.update(1 / 72);
	assert.ok(hint.show?.quiet && hint.show.hold === HINT.quiet, 'used once: quiet on the next entry');
	for (let i = 0; i < 40; i++) hint.update(1 / 72);
	assert.ok(Math.abs(hint.label.mesh.material.opacity - HINT.quietOpacity) < 1e-6, 'at 60%');
	for (let i = 0; i < 100; i++) hint.update(1 / 72);
	assert.ok(!hint.show, 'gone after 1.5 s');
	x.tools.held = null; x.store.start();
	assert.equal(x.store.toolsUsed.size, 0, 'a new session: fresh');
});

test('build 326\'s D4: the Settings card\'s Close key, an orange pill under its middle, 3 cm below, 1 cm nearer; it moves with the card; the laser and trigger close it; the card and key keep clear of the house as one', async () => {
	const { CLOSE_KEY, CLOSE_LIFT } = await import('../js/xr-ui.js');
	const { x, frame, hands } = await setup();
	frame();
	x.ui.openMenu(x.camera.matrix); frame();
	const card = x.ui.menu, key = x.ui.closeKey, g = card.mesh.geometry.parameters;
	assert.ok(card && key.group.parent === card.mesh && key.spec.look === 'primary' && key.spec.label === 'Close' && key.pill, 'hung under the open card: the primary pill, "Close"');
	assert.ok(Math.abs(key.group.position.y + g.height / 2 + CLOSE_KEY.below + CLOSE_KEY.size[1] / 2) < 1e-9 && key.group.position.x === 0 && Math.abs(key.group.position.z - CLOSE_KEY.nearer) < 1e-9, 'centred, 3 cm under the card, 1 cm nearer');
	assert.ok(x.photoHidden.has(key.group) && !card.hint, 'never in photos; no close line');
	assert.ok(Math.abs(CLOSE_LIFT - (CLOSE_KEY.below + CLOSE_KEY.size[1]) / 2) < 1e-9);
	// The laser on the key and the trigger: closed.
	const R = hands.right, at = key.group.getWorldPosition(new THREE.Vector3());
	R.grip.position.x += 0.01; frame(); // (in use: proved)
	R.ray.position.set(0.2, 1.3, -0.1); R.ray.updateMatrixWorld(true);
	R.ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), x.rig.worldToLocal(at.clone()).sub(R.ray.position).normalize()); R.ray.updateMatrixWorld(true);
	for (let i = 0; i < 20; i++) frame();
	assert.equal(x.ui.closePad.hover[R.index]?.k, key, 'the laser rests on Close');
	press('right', 'trigger'); frame(); press('right', 'trigger', false); frame();
	assert.ok(!x.ui.menu, 'Close: the card closed');
	function press(hand, b, v = true) { x.input.hands[hand].source.gamepad.buttons[{ trigger: 0 }[b]].pressed = v; }
});

test('strict presence, P1 (the scan of §4.7, 1): every interface root carries a presence id from the table, the plate too; and the watch (watching only) finds today\'s disagreements: the main hand\'s keys frozen through Walk in\'s zoom, the tools live under the open card; the pop and the fades agree with today\'s', async () => {
	const { PRESENCE_BY_ID } = await import('../js/presence.js');
	const { PAUSE } = await import('../js/pause.js');
	const { InteractionCheck } = await import('../js/interaction-check.js');
	const { x, frame, hands, go } = await setup();
	x.rules = new InteractionCheck(x);
	hands.left.grip.visible = hands.right.grip.visible = true;
	hands.left.grip.position.set(-0.1, 1.3, -0.45); hands.right.grip.position.set(0.3, 0.8, 0);
	const step = (n) => { for (let i = 0; i < n; i++) frame(); };
	step(30);
	x.rules.presence.counts = {}; x.rules.presence.lines = []; // (the pretend session starts lit, with no Enter VR under the veil: its first frames' fades are not findings)
	go('in'); step(30);
	go('back'); step(30);
	const missing = [...x.photoHidden].filter((o) => !PRESENCE_BY_ID[o.userData.presence]).map((o) => o.name || o.type);
	assert.deepEqual(missing, [], 'every root passed to hideFromPhotos has its presence id (a new element without one fails here)');
	assert.equal(x.plate.mesh.userData.presence, 'plate');
	for (const [id, roots] of x.presenceRoots) assert.ok(PRESENCE_BY_ID[id] && roots.length, `${id}: in the table`);
	assert.equal(PAUSE.SKIP_AFTER, 2.0, 'js/presence.js keeps the pause\'s SKIP_AFTER (2.0 s)');
	// P1 watches only: what it finds today is the presence design's findings, to fix in P3-P5 (counted, not yet zero).
	const counts = x.rules.presence.counts, lines = x.rules.presence.lines;
	assert.ok(counts['I-drawn keys'] >= 1 && lines.some((l) => /I-drawn keys: drawn, presence says not seen \(arriving\)/.test(l)), `found: the main hand's keys stay drawn, frozen, through Walk in's zoom (presence: going with the move) (${JSON.stringify(counts)})`);
	assert.ok(!Object.keys(counts).some((k) => /^I-sync (tools|keys|doors)$/.test(k) && lines.some((l) => l.includes(`${k}: live today, presence: appearing`))), `the pop and the fades agree with today's to a frame or two (${lines.filter((l) => /appearing/.test(l))})`);
	// Under the open card the tools are seen and inert (§1.2, U): today they still take a touch (a tick, a spin).
	x.ui.closeAll(); step(5);
	x.menuAction('settings'); step(10);
	assert.ok(x.boardOpen, '(the card open)');
	step(10);
	assert.ok(x.present.tools.seen && !x.present.tools.live && x.present.tools.why === 'under the card', 'presence: the tools under the card');
	assert.ok(!x.rules.liveToday('tools'), 'P3: inert under the card too (they read presence)');
	assert.ok(x.present.card.live && x.present.close.live && x.rules.liveToday('card'), 'the card and Close: live, both ways');
});

test('strict presence, P2: the pause\'s content (the tip, the floor rings, the practice arc, Skip, the demonstration hand) is in the scene exactly while a pause runs, never outside it (I-leak a); the room\'s name on arrival is the place\'s, and goes with its place', async () => {
	const { x, frame, hands } = await setup();
	const P = x.pause;
	P.tipsOn = true;
	hands.left.grip.visible = hands.right.grip.visible = true;
	for (const o of [P.group, P.floor, P.arc, P.skipGroup, P.demo.group]) {
		let a = o; while (a && a !== P.layer.rig && a !== P.layer.world) a = a.parent;
		assert.ok(a, `${o.name}: inside the pause's containers`);
	}
	const inScene = (o) => { for (let a = o; a; a = a.parent) if (a === x.scene) return true; return false; };
	let paused = 0, bad = [];
	const watch = (n) => { for (let i = 0; i < n; i++) { frame(); const p = !!P.fx?.pause, at = inScene(P.layer.rig) && inScene(P.layer.world); if (p) paused++; if (p !== at) bad.push(`${i}: pause ${p}, attached ${at}`); } };
	watch(20);
	x.menuAction('in'); watch(1200);
	assert.ok(paused > 72, `a pause ran (${paused} frames)`);
	assert.deepEqual(bad.slice(0, 5), [], 'attached exactly in the pause');
	assert.ok(!P.attached && x.mode === 'walk' && !P.fx, 'inside, the pause over: detached');
	// The arrival title: with no tip left, the room's name inside (the place's), gone at the next move.
	P.tipsOn = false;
	x.menuAction('back'); for (let i = 0; i < 600 && P.fx; i++) frame();
	x.menuAction('in'); for (let i = 0; i < 600 && P.fx; i++) frame();
	assert.ok(x.arrival.mesh.visible && x.arrival.text && x.mode === 'walk', `inside, no tip: the room's name (${x.arrival.text})`);
	assert.ok(!inScene(P.layer.rig), '(drawn by the place, the pause\'s content out of the scene)');
	x.menuAction('back'); frame();
	assert.ok(!x.arrival.mesh.visible, 'a move: it goes with its place');
	for (let i = 0; i < 600 && P.fx; i++) frame();
	assert.ok(!P.attached, 'back at the model: detached');
});

test('build 345\'s E2, the Designer\'s K1 (bounded): a tip coming to the keys, or at a key, holds them still: their own hand jumping (a bare hand hidden by the other) or lost moves, shrinks and fades nothing; the finger gone, they glide back over their hand. Without a contact, one hold lasts 3 s at most; a tip only near, and still, holds nothing', async () => {
	const { KEY_HOLD } = await import('../js/wrist-menu.js');
	assert.deepEqual(KEY_HOLD, { APPROACH: 0.02, APPROACH_T: 0.3, AFTER: 0.5, MAX: 3 });
	const { x, frame, hands } = await setup();
	const w = x.ui.wrist, L = hands.left, R = hands.right, V = THREE.Vector3;
	L.grip.visible = R.grip.visible = true;
	const rest = () => { R.grip.position.set(0.5, 1.1, -0.15); L.grip.position.set(-0.25, 1.1, -0.25); for (let i = 0; i < 90; i++) frame(); }; // (the right hand well out: the keys ride it, presence.md §10)
	rest();
	const back = () => w.keys.back.group.getWorldPosition(new V()), k = w.keys.back.group;
	const tipAt = (dz) => { k.updateMatrixWorld(true); const at = k.localToWorld(new V(0, 0, dz)); return x.rig.worldToLocal(at.sub(L.touch.tip.clone().sub(L.grip.getWorldPosition(new V())))); }; // (the grip where its tip is dz before ← Back's face)
	const come = (dz, secs) => { const from = L.grip.position.clone(), n = Math.round(secs * 72); for (let i = 0; i <= n; i++) { L.grip.position.lerpVectors(from, tipAt(dz), i / n); frame(); } };
	come(0.03, 0.5);
	assert.ok(w.reach, 'the left tip come to ← Back (3 cm before its face): the keys hold');
	const b0 = back();
	// The right hand jumps 30 cm (hidden by the left, reported elsewhere): ← Back stays under the finger.
	R.grip.position.add(new V(0.3, -0.1, 0.1));
	let most = 0;
	for (let i = 0; i < 36; i++) { frame(); most = Math.max(most, back().distanceTo(b0)); }
	assert.ok(most < 0.002, `its own hand jumping moves it not at all (${(most * 100).toFixed(2)} cm)`);
	assert.ok(w.keys.back.group.scale.x === 1 && w.alpha === 1 && w.live, 'full size, full strength, live');
	// The right hand lost for 1.2 s (past the 1 s lost hold): still there and live under the finger.
	const src = R.source; R.source = null;
	for (let i = 0; i < 86; i++) frame();
	assert.ok(w.group.visible && w.alpha === 1 && w.live && back().distanceTo(b0) < 0.002, `the hand lost 1.2 s, a finger at the keys: they wait, live (alpha ${w.alpha.toFixed(2)})`);
	R.source = src;
	// The finger gone: back over the hand, gliding (no snap).
	L.grip.position.set(-0.35, 1.0, -0.2);
	let step = 0, was = back();
	for (let i = 0; i < 72; i++) { frame(); const b = back(); step = Math.max(step, b.distanceTo(was)); was = b; }
	assert.ok(!w.reach && w.mode === 'home', 'the finger gone: home');
	assert.ok(w.pos.distanceTo(w.anchorOf(R, new V())) < 0.03, `back over the right hand (${(w.pos.distanceTo(w.anchorOf(R, new V())) * 100).toFixed(1)} cm off)`);
	assert.ok(step < 0.1, `gliding there, never a snap (at most ${(step * 100).toFixed(1)} cm a frame)`);
	// The bound: a tip at a key, no contact: held 3 s at most, then the keys go with their hand, the tip still there.
	rest(); come(0.03, 0.5);
	assert.ok(w.reach, '(held)');
	let held = 0;
	for (let i = 0; i < 72 * 4 && w.reach; i++) { frame(); held++; }
	assert.ok(!w.reach && held / 72 > 2 && held / 72 < 3.2, `no contact: held ${(held / 72).toFixed(2)} s (3 s at most from the hold's start)`);
	// A tip only near (20 cm before the keys), and still: nothing holds them; the main hand moves and takes them along.
	rest();
	L.grip.position.copy(tipAt(0.2)); for (let i = 0; i < 72; i++) frame();
	const n0 = back();
	R.grip.position.add(new V(0.05, 0.05, 0)); for (let i = 0; i < 10; i++) frame();
	assert.ok(!w.reach && back().distanceTo(n0) > 0.04, `a still tip 20 cm away holds nothing: they follow their hand (${(back().distanceTo(n0) * 100).toFixed(1)} cm)`);
});

test('build 345\'s D1: while any tool is held ← Back and Settings are gone (out over 0.2 s, inert from the first frame), B or Y with them; put back, they return over 0.2 s, live from half, and B held 1 s goes back', async () => {
	const { x, frame, hands, press, go } = await setup();
	const w = x.ui.wrist, L = hands.left, R = hands.right;
	L.grip.visible = R.grip.visible = true;
	R.grip.position.set(0.3, 1.1, -0.3); L.grip.position.set(-0.3, 1.1, -0.3);
	go('in');
	for (let i = 0; i < 60; i++) frame();
	assert.ok(w.live && w.alpha === 1, 'inside, no tool: ← Back live');
	x.tools.take(x.fan.meter, L); frame();
	assert.ok(!w.live && !x.present.keys.live && w.group.visible, 'the take\'s first frame: inert, still fading');
	for (let i = 0; i < 15; i++) frame();
	assert.ok(!w.group.visible && w.alpha === 0, 'gone within 0.2 s');
	press('right', 'b'); for (let i = 0; i < 144; i++) frame(); press('right', 'b', false); frame();
	assert.ok(x.mode === 'walk' && !x.layerFx && !x.ui.backHold, 'B held 2 s with a tool held: nothing (no hold, no ← Back)');
	x.tools.putBack(); frame();
	let n = 0;
	while (!w.live && n < 72) { frame(); n++; }
	assert.ok(w.live && w.alpha >= 0.5 && w.alpha < 0.7, `back: live from half its 0.2 s fade (${(n / 72).toFixed(3)} s, alpha ${w.alpha.toFixed(2)})`);
	for (let i = 0; i < 20; i++) frame();
	press('right', 'b'); for (let i = 0; i < 80; i++) frame(); press('right', 'b', false); frame();
	assert.ok(x.layerFx || x.mode === 'dollhouse', 'B held 1 s, no tool held: ← Back goes back');
});

test('build 345\'s D2, the meter\'s screen (the Designer\'s ruling, both places): the live distance inside ("—" at the model) until a first point, then the length from it as it would be measured, then the measured length held until the next first point; undo or putting it back clears it', async () => {
	const { screenReading } = await import('../js/measure.js');
	assert.equal(screenReading({ live: 2.3 }), 2.3, 'inside, nothing measured: the live distance to the dot');
	assert.equal(screenReading({ live: 2.3, place: 'model' }), null, 'at the model, nothing measured: "—"');
	assert.equal(screenReading({ pending: true, toPending: 1.2, held: 4, live: 2.3 }), 1.2, 'a first point: from it to the dot');
	assert.equal(screenReading({ pending: true, toPending: null, held: 4 }), null, 'a first point, the dot off the model: "—"');
	assert.equal(screenReading({ held: 4.2, live: 2.3, place: 'model' }), 4.2, 'measured: held, in both places');
	const { x, frame, go, hands } = await setup();
	const meter = x.fan.meter, c = hands.right;
	go('in'); for (let i = 0; i < 10; i++) frame();
	x.tools.take(meter, c); frame();
	meter.hit = x.centerer.localToWorld(new THREE.Vector3(0.5, 1, 0.5)); meter.trigger(c, 'down');
	assert.equal(meter.reading, null, 'the first point: nothing held');
	meter.hit = x.centerer.localToWorld(new THREE.Vector3(2.2, 1, 0.5)); meter.trigger(c, 'down');
	assert.ok(Math.abs(meter.reading - 1.7) < 1e-6, `the second point: 1.70 m held (${meter.reading})`);
	go('back'); for (let i = 0; i < 10; i++) frame();
	assert.ok(x.tools.held?.tool === meter && Math.abs(meter.reading - 1.7) < 1e-6, 'held through a move: still 1.70 m at the model');
	meter.secondary(c, 'press');
	assert.ok(Math.abs(meter.reading - 1.7) < 1e-6 && meter.m.lines.length === 1, 'undo at the model: only a line made there goes (D12); none, so nothing changes');
	go('in'); for (let i = 0; i < 10; i++) frame();
	meter.secondary(c, 'press');
	assert.equal(meter.reading, null, 'undo inside: the line goes, nothing measured');
	meter.reading = 3; x.tools.putBack();
	assert.equal(meter.reading, null, 'put back: cleared');
});

test('build 345\'s D5: Skip\'s bar fills with the tip\'s time (from the tip fully shown, at a steady pace), full as the time is up; full with the place not ready, it breathes 95% ↔ 55%; it lies inside the key, its lower edge 8 mm over the key\'s', async () => {
	const { PAUSE } = await import('../js/pause.js');
	const { x, frame } = await setup();
	const P = x.pause;
	P.tipsOn = true;
	x.menuAction('in');
	for (let i = 0; i < 400 && !(P.fx?.pause?.tip && P.skipAlpha > 0); i++) frame();
	const p = P.fx.pause;
	assert.ok(p.tip && P.skipAlpha > 0, 'Skip shown');
	assert.ok(Math.abs(P.barFill.scale.x - p.shown / p.shownFor) < 0.02, `when Skip appears: ${(P.barFill.scale.x * 100).toFixed(0)}% (${p.shown.toFixed(2)} of ${p.shownFor.toFixed(2)} s)`);
	let last = P.barFill.scale.x, steady = true;
	while (P.fx?.pause && !P.fx.pause.ending) { frame(); const k = P.barFill.scale.x; if (k + 1e-9 < last) steady = false; last = k; }
	assert.ok(steady && last > 0.98, `filling steadily to full as the time is up (${(last * 100).toFixed(1)}%)`);
	// Full with the place not ready: it breathes (the pause's own call, the place held not ready).
	const q = { shown: 7, shownFor: 6.5 };
	const ks = [];
	for (let t = 0; t < 1; t += 0.05) { q.shown = 6.5 + t; P.runBar(q, false); ks.push(P.barK); }
	assert.ok(Math.abs(Math.max(...ks) - 0.95) < 0.01 && Math.abs(Math.min(...ks) - 0.55) < 0.01, `breathing 95% ↔ 55% once a second (${Math.min(...ks).toFixed(2)}-${Math.max(...ks).toFixed(2)})`);
	P.runBar(q, true); assert.equal(P.barK, 0.95, 'ready: steady');
	// In the key: 0.17 m x 6 mm, its lower edge 8 mm over the key's, inside its rounded ends.
	const k = P.skipKey;
	P.barTrack.geometry.computeBoundingBox();
	const lo = P.barTrack.geometry.boundingBox.min.clone().add(P.barTrack.position), hi = P.barTrack.geometry.boundingBox.max.clone().add(P.barTrack.position); // (in the key's own frame: the bar is its child)
	const [w, h] = PAUSE.SKIP.size;
	assert.ok(Math.abs(Math.min(lo.y, hi.y) - (-h / 2 + 0.008)) < 0.001 && Math.abs(Math.abs(hi.x - lo.x) - 0.17) < 0.002 && Math.abs(Math.abs(hi.y - lo.y) - 0.006) < 0.001 && Math.max(Math.abs(lo.x), Math.abs(hi.x)) < w / 2 - 0.01, 'its size and place in the key');
	assert.ok(k.spec.wordUp === 0.005, 'the word 5 mm up');
});

test('build 345\'s E1, the isolation switches: ?off=beam (no beam or dot), ?off=screen (the meter\'s screen as first drawn), ?off=fade (a held tool\'s controller at full opacity)', () => {
	const f = devFlags('?off=beam,screen&off=fade');
	assert.ok(f.off.has('beam') && f.off.has('screen') && f.off.has('fade'), [...f.off].join());
	assert.ok(!devFlags('?off=nonsense').off.size, 'an unknown word is ignored');
});

test('build 345\'s E6: after a bare-hand return to the scale model, the left hand crossed to the right (0.25, 1.15, -0.3): the tools wait at the centre\'s left edge, never on the right (one areas model, presence.md §10)', async () => {
	const { x, frame, hands, go } = await setup();
	const { yawTo, angleDiff } = await import('../js/zones.js');
	const fan = x.fan, L = hands.left, R = hands.right, deg = THREE.MathUtils.radToDeg;
	const own = x.input.updateTouch;
	x.input.updateTouch = function (c) { if (c === L || c === R) { c.touch.tracked = true; c.touch.tip.copy(c.wrist.getWorldPosition(new THREE.Vector3())); return; } return own.call(this, c); };
	for (const c of [L, R]) { c.isHand = true; c.isController = false; }
	L.wrist.position.set(-0.55, 1.2, -0.05); R.wrist.position.set(0.45, 0.9, 0.05);
	go('in'); for (let i = 0; i < 60; i++) frame();
	go('back'); // (the return)
	L.wrist.position.set(0.25, 1.15, -0.3); // (crossed to the right, as the Tester's repro)
	for (let i = 0; i < 120; i++) frame();
	const c = x.areas.centre, at = deg(angleDiff(c.ahead, yawTo(x.headWorld(), fan.group.getWorldPosition(new THREE.Vector3()))));
	assert.ok(fan.mode === 'edge' && at > 50, `the tools wait on the left, ${at.toFixed(1)}° from ahead (${fan.mode})`);
	x.input.updateTouch = own; for (const c of [L, R]) { c.isHand = false; c.isController = true; }
});

test('strict presence, P3: every pad and hit test reads presence. Under the open card a controller\'s laser on the model raises no "stand here" marker (F9); the doors are live only from half their fade in as the card closes (F14); the tools take no touch under the card', async () => {
	const { x, frame, hands } = await setup();
	const d = x.modes.dollhouse, R = hands.right;
	hands.left.grip.visible = R.grip.visible = true;
	for (let i = 0; i < 30; i++) frame();
	let wob = 0; const aimAt = (p) => { wob = (wob + 1) % 2; R.grip.position.set(0.1, 1.3, -0.1 - wob * 0.004); R.ray.position.set(0.1, 1.3, -0.1 - wob * 0.004); R.ray.updateMatrixWorld(true); R.ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), x.rig.worldToLocal(p.clone()).sub(R.ray.position).normalize()); R.ray.updateMatrixWorld(true); };
	const box = d.modelBox(new THREE.Box3()), mid = box.getCenter(new THREE.Vector3()).setY(box.min.y + 0.01);
	aimAt(mid);
	for (let i = 0; i < 10; i++) { aimAt(mid); frame(); }
	assert.ok(d.markers[R.index]?.visible, `card closed: the laser on the model shows the marker (${JSON.stringify({ ptr: x.input.pointers().includes(R), free: R.claim.trigger, live: x.live('model'), why: x.present.model.why, hit: x.raycaster.intersectObjects(x.targets().pointable, false).length })})`);
	x.ui.openMenu();
	for (let i = 0; i < 10; i++) { aimAt(mid); frame(); }
	assert.ok(!x.live('model') && !d.markers[R.index]?.visible, `the card open: the model is under it, no marker (F9) (model ${x.present.model.why})`);
	// The card closes: the doors fade in over 0.15 s, live from half of it, never on the first frame.
	x.ui.closeMenu();
	frame();
	assert.ok(!d.doorsLive && !x.live('doors'), 'the first frame after the card closes: the doors not live yet (F14)');
	let n = 1;
	while (!d.doorsLive && n < 40) { frame(); n++; }
	assert.ok(n * (1 / 72) >= 0.06 && n * (1 / 72) <= 0.12, `live at half their fade (${(n / 72).toFixed(3)} s)`);
	assert.ok(x.present.doors.p >= 0.5, 'presence p past its live line');
});

test('strict presence, P4 (F10, the Lead\'s decision): during the main-hand switch\'s flight the place is under the card: B or Y short does not close it, a grip grabs nothing, the card takes no press; once it lands, B closes it. A shortcut goes through its owner at the gate (claim\'s live)', async () => {
	const { claim } = await import('../js/interaction.js');
	const c0 = { claim: { trigger: null, grip: null, a: null, b: null, stickPress: null } };
	assert.equal(claim(c0, 'b', 'hand keys', false), false, 'the gate refuses an owner whose element is not live');
	assert.equal(c0.claim.b, null, 'and the button stays free');
	const { x, frame, press, hands } = await setup();
	const d = x.modes.dollhouse;
	hands.left.grip.visible = hands.right.grip.visible = true;
	for (let i = 0; i < 20; i++) frame();
	x.menuAction('settings'); frame();
	x.menuAction({ id: 'mainHand', value: 'left' });
	for (let i = 0; i < 72; i++) frame(); // (1 s into the flight)
	assert.ok(x.handSwitch.moving && x.boardOpen, '(in flight, the card open)');
	assert.ok(!x.live('card') && !x.live('close') && !x.live('model') && !x.live('doors'), 'presence: the card, Close, the model and the doors not live in flight');
	press('right', 'b'); frame(); press('right', 'b', false); frame();
	press('left', 'b'); frame(); press('left', 'b', false); frame();
	assert.ok(x.boardOpen, 'B or Y short: the card stays open (Close is in flight)');
	press('right', 'grip'); frame(); frame();
	assert.ok(!d.grab, 'a grip in flight grabs nothing');
	press('right', 'grip', false); frame();
	for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame();
	frame(); // (presence reads the landing on the next frame)
	assert.ok(!x.handSwitch.moving && x.live('close'), 'landed: Close live');
	press('right', 'b'); frame(); press('right', 'b', false); frame();
	assert.ok(!x.boardOpen, 'landed: B closes it');
	x.menuAction({ id: 'mainHand', value: 'right' });
	for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame();
});

test('P7, the scale plate (presence.md §8): its middle 0.30 m from the plinth\'s centre line on the off hand\'s side (15 cm in on a narrow plinth); at the main-hand switch it fades out, moves unseen and fades in on the new side, never hopping in view; presence says going, then present', async () => {
	const { PLATE_IN, placePlate } = await import('../js/xr-scene.js');
	assert.equal(PLATE_IN, 0.30);
	const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.05)), ped = new THREE.Group();
	placePlate(plate, ped, 1.4, 1.0, 0.9, -1);
	assert.ok(Math.abs(plate.position.x + 0.30) < 1e-9, `a wide plinth: 0.30 m in from the middle (${plate.position.x})`);
	placePlate(plate, ped, 0.5, 0.5, 0.9, 1);
	assert.ok(Math.abs(plate.position.x - 0.10) < 1e-9, `a narrow plinth: 15 cm in from its edge (${plate.position.x})`);
	const { x, frame, hands } = await setup();
	hands.left.grip.visible = hands.right.grip.visible = true;
	for (let i = 0; i < 20; i++) frame();
	const p = x.plate.mesh, d = x.modes.dollhouse;
	assert.ok(p.position.x < 0 && Math.abs(Math.abs(p.position.x) - Math.min(PLATE_IN, x.plinthSize.W / 2 - 0.15)) < 1e-9, `a right main hand: on the left, PLATE_IN in (${p.position.x.toFixed(3)})`);
	x.menuAction('settings'); frame();
	x.menuAction({ id: 'mainHand', value: 'left' });
	let wasX = p.position.x, hops = 0, gone = false, sawGoing = false;
	for (let n = 0; n < 72 * 6 && (n < 30 || x.handSwitch.busy || d.plateAlpha < 1); n++) {
		frame();
		if (p.position.x !== wasX && (p.visible && p.material.opacity > 0)) hops++;
		if (!p.visible) gone = true;
		if (x.present.plate.why === 'changing sides') sawGoing = true;
		wasX = p.position.x;
	}
	assert.equal(hops, 0, 'the plate never changes place while it can be seen');
	assert.ok(gone && sawGoing, 'it faded out (presence: changing sides) before it moved');
	assert.ok(p.position.x > 0 && p.visible && d.plateAlpha === 1 && x.present.plate.why === 'present', 'a left main hand: on the right, shown again');
	// Inside, the switch is at once: back at the model the plate is already on its side, never fading in view.
	x.ui.closeMenu(); frame();
	x.menuAction({ id: 'mainHand', value: 'right' });
	for (let n = 0; n < 72 * 6 && (n < 30 || x.handSwitch.busy || d.plateAlpha < 1); n++) frame();
	assert.ok(p.position.x < 0 && d.plateAlpha === 1, 'and back');
});

test('P6 (presence.md §2.7a): with the main hand gone ← Back and Settings stay 1 s where it was, live; fade out there, inert; then fade in at the centre\'s edge on their side, live from half, at the height it was last seen; Y on the other controller goes back from there; the hand back, they glide over it, never snapping', async () => {
	const { innerYaw, angleDiff } = await import('../js/zones.js');
	const { x, frame, hands, press, go, arrive } = await setup();
	const w = x.ui.wrist, L = hands.left, R = hands.right;
	L.grip.visible = R.grip.visible = true;
	L.grip.position.set(-0.55, 1.2, -0.05); R.grip.position.set(0.55, 1.15, -0.05); R.ray.position.copy(R.grip.position);
	go('in'); arrive(); // (inside: ← Back goes back to the scale model, not out of VR)
	for (let i = 0; i < 200; i++) frame();
	assert.ok(w.holder === R && x.live('keys'), '(the keys over the right hand, live)');
	const was = w.group.position.clone(), src = R.source;
	R.source = null; // (the main controller put down)
	for (let i = 0; i < 60; i++) frame(); // (0.83 s)
	assert.ok(x.live('keys') && w.group.position.distanceTo(was) < 1e-6, 'within 1 s: where the hand was, live for the other hand');
	for (let i = 0; i < 16; i++) frame(); // (1.06 s: presence reads it the next frame)
	assert.ok(!x.live('keys'), 'fading out there: inert from its first frame');
	let seenAt = null;
	for (let i = 0; i < 72 && !x.live('keys'); i++) { frame(); if (w.group.visible && w.edgeLost && !seenAt) seenAt = w.group.position.clone(); }
	assert.ok(w.edgeLost && x.live('keys') && w.mode === 'edge', `then at the edge, live (${x.present.keys.why})`);
	assert.ok(seenAt && seenAt.distanceTo(w.group.position) < 1e-3, 'they appear where they wait: no glide from the lost place');
	const head = x.headWorld(), c = x.areas.centre, at = THREE.MathUtils.radToDeg(angleDiff(c.right, innerYaw(head, w.group.position, w.reachToCentre(-1), -1)));
	assert.ok(Math.abs(at) < 0.5, `← Back's inner edge on the centre's edge (${at.toFixed(2)}°)`);
	// Y on the left controller, held 1 s: ← Back.
	for (let i = 0; i < 30; i++) frame(); // (fully in)
	press('left', 'b'); for (let i = 0; i < 80 && !x.layerFx; i++) frame(); press('left', 'b', false);
	assert.ok(x.layerFx, 'Y held 1 s on the other controller: ← Back goes (to the scale model)');
	for (let i = 0; i < 400 && x.layerFx; i++) frame();
	for (let i = 0; i < 360 && !(w.group.visible && w.alpha >= 1); i++) frame(); // (at the scale model, the keys at the edge again: their hand still gone)
	assert.ok(w.edgeLost && w.group.visible, 'after the move, their hand still gone: at the edge');
	// The hand back: from the edge to over it on the spring (measured in the rig, while drawn).
	R.source = src;
	let step = 0, last = x.rig.worldToLocal(w.group.position.clone());
	for (let i = 0; i < 120; i++) { R.grip.position.set(0.55, 1.15, -0.05 + (i % 2) * 0.002); R.ray.position.copy(R.grip.position); frame(); const now = x.rig.worldToLocal(w.group.position.clone()); if (w.group.visible) step = Math.max(step, now.distanceTo(last)); last.copy(now); }
	assert.ok(!w.edgeLost && w.holder === R, 'their hand back');
	assert.ok(step < 0.05, `no snap on the way back (${(step * 100).toFixed(1)} cm in a frame at most)`);
});

test('D12, the meter at the scale model: a line measured there reads the home\'s real length, is a practice line (shown at the model only, no label), fades with the doodles\' timing (gone after 11 s, the screen keeping its length); undo there takes only a practice line; the beam stops at the plinth, with no dot, and a press is denied', async () => {
	const { FADE } = await import('../js/marker-tool.js');
	const { x, frame, go } = await setup();
	const meter = x.fan.meter, c = x.input.hands.right;
	x.tools.take(meter, c); frame();
	const at = (mx) => x.centerer.localToWorld(new THREE.Vector3(mx, 0.75, 0));
	meter.hit = at(0); meter.trigger(c, 'down'); meter.hit = at(2.5); meter.trigger(c, 'down');
	assert.ok(Math.abs(meter.m.lines[0].length - 2.5) < 1e-6 && meter.marks[0].place === 'scale', 'the real 2.50 m, a practice line');
	assert.ok(meter.practiceMesh?.visible !== false && !meter.linesMesh && meter.labels.items.length === 0, 'drawn as a practice line, no label');
	for (let t = 0; t < FADE.KEEP + 0.5; t += 0.1) meter.fit(0.1);
	const k = meter.marks[0], a = meter.practiceMesh.geometry.attributes.color.array[k.range[0] * 4 + 3];
	assert.ok(a > 0.3 && a < 0.7, `fading after FADE.KEEP (alpha ${a.toFixed(2)})`);
	for (let t = 0; t < 1; t += 0.1) meter.fit(0.1);
	assert.ok(meter.marks.length === 0 && meter.m.lines.length === 0 && !meter.practiceMesh, 'gone after 11 s, its measurement with it');
	assert.ok(Math.abs(meter.reading - 2.5) < 1e-6, 'the screen keeps its length');
	// Undo at the model: a practice line, never the visit's.
	go('in'); for (let i = 0; i < 10; i++) frame();
	meter.hit = at(0); meter.trigger(c, 'down'); meter.hit = at(1); meter.trigger(c, 'down');
	go('back'); for (let i = 0; i < 10; i++) frame();
	meter.hit = at(0); meter.trigger(c, 'down'); meter.hit = at(2); meter.trigger(c, 'down');
	assert.deepEqual(meter.marks.map((m) => m.place), ['inside', 'scale']);
	meter.secondary(c, 'press');
	assert.deepEqual(meter.marks.map((m) => m.place), ['inside'], 'undo at the model: the practice line');
	meter.secondary(c, 'press');
	assert.deepEqual(meter.marks.map((m) => m.place), ['inside'], 'again: nothing (the visit\'s line was made inside)');
	go('in'); for (let i = 0; i < 10; i++) frame();
	assert.ok(meter.linesMesh && meter.labels.items.length === 1, 'inside: the visit\'s line, with its label');
	go('back'); for (let i = 0; i < 10; i++) frame();
	// The beam at the plinth's front face: it stops there, no dot, and a press is denied.
	const box = new THREE.Box3().setFromObject(x.pedestal), face = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y + 0.3, box.max.z);
	const from = face.clone().add(new THREE.Vector3(0, 0.05, 0.5));
	meter.ray.set(from, face.clone().sub(from).normalize()); meter.ray.far = 5;
	const b = meter.blockedAt();
	assert.ok(Number.isFinite(b) && Math.abs(b - from.distanceTo(face)) < 0.06, `the plinth stops the beam (${b.toFixed(3)} m)`);
	x.tools.putBack();
});

test('P5, R1 through presence (presence.md §2.9, §4.5): a move cancels what each place element owns on its first frame, without acting: a grab is let go, a meter\'s open point dropped, the keys\' touches forgotten; a button down then is spent until let go; and the card opening cancels the model\'s grab', async () => {
	const { x, frame, press, hands, settle } = await setup();
	const d = x.modes.dollhouse, R = hands.right, L = hands.left;
	R.grip.visible = L.grip.visible = true;
	for (let i = 0; i < 30; i++) frame();
	// The card opening: a held model is let go.
	press('right', 'grip'); frame();
	assert.ok(d.grab, '(the model held)');
	const sounds = [], play = x.sound.play.bind(x.sound);
	x.sound.play = (n, ...a) => { sounds.push(n); return play(n, ...a); };
	x.menuAction('settings'); sounds.length = 0; frame();
	assert.ok(!d.grab, 'the card open: the model is under it, its grab cancelled');
	for (let i = 0; i < 72; i++) frame();
	assert.ok(!sounds.includes('settle'), `the cancel is silent: it settles with no sound (${sounds})`);
	x.sound.play = play;
	press('right', 'grip', false); x.ui.closeMenu(); for (let i = 0; i < 30; i++) frame();
	// A meter with an open point, the trigger held as the move starts (Walk in).
	const meter = x.fan.meter;
	x.tools.take(meter, L); for (let i = 0; i < 30; i++) frame(); // (held, live)
	meter.hit = x.centerer.localToWorld(new THREE.Vector3(0, 0.75, 0)); meter.trigger(L, 'down');
	assert.ok(meter.m.pending && x.live('held'), '(a first point placed)');
	press('right', 'trigger');
	const cancelled = [], cancel = x.cancelOwnedBy.bind(x);
	x.cancelOwnedBy = (id) => { cancelled.push(id); return cancel(id); };
	let blocked = 0; const block = x.input.block.bind(x.input);
	x.input.block = (...a) => { blocked++; return block(...a); };
	x.menuAction('in'); frame();
	assert.ok(blocked >= 1, 'the move\'s first frame: every button, pinch and closed hand spent (input.block)');
	x.input.block = block;
	assert.ok(!meter.m.pending && !meter.pendingMark.visible, 'the move\'s first frame: the open point dropped');
	assert.ok(['model', 'doors', 'held'].every((id) => cancelled.includes(id)), `every place element cancelled (${cancelled})`);
	assert.ok(R.mask?.trigger && !R.state.trigger, 'the trigger down at the move: spent until let go');
	assert.equal(x.tools.held?.tool, meter, 'the tool still held (a state, not an action)');
	settle();
	press('right', 'trigger', false); frame();
	assert.ok(!R.mask?.trigger, 'let go: free again');
	x.tools.putBack();
});

test('§10\'s zero check at the scale model, with its real obstacles (the Tester\'s finding on P9 step 2: at the old corner plate the tools\' edge went to 55° and the marker to 84°): both main hands, plinths 0.3 to 1.4 m wide, hands in the centre: the tools\' side stays at 50° (the plate, 0.30 m in, never widens it: P7), the marker\'s middle under 80°, ← Back within 3° of the widened edge; and a main hand swept sideways through the levels stack\'s column never makes the keys jump', async () => {
	const { yawTo, angleDiff } = await import('../js/zones.js');
	const { x, frame, hands } = await setup();
	const d = THREE.MathUtils.radToDeg, L = hands.left, R = hands.right, fan = x.fan, w = x.ui.wrist;
	L.grip.visible = R.grip.visible = true;
	const { AREAS } = await import('../js/zones.js');
	fan._reach = { 1: AREAS.REACH.tools, [-1]: AREAS.REACH.tools }; w._reachM = { 1: AREAS.REACH.keys, [-1]: AREAS.REACH.keys }; // (the headset's measured reaches: in Node the labels have no canvas and measure wider)
	for (const main of ['right', 'left']) {
		if (x.mainHand !== main) { x.menuAction({ id: 'mainHand', value: main }); for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame(); x.ui.closeMenu(); }
		for (const W of [0.3, 0.8, 1.4]) {
			x.setPlinth(W, 0.6); x.modes.dollhouse.placeDoors(x.modes.dollhouse.doorEyes, x.modes.dollhouse.doorHeadZ);
			L.grip.position.set(-0.05, 1.1, -0.4); R.grip.position.set(0.05, 1.1, -0.4); L.ray.position.copy(L.grip.position); R.ray.position.copy(R.grip.position);
			for (let i = 0; i < 150; i++) frame();
			const c = x.areas.centre, head = x.headWorld(), tools = main === 'right' ? c.left : c.right, keys = main === 'right' ? c.right : c.left;
			const at = (o) => Math.abs(d(angleDiff(c.ahead, yawTo(head, o.getWorldPosition(new THREE.Vector3())))));
			const marker = at(fan.slots.find((s) => s.name === 'marker').home), back = at(w.keys.back.group);
			const what = `${main} main hand, plinth ${W} m`;
			assert.ok(Math.abs(Math.abs(d(angleDiff(c.ahead, tools))) - 50) < 0.01, `${what}: the tools' edge at 50° (${d(angleDiff(c.ahead, tools)).toFixed(2)}°)`);
			assert.ok(fan.mode === 'edge' && marker < 80, `${what}: the marker's middle at ${marker.toFixed(1)}° (under 80°; ${fan.mode}, reach ${fan.reachToCentre(main === 'right' ? 1 : -1)})`);
			const edge = Math.abs(d(angleDiff(c.ahead, keys)));
			assert.ok(w.mode === 'edge' && edge <= 55 + 1e-9 && back > edge && back < edge + 7, `${what}: ← Back at ${back.toFixed(1)}° beside an edge of ${edge.toFixed(1)}°`);
		}
	}
	// The keys' no-jump (the ruling before A2's check, kept by §10.8): the main hand swept sideways through the levels stack's
	// column, at the stack's height, from the centre out and back: the keys never move more than 5 cm in a frame (in the rig).
	if (x.mainHand !== 'right') { x.menuAction({ id: 'mainHand', value: 'right' }); for (let n = 0; n < 72 * 6 && x.handSwitch.busy; n++) frame(); x.ui.closeMenu(); }
	x.setPlinth(1.2, 0.9); x.modes.dollhouse.placeDoors(x.modes.dollhouse.doorEyes, x.modes.dollhouse.doorHeadZ);
	L.grip.position.set(-0.55, 1.2, -0.05); L.ray.position.copy(L.grip.position);
	const stack = x.rig.worldToLocal(x.modes.dollhouse.doors.keys.get('level0').face.getWorldPosition(new THREE.Vector3()));
	const put = (px) => { R.grip.position.set(px, stack.y - 0.05, stack.z + 0.05); R.ray.position.copy(R.grip.position); };
	put(0); for (let i = 0; i < 120; i++) frame();
	let last = x.rig.worldToLocal(w.group.position.clone()), worst = 0, changes = 0, was = w.mode;
	for (const dir of [1, -1]) for (let k = 0; k <= 90; k++) { // (0 to 0.9 m sideways and back, 1 cm a frame: 0.72 m/s)
		put(dir > 0 ? k * 0.01 : (90 - k) * 0.01); frame();
		const now = x.rig.worldToLocal(w.group.position.clone());
		if (w.group.visible) worst = Math.max(worst, now.distanceTo(last));
		if (w.mode !== was) { changes++; was = w.mode; }
		last.copy(now);
	}
	assert.ok(changes >= 2, `the sweep crossed between waiting and riding (${changes} changes)`);
	assert.ok(worst < 0.05, `the keys never jump: ${(worst * 100).toFixed(1)} cm in a frame at most`);
});
