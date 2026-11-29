// Scripted VR session in headless Chromium using Meta's WebXR emulator (IWER):
// enter VR, point at the model, rotate, grab, the main hand's keys (point and touch) and
// menu, VR/passthrough switch, jump in at 1:1, walk, snap turn, teleport,
// pull with the trigger, turn and height options, solid walls, see-through,
// exit, and re-enter from another spot. Screenshots go to test-output/xr-*.png.
//   npm run xr-test             (the example home that ships with the repository)
//   npm run xr-test -- tests/fixtures/SweetHome3DExample.sh3d
//   npm run xr-test -- private  (your own file in tests/fixtures/private/: only when asked for)
// It also records a "fingerprint" of the headset scene at fixed moments
// (what is shown and where, both menus cell by cell, draw calls) into
// test-output/xr-fingerprint-<device>.json. To prove a change is invisible:
//   XR_STEADY=1 XR_OUT=test-output/before npm run xr-test -- examples/example-home.sh3d
//   (change the code)
//   XR_STEADY=1 XR_OUT=test-output/after XR_BASELINE=test-output/before/xr-fingerprint-metaQuest2.json npm run xr-test -- examples/example-home.sh3d
//   node scripts/xr-compare.js test-output/before test-output/after
// XR_STEADY makes two runs draw the same: it fixes the model's turn after the
// stick steps, stills the tools' bob, waits before each picture until the
// hand's keys and the tools have stopped gliding (inside, the body's
// direction set to the head's once it rests; a tip's looping hand held at one
// moment of its loop; a held tool settled in the hand), makes the hands' tremble follow the
// frame index (no random steps), holds the stick walk's stick for exactly
// 60 frames of 1/72 s (window.__stickFrames), and sets you where the baseline run stood
// after each teleport and stick walk, and the model where it stood after each
// grab (frame timing moves them a little: the run records those places in its
// fingerprint file; XR_BASELINE replays them). Before replaying one, it checks
// the app's own place against the baseline's and fails beyond the replay's
// tolerance (STEADY_GAP: a landing or stick-walk stop 5 cm and 2°, the model
// 2 cm and 2°), so a change that really moves one is never hidden; the file
// keeps the app's own places, and the replayed ones beside them.

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './serve.js';
import { pressPath, releaseOk } from './press-rule.js'; // (the C7d press check's release rule, Node-tested)

const root = path.resolve(import.meta.dirname, '..');
const privateDir = path.join(root, 'tests/fixtures/private');
// The model to test with: the one named on the command line, else the example
// home that ships with the repository. A private home (tests/fixtures/private/)
// only with the word "private" (code audit, A2: the default run's pictures must
// be safe for anyone to look at).
const own = fs.existsSync(privateDir) ? fs.readdirSync(privateDir).find((f) => f.endsWith('.sh3d')) : null;
if (process.argv[2] === 'private' && !own) { console.error('No .sh3d file in tests/fixtures/private/'); process.exit(1); }
const fixture = process.argv[2] === 'private' ? `tests/fixtures/private/${own}` : process.argv[2] || 'examples/example-home.sh3d';
const out = path.resolve(root, process.env.XR_OUT || 'test-output');
const STEADY = !!process.env.XR_STEADY;
fs.mkdirSync(out, { recursive: true });

// XR_PORT: another port, so two sessions can run this at once (default 8129).
const PORT = Number(process.env.XR_PORT) || 8129;
const server = await startServer(PORT);
// (--disable-audio-output: sound goes to a stand-in output; headless Chromium
// cannot wake a real one after the app pauses it.)
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-audio-output'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

// Install the emulated headset before the app runs: a Quest 2 by default, or
// XR_DEVICE=oculusQuest1 | metaQuest3 | metaQuestPro to check the others'
// controller layouts (this says nothing about their speed).
const DEVICE = process.env.XR_DEVICE || 'metaQuest2';
await page.addInitScript({ path: path.join(root, 'node_modules/iwer/build/iwer.min.js') });
await page.addInitScript((name) => {
	if (!IWER[name]) throw new Error(`Unknown device ${name}`);
	const d = new IWER.XRDevice(IWER[name]);
	d.stereoEnabled = false; // one view, so screenshots are easy to read
	d.installRuntime({ forceInstall: true });
	window.__device = d;
	// The emulated hands tremble by up to 0.1 mm each frame, as real ones always do: the app counts a hand that holds
	// perfectly still as one the headset froze, not tracked (js/interaction.js, STALE: build 215's A1 and A2). Done in the
	// session's own frame loop (the page's timers fire only a few times a second while it renders).
	const was = { left: 0, right: 0 };
	window.__frozen = false; // (true: the hands hold perfectly still, as when the headset freezes a hand it has lost; 'left' or 'right': that hand only)
	let frame = 0; // (by the frame index's parity, ±0.075 mm: every frame moves by far more than the app's 0.01 mm, and every run takes the same two places, so steady runs compare)
	const wasC = { left: 0, right: 0 }; // (the controllers tremble too, 0.02 mm, as real ones do: a controller proves it is really there by moving, docs/INTERACTION_RULES.md §12.1; within the 2 mm a put-down one may move)
	const tremble = () => { if (window.__frozen === true) return; frame++; const n = (frame % 2 ? 1 : -1) * 0.75e-4, m = n / 4; for (const side of ['left', 'right']) { const c = d.controllers?.[side]; if (c) { c.position.x += m - wasC[side]; wasC[side] = m; } if (window.__frozen === side) continue; d.hands[side].position.x += n - was[side]; was[side] = n; } };
	// A controller out of the cameras' sight (window.__lostGrip.add(hand)): the Quest goes on reporting it, its position only
	// estimated (the pose's emulatedPosition: the stale-input checks, S5). IWER marks every pose estimated, so a controller's is
	// set here: estimated only while out of sight.
	window.__lostGrip = new Set();
	const estimate = (session, frame) => {
		if (frame.__estimates) return;
		frame.__estimates = true;
		const get = frame.getPose.bind(frame);
		frame.getPose = (space, ref) => {
			const p = get(space, ref);
			if (!p) return p;
			for (const s of session.inputSources) if (!s.hand && (space === s.gripSpace || space === s.targetRaySpace)) return { transform: p.transform, emulatedPosition: window.__lostGrip.has(s.handedness), linearVelocity: p.linearVelocity, angularVelocity: p.angularVelocity };
			return p;
		};
	};
	// A trigger held exactly one frame (window.__pulse(hand)): pressed at one frame's start, let go at the next. (From
	// outside, a press and its release are round trips that span several slow frames under load.)
	let pulsing = null;
	window.__pulse = (hand) => new Promise((done) => { pulsing = { hand, step: 0, done }; });
	const pulse = () => { if (!pulsing) return; const c = d.controllers[pulsing.hand]; if (pulsing.step === 0) { c.updateButtonValue('trigger', 1); pulsing.step = 1; } else { c.updateButtonValue('trigger', 0); const p = pulsing; pulsing = null; setTimeout(p.done, 0); } };
	// A stick held for exactly n frames, each frame's time one fixed step (window.__stickFrames(hand, x, y, n), for XR_STEADY):
	// the stick walk moves by its speed times the frame time, so held from outside (round trips spanning a varying number of
	// frames of varying length) its stop moved by up to 4 cm between runs (the Tester, on 4f9be8a). Every later frame's time
	// is shifted by what the fixed steps took, so within a session the clock never runs backwards. The shift stays for later
	// sessions, so each Enter VR after it steps the clock back by |shift| against the page's own (whose frames carry no
	// shift): the app must take that, as a headset whose two clocks cross would need it to (js/xr.js frameStep, S11).
	// The emulator counts those held steps (xr.clock) and allows them only at a session's first frame.
	let holding = null, shift = 0, lastT = null;
	window.__stickFrames = (hand, x, y, n, step = 1000 / 72) => new Promise((done) => { holding = { hand, x, y, n, step, done }; });
	const holdStick = (t) => {
		if (!holding) return t + shift;
		const c = d.controllers[holding.hand];
		if (holding.n > 0) { c.updateAxes('thumbstick', holding.x, holding.y); holding.n--; const ft = (lastT ?? t + shift) + holding.step; shift = ft - t; return ft; }
		c.updateAxes('thumbstick', 0, 0); const h = holding; holding = null; setTimeout(h.done, 0); return t + shift;
	};
	const request = navigator.xr.requestSession.bind(navigator.xr);
	navigator.xr.requestSession = async (...args) => {
		const session = await request(...args), raf = session.requestAnimationFrame.bind(session);
		session.requestAnimationFrame = (cb) => raf((t, frame) => { tremble(); pulse(); estimate(session, frame); const ft = lastT = holdStick(t); cb(ft, frame); });
		return session;
	};
}, DEVICE);

let step = 0;
const results = [];
const check = (name, ok, detail = '') => {
	const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`;
	page?.evaluate((n) => { window.__step = n; }, `after check: ${name.slice(0, 80)}`).catch(() => {}); // (the rulebook's breaches say which step they came in: js/interaction-check.js where())
	results.push(line);
	if (!ok) console.error(`(as it happens) ${line}`); // (shown even if a later step crashes)
	if (process.env.XR_UNTIL && name.startsWith(process.env.XR_UNTIL)) { console.log(results.join('\n')); process.exit(0); } // (XR_UNTIL=<start of a check's name>: stop there, to debug one)
};
const geometriesAt = {}; // (XR_STEADY: the geometries uploaded by each shot, so a count that differs between two runs points at its step)
const shot = async (name) => {
	await page.evaluate((n) => { window.__step = n; }, `shot ${name}`).catch(() => {});
	await page.waitForTimeout(250);
	// XR_STEADY: the hand's keys and the tools glide on frame time (js/zones.js dampTowards): wait until they have come to rest, so a slow run's picture matches.
	// Inside, the body's direction follows the head slowly and stops anywhere within 1° of it (js/zones.js followBody): set it to the head's once at rest.
	if (STEADY) {
		await page.waitForFunction(() => !window.__casawalk?.xr?.body?.following, null, { timeout: 3000, polling: 'raf' }).catch(() => {});
		await page.evaluate(() => { const x = window.__casawalk?.xr; if (x?.body && !x.body.following) x.body.yaw = x.viewYaw(); });
		await page.waitForFunction(() => { const x = window.__casawalk?.xr, still = (v) => !v || v.length() < 0.002; return !x?.session || (still(x.ui.wrist.vel) && still(x.fan?.vel)); }, null, { timeout: 3000, polling: 'raf' }).catch(() => {});
		// A held tool settles into the hand on frame time (js/hold.js): wait until it moves under 0.3 mm a frame (the hands' tremble is 0.15 mm) for 5 frames.
		await page.waitForFunction(() => { const x = window.__casawalk?.xr, o = x?.fan?.slots.find((s) => s.held)?.object, w = window.__heldStill ??= { p: null, n: 0 };
			if (!o) return true; const p = o.getWorldPosition(new (x.rig.position.constructor)()); w.n = w.p && w.p.distanceTo(p) < 3e-4 ? w.n + 1 : 0; w.p = p; return w.n >= 5; }, null, { timeout: 3000, polling: 'raf' }).catch(() => {});
		// A tip's looping hand (js/tip-demo.js), in the pause or on a move card: held at one moment of its loop for the picture.
		await page.evaluate(() => { const x = window.__casawalk?.xr; for (const d of [x?.pause?.demo]) { const st = d?.state; if (!st || st.out || d.update !== Object.getPrototypeOf(d).update) continue; st.t = 2; st.fade = 1; d.draw(st); d.update = () => {}; d.steadyHeld = true; } });
		await frames(3);
	}
	await page.screenshot({ path: path.join(out, `xr-${String(++step).padStart(2, '0')}-${name}.png`) });
	if (STEADY) await page.evaluate(() => { const x = window.__casawalk?.xr; for (const d of [x?.pause?.demo]) if (d?.steadyHeld) { delete d.update; delete d.steadyHeld; } });
	if (STEADY) geometriesAt[name] = await page.evaluate(() => window.__casawalk?.renderer.info.memory.geometries ?? null).catch(() => null);
};
const THREE_deg = (r) => r * 180 / Math.PI;
const frames = (n = 10) => page.waitForTimeout(n * 20);

/** Points a controller from `from` at `to` (world metres, local-floor space). */
const aim = (hand, from, to) => page.evaluate(async ({ hand, from, to }) => {
	const THREE = await import('three');
	const c = window.__device.controllers[hand];
	const dir = new THREE.Vector3(...to).sub(new THREE.Vector3(...from)).normalize();
	const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
	c.position.set(...from);
	c.quaternion.set(q.x, q.y, q.z, q.w);
}, { hand, from, to });
const button = (hand, id, v) => page.evaluate(({ hand, id, v }) => window.__device.controllers[hand].updateButtonValue(id, v), { hand, id, v });
// Which of the app's button states (js/xr-input.js) each emulated button sets.
const STATE_KEY = { trigger: 'trigger', squeeze: 'grip', 'a-button': 'a', 'x-button': 'a', 'b-button': 'b', 'y-button': 'b', thumbstick: 'stickPress' };
/** Waits (up to 1 s) until the app has read a button as pressed or released, so no click falls between two frames. */
const appSees = (hand, id, v) => page.waitForFunction(({ hand, key, v }) => { const c = window.__casawalk.xr.input.hands[hand]; return !c || !window.__casawalk.xr.session || c.state[key] === v; },
	{ hand, key: STATE_KEY[id], v }, { timeout: 1000, polling: 5 }).catch(() => {});
/** Holds B or Y 0.6 s of the app's time (it is ← Back since the next build's step 5: a short press does nothing), then lets go. */
const holdBack = async (hand, id) => { await button(hand, id, 1); await page.waitForFunction(() => !!window.__casawalk.xr.layerFx, null, { timeout: 10000, polling: 'raf' }).catch(() => {}); await button(hand, id, 0); await frames(3); };
const click = async (hand, id) => { await button(hand, id, 1); await frames(4); await appSees(hand, id, true); await button(hand, id, 0); await frames(4); await appSees(hand, id, false); };
/**
 * Moves an emulated hand ('hand') or controller so its touch tip (the index
 * fingertip, or the controller's tip nub) passes through world points, a few
 * frames each (the app reads the tip once a frame).
 */
const tipPath = async (kind, side, points, wait = 3) => {
	for (const p of points) {
		for (let k = 0; k < 2; k++) { // (twice: the second pass corrects what one frame of lag left)
			await page.evaluate(({ kind, side, p }) => {
				const x = window.__casawalk.xr, d = window.__device, V = x.rig.position.constructor;
				const c = x.input.controllers.find((c) => c.handedness === side);
				x.rig.updateMatrixWorld(true);
				const want = x.rig.worldToLocal(new V(...p)), have = x.rig.worldToLocal(c.touch.tip.clone());
				const dev = kind === 'hand' ? d.hands[side] : d.controllers[side];
				dev.position.set(dev.position.x + want.x - have.x, dev.position.y + want.y - have.y, dev.position.z + want.z - have.z);
			}, { kind, side, p });
			await frames(wait);
		}
	}
};
/**
 * Presses a menu key by touch, straight along the panel's normal: the tip's
 * centre from `from` in front of the face to `to` (negative: pushed in), then
 * back out to 8 cm. hold: stay pushed in; backOnly: only come back out.
 */
const pressKey = async (kind, side, menu, id, { from = 0.06, to = -0.006, hold = false, backOnly = false } = {}) => {
	const pts = await page.evaluate(({ menu, id, from, to }) => {
		const x = window.__casawalk.xr, p = x.menus[menu], tab = p.tabOf?.(id);
		if (tab && tab !== p.tab) p.setTab(tab); // (the board opens on How to move: show the cell's tab first)
		const r = p.rects().find((r) => r.id === id);
		const g = p.mesh.geometry.parameters, V = x.rig.position.constructor;
		const lx = ((r.x + r.w / 2) / p.size.w - 0.5) * g.width, ly = (0.5 - (r.y + r.h / 2) / p.size.h) * g.height;
		p.mesh.updateMatrixWorld(true);
		const at = (z) => p.mesh.localToWorld(new V(lx, ly, z)).toArray();
		const steps = 12;
		return { path: Array.from({ length: steps + 1 }, (_, i) => at(from + (to - from) * i / steps)), out: at(0.08) };
	}, { menu, id, from, to });
	if (!backOnly) await tipPath(kind, side, pts.path, 2);
	if (!hold) await tipPath(kind, side, [pts.out], 3);
};
/** Where the Settings card's Close key is (world), or null with no card open (build 326's D4). */
const closeKeyAt = () => page.evaluate(() => { const ui = window.__casawalk.xr.ui; if (!ui.menu || !ui.closeKey.group.visible) return null; ui.closeKey.group.updateWorldMatrix(true, false); return ui.closeKey.face.getWorldPosition(new (ui.closeKey.group.position.constructor)()).toArray(); });
/** Presses the Close key under the Settings card by touch, straight along its normal (as pressKey; the Tester's check, D4). */
const pressCloseKey = async (kind, side, { from = 0.06, to = -0.006 } = {}) => {
	const pts = await page.evaluate(({ from, to }) => {
		const x = window.__casawalk.xr, k = x.ui.closeKey, V = x.rig.position.constructor;
		k.group.updateWorldMatrix(true, false);
		const at = (z) => k.group.localToWorld(new V(0, 0, 0.006 + z)).toArray();
		const steps = 12;
		return { path: Array.from({ length: steps + 1 }, (_, i) => at(from + (to - from) * i / steps)), out: at(0.12) };
	}, { from, to });
	await tipPath(kind, side, pts.path, 2);
	await tipPath(kind, side, [pts.out], 3);
};
/** Presses one of the main hand's keys ('back', 'settings') by touch, straight along its normal (as pressKey). */
const pressWristKey = async (kind, side, slot, { from = 0.06, to = -0.006 } = {}) => {
	const pts = await page.evaluate(({ slot, from, to }) => {
		const x = window.__casawalk.xr, k = x.ui.wrist.keys[slot], V = x.rig.position.constructor;
		k.group.updateMatrixWorld(true);
		const at = (z) => k.group.localToWorld(new V(0, 0, 0.006 + z)).toArray();
		const steps = 12;
		return { path: Array.from({ length: steps + 1 }, (_, i) => at(from + (to - from) * i / steps)), out: at(0.12) };
	}, { slot, from, to });
	await tipPath(kind, side, pts.path, 2);
	await tipPath(kind, side, [pts.out], 3);
};
const stick = (hand, x, y) => page.evaluate(({ hand, x, y }) => window.__device.controllers[hand].updateAxes('thumbstick', x, y), { hand, x, y });
const state = () => page.evaluate(() => {
	const x = window.__casawalk.xr;
	const head = x.mode ? x.headWorld().toArray() : null;
	return { mode: x.mode, presenting: window.__casawalk.renderer.xr.isPresenting, session: x.sessionMode, view: x.view,
		showroom: x.showroom.visible, walkSky: x.walkSky.visible, yaw: x.modes.dollhouse.doll.yaw, zoom: x.modes.dollhouse.doll.zoom, pos: x.modes.dollhouse.doll.pos.toArray(),
		marker: x.modes.dollhouse.markers.some((m) => m.visible), rig: x.rig.position.toArray(), rigYaw: x.rig.rotation.y, head, lift: x.lift,
		ceilings: x.model?.layers.ceilings.visible, menu: x.menu ? Object.keys(x.menus).find((k) => x.menus[k] === x.menu) : null,
		hover: x.menu?.hover ?? null, anchorScale: x.anchor.scale.x, keys: x.ui.wrist.holder?.handedness ?? null, snap: x.snapAngle, height: x.personHeight, layerFx: !!x.layerFx,
		arc: x.modes.walk.arc.dots.visible, ring: x.modes.walk.arc.ring.visible ? x.modes.walk.arc.ring.position.toArray() : null, valid: x.modes.walk.tele?.result?.valid ?? null,
		stage: [...x.stage.position.toArray(), x.stage.rotation.y] };
});
/**
 * World position of a target on the open menu: a button or switch (id), a
 * choice's option (id, value).
 */
const menuPoint = (id, value) => page.evaluate(async ({ id, value }) => {
	const THREE = await import('three');
	const p = window.__casawalk.xr.menu;
	// (Since 25 Nov the board opens on How to move: a cell on another tab is shown first, as a person would.)
	const tab = p.tabOf?.(id);
	if (tab && tab !== p.tab) p.setTab(tab);
	const r = p.rects().find((b) => b.id === id && (value === undefined || b.value === value));
	if (!r) throw new Error(`no menu target ${id} ${value ?? ''}`);
	const x = r.x + r.w / 2;
	const u = x / p.size.w, v = 1 - (r.y + r.h / 2) / p.size.h;
	const g = p.mesh.geometry.parameters;
	p.mesh.updateMatrixWorld(true);
	return p.mesh.localToWorld(new THREE.Vector3((u - 0.5) * g.width, (v - 0.5) * g.height, 0)).toArray();
}, { id, value });
/** A menu cell's current state: { value, label, disabled, note }. */
const cell = (menu, id) => page.evaluate(({ menu, id }) => { const c = window.__casawalk.xr.menus[menu].get(id); return { value: c.value, label: c.label, disabled: !!c.disabled, note: c.note ?? null }; }, { menu, id });
/** World position of one of the main hand's keys' face ('back': ← Back, 'settings': Settings). */
const keyPoint = async (slot) => {
	return page.evaluate(async (slot) => {
		const THREE = await import('three'), k = window.__casawalk.xr.ui.wrist.keys[slot];
		k.face.updateMatrixWorld(true);
		return k.face.getWorldPosition(new THREE.Vector3()).toArray();
	}, slot);
};
/** A point 30 cm straight in front of a wrist-menu key (world), to aim a laser at it head-on: from the side it would cross a neighbouring key first. */
const keyFront = (slot) => page.evaluate(async (slot) => {
	const THREE = await import('three'), k = window.__casawalk.xr.ui.wrist.keys[slot];
	k.face.updateMatrixWorld(true);
	const n = new THREE.Vector3(0, 0, 1).transformDirection(k.face.matrixWorld);
	return k.face.getWorldPosition(new THREE.Vector3()).addScaledVector(n, 0.3).toArray();
}, slot);
/** Waits until a move between layers (the dive or surface transition) is over. */
/** The move over (the place lit), without waiting for the tools to arrive (D11): for what shows the moment you arrive, the room's name. */
const settledMove = () => page.waitForFunction(() => !window.__casawalk.xr.layerFx, null, { timeout: 20000 }).catch(() => {});
const settled = async () => {
	await settledMove();
	// (After a move the tools arrive once the place is lit, 1.5 s and their rest later (build 326's D11): the test waits for them as a person would.)
	await page.waitForFunction(() => { const f = window.__casawalk.xr.fan; return !f?.arriving && (f?.alpha ?? 1) >= 1; }, null, { timeout: 15000, polling: 'raf' }).catch(() => {});
};
/**
 * Presses one of the main hand's keys with the left controller's laser (the
 * keys float over the right hand, which can't press its own), then waits for
 * any move between layers. (They always show: build 215's C8.)
 */
const pressWrist = async (slot) => {
	// (Wait for the keys to be still: over the levels stack they rise on a spring as the hand moves, the Designer's ruling before A2.)
	await page.waitForFunction(() => { const w = window.__casawalk.xr.ui.wrist; return !w.gliding && (w._liftVel?.length() ?? 0) < 0.005; }, null, { timeout: 5000, polling: 'raf' }).catch(() => {});
	const at = await keyPoint(slot), from = await toLocal(await keyFront(slot));
	await aim('left', from, await toLocal(at)); await frames(5);
	if (slot === 'back') { // (← Back is held 1 s: the trigger stays down until the move begins)
		await button('left', 'trigger', 1);
		await page.waitForFunction(() => !!window.__casawalk.xr.layerFx, null, { timeout: 10000, polling: 'raf' }).catch(() => {});
		await button('left', 'trigger', 0); await frames(3);
	} else await click('left', 'trigger');
	await restLeft(); await frames(3);
	await settled();
};
/** Opens the settings wing: the Settings key. */
const openBoard = () => pressWrist('settings');
/** Converts a world point to tracking space (where IWER poses live). */
const toLocal = (p) => page.evaluate((p) => { const x = window.__casawalk.xr; x.rig.updateMatrixWorld(true); return x.rig.worldToLocal(new (x.rig.position.constructor)(...p)).toArray(); }, p);
/** Aims from a tracking-space point at a world point. */
const aimW = async (hand, from, world) => aim(hand, from, await toLocal(world));
const lookDown = (a = -0.45) => page.evaluate((a) => { window.__device.quaternion.set(Math.sin(a / 2), 0, 0, Math.cos(a / 2)); }, a);
const lookAhead = () => page.evaluate(() => window.__device.quaternion.set(0, 0, 0, 1));
const R = [0.25, 1.1, -0.25], L = [-0.25, 1.0, -0.2];
const restRight = () => aim('right', R, [1.1, 1.1, -1.2]); // pointing at nothing (out past the scale model's side: since build 215's C6 it is nearer)
const restLeft = () => aim('left', L, [-1.1, 1.0, -1.2]);
/** Aims a laser at a point on the open wing from 0.4 m in front of it (a wing is 0.55 m from the eyes: from the resting hand the beam would graze it). */
const aimAtMenu = async (hand, target) => {
	const from = await page.evaluate((t) => { const x = window.__casawalk.xr, V = x.rig.position.constructor, m = x.menu.mesh; m.updateMatrixWorld(true);
		const n = new V(0, 0, 1).transformDirection(m.matrixWorld); x.rig.updateMatrixWorld(true);
		return x.rig.worldToLocal(new V(...t).addScaledVector(n, 0.4)).toArray(); }, target);
	await aim(hand, from, await toLocal(target));
};
/** Clicks a menu target with the right laser; first its tab, if it is on another one. */
const clickMenu = async (id, value) => {
	const tab = await page.evaluate((id) => { const p = window.__casawalk.xr.menu, t = p.tabOf(id); return t && t !== p.tab ? t : null; }, id);
	if (tab) { await aimAtMenu('right', await menuPoint('#tab', tab)); await frames(5); await click('right', 'trigger'); }
	await aimAtMenu('right', await menuPoint(id, value)); await frames(5); await click('right', 'trigger');
};
/** The kept photos (the page's roll), newest first. */
const photos = () => page.evaluate(async () => (await import('/js/storage.js')).listPhotos());
/** World point on top of the model (plinth centre, slightly forward). */
const modelTop = () => page.evaluate(async () => {
	const x = window.__casawalk.xr, V = x.modes.dollhouse.doll.pos.constructor;
	const p = x.stage.localToWorld(x.modes.dollhouse.doll.pos.clone().add(new V(0.05, 0.02, 0.25)));
	if (x.mode !== 'dollhouse' || x.findFloor(p.clone(), 0.5)) return p.toArray();
	// (No floor there, e.g. a pond, which is never a landing: aim at the middle of the largest room instead.)
	const { roomLanding, area } = await import('/js/rooms.js');
	const rooms = (x.model.plan?.rooms ?? []).filter((r) => r.name).sort((a, b) => area(b.points) - area(a.points));
	for (const r of rooms) {
		const l = roomLanding(r);
		if (!l) continue;
		const q = x.centerer.localToWorld(new V(l.x, r.floorY, l.z));
		if (x.findFloor(q.clone(), 0.5)) return q.toArray();
	}
	return p.toArray();
});
const waitXR = () => page.waitForFunction(() => { const x = window.__casawalk.xr; return x.mode && !x.pendingRecentre && x.ui.wrist.holder && !x.layerFx && !x.fan?.arriving && x.ui.wrist.alpha >= 1 && (x.ui.wrist.pop ?? 1) >= 1; }, null, { timeout: 45000 }).catch(() => {}); // (and the tools and the main hand's keys arrived: build 326's D11) // (Enter VR holds the dark until the head has a pose and the room is ready, at most 3 s of real time: js/pause.js. The emulator's slow start comes first.)
/** The Enter VR tip, once chosen: its words' kind, and where it stands from the head (the audit's B1). */
const enterTip = async () => {
	await page.waitForFunction(() => { const p = window.__casawalk.xr.pause.fx?.pause; return !p || (!p.choosing && p.tip); }, null, { timeout: 15000, polling: 'raf' }).catch(() => {});
	return page.evaluate(() => {
		const x = window.__casawalk.xr, P = x.pause, p = P.fx?.pause, V = x.rig.position.constructor;
		const head = new V().setFromMatrixPosition(x.camera.matrix), at = P.group.position.clone().sub(head);
		const fwd = new V(0, 0, -1).transformDirection(x.camera.matrix).setY(0).normalize();
		return { tip: p?.tip?.id ?? null, kind: p?.kind ?? null, words: P.tipLabel.text, shown: P.group.visible, ring: P.floor.visible,
			dist: +Math.hypot(at.x, at.z).toFixed(2), ahead: +at.clone().setY(0).normalize().dot(fwd).toFixed(3), ringUnder: +Math.hypot(P.floor.position.x - head.x, P.floor.position.z - head.z).toFixed(2) };
	});
};
/** What a session leaves on the 2D page: should be nothing. Returns the names of what was left. */
const leftovers = () => page.evaluate(() => {
	const S = window.__casawalk, x = S.xr, bad = [], want = (n, ok) => ok || bad.push(n);
	want('session', x.session === null && x.mode === null);
	want('grab/tele/fade/drag', !x.modes.dollhouse.grab && !x.modes.walk.tele && !x.modes.walk.fade && !x.pendingRecentre);
	want('menu', x.menu === null && Object.values(x.menus).every((p) => !p.mesh.visible && !p.open));
	want('layers', !x.layerFx && !(x.veil.amount('layer') > 0) && !x.arrival.mesh.visible);
	want('hands note', !x.ui.handsNote.mesh.visible);
	want('photo', !x.photoPending && !x.ui.photoFx && !x.veil.mesh.visible && !x.fan.camera.prints.length);
	want('arc', !x.modes.walk.arc.dots.visible && !x.modes.walk.arc.ring.visible);
	want('keys', !x.ui.wrist.group.visible && !x.ui.wrist.holder);
	want('hands', x.handViews.every((v) => !v.group.visible));
	want('controllers', x.input.controllers.every((c) => !c.ray.visible && !c.grip.visible));
	want('rooms', !x.showroom.visible && !x.stage.visible && !x.walkSky.visible && x.modes.dollhouse.markers.every((m) => !m.visible));
	want('rig', x.rig.position.lengthSq() === 0 && x.rig.rotation.y === 0 && x.lift === 0);
	want('anchor', x.anchor.position.lengthSq() === 0 && x.anchor.rotation.y === 0 && x.anchor.scale.x === 1);
	want('ground', x.model.layers.ground.visible);
	want('storeys', [...Object.values(x.model.layers), x.model.lamps].every((g) => (g?.children ?? []).every((m) => m.visible)));
	want('see-through', x.seeThrough.amount === 0);
	want('background/depth', S.scene.background !== null && S.depth.uniform.value === 0);
	return bad;
});
/** A fresh dollhouse (head at 1.6 m, hands at rest): returns what is wrong. */
const entry = () => page.evaluate(() => {
	const x = window.__casawalk.xr, bad = [], want = (n, ok) => ok || bad.push(n);
	want('dollhouse', x.mode === 'dollhouse' && x.menu === null);
	want('gallery', x.showroom.visible && x.stage.visible && x.gallery.visible && x.pedestal.visible && !x.walkSky.visible && !x.model.layers.ground.visible);
	want('model reset', x.modes.dollhouse.doll.yaw === 0 && x.modes.dollhouse.doll.zoom === 1 && Math.abs(x.anchor.scale.x - x.baseScale) < 1e-9);
	want('idle: grab', !x.modes.dollhouse.grab); want('idle: aim', !x.modes.walk.tele); want('idle: fade', !x.modes.walk.fade && !(x.veil.amount('teleport') > 0));
	want('idle: arc', !x.modes.walk.arc.dots.visible); want('idle: markers', x.modes.dollhouse.markers.every((m) => !m.visible));
	want('keys over the right controller', x.ui.wrist.holder?.handedness === 'right' && x.ui.wrist.group.visible);
	want('lasers', x.input.active().length === 2 && x.input.active().every((c) => c.line.visible));
	want('eyes 1.89', Math.abs(x.headWorld().y - 1.89) < 0.005);
	return bad;
});
const lasers = () => page.evaluate(() => window.__casawalk.xr.input.active().map((c) => `${c.handedness}:${c.line.visible ? 'on' : 'off'}`).sort().join(' '));
/** World point at (u, v) on the open menu (0..1 across, 0..1 up). */
const panelPoint = (u, v) => page.evaluate(async ({ u, v }) => {
	const THREE = await import('three'), p = window.__casawalk.xr.menu, g = p.mesh.geometry.parameters;
	p.mesh.updateMatrixWorld(true);
	return p.mesh.localToWorld(new THREE.Vector3((u - 0.5) * g.width, (v - 0.5) * g.height, 0)).toArray();
}, { u, v });

/**
 * Fingerprint of the headset scene (runs in the page): what is shown and
 * where, both menus cell by cell, the hands, draw calls and triangles after
 * two fresh frames, visible meshes counted by path, the saved settings.
 */
const FINGERPRINT = async () => {
	const S = window.__casawalk, x = S.xr, r = S.renderer;
	for (let i = 0; i < 2; i++) { const f = r.info.render.frame; S.invalidate(); for (let t = 0; r.info.render.frame === f && t < 100; t++) await new Promise((ok) => setTimeout(ok, 10)); }
	const n = (v) => Math.round(v * 1e4) / 1e4, v3 = (v) => v.toArray().map(n), vis = (o) => o.visible;
	const where = (o) => { const p = []; for (let a = o; a && a !== S.scene; a = a.parent) p.unshift(a.name || a.type); return p.join('/'); };
	const census = {};
	S.scene.traverseVisible((o) => { if ((o.isMesh || o.isLine || o.isPoints) && o.material?.visible !== false) census[where(o)] = (census[where(o)] ?? 0) + 1; });
	const menu = (p) => ({ title: p.title, size: [p.size.w, p.size.h], shown: p.mesh.visible, list: null,
		rows: p.rows.map((row) => row.map((c) => [c.id, c.type, c.label, c.value ?? null, !!c.disabled, c.note ?? null, false, (c.options ?? []).map((o) => `${o.value}=${o.label}`).join(',')].join('|'))) });
	const KEYS = ['casawalk.snapAngle', 'casawalk.height', 'casawalk.view', 'casawalk.solidWalls', 'casawalk.seeThrough', 'casawalk.light', 'casawalk.shadows', 'casawalk.depth', 'casawalk.mainHand'];
	return {
		mode: x.mode, session: x.sessionMode, view: x.view, menu: x.menu?.title ?? null,
		busy: [!!x.modes.dollhouse.grab, !!x.modes.walk.tele, !!x.modes.walk.fade, false, !!x.pendingRecentre, !!x.photoPending],
		shown: { ...Object.fromEntries(['showroom', 'stage', 'gallery', 'pedestal', 'walkSky'].map((k) => [k, vis(x[k])])), fadeMesh: x.veil.amount('teleport') > 0, flash: x.veil.amount('flash') > 0 }, // (one veil since A5: the same facts as the old spheres' visibility)
		layers: Object.fromEntries(Object.entries(x.model.layers).map(([k, g]) => [k, [g.visible, g.children.filter(vis).length]])), maxStorey: x.maxStorey,
		markers: x.modes.dollhouse.markers.map(vis), arc: [vis(x.modes.walk.arc.dots), vis(x.modes.walk.arc.ring)], prints: x.fan.camera.prints.length,
		rig: [...v3(x.rig.position), n(x.rig.rotation.y), n(x.lift), n(x.modes.dollhouse.dollLift)], stage: [...v3(x.stage.position), n(x.stage.rotation.y)],
		anchor: [...v3(x.anchor.position), n(x.anchor.rotation.y), n(x.anchor.scale.x)], doll: [...v3(x.modes.dollhouse.doll.pos), n(x.modes.dollhouse.doll.yaw), n(x.modes.dollhouse.doll.zoom)],
		plinth: [n(x.plinthSize.W), n(x.plinthSize.D), n(x.plinthDistance), n(x.baseScale)],
		clip: [x.camera.near, x.camera.far], background: S.scene.background?.getHex?.() ?? S.scene.background,
		hands: x.input.controllers.map((c) => [c.handedness, vis(c.ray), vis(c.grip), vis(c.line), vis(c.dot), x.ui.wrist.holder === c]),
		wrist: [x.ui.wrist.side, vis(x.ui.wrist.group), false], // (the main hand's keys, build 215's C8: their side, shown; the third: Help's card, gone since 25 Nov)
		menus: { dollhouse: menu(x.menus.dollhouse), walk: menu(x.menus.walk) },
		settings: [x.snapAngle, x.personHeight, false, x.seeThroughAmount, S.lighting.time, S.lighting.shadows, S.depth.enabled],
		draw: [r.info.render.calls, r.info.render.triangles, r.info.memory.geometries, r.info.memory.textures],
		census, children: [S.scene.children.length, x.rig.children.length, x.stage.children.length, x.centerer.children.length],
		storage: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])),
	};
};
/** Differences between two fingerprints (numbers within 0.001 count as equal). */
const diffs = (a, b, p = '') => {
	if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-3 ? [] : [`${p} ${a} → ${b}`];
	if (a && b && typeof a === 'object' && typeof b === 'object') return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diffs(a[k], b[k], `${p}.${k}`));
	return JSON.stringify(a) === JSON.stringify(b) ? [] : [`${p} ${JSON.stringify(a)} → ${JSON.stringify(b)}`];
};
const baseline = process.env.XR_BASELINE ? JSON.parse(fs.readFileSync(path.resolve(root, process.env.XR_BASELINE), 'utf8')) : null;
const prints = {};
// XR_STEADY with XR_BASELINE: how far the app's own place may be from the baseline's before the replay sets it there
// (m, degrees): timing noise is millimetres; a change that moves a landing, a stick-walk stop or the model fails.
const STEADY_GAP = { place: 0.05, placeDeg: 2, doll: 0.02, dollDeg: 2 };
/** The gap between the app's own [x, y, z(, yaw)] and the baseline's: { cm, deg }. */
const steadyGap = (own, was) => ({ cm: Math.hypot(own[0] - was[0], own[1] - was[1], own[2] - was[2]) * 100,
	deg: own.length > 3 ? Math.abs(Math.atan2(Math.sin(own[3] - was[3]), Math.cos(own[3] - was[3]))) * 180 / Math.PI : 0 });
/**
 * Where the baseline run's pictures were taken (XR_BASELINE): its replayed places when it was itself a steady replay
 * (the app's own sit beside them, a few mm or cm away), else its own. kind: 'landings', 'places' or 'dolls'.
 */
const baselineUsed = (kind, k) => baseline?.replayed?.[kind]?.[k] ?? baseline?.[kind]?.[k] ?? null;
/** Checks the app's own place k against the baseline's own (XR_BASELINE): within the replay's tolerance, or the run fails. */
const steadyCheck = (what, k, own, was, maxM, maxDeg) => {
	if (!was) return;
	const g = steadyGap(own, was);
	if (g.cm > maxM * 100 || g.deg > maxDeg) check(`steady replay: ${what} ${k} moved ${g.cm.toFixed(1)} cm, ${g.deg.toFixed(1)}° (beyond ${maxM * 100} cm, ${maxDeg}°)`, false, JSON.stringify({ own, was }));
	steadyWorst[what] = Math.max(steadyWorst[what] ?? 0, g.cm);
};
const steadyWorst = {}; // (the largest gap of each kind, cm: the run's last line reports them)
// XR_STEADY: where you stood after each teleport and stick walk, in order (the app's own, recorded; replayed from XR_BASELINE's).
const steadyPlaces = [], steadyPlacesReplayed = [];
/** After a stick walk (XR_STEADY): you stand where the baseline run stood (frame timing moves you a little), once the app's own stop is checked. */
const steadyPlace = async () => {
	if (!STEADY) return;
	const k = steadyPlaces.length, was = baselineUsed('places', k);
	const own = await page.evaluate((was) => { const r = window.__casawalk.xr.rig, own = [...r.position.toArray(), r.rotation.y]; if (was) { r.position.fromArray(was.slice(0, 3)); r.rotation.y = was[3]; r.updateMatrixWorld(true); } return own; }, was);
	steadyCheck('place', k, own, baseline?.places?.[k] ?? null, STEADY_GAP.place, STEADY_GAP.placeDeg);
	steadyPlaces.push(own); steadyPlacesReplayed.push(was ?? own);
};
// XR_STEADY: where the model stood on (or over) the plinth after each grab, in order (the app's own, recorded; replayed from XR_BASELINE's).
const steadyDolls = [], steadyDollsReplayed = [];
/** After a grab moves the scale model (XR_STEADY): it stands where the baseline run's did (the grab's timing moves it a little), once the app's own place is checked. */
const steadyDoll = async () => {
	if (!STEADY) return;
	const k = steadyDolls.length, was = baselineUsed('dolls', k);
	const own = await page.evaluate((was) => { const d = window.__casawalk.xr.modes.dollhouse, own = [...d.doll.pos.toArray(), d.doll.yaw]; if (was) { d.doll.pos.fromArray(was.slice(0, 3)); d.doll.yaw = was[3]; d.apply(); } return own; }, was);
	steadyCheck('model', k, own, baseline?.dolls?.[k] ?? null, STEADY_GAP.doll, STEADY_GAP.dollDeg);
	steadyDolls.push(own); steadyDollsReplayed.push(was ?? own);
};
/** Records the fingerprint at a named moment; with XR_BASELINE, checks it against the recorded one. */
// S11 (the stale-input class: a hand model drawn beside its own controller at an entry): at every fingerprint, the
// input sources as the session reports them, the emulator's mode, and what the app made of each entry and draws.
// Printed only (kept out of the fingerprint, so baselines still compare).
const inputLog = (label) => page.evaluate((label) => {
	const x = window.__casawalk?.xr, d = window.__device, s = x?.session;
	const shown = (o) => { for (let a = o; a; a = a.parent) if (!a.visible) return false; return !!o; };
	const src = s ? [...s.inputSources].map((i) => `${i.handedness}:${i.hand ? 'hand' : 'pad'}`).join(' ') : '-';
	const app = x ? x.input.controllers.map((c, i) => `#${i} ${c.handedness ?? '?'}:${c.isHand ? 'hand' : c.isController ? 'pad' : '-'}${shown(x.handViews[i]?.group) ? ' HAND' : ''}${shown(c.body) || shown(c.model) ? ' PAD' : ''}`).join(' | ') : '-';
	const skins = [];
	window.__casawalk?.scene?.traverseVisible((o) => { if (o.isSkinnedMesh) { const p = []; for (let a = o; a && a.parent; a = a.parent) p.unshift(a.name || a.type); skins.push(p.join('/')); } });
	const side = (k) => x ? x.input.controllers.map((c, i) => c.handedness === k ? { hand: shown(x.handViews[i]?.group), pad: shown(c.body) || shown(c.model) } : null).filter(Boolean) : [];
	const doubled = ['left', 'right'].filter((k) => side(k).some((e) => e.hand) && side(k).some((e) => e.pad));
	return { line: `INPUT ${label}: mode ${d?.primaryInputMode ?? '?'}; session [${src}]; app ${app}; skinned ${skins.length ? skins.join(', ') : 'none'}`, doubled };
}, label).then(({ line, doubled }) => { console.log(line); check(`S11: one hand, one input shown at "${label}" (never a hand model and a controller for the same side)`, !doubled.length, `${doubled.join(', ')}: ${line}`); },
	(e) => check(`S11: one hand, one input shown at "${label}" (never a hand model and a controller for the same side)`, false, `the input log failed: ${e.message}`));
const fingerprint = async (label) => {
	await inputLog(label);
	const fp = prints[label] = await page.evaluate(FINGERPRINT);
	if (baseline) { const d = diffs(baseline.prints[label], fp); check(`fingerprint "${label}" unchanged`, d.length === 0, d.slice(0, 4).join('; ')); }
	return fp;
};
let bad;

console.log(`Fixture: ${fixture}   Device: ${DEVICE}`);
// The empty page: two welcome notes by the cards; they go once a model is open.
await page.goto(`http://localhost:${PORT}/?test`);
await page.waitForFunction(() => !document.getElementById('welcome').hidden, null, { timeout: 5000 }).catch(() => {});
const welcome = () => page.evaluate(() => {
	const r = (el) => el.getBoundingClientRect(), w = document.getElementById('welcome');
	if (w.hidden) return { shown: false };
	const over = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
	const cards = [r(document.getElementById('panel')), r(document.getElementById('view'))];
	const notes = [...w.querySelectorAll('.step')];
	const texts = [...w.querySelectorAll('.num, .text')].map(r);
	return { shown: true, layout: w.dataset.layout, notes: notes.length, clear: !texts.some((t) => cards.some((c) => over(t, c))), inside: texts.every((t) => t.top >= 0 && t.bottom <= innerHeight),
		under: Math.abs(r(notes[0]).left - cards[0].left) < 2 && r(notes[0]).top > cards[0].bottom && Math.abs(r(notes[1]).left - cards[1].left) < 2 && r(notes[1]).top > cards[1].bottom,
		formats: /\.sh3d.*\.zip.*\.obj.*\.glb/.test(notes[0].textContent) && !/\.sh3d/.test(document.getElementById('panel').textContent) };
});
let wl = await welcome();
check('welcome notes sit under the two cards on the empty page', wl.shown && wl.notes === 2 && wl.layout === 'below' && wl.under && wl.clear && wl.inside && wl.formats, JSON.stringify(wl));
await shot('welcome');
await page.goto(`http://localhost:${PORT}/?test&off=jump&model=${encodeURIComponent(fixture)}${process.env.XR_QUERY ? `&${process.env.XR_QUERY}` : ''}`); // (XR_QUERY=hands: the bare-hand readout in the shots; off=jump: this test places hands in one frame, as no person can, so S12's wrong-place rule is on only in its own checks, s12check)
check('model loads', await page.evaluate(() => window.__casawalk.ready));
{
	await frames(10);
	const b = await page.evaluate(() => { const el = document.getElementById('build'), r = el.getBoundingClientRect(); return { text: el.textContent, left: r.left, bottom: innerHeight - r.bottom, button: !!el.querySelector('button') }; });
	// A newer build on the site (the check asks the site, never the cache): the Reload button appears; nothing reloads by itself.
	await page.route('**/js/version.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const BUILD = { number: 999999, date: \'2030-01-01T00:00:00Z\' };' }));
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await page.waitForFunction(() => !!document.querySelector('#build button'), null, { timeout: 5000 }).catch(() => {});
	const nb = await page.evaluate(() => ({ button: document.querySelector('#build button')?.textContent ?? null, xr: window.__casawalk.xr.newerBuild ?? null }));
	await page.unroute('**/js/version.js');
	check('a newer build on the site: "A newer version is available · Reload", and the headset knows', nb.button === 'A newer version is available · Reload' && nb.xr === 999999, JSON.stringify(nb));
	check('the page shows its build, small, in the bottom-left corner (no Reload: it is the latest)', /^Build \d+ · \d{1,2} [A-Z][a-z]{2} \d{4} \d\d:\d\d$/.test(b.text) && b.left < 40 && b.bottom < 40 && !b.button, JSON.stringify(b));
}
await frames(5);
check('welcome notes go once a model is open', (await welcome()).shown === false);
const enterVR = page.locator('#xr-buttons button', { hasText: 'Enter VR' });
check('one Enter VR button', await enterVR.count() === 1 && await page.locator('#xr-buttons button.xr').count() === 1);
// "Send to my Quest" is for computers and phones: in a headset's own browser (which the emulator says it is) it is not offered.
{
	const ua = await page.evaluate(() => navigator.userAgent);
	const onHeadset = /OculusBrowser|\bQuest\b/i.test(ua);
	check('Send to my Quest is offered on computers only', await page.locator('#send-quest').count() === (onHeadset ? 0 : 1), `headset browser: ${onHeadset}`);
}

// Head 1.6 m up, looking slightly down at the plinth.
// The pause's tips are off for the whole run (they would hold every move); their own check switches them on below.
await page.evaluate(() => { window.__casawalk.xr.pause.tipsOn = false; });
await page.evaluate(() => window.__device.position.set(0, 1.6, 0));
await lookDown();
await restRight();
await restLeft();
const enteredAt = Date.now();
await enterVR.click();
// Wait until the session is up: the keys float over the right hand and the plinth was placed.
await waitXR();
// XR_STEADY: the tools still, and each teleport lands where the baseline run's did (the aim's timing moves it a little).
if (STEADY) await page.evaluate((places) => {
	const x = window.__casawalk.xr, w = x.modes.walk, go = w.go.bind(w), V = x.rig.position.constructor;
	x.fan.bob = 0;
	window.__landings = []; window.__landingsReplayed = []; // (the app's own landings, checked at the end; the ones replayed)
	w.go = (target) => { const was = places?.[window.__landings.length]; const t = was ? new V(...was) : target; window.__landings.push(target.toArray()); window.__landingsReplayed.push(t.toArray()); return go(t); };
}, baseline ? (baseline.replayed?.landings ?? baseline.landings ?? null) : null); // (where the baseline's pictures were taken: baselineUsed)
{
	// The dark after Enter VR (js/pause.js): how long it really lasted, in wall time and in frames. It ends when the room is
	// ready (its frames steady); the pause's own cap (READY_LIMIT, 3 s of frame time) ending it means they never were.
	const last = await page.evaluate(() => window.__casawalk.xr.pause.last ?? null);
	const wall = (Date.now() - enteredAt) / 1000;
	console.log(`Enter VR: the dark lasted ${last ? last.waited.toFixed(2) : '?'} s from the first draw over ${last?.frames ?? '?'} frames (${wall.toFixed(1)} s from the click)${last?.capped ? ', ended by the 3 s cap' : ''}`);
	// (Here every frame is software-rendered, slow and uneven, so the cap often ends it: the log line says so. What can fail
	// here is the dark outlasting its cap: 3 s of real time, plus the one slow frame that crosses it. The real time needs a headset.)
	check('Enter VR: the dark never outlasts the pause\'s 3 s cap (real seconds)', !!last && last.transition === 'enter' && last.waited <= 3 + 1, JSON.stringify({ ...last, wall }));
}
await frames(10);
let s = await state();
check('enters the VR dollhouse', s.presenting && s.mode === 'dollhouse' && s.showroom, JSON.stringify({ mode: s.mode, session: s.session }));
check('dollhouse: eyes where a 2 m person\'s would be (1.89 m)', Math.abs(s.head[1] - 1.89) < 0.005 && Math.abs(s.rig[1] - 0.29) < 0.005, `eyes ${s.head[1].toFixed(3)} m, raised ${s.rig[1].toFixed(3)} m`);
check('the main hand\'s keys float over the right controller (the tool fan takes the left; build 215, C8)', s.keys === 'right', JSON.stringify({ keys: s.keys }));
{ // The right hand resting ready (pose R) hides nothing live: its keys stay full size (build 247's C7c: beside the hand, Walk in → kept them shrunk).
	await frames(10);
	// Twice: 10 frames after Enter VR (on arrival the keys appear already clear of the levels stack, never shrinking then rising: the lift is
	// set at once while they were not shown; the Tester's review), and settled.
	const read = () => page.evaluate(() => { const w = window.__casawalk.xr.ui.wrist; return { yielded: w.yielded, yieldK: +w.yieldK.toFixed(3), shown: w.group.visible, lift: +(w._lift?.length() ?? 0).toFixed(3) }; });
	const k0 = await read();
	await frames(30);
	const k = await read();
	check('the main hand\'s keys at full size with the right hand resting ready, on arrival and settled (pose R; build 247\'s C7c; the ruling before A2)', k0.shown && !k0.yielded && k0.yieldK < 0.05 && k.shown && !k.yielded && k.yieldK < 0.05, JSON.stringify({ k0, k }));
}
{
	// No two large surfaces at the same height: the model's floor is clear of the plinth top. (The plate standing on the plinth is not its top.)
	const gap = await page.evaluate(() => { const x = window.__casawalk.xr, V = x.rig.position.constructor; const floor = x.centerer.localToWorld(new V(0, x.model.bounds.min.y, 0)).y;
		const top = x.pedestal.localToWorld(new V(0, x.plinthH, 0)).y /* the slab's top: one plinth since step 1.2 */; return { gap: floor - top, near: x.camera.near, far: x.camera.far }; });
	check('the model\'s floor is clear of the plinth top (no flicker)', gap.gap > 0.003 && gap.gap < 0.006 && gap.near === 0.05 && gap.far === 300, JSON.stringify(gap));
}
check('no scale figure by the scale model (the landing markers show a person\'s size)', await page.evaluate(() => !window.__casawalk.xr.scene.getObjectByName('scale-figure') && !window.__casawalk.xr.menus.dollhouse.get('figure')));
/** Where the main hand's keys are, as seen (build 215's C8): over the right controller, ← Back on its axis, Settings to its outer side, facing the eyes. */
const keysSeen = () => page.evaluate(() => {
	const x = window.__casawalk.xr, w = x.ui.wrist, V = x.rig.position.constructor;
	x.camera.updateMatrixWorld(true);
	const at = (slot) => w.keys[slot].group.getWorldPosition(new V()), grip = w.holder ? (w.holder.isHand ? x.input.joint(w.holder, 'wrist') : w.holder.grip.getWorldPosition(new V())) : null;
	const seen = (p) => p.clone().applyMatrix4(x.camera.matrixWorldInverse);
	const face = new V(0, 0, 1).transformDirection(w.group.matrixWorld), toEye = x.camera.getWorldPosition(new V()).sub(w.group.getWorldPosition(new V())).normalize();
	return { shown: w.group.visible, holder: w.holder?.handedness ?? null, above: grip ? +(at('back').y - (w._lift?.y ?? 0) - grip.y).toFixed(3) : null, lift: +(w._lift?.length() ?? 0).toFixed(3), // (over the hand without the lift clear of the levels stack: the Designer's ruling before A2)
		outer: +(seen(at('settings')).x - seen(at('back')).x).toFixed(3), facing: +(Math.acos(Math.min(1, face.dot(toEye))) * 180 / Math.PI).toFixed(1),
		ids: ['back', 'settings'].map((k) => w.keys[k].spec?.id ?? null), mode: w.mode };
});
{
	await fingerprint('doll-entry');
	// The right controller raised into view: its keys float 15 cm over it, ← Back over its axis, Settings to its outer side.
	await aim('right', [0.3, 1.2, -0.35], [0.4, 1.1, -1.2]); await frames(10);
	const ks = await keysSeen();
	check('the main hand\'s keys float over the right controller, as seen: ← Back, then Settings to its outer side, facing the eyes (build 215, C8)', ks.shown && ks.holder === 'right' && Math.abs(ks.above - 0.15) < 0.02 && ks.outer > 0.03 && ks.facing < 3
		&& JSON.stringify(ks.ids) === JSON.stringify(['back', 'settings']), JSON.stringify(ks));
	await shot('hand-keys');
	{ // The report capture (docs/INTERACTION_RULES.md §16.3b, §17 step 4b; development): both thumbsticks held 1 s keep one report of this
		// moment, with all four parts; its picture shows what a photo leaves out (the controller and the main hand's keys, here).
		await button('left', 'thumbstick', 1); await button('right', 'thumbstick', 1);
		await page.waitForFunction(() => (window.__casawalk.xr.reporter?.reports.length ?? 0) >= 1, null, { timeout: 15000, polling: 'raf' }).catch(() => {});
		await button('left', 'thumbstick', 0); await button('right', 'thumbstick', 0); await frames(3);
		const rep = await page.evaluate(async () => {
			const x = window.__casawalk.xr, r = x.reporter?.reports.at(-1);
			if (!r) return null;
			const THREE = await import('three'), { renderView, INTERFACE_LAYER } = await import('/js/photo.js');
			const pixels = async (src) => { const b = await createImageBitmap(src); const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d'); g.drawImage(b, 0, 0); return g.getImageData(0, 0, b.width, b.height); };
			const { width: W, height: H } = r.view;
			// The same view without the interface layer: what a photo from the eye would show.
			const cam = new THREE.PerspectiveCamera(); cam.matrixAutoUpdate = false; cam.matrixWorldAutoUpdate = false;
			cam.matrixWorld.fromArray(r.view.world); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
			cam.projectionMatrix.fromArray(r.view.projection); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
			cam.layers.mask = r.view.layers & ~(1 << INTERFACE_LAYER);
			x.markInterface(); // (as a photo does first: parts loaded since, the controllers' own models, join the interface layer)
			const a = await pixels(r.picture), b = await pixels(await renderView(x.renderer, x.scene, cam, W, H));
			// How much differs round a point, as seen (a 40 px square): the interface drawn there in the report, not in the photo.
			const differs = (p) => { const n = new THREE.Vector3(...p).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
				const px = Math.round((n.x + 1) / 2 * W), py = Math.round((1 - n.y) / 2 * H); let d = 0, all = 0;
				for (let y = py - 20; y < py + 20; y++) for (let xx = px - 20; xx < px + 20; xx++) { if (xx < 0 || y < 0 || xx >= W || y >= H) continue; all++; const i = (y * W + xx) * 4;
					if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 60) d++; }
				return all ? +(d / all).toFixed(2) : 0; };
			const V = x.rig.position.constructor, key = x.ui.wrist.keys.back.group.getWorldPosition(new V()), grip = x.input.hands.right.grip.getWorldPosition(new V());
			return { parts: { picture: r.picture.size, type: r.picture.type, input: r.input?.frames.length ?? 0, rules: r.rules?.hands?.length ?? 0, log: r.log.length }, size: [W, H],
				back: differs(key.toArray()), controller: differs(grip.toArray()), reports: x.reporter.reports.length };
		});
		check('the report capture (§16.3b, step 4b): both thumbsticks held 1 s keep one report with its picture, input, rules and log',
			!!rep && rep.reports === 1 && rep.parts.picture > 10000 && rep.parts.type === 'image/png' && rep.parts.input > 10 && rep.parts.rules === 2 && rep.parts.log > 0 && rep.size[0] > 100 && rep.size[1] > 100, JSON.stringify(rep));
		check('the report\'s picture shows what a photo leaves out: the main hand\'s keys and the controller', !!rep && rep.back > 0.3 && rep.controller > 0.3, JSON.stringify({ back: rep?.back, controller: rep?.controller }));
	}
	await restRight(); await restLeft(); await frames(3);
}
{
	// Settings (the main hand's key) opens the card fixed beside the plinth (build 247's B9): 60-70° to the right of the standing
	// spot's forward (the plinth's axis), 0.65 m out with controllers, below the eyes; never where the head happens to look.
	await openBoard();
	s = await state();
	const m = await page.evaluate(() => {
		const x = window.__casawalk.xr, V = x.rig.position.constructor;
		const c = x.stage.worldToLocal(x.menu.mesh.localToWorld(new V(0, -0.0525 /* CLOSE_LIFT, js/xr-ui.js */, 0))), eye = x.stage.worldToLocal(x.headWorld()); // (the card and its Close key's middle: placed as one, build 326's D4)
		return { bearing: +(Math.atan2(c.x, -c.z) * 180 / Math.PI).toFixed(1), reach: +Math.hypot(c.x, c.z).toFixed(3), below: +(eye.y - c.y).toFixed(2), title: x.menu.title, placed: x.menu.placed };
	});
	check('Settings opens the card fixed beside the plinth: 60-70° to the right of the standing spot, 0.65 m out (controllers), below the eyes (build 247, B9)', s.menu === 'dollhouse' && m.bearing >= 59.9 && m.bearing <= 70.1 && Math.abs(m.reach - 0.65) < 0.005 && m.below > 0.03 && m.title === 'Settings' && m.placed?.plinth, JSON.stringify(m));
	// Nothing covers the model: no open wing overlaps the model's outline seen from the eyes, with the 5° margin.
	const cover = await page.evaluate(async () => {
		const THREE = await import('three'), W = await import('/js/wings.js');
		const x = window.__casawalk.xr, head = x.camera.getWorldPosition(new THREE.Vector3());
		const fwd = new THREE.Vector3(0, 0, -1).transformDirection(x.camera.matrixWorld), yaw = Math.atan2(-fwd.x, -fwd.z);
		const zone = W.zoneOf(x.modes.dollhouse.houseBox(), head, yaw); // (the house, not its lawn: conflict 13)
		return x.ui.openPanels().map((p) => {
			const g = p.mesh.geometry.parameters, c = p.mesh.getWorldPosition(new THREE.Vector3()), a = W.angleOf(c, head, yaw);
			return { w: +g.width.toFixed(2), az: +(a.az * 180 / Math.PI).toFixed(0), el: +(a.el * 180 / Math.PI).toFixed(0), over: W.overlaps(W.wingRect(a.az, a.el, g.width, g.height, c.distanceTo(head)), zone, 0) };
		});
	});
	check('no wing covers the scale model (seen from the eyes)', cover.length >= 1 && cover.every((c) => !c.over), JSON.stringify(cover));
	await shot('dollhouse-wings');
	// Build 247's B10: Main hand: Left on the card. It circles to the mirrored place (0.3 s, then 4.0 s), never within the
	// plinth's box + 5 cm; the tools fly the inner way, 20° or more from it; the cell inert until it lands. Then back to Right.
	for (const main of ['left', 'right']) {
		await page.evaluate(() => { const x = window.__casawalk.xr, H = x.handSwitch, step = H.update.bind(H);
			const rec = window.__switchRec = { frames: 0, apart: Infinity, low: Infinity, inert: true };
			H.update = (dt) => { step(dt); if (!H.busy) return; const p = x.menu; if (!p) return;
				const V = x.rig.position.constructor, eye = x.headWorld(), c = p.mesh.getWorldPosition(new V()), t = x.fan.group.getWorldPosition(new V()), g = p.mesh.geometry.parameters;
				const { W, D } = x.plinthSize, front = -(x.plinthDistance - D / 2), back = -(x.plinthDistance + D / 2);
				rec.frames++;
				if (x.fan.group.visible) rec.apart = Math.min(rec.apart, c.clone().sub(eye).angleTo(t.clone().sub(eye)) * 180 / Math.PI);
				for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const q = x.stage.worldToLocal(p.mesh.localToWorld(new V(u * g.width / 2, v * g.height / 2, 0)));
					if (Math.abs(q.x) < W / 2 + 0.05 && q.z < front + 0.05 && q.z > back - 0.05) rec.low = Math.min(rec.low, q.y - x.plinthH); }
				rec.inert &&= !p.rects().some((r) => r.id === 'mainHand'); };
			H.restore = () => { H.update = step; }; });
		await clickMenu('mainHand', main);
		await page.waitForFunction(() => window.__casawalk.xr.handSwitch.busy === false && window.__switchRec.frames > 0, null, { timeout: 10000, polling: 100 }).catch(() => {});
		const sw = await page.evaluate(() => { const x = window.__casawalk.xr, V = x.rig.position.constructor, c = x.stage.worldToLocal(x.menu.mesh.getWorldPosition(new V()));
			x.handSwitch.restore(); const r = window.__switchRec; return { ...r, low: r.low === Infinity ? 'never over it' : +r.low.toFixed(3), apart: +r.apart.toFixed(1), main: x.mainHand, x: +c.x.toFixed(3), live: x.menu.rects().some((r) => r.id === 'mainHand') }; });
		check(`the main-hand switch to ${main} at the scale model: the card circles to the mirrored place, never within the plinth's box + 5 cm, 20° or more from the tools, the cell inert until it lands (build 247, B10)`,
			sw.main === main && (main === 'left' ? sw.x < 0 : sw.x > 0) && sw.frames > 20 && (sw.low === 'never over it' || sw.low >= 0.05) && sw.apart >= 20 && sw.inert && sw.live, JSON.stringify(sw));
		await frames(20);
	}
	// The board: switches for on/off, options with every one shown; no buttons.
	const kinds = await page.evaluate(() => {
		const x = window.__casawalk.xr, kinds = (p) => Object.fromEntries([...p.cells.values()].map((c) => [c.id, c.type]));
		const g = (p) => p.mesh.geometry.parameters;
		return { doll: kinds(x.menus.dollhouse), walk: kinds(x.menus.walk), heights: Object.values(x.menus).map((p) => +g(p).height.toFixed(3)), width: g(x.menus.walk).width };
	});
	const want = { guide: 'drawn', shadows: 'switch', depth: 'switch', light: 'choice', view: 'switch', seethrough: 'switch', mainHand: 'choice', sound: 'switch', height: 'choice' };
	const ok = Object.entries(want).every(([id, t]) => kinds.doll[id] === t && kinds.walk[id] === t) && Object.entries(kinds.doll).filter(([, t]) => t === 'button').length === 0; // (New visitor, the one button, went: build 215's B4)
	check('the settings wing: switches and options, no buttons, 40 cm wide, 34 cm tall at most', ok && Math.abs(kinds.width - 0.4) < 1e-6 && Math.max(...kinds.heights) <= 0.34 + 1e-3, JSON.stringify({ heights: kinds.heights, width: kinds.width, doll: kinds.doll }));
	// Build 215's B5: the controllers' wing (it may sit up to 0.75 m away) draws its row labels 15% larger: none on two lines
	// that was on one, none smaller than on the hands' wing (a label already fitted to its room, beside a row's options,
	// keeps its size: "Time of day" and "Main hand").
	const sized = await page.evaluate(() => { const x = window.__casawalk.xr, at = {};
		for (const px of [32, Math.round(32 * 1.15)]) for (const p of [x.menus.dollhouse, x.menus.walk]) { const was = [p.labelPx, p.tab]; p.labelPx = px;
			for (const t of p.tabs) { p.setTab(t.id); p.draw(); for (const [k, v] of p.labelSizes) (at[k] ??= {})[px] = v; }
			p.labelPx = was[0]; p.setTab(was[1]); p.draw(); }
		return at; });
	const worse = Object.entries(sized).filter(([, v]) => v[37].px < v[32].px || v[37].lines > v[32].lines);
	console.log(`The wing's row labels, hands / controllers (px): ${Object.entries(sized).map(([k, v]) => `${k} ${v[32].px}/${v[37].px}${v[37].lines > 1 ? ' (2 lines)' : ''}`).join(', ')}`);
	check('the controllers\' wing: every row label 15% larger where it has the room, none smaller, none wrapped (build 215, B5)', worse.length === 0 && Object.values(sized).some((v) => v[37].px === 37), JSON.stringify(worse));
}
await shot('dollhouse-board');
await click('right', 'b-button');
check('B closes the board', (await state()).menu === null);
{ // Build 326's D4 (the Tester's check): a controller's laser on the Close key and its trigger close the card.
	await page.evaluate(() => window.__casawalk.xr.menuAction('settings')); await frames(6);
	const at = await closeKeyAt();
	if (at) { await aimW('right', R, at); await frames(6); await click('right', 'trigger'); await frames(4); }
	const s = await state();
	check('the Close key: a controller\'s laser on it and the trigger close the card (build 326, D4)', !!at && s.menu === null, JSON.stringify({ at, menu: s.menu }));
	await restRight(); await frames(4);
}
await shot('dollhouse');

// Point at the model: marker appears.
await aimW('right', R, await modelTop());
await frames(10);
s = await state();
{ // (C7c: an honest aim, a clear line from the hand to the room: the room marker, never a door key's dot)
	const onKey = await page.evaluate(() => { const x = window.__casawalk.xr; return x.modes.dollhouse.doors.hover?.[x.input.hands.right.index]?.k?.slot ?? null; });
	check('marker shows when pointing at the model (a clear line from the hand: no door key takes the dot, C7c)', s.marker && !onKey, JSON.stringify({ marker: s.marker, onKey }));
}
await shot('pointing');
{ // The levels out of the laser's way to the house (build 247's C7b, C7c; Node: tests/xr-session.test.js): each controller, at chest
	// and at waist height, 15 and 30 cm to its side, aimed at each near-half room's middle at least 5 cm nearer the middle than the
	// hand (check 8), never has its laser on a level key: a zero check, through the app's own laser. Walk in →, in the middle, may
	// take a low aim at a near room (both step inside): counted over every room.
	const rooms = await page.evaluate(() => {
		const x = window.__casawalk.xr, V = x.rig.position.constructor, eye = x.headWorld(), B = x.model.bounds;
		const mid = x.centerer.localToWorld(new V((B.min.x + B.max.x) / 2, 0, (B.min.z + B.max.z) / 2));
		return (x.model.plan?.rooms ?? []).map((r) => { const m = r.points.reduce((a, q) => [a[0] + q[0] / r.points.length, a[1] + q[1] / r.points.length], [0, 0]);
			const p = x.centerer.localToWorld(new V(m[0], r.floorY + 0.02, m[1])); return { name: r.name || '(unnamed)', p: p.toArray(), dx: p.x - eye.x, near: p.distanceTo(eye) < mid.distanceTo(eye) }; }).filter((r) => r.near);
	});
	const hits = [];
	let aimed = 0, all = 0, walkIn = 0;
	for (const side of ['left', 'right']) for (const below of [0.35, 0.6]) for (const out of [0.15, 0.3]) for (const r of rooms) {
		await aimW(side, [(side === 'left' ? -1 : 1) * out, 1.6 - below, -0.2], r.p); await frames(6);
		all++;
		const on = await page.evaluate((side) => { const x = window.__casawalk.xr, c = x.input.hands[side], d = x.modes.dollhouse; return c ? d.doors.hover?.[c.index]?.k?.slot ?? null : null; }, side);
		if (on === 'in') walkIn++;
		if (Math.abs(r.dx) > out - 0.05) continue;
		aimed++;
		if (on && on !== 'in') hits.push(`${side} ${below} below, ${out} out → ${r.name}: ${on}`);
	}
	await restRight(); await restLeft(); await frames(5);
	console.log(`WALK IN → AIMS: ${walkIn} of ${all} lasers to the near-half rooms rest on Walk in → (C7c: counted, not a rule)`);
	check('the levels out of the laser\'s way (build 247\'s C7b): lasers from both hands, chest and waist, to the near-half rooms never rest on a level key', aimed >= 4 && hits.length === 0, JSON.stringify({ aimed, rooms: rooms.map((r) => r.name), hits }));
}

// Thumbstick right rotates; forward does nothing (no zoom since 26 Nov 2026).
const yaw0 = s.yaw;
await stick('right', 1, 0); await frames(25); await stick('right', 0, 0); await frames(3);
s = await state();
check('thumbstick rotates', Math.abs(s.yaw - yaw0) > 0.2, `yaw ${yaw0.toFixed(2)} -> ${s.yaw.toFixed(2)}`);
if (STEADY) await page.evaluate(() => { window.__casawalk.xr.modes.dollhouse.doll.yaw = -0.8; }); // (the stick's timing varies a little from run to run)
{
	const plate0 = await page.evaluate(() => window.__casawalk.xr.plate.text);
	await stick('right', 0, -1); await frames(25); await stick('right', 0, 0); await frames(3);
	s = await state();
	const plate1 = await page.evaluate(() => window.__casawalk.xr.plate.text);
	check('thumbstick forward: no zoom, the same scale', s.zoom === 1 && plate1 === plate0, JSON.stringify({ zoom: s.zoom, plate0, plate1 }));
}
await shot('rotated');

// Grip and move the controller: the model follows.
const pos0 = (await state()).pos;
await aim('left', [-0.2, 1.0, -0.4], [-0.2, 0.8, -1.4]);
await frames(3);
await button('left', 'squeeze', 1); await frames(4);
await aim('left', [0.1, 1.15, -0.4], [0.1, 0.95, -1.4]); await frames(8);
// (XR_STEADY: let go once the held model has followed the hand all the way: let go part way, the frame timing decides whether it floats or settles.)
if (STEADY) await page.waitForFunction(() => { const g = window.__casawalk.xr.modes.dollhouse.grab, w = window.__grabStill ??= { p: null, n: 0 }; if (!g) return true; const p = g.pos.clone(); w.n = w.p && w.p.distanceTo(p) < 3e-4 ? w.n + 1 : 0; w.p = p; return w.n >= 5; }, null, { timeout: 5000, polling: 'raf' }).catch(() => {});
await button('left', 'squeeze', 0); await frames(4);
s = await state();
check('grip moves the model', Math.hypot(s.pos[0] - pos0[0], s.pos[1] - pos0[1]) > 0.2, `${pos0.map((v) => v.toFixed(2))} -> ${s.pos.map((v) => v.toFixed(2))}`);
await steadyDoll();
await shot('moved');

// Pushing it down stops just above the plinth top (0.6 m): never exactly on
// it, or the floor and the plinth flicker through each other.
await aim('left', [-0.2, 1.0, -0.4], [-0.2, 0.8, -1.4]); await frames(3);
await button('left', 'squeeze', 1); await frames(4);
await aim('left', [-0.2, 0.3, -0.4], [-0.2, 0.1, -1.4]); await frames(8);
s = await state();
await button('left', 'squeeze', 0); await frames(4);
{ const top = await page.evaluate(() => window.__casawalk.xr.plinthH); // (one plinth, 1.24 m, since step 1.2)
check('model stays on top of the plinth, a few millimetres clear of it', s.pos[1] > top + 0.003 && s.pos[1] < top + 0.006, `y ${s.pos[1].toFixed(4)}, top ${top}`); }
// (Recentre left the menu: the headset's own recentre, the Meta button, moves the plinth. Put the model back for what follows.)
await page.evaluate(() => { const d = window.__casawalk.xr.modes.dollhouse; d.doll.pos.set(0, d.doll.pos.y, 0); d.doll.yaw = 0; d.doll.zoom = 1; });
await page.evaluate(() => window.__casawalk.xr.modes.dollhouse.recentre());
await frames(3);

// The main hand's keys by laser (build 215's A5 and C8): ← Back held by the laser from the resting left hand (it meets the key
// from below its plane) fills its ring; let go early, nothing.
await aim('right', [0.3, 1.2, -0.35], [0.4, 1.1, -1.2]); await frames(6);
{
	/** Turns the left controller until the app's own laser passes through world point p (the emulator's ray is not the device's -Z). */
	const rayAt = async (p) => { for (let i = 0; i < 4; i++) { await page.evaluate(async (p) => { const THREE = await import('three'); const x = window.__casawalk.xr, c = x.input.hands.left, d = window.__device.controllers.left;
		c.ray.updateMatrixWorld(true); const o = new THREE.Vector3().setFromMatrixPosition(c.ray.matrixWorld), dir = new THREE.Vector3(0, 0, -1).transformDirection(c.ray.matrixWorld);
		const q = new THREE.Quaternion().setFromUnitVectors(dir, new THREE.Vector3(...p).sub(o).normalize()), dq = new THREE.Quaternion(d.quaternion.x, d.quaternion.y, d.quaternion.z, d.quaternion.w).premultiply(q);
		d.quaternion.set(dq.x, dq.y, dq.z, dq.w); }, p); await frames(3); } };
	const back = await keyPoint('back');
	await aimW('left', [-0.2, 1.05, -0.25], back); await frames(3); await rayAt(back);
	await shot('keys-laser');
	await button('left', 'trigger', 1); await appSees('left', 'trigger', true);
	await page.waitForFunction(() => (window.__casawalk.xr.ui.wrist.keys.back.progress ?? 0) > 0.2, null, { timeout: 3000, polling: 'raf' }).catch(() => {});
	const filling = await page.evaluate(() => { const x = window.__casawalk.xr; return { progress: +(x.ui.wrist.keys.back.progress ?? 0).toFixed(2), ring: x.ui.wrist.keys.back.ring?.group?.visible ?? null, mode: x.mode }; });
	await button('left', 'trigger', 0); await appSees('left', 'trigger', false); await frames(3); // (let go before 1 s: nothing happens)
	const after = await state();
	check('← Back held by the laser from the resting hand: its ring fills; let go early, nothing (build 215, A5 and C8)', filling.progress > 0.1 && filling.progress < 1 && after.mode === 'dollhouse' && after.presenting, JSON.stringify({ filling, mode: after.mode }));
	await restLeft(); await frames(3);
}
// Settings by laser (a click acts as a touch); then the board's own settings.
await pressWrist('settings');
s = await state();
check('Settings by laser opens the board', s.menu === 'dollhouse');
await restRight(); await frames(3);
await fingerprint('doll-menu');
const c0 = (await cell('dollhouse', 'seethrough')).value; // (a switch to press: Ceilings, the old one, went on 26 Nov 2026)
await aimAtMenu('right', await menuPoint('seethrough')); await frames(5);
s = await state();
const dbg = await page.evaluate(async () => { const x = window.__casawalk.xr, V = x.rig.position.constructor, c = x.input.controllers.find((k) => k.handedness === 'right'); x.input.setRaycaster(c, x.raycaster);
	return { panels: x.ui.openPanels().map((p) => [p.title, p.mesh.visible, x.raycaster.intersectObject(p.mesh, false)[0]?.distance ?? null, p.mesh.position.toArray().map((v) => +v.toFixed(2))]), claim: c.claim.trigger, ray: [x.raycaster.ray.origin.toArray().map((v) => +v.toFixed(2)), x.raycaster.ray.direction.toArray().map((v) => +v.toFixed(2))], head: x.camera.position.toArray().map((v) => +v.toFixed(2)) }; });
check('laser hovers the board', s.hover?.startsWith('seethrough|'), `hover=${s.hover} ${JSON.stringify(dbg)}`);
await clickMenu('seethrough');
s = await state();
check('a switch (Transparent walls) toggles and the board stays open', s.menu === 'dollhouse' && (await cell('dollhouse', 'seethrough')).value === !c0);
await clickMenu('seethrough'); // back off

// Light: pick an option; shadows: a switch.
const t0 = await page.evaluate(() => window.__casawalk.lighting.time);
const pick = t0 === 'sunset' ? 'noon' : 'sunset';
await clickMenu('light', pick);
const t1 = await page.evaluate(() => window.__casawalk.lighting.time);
check('Time of day: one click picks an option', t1 === pick && (await cell('dollhouse', 'light')).value === pick, `${t0} -> ${t1}`);
await shot('dollhouse-menu-sunset');
await clickMenu('light', t0);
await clickMenu('shadows');
const busyLabel = (await cell('dollhouse', 'shadows')).label;
await page.waitForFunction(() => !window.__casawalk.xr.shadowsBusy, null, { timeout: 10000, polling: 'raf' }).catch(() => {}); // (it says "Shadows …" while the materials recompile)
s = await page.evaluate(() => ({ on: window.__casawalk.lighting.shadows, map: window.__casawalk.renderer.shadowMap.enabled, time: window.__casawalk.lighting.time }));
check('Shadows switch turns them on (it says "Shadows …" while the materials recompile: checked in Node)', s.on && s.map && s.time === t0 && (await cell('dollhouse', 'shadows')).value === true, JSON.stringify({ ...s, busyLabel }));

// See-through: one switch, 75%; walls and furniture fade, floors don't.
/** Switches See-through on or off (a switch: clicked only when it must change). */
const seeThrough = async (on) => { if ((await cell(await page.evaluate(() => (window.__casawalk.xr.mode === 'walk' ? 'walk' : 'dollhouse')), 'seethrough')).value !== on) await clickMenu('seethrough'); };
const glass = () => page.evaluate(() => {
	const x = window.__casawalk.xr, op = (layer) => x.model.layers[layer].children.map((m) => [].concat(m.material)[0]).filter((m) => m.userData.cwBase && !m.userData.cwBase.transparent);
	const wall = op('walls')[0], piece = op('main')[0], floor = x.model.layers.floors.children[0]?.material;
	return { amount: x.seeThroughAmount, wall: wall?.opacity, wallDepthWrite: wall?.depthWrite, piece: piece?.opacity, floor: floor?.opacity, floorTransparent: floor?.transparent, cast: x.model.layers.walls.children.some((m) => m.castShadow) };
});
await seeThrough(true);
let g = await glass();
const fade = 1 - 0.85 * g.amount;
check('See-through on (75%): walls and furniture fade', g.amount === 0.75 && Math.abs(g.wall - fade) < 1e-6 && Math.abs(g.piece - fade) < 1e-6 && !g.wallDepthWrite && !g.cast && g.floor === 1 && !g.floorTransparent && (await state()).menu === 'dollhouse', JSON.stringify(g));
await restRight(); await frames(5);
await shot('dollhouse-see-through');
{
	// The walls' depth pass (one per wall mesh) only while faded: it adds one draw call per wall mesh, and the example home stays under 150.
	const calls = () => page.evaluate(async () => { const S = window.__casawalk, r = S.renderer; for (let k = 0; k < 2; k++) { const f = r.info.render.frame; for (let t = 0; r.info.render.frame === f && t < 100; t++) await new Promise((ok) => setTimeout(ok, 10)); } return r.info.render.calls; });
	await restRight(); await frames(5);
	const dc = await page.evaluate(() => { const x = window.__casawalk.xr, depth = x.seeThrough.depthMeshes; return { depth: depth.length, shown: depth.every((d) => d.visible), sofa: x.model.layers.main.children.some((m) => [].concat(m.material).some((mat) => mat.transparent && mat.depthWrite)) }; });
	dc.on = await calls();
	await seeThrough(false); await restRight(); await frames(5);
	dc.off = await calls();
	await seeThrough(true); await restRight(); await frames(5); // (back on for the next steps)
	const example = /example-home/.test(fixture);
	check('see-through on: the walls\' depth pass is on (one draw call per storey), furniture keeps its depth', dc.depth > 0 && dc.shown && dc.sofa && dc.on - dc.off <= 2 * dc.depth + 4 && /* (the on-demand shadow map may redraw in that frame too) */ (!example || dc.on < 150), JSON.stringify(dc));
}
await seeThrough(false);
g = await glass();
check('See-through back to Off restores the model', g.amount === 0 && g.wall === 1 && g.piece === 1 && g.wallDepthWrite && g.cast && (await cell('dollhouse', 'seethrough')).value === false, JSON.stringify(g));
await restRight(); await frames(5);
await shot('dollhouse-shadows');
s = await state();
if (s.session === 'ar') {
	// Only the background changes: the model stays exactly where it was in front of you.
	const fromHead = () => page.evaluate(() => { const x = window.__casawalk.xr; return x.anchor.getWorldPosition(new (x.rig.position.constructor)()).sub(x.headWorld()).toArray(); });
	const before = await fromHead();
	await clickMenu('view');
	s = await state();
	const after = await fromHead();
	const moved = Math.hypot(...after.map((v, i) => v - before[i]));
	check('Passthrough: only the background changes, the model stays put', s.view === 'ar' && !s.showroom && Math.abs(s.rig[1] - 0.29) < 0.005 && moved < 1e-4, `moved ${moved.toFixed(4)} m`);
	await fingerprint('doll-passthrough');
	await shot('passthrough');
	await clickMenu('view');
	s = await state();
	check('Passthrough off: back to the VR view', s.view === 'vr' && s.showroom && Math.abs(s.rig[1] - 0.29) < 0.005);
} else {
	check('View switch (needs an AR session)', false, `session ${s.session}`);
}
await aim('right', [0.0, 1.45, -0.1], [0.3, 2.6, -1.5]); await frames(3); // (raised in the middle, pointing up: clear of the wings and the doors, whose 15 cm a hand never presses through)
const whyPull = await page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.controllers.find((c) => c.handedness === 'right'); x.input.setRaycaster(c, x.raycaster); return x.ui.notEmpty(c, [c.touch.tracked ? c.touch.tip : null]); });
await button('right', 'trigger', 1); await frames(3);
s = await state();
const spentPull = await page.evaluate(() => window.__casawalk.xr.input.controllers.find((c) => c.handedness === 'right').claim.trigger);
await button('right', 'trigger', 0); await frames(3);
check('a pull at empty space closes the wing (build 120, M1), used up while held; no step inside', s.menu === null && s.mode === 'dollhouse' && spentPull === 'card', JSON.stringify({ menu: s.menu, mode: s.mode, spentPull, whyPull }));
await page.evaluate(() => window.__casawalk.xr.menuAction('settings')); await frames(3);
await click('right', 'b-button');
check('B closes the board', (await state()).menu === null);

// Bare hands (milestones C0.1, C0.2): the Quest turns a pinch into a select of
// a hand source. Put the controllers down, aim the right hand at the model
// and pinch: nothing may happen (no step inside, no menu). The app asks for
// hand tracking, so the hands have joints: they are drawn, carry the main hand's keys, and
// press the menu's keys by touch (the "Pick up your controllers" note is only
// for hands without joints). Then pick the controllers up again: all as before.
{
	const top = await toLocal(await modelTop());
	await page.evaluate(async (top) => {
		const THREE = await import('three');
		const x = window.__casawalk.xr, d = window.__device;
		x.__selects = 0;
		x.session.addEventListener('select', (e) => { if (e.inputSource.hand || !e.inputSource.gamepad?.axes.length) x.__selects++; });
		d.primaryInputMode = 'hand';
		const h = d.hands.right, from = new THREE.Vector3(0.2, 1.3, -0.3);
		const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(...top).sub(from).normalize());
		h.position.set(from.x, from.y, from.z);
		h.quaternion.set(q.x, q.y, q.z, q.w);
	}, top);
	await frames(8);
	const before = await page.evaluate(() => window.__casawalk.xr.input.handsOnly());
	for (let i = 0; i < 2; i++) {
		await page.evaluate(() => window.__device.hands.right.updatePinchValue(1)); await frames(6);
		await page.evaluate(() => window.__device.hands.right.updatePinchValue(0)); await frames(6);
	}
	const h = await page.evaluate(() => {
		const x = window.__casawalk.xr, c = x.input.controllers;
		return { selects: x.__selects, mode: x.mode, menu: !!x.menu, note: x.ui.handsNote.mesh.visible, active: x.input.active().length,
			hands: c.filter((c) => c.isHand).length, lasers: c.some((c) => c.line.visible), bodies: c.some((c) => c.body.visible && c.isHand),
			marker: x.modes.dollhouse.markers.some((m) => m.visible), zoom: x.modes.dollhouse.doll.zoom };
	});
	await shot('hands-note');
	check('bare hands: a pinch reaches the app as a select', h.selects >= 2, JSON.stringify(h));
	check('bare hands: pinches do nothing (no step inside, no menu, no laser)', !before && h.mode === 'dollhouse' && !h.menu && h.active === 0 && h.hands === 2 && !h.lasers && !h.bodies && !h.marker, JSON.stringify(h));
	const drawn = await page.evaluate(() => { const x = window.__casawalk.xr; return { views: x.handViews.map((v) => v.group.visible && (v.model ? v.model.userData.colour.visible : v.colourMesh.visible) && v.alpha === 1), keys: [x.ui.wrist.holder?.handedness, x.ui.wrist.holder?.isHand && x.ui.wrist.group.visible] }; });
	check('bare hands with joints: drawn, the keys over the right hand, no "Pick up your controllers" note', !h.note && drawn.views.every(Boolean) && drawn.keys[0] === 'right' && drawn.keys[1], JSON.stringify(drawn));
	// Build 215's A1 and A2: the Quest went on reporting hands it no longer saw, frozen where they were; they were drawn in
	// the face, wore the orb and carried the tools. Hands that hold perfectly still: not drawn, no orb, no tools; moving: back.
	{
		const seen = () => page.evaluate(() => { const x = window.__casawalk.xr; return { views: x.handViews.map((v) => v.group.visible), tracked: x.input.controllers.map((c) => c.touch.tracked), keys: x.ui.wrist.group.visible ? x.ui.wrist.holder?.handedness ?? null : null, fan: +x.fan.alpha.toFixed(2) }; });
		await page.evaluate(() => { window.__frozen = true; }); await page.waitForFunction(() => window.__casawalk.xr.fan.alpha === 0, null, { timeout: 10000, polling: 'raf' }).catch(() => {}); // (still 0.3 s: frozen; the tools stay 1 s, then fade)
		const frozen = await seen();
		await page.evaluate(() => { window.__frozen = false; }); await page.waitForFunction(() => window.__casawalk.xr.fan.alpha > 0.5, null, { timeout: 10000, polling: 'raf' }).catch(() => {});
		const back = await seen();
		check('hands the headset froze: not drawn, no keys, no tools; moving again, all back (build 215, A1 and A2)',
			frozen.views.every((v) => !v) && frozen.tracked.every((t) => !t) && frozen.keys === null && frozen.fan === 0 && back.views.every(Boolean) && back.keys === 'right' && back.fan > 0, JSON.stringify({ frozen, back }));
	}
	// Touch groundwork (C0): the hands' poke points and pinches are read (nothing uses them yet).
	const touch = () => page.evaluate(() => window.__casawalk.xr.input.controllers.map((c) => ({ side: c.handedness, kind: c.touch.kind, tracked: c.touch.tracked,
		tip: c.touch.tip.toArray(), radius: c.touch.radius, held: c.touch.select.held, value: c.touch.select.value, lost: c.touch.select.lost,
		index: c.isHand ? window.__casawalk.xr.input.joint(c, 'index-finger-tip')?.toArray() : null })));
	const right = (list) => list.find((t) => t.side === 'right');
	const t0 = await touch();
	check('touch: both hands are tracked, with a poke point at the index tip', t0.every((t) => t.kind === 'hand' && t.tracked && t.index && Math.hypot(...t.tip.map((v, i) => v - t.index[i])) < 1e-6 && t.radius > 0 && t.radius < 0.03), JSON.stringify(t0.map((t) => [t.kind, t.tracked, t.radius])));
	await page.evaluate(() => { window.__device.hands.right.position.x += 0.1; }); await frames(6);
	const moved = Math.hypot(...right(await touch()).tip.map((v, i) => v - right(t0).tip[i]));
	check('touch: the poke point follows the hand', Math.abs(moved - 0.1) < 0.005, `${moved.toFixed(4)} m`);
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(1));
	const pinched = await page.waitForFunction(() => window.__casawalk.xr.input.hands && window.__casawalk.xr.input.controllers.find((c) => c.handedness === 'right')?.touch.select.held, null, { timeout: 2000, polling: 'raf' }).then(() => true).catch(() => false);
	const tp = right(await touch());
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(0));
	const opened = await page.waitForFunction(() => !window.__casawalk.xr.input.controllers.find((c) => c.handedness === 'right')?.touch.select.held, null, { timeout: 2000, polling: 'raf' }).then(() => true).catch(() => false);
	check('touch: a pinch is detected, and let go', pinched && opened && tp.value === 1 && !tp.lost, JSON.stringify({ pinched, opened, value: tp.value }));
	// Tracking lost mid-pinch: the pinch ends without a click, nothing breaks.
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(1)); await frames(6);
	await page.evaluate(() => { window.__device.hands.right.connected = false; }); await frames(8);
	const tl = right(await touch()), lostState = await state();
	check('touch: losing a hand mid-pinch ends it safely (no click, nothing moves)', !tl.tracked && !tl.held && tl.lost && lostState.mode === 'dollhouse' && !lostState.menu, JSON.stringify({ tracked: tl.tracked, held: tl.held, lost: tl.lost, mode: lostState.mode }));
	await page.evaluate(() => { window.__device.hands.right.updatePinchValue(0); window.__device.hands.right.connected = true; }); await frames(8); await page.waitForFunction(() => window.__casawalk.xr.input.controllers.find((c) => c.handedness === 'right')?.touch.tracked, null, { timeout: 3000, polling: 'raf' }).catch(() => {}); // (a hand found again counts once seen moving: build 215's A1)
	const back2 = right(await touch());
	check('touch: the hand comes back, tracked and not pinching', back2.kind === 'hand' && back2.tracked && !back2.held, JSON.stringify(back2));
	// Lost while pinching, found again still pinching: not a new press, until the pinch has been seen open.
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(1)); await frames(6);
	await page.evaluate(() => { window.__device.hands.right.connected = false; }); await frames(8);
	await page.evaluate(() => { window.__device.hands.right.connected = true; }); await frames(8); await page.waitForFunction(() => window.__casawalk.xr.input.controllers.find((c) => c.handedness === 'right')?.touch.tracked, null, { timeout: 3000, polling: 'raf' }).catch(() => {}); // (a hand found again counts once seen moving: build 215's A1)
	const stillPinched = right(await touch());
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(0)); await frames(6);
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(1)); await frames(6);
	const again = right(await touch());
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(0)); await frames(6);
	check('touch: a hand found again mid-pinch is no new press; open and pinch again is', stillPinched.tracked && !stillPinched.held && again.held, JSON.stringify({ still: stillPinched.held, again: again.held }));

	// Touch keys (C0.2, C0.3; build 215's C8). The right hand raised into view: its keys float 15 cm over it, as seen.
	await page.evaluate(() => { const h = window.__device.hands.right; h.position.set(0.3, 1.2, -0.35); h.quaternion.set(0, 0, 0, 1); });
	await frames(10);
	const hs = await keysSeen();
	check('bare hands: the keys float over the right hand, ← Back then Settings to its outer side, facing the eyes (build 215, C8)', hs.shown && hs.holder === 'right' && hs.outer > 0.03 && hs.facing < 3, JSON.stringify(hs));
	await shot('hands-keys');
	// Settings, pressed with the left index: the board opens within reach.
	await pressWristKey('hand', 'left', 'settings');
	const nm = await page.evaluate(() => {
		const x = window.__casawalk.xr, p = x.menu?.mesh, V = x.rig.position.constructor;
		if (!p) return { open: false };
		const at = p.getWorldPosition(new V()), head = x.headWorld();
		return { open: x.menu === x.menus.dollhouse, ahead: +Math.hypot(at.x - head.x, at.z - head.z).toFixed(3), below: +(head.y - at.y).toFixed(3) };
	});
	check('Settings pressed with a fingertip opens the wing within reach (0.55 m from the eyes, 15° below)', nm.open && nm.ahead > 0.45 && nm.ahead < 0.95 && nm.below > -0.05 && nm.below < 0.3, JSON.stringify(nm));
	const key = () => page.evaluate(() => window.__casawalk.xr.menus.dollhouse.get('seethrough').value);
	const c0v = await key();
	await pressKey('hand', 'right', 'dollhouse', 'seethrough', { hold: true });
	await shot('hands-press');
	await pressKey('hand', 'right', 'dollhouse', 'seethrough', { backOnly: true });
	const c1v = await key();
	await pressKey('hand', 'right', 'dollhouse', 'seethrough');
	const c2v = await key();
	check('a fingertip from the front presses a key once, and again after letting go', c1v === !c0v && c2v === c0v, JSON.stringify({ c0v, c1v, c2v }));
	// From behind (the tip appears inside the key) and pinches over a key: nothing.
	await pressKey('hand', 'right', 'dollhouse', 'seethrough', { from: -0.004, to: -0.012 });
	await pressKey('hand', 'right', 'dollhouse', 'seethrough', { from: -0.004, to: 0.08 });
	const c3v = await key();
	await pressKey('hand', 'right', 'dollhouse', 'seethrough', { from: 0.06, to: 0.025, hold: true });
	for (let i = 0; i < 2; i++) {
		await page.evaluate(() => window.__device.hands.right.updatePinchValue(1)); await frames(5);
		await page.evaluate(() => window.__device.hands.right.updatePinchValue(0)); await frames(5);
	}
	await pressKey('hand', 'right', 'dollhouse', 'seethrough', { backOnly: true });
	const c4v = await key(), still = await state();
	check('a fingertip from behind, and pinches over a key, click nothing', c3v === c0v && c4v === c0v && still.menu === 'dollhouse' && still.mode === 'dollhouse', JSON.stringify({ c3v, c4v, menu: still.menu }));
	const wingsNow = () => page.evaluate(() => { const ui = window.__casawalk.xr.ui; return { settings: !!ui.menu, wings: ui.openPanels().length, closeRow: !!ui.menu?.rects().some((r) => /close/i.test(r.id)), foot: ui.menu?.hint ?? null, closeKey: ui.closeKey.group.parent === ui.menu?.mesh && ui.closeKey.group.visible }; });
	const w0 = await wingsNow();
	check('one wing with its Close key under it, no close row and no close line (build 326, D4)', w0.settings && w0.wings === 1 && !w0.closeRow && !w0.foot && w0.closeKey, JSON.stringify(w0));
	await pressCloseKey('hand', 'right'); await frames(4); // (as the card's cells above: the right fingertip)
	const tipClosed = await wingsNow();
	check('the Close key: a bare fingertip from the front closes the card (build 326, D4; the Tester\'s check)', !tipClosed.settings, JSON.stringify(tipClosed));
	await page.evaluate(() => window.__casawalk.xr.ui.closeAll()); await frames(3);

	// Moving with bare hands (C0.4). The gestures themselves are read from the joints
	// (js/gestures.js, its Node tests); here scripted gesture events drive the app:
	// each hand's reader is replaced by a queue of events.
	// The Quest 2 gesture (pinch held, palm down) aims through the pinch point: here,
	// the wrist joint stands in for it (handAimAt places the wrist on the aim line).
	await page.evaluate(() => {
		const x = window.__casawalk.xr;
		window.__gq = { left: { events: [] }, right: { events: [] } };
		{ const own = x.aimBlock.bind(x); window.__fanAims = 0; x.aimBlock = (c, p) => { const r = own(c, p); if (r === 'fan') window.__fanAims++; return r; }; } // (rule 5's zero check: the ladder never gives a pinch to the tools)
		for (const c of x.input.controllers) if (c.gesture) c.gesture.step = () => {
			const q = window.__gq[c.handedness], w = x.input.joint(c, 'wrist');
			c.gesture.shape = w ? { pinchAt: w, normal: new (w.constructor)(0, -1, 0), pinch: 0.01 } : null;
			return q.events.splice(0);
		};
	});
	const gesture = (side, ...events) => page.evaluate(({ side, events }) => { window.__gq[side].events.push(...events); }, { side, events });
	/**
	 * S12 (build 326's B1 and B2; the Tester's repro): the right palm takes the camera (a fist over it), moves 40 cm away, and
	 * the left hand is reported in the wrong place for 30 frames, first at the right hand's place, then 12 cm before the eyes:
	 * the tools never jump (at most their hand's 5 cm in a frame, else they glide), the left hand goes Arriving (unposed) at
	 * the jump, and it is never posed in the face shell. The hands, the tool and the wrappers as they were after.
	 */
	const s12check = async (where) => {
		const rest = await page.evaluate(() => { const d = window.__device, v = (p) => [p.x, p.y, p.z], q = (p) => [p.x, p.y, p.z, p.w]; return [v(d.hands.left.position), q(d.hands.left.quaternion), v(d.hands.right.position), q(d.hands.right.quaternion)]; });
		await page.evaluate(() => {
			const x = window.__casawalk.xr, inp = x.input, f = x.fan, ownIn = inp.update, ownFan = f.update, V = x.rig.position.constructor;
			const s = window.__s12 = { maxStep: 0, over: 0, posedFace: 0, unposed: 0, during: 0 };
			window.__phantom = null;
			inp.jumpOn = true; // (S12's wrong-place rule on for this check: the run has it off, ?off=jump)
			inp.update = function (...a) { // (a mis-tracked left hand: the device reports it at p.to for p.n updates)
				const p = window.__phantom, h = window.__device.hands.left;
				if (p) { p.saved ??= [h.position.x, h.position.y, h.position.z]; if (p.n > 0) { h.position.set(...p.to); p.n--; s.during++; } else { h.position.set(...p.saved); window.__phantom = null; } }
				return ownIn.apply(this, a);
			};
			let last = null;
			f.update = function (dt) {
				const r = ownFan.call(this, dt), shown = this.group.visible && this.alpha > 0.01;
				x.rig.updateWorldMatrix(true, false);
				const at = shown ? x.rig.worldToLocal(this.group.getWorldPosition(new V())) : null;
				if (at && last) { const d = at.distanceTo(last); s.maxStep = Math.max(s.maxStep, d); s.over = Math.max(s.over, d - Math.max(0.05, 2 * dt)); } // (I21's allowance: 5 cm, or the glide's 2 m/s over a long frame: the emulator's frames are long)
				last = at;
				const c = x.input.controllers.find((c) => c.handedness === 'left'), v = x.handViews[c.index];
				if (window.__phantom && !v?.posed) s.unposed++;
				if (v?.posed && v.posedWrist && x.rig.localToWorld(v.posedWrist.clone()).distanceTo(x.headWorld()) < 0.15) s.posedFace++;
				return r;
			};
			// The rest pose of the repro: the left hand palm-up under the tools.
			const d = window.__device; d.hands.left.position.set(-0.45, 1.2, -0.3); d.hands.left.quaternion.set(Math.sin(0.35), 0, 0, Math.cos(0.35));
		});
		await frames(30);
		await page.evaluate(() => { // (the right palm onto the camera, as guard('grab'))
			const x = window.__casawalk.xr, V = x.rig.position.constructor, d = window.__device;
			const c = x.input.controllers.find((c) => c.handedness === 'right'), wrist = x.input.joint(c, 'wrist');
			const tool = x.fan.slots.find((s) => s.name === 'camera').home.getWorldPosition(new V()), palm = x.modes.dollhouse.holdPoint(c, new V());
			const to = tool.clone().sub(palm.sub(wrist));
			x.rig.updateMatrixWorld(true);
			const hp = d.hands.right.position, dev = x.rig.localToWorld(new V(hp.x, hp.y, hp.z)), at = x.rig.worldToLocal(to.clone().sub(wrist.clone().sub(dev)));
			hp.set(at.x, at.y, at.z);
		});
		await frames(8);
		await gesture('right', { type: 'pinch' }); await frames(2); await gesture('right', { type: 'fist' }); await frames(20);
		const held = await page.evaluate(() => window.__casawalk.xr.tools.held?.tool.name ?? null);
		await page.evaluate(() => { window.__device.hands.right.position.x += 0.4; }); await frames(20);
		const phantomDone = () => page.waitForFunction(() => window.__phantom === null, null, { timeout: 15000, polling: 'raf' }).catch(() => {}); // (30 of the app's frames: a slow emulator needs more real time)
		await page.evaluate(() => { const h = window.__device.hands.right.position; window.__phantom = { to: [h.x, h.y, h.z], n: 30 }; }); await phantomDone(); await frames(15);
		await page.evaluate(() => { const x = window.__casawalk.xr, V = x.rig.position.constructor; x.rig.updateMatrixWorld(true); const at = x.rig.worldToLocal(x.headWorld().add(new V(0, -0.05, -0.12))); window.__phantom = { to: at.toArray(), n: 30 }; }); await phantomDone(); await frames(15);
		await gesture('right', { type: 'pinchEnd' }, { type: 'fistEnd' }); await frames(4);
		const r = await page.evaluate(() => { const x = window.__casawalk.xr; delete x.input.update; delete x.fan.update; const done = window.__phantom === null; window.__phantom = null; x.input.jumpOn = false; if (x.tools.held) x.tools.putBack(); return { ...window.__s12, done }; });
		await page.evaluate((rest) => { const d = window.__device; d.hands.left.position.set(...rest[0]); d.hands.left.quaternion.set(...rest[1]); d.hands.right.position.set(...rest[2]); d.hands.right.quaternion.set(...rest[3]); }, rest);
		await frames(10);
		await page.waitForFunction(() => { const f = window.__casawalk.xr.fan; return !f.gliding && f.rested; }, null, { timeout: 8000, polling: 'raf' }).catch(() => {}); await frames(5); // (the tools glided back with the left hand: at rest again before the next check takes one)
		check(`S12 (build 326's B1, B2) ${where}: the left hand reported at the right's place, then before the eyes, while a tool is held: the tools never jump (${(r.maxStep * 100).toFixed(1)} cm at most in a frame, within 5 cm or the glide's 2 m/s), the hand unposed at the jump, never posed in the face shell`,
			!!held && r.done && r.during >= 8 && r.over <= 0.002 && r.unposed > 0 && r.posedFace === 0, JSON.stringify({ held, ...r }));
	};
	/** Puts the right hand where its aim (shoulder through wrist) points at a world point. */
	const handAimAt = (target, reach = 0.35) => page.evaluate(([t, reach]) => {
		const x = window.__casawalk.xr, V = x.rig.position.constructor, d = window.__device;
		const head = x.headWorld(), right = x.viewAxes().right;
		const shoulder = head.clone().addScaledVector(right, 0.18); shoulder.y -= 0.15;
		const wrist = shoulder.clone().addScaledVector(new V(...t).sub(shoulder).normalize(), reach); // (reach: how far out the wrist is; aiming at something within arm's reach, the hand stays nearer the body)
		// The device's hand position is not exactly its wrist joint: move it by the difference.
		x.rig.updateMatrixWorld(true);
		const c = x.input.controllers.find((c) => c.handedness === 'right');
		const now = x.input.joint(c, 'wrist');
		const hp = d.hands.right.position, dev = x.rig.localToWorld(new V(hp.x, hp.y, hp.z));
		const off = now ? now.clone().sub(dev) : new V();
		const to = x.rig.worldToLocal(wrist.clone().sub(off));
		hp.set(to.x, to.y, to.z);
	}, [target, reach]);
	// A quick pinch (tap) at empty space closes the wings; at the model, nothing (build 120, M1).
	{
		const roomMid = await page.evaluate(() => window.__casawalk.xr.modes.dollhouse.modelBox().getCenter(new (window.__casawalk.xr.rig.position.constructor)()).toArray());
		// (Up and to the left: the one wing is on the right, the main hand's side, and a hand within 15 cm of it never closes it.)
		const away = await page.evaluate(() => { const h = window.__casawalk.xr.headWorld(), a = window.__casawalk.xr.viewAxes(); return h.clone().addScaledVector(a.right, -2).addScaledVector(a.forward, 3).setY(h.y + 1.2).toArray(); });
		const leftWas = await page.evaluate(() => { const p = window.__device.hands.left.position, was = [p.x, p.y, p.z]; p.set(-0.25, 0.7, 0.1); return was; }); await frames(40); // (the left hand at your side: an open fan over it never lets a press close)
		await page.evaluate(() => window.__casawalk.xr.ui.openMenu()); await frames(3);
		await handAimAt(roomMid); await frames(4); await handAimAt(roomMid); await frames(4);
		await gesture('right', { type: 'tap' }); await frames(4);
		const atModel = await wingsNow();
		await handAimAt(away); await frames(4); await handAimAt(away); await frames(4);
		await gesture('right', { type: 'tap' }); await frames(4);
		const atAir = await wingsNow();
		const why = await page.evaluate(async () => { const x = window.__casawalk.xr, c = x.input.controllers.find((c) => c.handedness === 'right'), s = c.gesture?.shape, a = x.viewAxes(), h = x.headWorld();
			if (!s) return null;
			const { handAimRay } = await import('./js/gestures.js'); x.ui.openMenu(); const r = handAimRay(h, a.right, s.pinchAt, c.handedness); x.raycaster.set(r.origin, r.dir); x.raycaster.far = 20;
			const out = { at: s.pinchAt.toArray().map((v) => +v.toFixed(2)), head: h.toArray().map((v) => +v.toFixed(2)), fist: c.gesture.fist, not: x.ui.notEmpty(c, [c.touch.tracked ? c.touch.tip : null, s.pinchAt]) }; x.ui.closeAll(); return out; });
		check('bare hands: a quick pinch at the model leaves the wing open; at empty space it closes it', atModel.settings && !atAir.settings, JSON.stringify({ atModel, atAir, why }));
		await page.evaluate(() => window.__casawalk.xr.ui.closeAll()); await page.evaluate((p) => window.__device.hands.left.position.set(...p), leftWas); await frames(3);
	}
	// Stepping inside by pointing: pinch and hold, point at a room, let go.
	// Aim at a room's middle (a room hotspot), or the box's middle for a model without rooms (not the pond: water is no landing).
	const roomPt = await page.evaluate(() => {
		const x = window.__casawalk.xr, V = x.rig.position.constructor, room = x.modes.walk.spots().find((s) => s.kind === 'room');
		if (room) return x.centerer.localToWorld(new V(room.x, room.y + 0.01, room.z)).toArray();
		const b = x.modes.dollhouse.modelBox(); return b.getCenter(new V()).setY(b.min.y + 0.02).toArray();
	});
	await handAimAt(roomPt); await frames(4); await handAimAt(roomPt); await frames(4);
	await gesture('right', { type: 'pinch' }); await frames(8);
	await handAimAt(roomPt); await frames(8);
	const pointing = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse, c = x.input.controllers.find((c) => c.handedness === 'right');
		return { aim: !!d.handAim, ray: d.handRays.some((l) => l.visible), marker: d.markers.some((m) => m.visible), spot: !!d.handAim?.spot, block: x.aimBlock(c, c.gesture?.shape?.pinchAt) }; });
	check('bare hands at the scale model: a pinch held aims a ray at the model, the marker shows', pointing.aim && pointing.ray && pointing.marker && pointing.spot, JSON.stringify(pointing));
	await shot('hands-point-inside');
	{ // Build 326's B9: the tools never shrink or fade; I18 holds by the areas (the levels on the main hand's side, the centre including
		// every key). The fan hand swept across its area and the centre's edge, high and low: no resting tool or label over a live key.
		const over = [];
		const seenNow = () => page.evaluate(() => { const x = window.__casawalk.xr, head = x.headWorld(), keys = x.yieldKeys();
			return x.fan.slots.filter((s) => !s.held && x.fan.alpha > 0.5).map((s) => { const k = x.fan.coverOf(s, head, keys); return k ? `${s.name} over ${k.slot}` : null; }).filter(Boolean).concat(x.fan.slots.some((s) => Math.abs(s.home.scale.x - 1) > 1e-6) ? ['a tool scaled'] : []); });
		const was = await page.evaluate(() => { const p = window.__device.hands.left.position; return [p.x, p.y, p.z]; }); // (IWER's vectors are not three's: no toArray)
		for (const y of [0.95, 1.15, 1.35]) for (const xh of [-0.65, -0.5, -0.38, -0.28, -0.2]) {
			await page.evaluate(([px, py]) => window.__device.hands.left.position.set(px, py, -0.35), [xh, y]); await frames(12);
			for (const o of await seenNow()) over.push(`${o} (hand ${xh}, ${y})`);
		}
		await page.evaluate((p) => window.__device.hands.left.position.set(...p), was); await frames(12);
		check('bare hands at the scale model: the fan hand swept across its area and the centre\'s edge, high and low: no resting tool or label over a live key, and none scaled (build 326, B9)', over.length === 0, over.slice(0, 4).join(' | '));
	}
	await gesture('right', { type: 'open' }); await frames(4);
	const cancelled = await page.evaluate(() => { const d = window.__casawalk.xr.modes.dollhouse; return !d.handAim && d.handRays.every((l) => !l.visible); });
	check('bare hands: turning the palm up cancels the aim', cancelled);
	{ // Build 326's D4 (the Tester's check): a bare pinch aimed at the Close key closes the card (its own key and the gap count as outside).
		await page.evaluate(() => window.__casawalk.xr.menuAction('settings')); await frames(6);
		const at = await closeKeyAt();
		if (at) { await handAimAt(at); await frames(4); await handAimAt(at); await frames(4); await gesture('right', { type: 'tap' }); await frames(6); } // (a quick pinch: the gestures' tap)
		const s = await state();
		const why = s.menu === null ? null : await page.evaluate(async () => { const x = window.__casawalk.xr, c = x.input.controllers.find((c) => c.handedness === 'right'), g = c.gesture, sh = g?.shape, a = x.viewAxes(), h = x.headWorld();
			if (!sh) return { shape: null };
			const { handAimRay, pinchGate } = await import('./js/gestures.js'); const r = handAimRay(h, a.right, sh.pinchAt, c.handedness); x.raycaster.set(r.origin, r.dir); x.raycaster.far = 20;
			return { gate: pinchGate ? pinchGate(sh, h, a.forward) : '?', fist: g.fist, empty: x.emptyHand(c), hitsClose: x.raycaster.intersectObject(x.ui.closeKey.group, true).length, not: x.ui.notEmpty(c, [c.touch.tracked ? c.touch.tip : null, sh.pinchAt]), at: sh.pinchAt.toArray().map((v) => +v.toFixed(2)) }; });
		check('the Close key: a bare pinch aimed at it closes the card (build 326, D4)', !!at && s.menu === null, JSON.stringify({ at, menu: s.menu, why }));
		await page.evaluate(() => window.__casawalk.xr.ui.closeAll()); await gesture('right', { type: 'open' }); await frames(4);
	}
	await s12check('at the scale model');
	await gesture('right', { type: 'pinch' }); await frames(4); await handAimAt(roomPt); await frames(8);
	await page.waitForFunction(() => (window.__casawalk.xr.modes.dollhouse.handAim?.age ?? 0) >= 0.35, null, { timeout: 8000, polling: 'raf' }).catch(() => {}); // (B6, as inside: the ray shown 0.3 s)
	await gesture('right', { type: 'pinchEnd' }); await frames(4); await settled(); await frames(4);
	await steadyPlace(); // (the landing shown a moment before letting go: its timing moves it a little)
	const inside = await state();
	check('bare hands: opening the pinch once the ray has shown 0.3 s steps inside (B6 at the scale model too: harmony, conflict 5)', inside.mode === 'walk' && inside.anchorScale === 1, JSON.stringify({ mode: inside.mode }));
	// Walking: pinch and hold, the arc; it settles (white, then blue); let go: go.
	// A floor to aim at: the hotspots 1.2-3.5 m away (room middles, doorways), nearest first; then
	// any 0.8-6 m away; else the floor 2 m away round you (a home where you land far from its hotspots).
	const targets = await page.evaluate(() => {
		const x = window.__casawalk.xr, h = x.headWorld(), V = h.constructor;
		const spots = x.modes.walk.spots().map((s) => x.centerer.localToWorld(new V(s.x, s.y, s.z))).map((p) => [p, Math.hypot(p.x - h.x, p.z - h.z)]);
		const within = (a, b) => spots.filter(([, d]) => d > a && d < b).sort((p, q) => p[1] - q[1]).map(([p]) => p.toArray());
		let list = within(1.2, 3.5);
		if (!list.length) list = within(0.8, 6);
		if (!list.length) for (let k = 0; k < 8; k++) {
			const a = (k / 8) * Math.PI * 2, f = x.findFloor(new V(h.x + 2 * Math.sin(a), h.y, h.z - 2 * Math.cos(a)), 0.01);
			if (f) list.push(f.toArray());
		}
		return list;
	});
	await gesture('right', { type: 'pinch' }); await frames(2);
	// Aim as a person does: watch the ring and steer until it sits on the hotspot. The arc (7 m/s, under gravity) lands short
	// of the straight line through the hand, so pointing that line at a hotspot leaves the ring about 0.6 m short of it (the
	// Apartment on 77208e7). Only a target the ring really reaches counts: since step 2b a wall in the way is a valid landing
	// too, 0.3 m back on your side, so a hotspot in the next room gives a blue ring at your feet (a 0.42 m "jump", 213bb97).
	const HOTSPOT_SNAP = 0.5; // (js/hotspots.js HOTSPOT.SNAP: the ring snaps to a hotspot within this distance)
	let floorAhead = targets[0], aimAt = targets[0];
	const ringNow = () => page.evaluate(() => { const r = window.__casawalk.xr.modes.walk.tele?.result; return r?.valid && r.point ? r.point.toArray() : null; });
	for (const t of targets) {
		let a = t.slice(), r = null;
		for (let k = 0; k < 4; k++) {
			await handAimAt(a); await frames(3); await handAimAt(a); await frames(3);
			r = await ringNow();
			if (!r || Math.hypot(t[0] - r[0], t[2] - r[2]) < 0.1) break;
			a = [a[0] + t[0] - r[0], a[1], a[2] + t[2] - r[2]]; // (the ring was short or wide: aim that much further)
		}
		if (r && Math.hypot(r[0] - t[0], r[2] - t[2]) <= HOTSPOT_SNAP) { floorAhead = t; aimAt = a; break; }
	}
	await handAimAt(aimAt); await frames(2);
	const settling = await page.evaluate(() => { const x = window.__casawalk.xr, w = x.modes.walk, c = x.input.controllers.find((c) => c.handedness === 'right');
		return { via: w.tele?.via, dots: w.arc.dots.visible, colour: w.arc.dots.material.color.getHexString(), block: x.aimBlock(c, c.gesture?.shape?.pinchAt) }; });
	await handAimAt(aimAt); await frames(10);
	// (The arc must have shown 0.3 s of the app's own time: a slow emulator needs more real time.)
	await page.waitForFunction(() => (window.__casawalk.xr.modes.walk.tele?.age ?? 0) >= 0.4, null, { timeout: 8000, polling: 'raf' }).catch(() => {});
	const steady = await page.evaluate(() => { const x = window.__casawalk.xr, w = x.modes.walk; return { held: x.tools.held ? `${x.tools.held.tool.name}@${x.tools.held.c.handedness}` : null, open: +x.fan.alpha.toFixed(2), age: w.tele?.age ?? 0, valid: !!w.tele?.result?.valid, colour: w.arc.dots.material.color.getHexString(), discs: w.discs.count }; });
	check('bare hands walking: a pinch held shows the arc from the hand, blue at once on a floor (no white "not yet")', settling.via === 'hand' && settling.dots && settling.colour === '3d8bfd' && steady.valid && steady.colour === '3d8bfd', JSON.stringify({ settling, steady, targets: targets.length }));
	await shot('hands-teleport-aim');
	const head0 = await page.evaluate(() => window.__casawalk.xr.headWorld().toArray());
	const ring = await page.evaluate(() => window.__casawalk.xr.modes.walk.tele?.result?.point?.toArray() ?? null); // (where the ring shows as the pinch opens)
	await gesture('right', { type: 'pinchEnd' }); await frames(4);
	await page.waitForFunction(() => { const w = window.__casawalk.xr.modes.walk; return !w.fade && !w.tele; }, null, { timeout: 8000, polling: 'raf' }).catch(() => {}); // (the fade does the move: a slow emulator needs time)
	const after = await page.evaluate(() => ({ head: window.__casawalk.xr.headWorld().toArray(), tele: !!window.__casawalk.xr.modes.walk.tele }));
	const jumped = Math.hypot(after.head[0] - head0[0], after.head[2] - head0[2]);
	// You land on the ring you were shown, and that ring is where you aimed: within the hotspot snap (HOTSPOT.SNAP, 0.5 m) of the
	// aimed hotspot, 1.2-3.5 m away. Logged: the aim, the ring, the landing.
	const flat = (a, b) => a && b ? +Math.hypot(a[0] - b[0], a[2] - b[2]).toFixed(2) : null;
	const landed = { jumped: +jumped.toFixed(2), aimedAt: flat(floorAhead, head0), ringFromAim: flat(ring, floorAhead), endFromAim: flat(after.head, floorAhead), endFromRing: flat(after.head, ring) };
	check('bare hands walking: opening the pinch on blue teleports, to where it aimed', !after.tele && jumped > 0.5 && landed.endFromRing !== null && landed.endFromRing < 0.05 && landed.endFromAim <= HOTSPOT_SNAP, JSON.stringify(landed));
	await s12check('inside');
	{ // Ladder rule 5's fist guard (the Designer, 28 Nov): the tools claim grips and closed hands, never a pinch; a pinch within
		// 15 cm of a waiting tool aims once held 0.25 s in all, and a hand closing on a tool never shows the arc. (No jump here: each
		// arc is cancelled by the palm turned to the eyes, so the steady replay's landings stay the baseline's; the original order
		// above, a pinch 12-13 cm from a waiting tool right after Walk in, is the guarded teleport made.)
		const guard = async (dist, then) => {
			const rest = await page.evaluate(() => { const p = window.__device.hands.right.position; return [p.x, p.y, p.z]; });
			const info = await page.evaluate(({ dist }) => {
				const x = window.__casawalk.xr, V = x.rig.position.constructor, d = window.__device, f = x.fan;
				const c = x.input.controllers.find((c) => c.handedness === 'right'), wrist = x.input.joint(c, 'wrist');
				const tools = f.slots.filter((s) => !s.held).map((s) => s.home.getWorldPosition(new V()));
				const head = x.headWorld(), a = x.viewAxes();
				const tool = tools.sort((p, q) => p.distanceTo(head) - q.distanceTo(head))[0]; // (the nearest to the eyes)
				let to;
				if (dist === 'grab') { const palm = x.modes.dollhouse.holdPoint(c, new V()); to = tool.clone().sub(palm.sub(wrist)); } // (the palm on the tool)
				else { // (to the right of the tools and below, `dist` from the nearest of them: the hand pinches beside them)
					const dir = a.right.clone().multiplyScalar(0.8).add(new V(0, -0.6, 0)).normalize(), mid = tools.reduce((m, t) => m.add(t), new V()).multiplyScalar(1 / tools.length);
					const gap = (q) => Math.min(...tools.map((t) => t.distanceTo(q)));
					for (let r = 0; r < 1; r += 0.002) { to = mid.clone().addScaledVector(dir, r); if (gap(to) >= dist) break; }
				}
				x.rig.updateMatrixWorld(true);
				const hp = d.hands.right.position, dev = x.rig.localToWorld(new V(hp.x, hp.y, hp.z)), at = x.rig.worldToLocal(to.clone().sub(wrist.clone().sub(dev)));
				hp.set(at.x, at.y, at.z);
				// The arc's delay, in the app's own time, from the frame the pinch arrives (read before the fist guard) to its first frame.
				const w = window.__arc = { t: 0, pinch: null, at: null, frames: 0 }, walk = x.modes.walk, own = walk.update, read = x.input.readGestures.bind(x.input);
				walk.update = function (dt) { const r = own.call(this, dt); w.t += dt; if (this.tele) { w.frames++; if (w.at === null && w.pinch !== null) w.at = w.t - w.pinch; } return r; };
				x.input.readGestures = (...a) => { const r = read(...a); if (w.pinch === null && c.gestures?.some?.((e) => e.type === 'pinch')) w.pinch = w.t + x.frameDt; return r; };
				return { tool: tool.toArray().map((v) => +v.toFixed(2)) };
			}, { dist });
			await frames(6);
			// (Read back and corrected twice: the tools settle as the hand comes near. The pinch point here is the wrist: __gq.)
			const gapNow = () => page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.controllers.find((c) => c.handedness === 'right'), V = x.rig.position.constructor; return Math.min(...x.fan.slots.filter((s) => !s.held).map((s) => s.home.getWorldPosition(new V()).distanceTo(x.input.joint(c, 'wrist')))); });
			if (dist !== 'grab') for (let i = 0; i < 2; i++) {
				const off = dist - await gapNow();
				await page.evaluate((off) => { const x = window.__casawalk.xr, a = x.viewAxes(), V = x.rig.position.constructor, hp = window.__device.hands.right.position;
					const step = x.rig.worldToLocal(x.rig.localToWorld(new V(hp.x, hp.y, hp.z)).addScaledVector(a.right.clone().multiplyScalar(0.8).add(new V(0, -0.6, 0)).normalize(), off)); hp.set(step.x, step.y, step.z); }, off);
				await frames(6);
			}
			const near = +(await gapNow()).toFixed(3);
			await page.evaluate(() => { const w = window.__arc; w.t = 0; w.pinch = null; w.at = null; w.frames = 0; });
			await gesture('right', { type: 'pinch' });
			const out = await then();
			const arc = await page.evaluate(() => { const x = window.__casawalk.xr, w = window.__arc; delete x.modes.walk.update; delete x.input.readGestures; /* (the wrappers were own properties: their classes' methods again) */ return { at: w.at === null ? null : +w.at.toFixed(3), frames: w.frames, held: x.tools.held ? `${x.tools.held.tool.name}@${x.tools.held.c.handedness}` : null }; });
			if (arc.held) await page.evaluate(() => window.__casawalk.xr.tools.putBack());
			await page.evaluate((r) => window.__device.hands.right.position.set(...r), rest); await frames(20);
			return { near, ...info, ...out, ...arc };
		};
		const aimFor = async () => { await page.waitForFunction(() => window.__arc.at !== null || window.__arc.t > 1.5, null, { timeout: 8000, polling: 'raf' }).catch(() => {}); await gesture('right', { type: 'open' }); await frames(4); return {}; };
		const far = await guard(0.18, aimFor), close = await guard(0.10, aimFor);
		const grab = await guard('grab', async () => { await frames(3); await gesture('right', { type: 'fist' }); await frames(30); await gesture('right', { type: 'pinchEnd' }, { type: 'fistEnd' }); await frames(4); return {}; });
		// Edge 6 (the Designer, 28 Nov): a pinch past the guard, its arc shown, that then closes into a fist on a tool: the arc
		// drops, nothing jumps, nothing is taken; the hand must be seen open before a fist takes.
		const edge6 = await guard('grab', async () => {
			await page.waitForFunction(() => window.__arc.at !== null || window.__arc.t > 1.5, null, { timeout: 8000, polling: 'raf' }).catch(() => {});
			const head0 = await page.evaluate(() => window.__casawalk.xr.headWorld().toArray());
			await gesture('right', { type: 'fist' }); await frames(30);
			const mid = await page.evaluate(() => { const x = window.__casawalk.xr; return { tele: !!x.modes.walk.tele, held: x.tools.held?.tool.name ?? null }; });
			await gesture('right', { type: 'pinchEnd' }, { type: 'fistEnd' }); await frames(10);
			const head1 = await page.evaluate(() => window.__casawalk.xr.headWorld().toArray());
			return { mid, moved: +Math.hypot(head1[0] - head0[0], head1[2] - head0[2]).toFixed(3) };
		});
		// S6/S8 (the Tester's finding): Meta's menu while the guard holds a pinch back: the hold ends there; no aim after it.
		const menu = await guard('grab', async () => {
			await page.evaluate(() => { const x = window.__casawalk.xr, i = x.input.controllers.find((c) => c.handedness === 'right').index, own = x.guardPinches;
				x.guardPinches = function (dt) { own.call(this, dt); if (window.__hid === undefined && this.guards[i].wait !== null) window.__hid = this.guards[i].wait; };
				// (Covered at the end of the very frame the guard holds the pinch, after everything was placed and drawn: the
				// session's event comes between frames on the headset. Not IWER's visibility event here: round it the emulator
				// re-adds the hands, and their new gesture readers would drop this test's injected gestures from then on.)
				const rules = x.rules.update; x.rules.update = function (dt) { rules.call(this, dt); if (window.__hid !== undefined && !x.hidden) x.setHidden(true); }; });
			await page.waitForFunction(() => window.__casawalk.xr.hidden, null, { timeout: 5000, polling: 'raf' }).catch(() => {});
			await frames(5);
			await page.evaluate(() => { const x = window.__casawalk.xr; delete x.guardPinches; delete x.rules.update; x.setHidden(false); }); await frames(40);
			const r = await page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.controllers.find((c) => c.handedness === 'right'); return { held0: window.__hid ?? null, tele: !!x.modes.walk.tele, wait: x.guards[c.index].wait }; });
			await page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.controllers.find((c) => c.handedness === 'right'); c.gesture.blocked = false; delete window.__hid; }); // (the emulator's gesture stub never sees the hand open: a real hand would be, before its next pinch)
			await gesture('right', { type: 'pinchEnd' }); await frames(4);
			return r;
		});
		check('rule 5, edge 6: a pinch past the guard (its arc shown) that closes into a fist on a tool drops the arc: no jump, no take (the hand must be seen open first)', edge6.at !== null && !edge6.mid.tele && !edge6.mid.held && !edge6.held && edge6.moved < 0.01, JSON.stringify(edge6));
		check('rule 5 and S6: Meta\'s menu while the fist guard holds a pinch ends the hold; no arc after the menu', menu.held0 !== null && !menu.tele && menu.wait === null && menu.frames === 0, JSON.stringify(menu));
		check('rule 5, the fist guard: a pinch 16-20 cm beside the waiting tools aims at once (its arc the frame the pinch arrives)', far.near >= 0.15 && far.near <= 0.2 && far.at === 0, JSON.stringify(far));
		check('rule 5, the fist guard: a pinch 10 cm from a waiting tool aims once held 0.15 s more (0.25 s in all)', close.near < 0.15 && close.at !== null && close.at >= 0.15 - 1e-3 && close.at < 0.6, JSON.stringify(close));
		check('rule 5, the fist guard: a bare hand closing on a tool (pinch, then a fist within 0.25 s) takes it with no arc frame', /@right$/.test(grab.held ?? '') && grab.frames === 0, JSON.stringify(grab));
	}
	// Turning: a wrist flick while aiming turns 30°; the arc stays. Letting go before blue: nothing.
	await gesture('right', { type: 'pinch' }); await frames(3);
	const yaw0 = await page.evaluate(() => window.__casawalk.xr.rig.rotation.y);
	await gesture('right', { type: 'turn', dir: 1 }); await frames(4);
	const t1 = await page.evaluate(() => ({ yaw: window.__casawalk.xr.rig.rotation.y, aiming: window.__casawalk.xr.modes.walk.tele?.via === 'hand' }));
	check('bare hands: a wrist flick to the right while aiming turns right by 30°, the arc stays', Math.abs((yaw0 - t1.yaw) - Math.PI / 6) < 1e-3 && t1.aiming, JSON.stringify({ turned: +((yaw0 - t1.yaw) * 180 / Math.PI).toFixed(1), aiming: t1.aiming }));
	const s0 = await page.evaluate(() => window.__casawalk.xr.headWorld().toArray());
	await page.evaluate(() => { const t = window.__casawalk.xr.modes.walk.tele; if (t) { t.age = 0.1; t.past.length = 0; } }); // (a quick pinch-and-open: shown under 0.3 s)
	await gesture('right', { type: 'pinchEnd' }); await frames(10);
	const s1 = await page.evaluate(() => ({ head: window.__casawalk.xr.headWorld().toArray(), tele: !!window.__casawalk.xr.modes.walk.tele, fade: !!window.__casawalk.xr.modes.walk.fade }));
	const slid = Math.hypot(s1.head[0] - s0[0], s1.head[2] - s0[2]);
	check('bare hands: a quick pinch-and-open (the arc shown under 0.3 s) moves nothing; the arc goes', slid < 0.01 && !s1.tele && !s1.fade, JSON.stringify({ moved: +slid.toFixed(3), ...s1 }));
	// Settings inside, the first time this session: the wing opens on How to move, for bare hands (the next-build asks 3.3).
	await page.evaluate(() => { const x = window.__casawalk.xr; delete x.store.tabs.walk; x.menuAction('settings'); });
	await frames(3);
	const guide = await page.evaluate(() => { const x = window.__casawalk.xr, m = x.menu; return { tab: m?.tab, kind: m?.cells.get('guide')?.kind, shown: !!m?.mesh.visible }; });
	check('inside, the first opening shows How to move, for bare hands', guide.shown && guide.tab === 'move' && guide.kind === 'walk-hands', JSON.stringify(guide));
	await shot('hands-guide');
	await page.evaluate(() => window.__casawalk.xr.ui.closeAll()); await frames(4);
	// Back to the scale model; hold it with a closed hand, let go in the air: it floats, then goes home.
	if ((await state()).mode === 'walk') {
		// (Turned away first: the plinth must still come back in front of you, the model level.)
		const q0 = await page.evaluate(() => { const q = window.__device.quaternion; const was = [q.x, q.y, q.z, q.w]; q.set(0, Math.sin(1.2), 0, Math.cos(1.2)); return was; }); // (turned 137° to the left)
		await frames(4);
		await page.evaluate(() => window.__casawalk.xr.menuAction('back')); await settled(); await frames(6);
		const back = await page.evaluate(() => {
			const x = window.__casawalk.xr, d = x.modes.dollhouse, m = x.camera.matrixWorld.elements;
			const headYaw = Math.atan2(m[8], m[10]); // (the head's forward is -Z)
			const diff = Math.abs(((headYaw - x.stage.rotation.y + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
			return { diff: +diff.toFixed(3), level: d.level(), onPlinth: Math.abs(d.doll.pos.z + x.plinthDistance) < 1e-3 };
		});
		check('back from inside, turned away: the plinth in front of where you look, the model level on it', back.diff < 0.05 && back.level && back.onPlinth, JSON.stringify(back));
		await page.evaluate((q) => window.__device.quaternion.set(...q), q0); await frames(2); // (the head as it was)
		await page.evaluate(() => window.__casawalk.xr.recentreHere()); await frames(4); // (the plinth in front of it again, for what follows)
	}
	const grabAt = await page.evaluate(() => {
		const x = window.__casawalk.xr, d = window.__device, b = x.modes.dollhouse.modelBox(), V = x.rig.position.constructor;
		const top = b.getCenter(new V()).setY(b.max.y + 0.02);
		x.rig.updateMatrixWorld(true);
		const palm = x.modes.dollhouse.holdPoint(x.input.controllers.find((c) => c.handedness === 'right')); // (the palm's centre)
		const hp = d.hands.right.position;
		const off = palm ? palm.clone().sub(x.rig.localToWorld(new V(hp.x, hp.y, hp.z))) : new V();
		const to = x.rig.worldToLocal(top.clone().sub(off));
		hp.set(to.x, to.y, to.z);
		return top.toArray();
	});
	await frames(4);
	const plinthYaw = await page.evaluate(() => window.__casawalk.xr.modes.dollhouse.doll.yaw);
	await gesture('right', { type: 'pinch' }); await frames(1); // (a real hand closing passes through a pinch first, PINCH_HOLD before FIST_HOLD: the model owns that pinch, no aim begins)
	await gesture('right', { type: 'fist' }); await frames(4);
	const held = await page.evaluate(() => window.__casawalk.xr.modes.dollhouse.grab?.kind ?? null);
	const aimed = await page.evaluate(() => !!window.__casawalk.xr.modes.dollhouse.handAim);
	await page.evaluate(() => { window.__device.hands.right.position.y += 0.6; }); await frames(20); // (well above the plinth: a bare hand's drop within 30 cm of it settles)
	await gesture('right', { type: 'fistEnd' }, { type: 'pinchEnd' }); await frames(4);
	const floating = await page.evaluate(() => { const d = window.__casawalk.xr.modes.dollhouse; return { floating: !!d.floating, line: d.dropLine.visible, lifted: d.doll.pos.y > 0.7 }; });
	check('bare hands: a closed hand on the model (through a pinch, as a real hand closes) holds it, with no aim; let go in the air it floats', held === 'hand' && !aimed && floating.floating && floating.line && floating.lifted, JSON.stringify({ held, aimed, ...floating, at: grabAt.map((v) => +v.toFixed(2)) }));
	await steadyDoll();
	await shot('hands-floating');
	await page.evaluate(() => { const d = window.__casawalk.xr.modes.dollhouse; d.doll.yaw += Math.PI / 2; d.apply(); }); // (turned a quarter in the air: build 215's A6)
	await page.evaluate(() => { window.__device.hands.right.position.set(0.5, 1.0, 0.3); window.__device.hands.left.position.set(-0.5, 1.0, 0.3); });
	// (4 s of the app's own time, then the glide: a heavy home runs the emulator slowly, so allow plenty of real time.)
	await page.waitForFunction(() => !window.__casawalk.xr.modes.dollhouse.floating, null, { timeout: 30000, polling: 'raf' }).catch(() => {});
	const homeAgain = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse, V = x.rig.position.constructor, b = d.modelBox();
		return { floating: !!d.floating, wait: d.floating?.wait, going: !!d.floating?.going, grab: !!d.grab, level: d.level(), y: +d.doll.pos.y.toFixed(3), yaw: d.doll.yaw,
			near: x.input.controllers.map((c) => { const p = d.holdPoint(c, new V()); return [c.handedness, c.isHand, c.isController, c.touch.tracked, p ? +b.distanceToPoint(p).toFixed(2) : null]; }) }; });
	check('with hands away, the floating model goes home by itself and settles, level', !homeAgain.floating && homeAgain.level && Math.abs(homeAgain.y - (await page.evaluate(() => window.__casawalk.xr.plinthH)) - 0.004) < 0.002, JSON.stringify(homeAgain));
	check('turned a quarter in the air, it goes home to its own heading on the plinth (build 215, A6)', Math.abs(Math.cos(homeAgain.yaw - plinthYaw) - 1) < 1e-4, JSON.stringify({ plinthYaw, yaw: homeAgain.yaw }));
	// The pause's looping hand (js/tip-demo.js), frozen here at its steady-blue moment to look at it.
	const pd = await page.evaluate(async () => {
		const x = window.__casawalk.xr, d = x.pause.demo, V = x.rig.position.constructor, h = x.headWorld(), f = new V(0, 0, -1).transformDirection(x.camera.matrixWorld).setY(0).normalize();
		await d.loaded;
		d.update = () => {};
		d.play('hands', h.clone().addScaledVector(f, 2).setY(h.y - 1.6)); d.state.t = 2.0; d.state.fade = 1; d.draw(d.state);
		return { hand: Object.values(d.hands ?? {}).some((q) => q.visible), arc: d.arcGeometry.drawRange.count, away: +d.spot.distanceTo(h).toFixed(2) };
	});
	await frames(3);
	check('the pause\'s looping hand: the hand model and its arc to the ring, 0.6 m away', pd.hand && pd.arc > 10 && Math.abs(pd.away - 0.6) < 0.05, JSON.stringify(pd));
	await shot('tip-demo-hand');
	await page.evaluate(() => { const d = window.__casawalk.xr.pause.demo; d.stop(); delete d.update; });
	// The safety net (A1): an error shows the calm card in front of you; the app goes on.
	const safe = await page.evaluate(() => {
		const x = window.__casawalk.xr;
		x.safety.log = () => {};
		x.safety.fail(new Error('a test error'), 'page');
		return { card: x.ui.errorNote.mesh.visible, session: !!x.session, message: x.safety.lastError.message };
	});
	await frames(3);
	check('the safety net: an error shows the calm card, and VR goes on', safe.card && safe.session && safe.message === 'a test error', JSON.stringify(safe));
	await shot('safety-card');
	// The interface's layer (A5): both eyes see it; the street camera's viewfinder and a photo's camera don't.
	const lay = await page.evaluate(async () => {
		const x = window.__casawalk.xr, { INTERFACE_LAYER: L } = await import('/js/photo.js');
		const eyes = x.renderer.xr.getCamera().cameras.map((c) => c.layers.isEnabled(L));
		const THREE = await import('three');
		return { eyes, view: x.fan.camera.view.layers.isEnabled(L), photo: new THREE.PerspectiveCamera().layers.isEnabled(L), board: x.menus.dollhouse.mesh.layers.isEnabled(L) && !x.menus.dollhouse.mesh.layers.isEnabled(0) };
	});
	check('the interface layer: both eyes show it; the viewfinder and a photo\'s camera leave it out', lay.eyes.length === 2 && lay.eyes.every(Boolean) && !lay.view && !lay.photo && lay.board, JSON.stringify(lay));
	await page.evaluate(() => { const x = window.__casawalk.xr; x.ui.hideError(); x.safety.begin(); delete x.safety.lastError; x.safety.log = (e) => console.error(e); });
	// The hands are drawn with the hand model (the generic hand), once loaded.
	const model = await page.evaluate(() => window.__casawalk.xr.handViews.map((v) => ({ side: v.c.handedness, model: !!v.model, capsules: v.colourMesh.visible })));
	check('bare hands are drawn with the hand model (the capsules are the fallback)', model.every((m) => m.model && !m.capsules), JSON.stringify(model));
	// The Enter VR pause with bare hands (tips on, a fresh session's record): the hands' words, in front of the head (the audit's B1).
	await page.evaluate(() => { const x = window.__casawalk.xr; x.store.start(); x.pause.tipsOn = true; x.pause.enter(); });
	{
		const et = await enterTip();
		check('Enter VR with bare hands: the walk-in tip in the hands\' words, 1.4 m in front of the head, the rings under you', et.tip === 'walkin' && et.kind === 'hands' && et.words === 'Pinch a room, let go: walk in' && Math.abs(et.dist - 1.4 * Math.cos(10 * Math.PI / 180)) < 0.1 && et.ahead > 0.98 && et.ring && et.ringUnder < 0.05, JSON.stringify(et));
		await page.evaluate(() => { window.__casawalk.xr.pause.tipsOn = false; });
		await settled(); await frames(4);
	}
	// Build 215's C1 and C2 (the user's sticky tools), bare hands: a closed hand on the camera takes it (dock mode: a pinch
	// fires nothing); away from the fan (use mode) the pinch is the shutter; tracking lost 3 s, it is still in the hand;
	// brought back near its own place, the magnet takes it home.
	{
		await page.evaluate(() => { const d = window.__device; d.hands.left.position.set(-0.45, 1.2, -0.3); });
		await page.waitForFunction(() => window.__casawalk.xr.fan.alpha === 1, null, { timeout: 10000, polling: 'raf' }).catch(() => {});
		await page.waitForFunction(() => { const f = window.__casawalk.xr.fan; return !f.gliding && f.rested; }, null, { timeout: 8000, polling: 'raf' }).catch(() => {}); // (the left hand was placed in one frame: over a bare hand the tools glide there, S12; a take waits for them to rest)
		const placeOf = (name) => page.evaluate((name) => { const f = window.__casawalk.xr.fan; return f.restWorld(f.slots.findIndex((s) => s.name === name)).toArray(); }, name);
		await tipPath('hand', 'right', [await placeOf('camera')]);
		await gesture('right', { type: 'fist' }); await frames(6);
		const took = await page.evaluate(() => { const h = window.__casawalk.xr.tools.held; return h ? `${h.tool.name}/${h.mode}` : null; });
		await page.evaluate(() => { const x = window.__casawalk.xr; window.__shots = 0; x.__capture = x.capturePhoto; x.capturePhoto = () => { window.__shots++; }; });
		const pinch = async () => { await page.evaluate(() => window.__device.hands.right.updatePinchValue(1)); await frames(6); await page.evaluate(() => window.__device.hands.right.updatePinchValue(0)); await frames(6); };
		await pinch();
		const inDock = await page.evaluate(() => window.__shots);
		await page.evaluate(() => { window.__device.hands.right.position.set(0.35, 1.35, -0.35); }); await frames(8);
		const mode = await page.evaluate(() => window.__casawalk.xr.tools.held?.mode ?? null);
		await pinch();
		const inUse = await page.evaluate(() => window.__shots);
		await shot('camera-held-hand');
		check('bare hands: a closed hand takes the camera (dock mode: a pinch takes no photo); away from the fan, the pinch is the shutter (build 215, C1 and C2)', took === 'camera/dock' && inDock === 0 && mode === 'use' && inUse === 1, JSON.stringify({ took, inDock, mode, inUse }));
		await page.evaluate(() => { window.__device.hands.right.connected = false; }); await page.waitForTimeout(3000); await frames(4);
		const lost = await page.evaluate(() => window.__casawalk.xr.tools.held?.tool.name ?? null);
		await page.evaluate(() => { window.__device.hands.right.connected = true; }); await frames(10);
		// Brought back: the camera itself within a few centimetres of its own place.
		for (let i = 0; i < 4; i++) {
			await page.evaluate((to) => { const x = window.__casawalk.xr, V = x.rig.position.constructor, o = x.fan.camera.object, d = window.__device.hands.right.position;
				if (!x.tools.held) return; x.rig.updateMatrixWorld(true);
				const delta = x.rig.worldToLocal(new V(...to)).sub(x.rig.worldToLocal(o.getWorldPosition(new V())));
				d.set(d.x + delta.x, d.y + delta.y, d.z + delta.z + 0.04); }, await placeOf('camera'));
			await frames(6);
		}
		const home = await page.evaluate(() => window.__casawalk.xr.tools.held === null);
		check('bare hands: tracking lost 3 s, the tool is still in the hand; brought back near its own place, it goes home (build 215, C1)', lost === 'camera' && home, JSON.stringify({ lost, home }));
		await page.evaluate(() => { const x = window.__casawalk.xr; x.capturePhoto = x.__capture; if (x.tools.held) x.tools.putBack(); });
	}
	// Real gestures again for the rest of the run.
	await page.evaluate(() => { const x = window.__casawalk.xr; for (const c of x.input.controllers) if (c.gesture) delete c.gesture.step; });
	await page.evaluate(() => { window.__device.primaryInputMode = 'controller'; });
	await waitXR(); await frames(8);
	{
		// A controller has a poke point too, just in front of it, and the trigger is its select.
		const c0 = await touch();
		await button('right', 'trigger', 1); await frames(4); await appSees('right', 'trigger', true);
		const c1 = right(await touch());
		await button('right', 'trigger', 0); await frames(4); await appSees('right', 'trigger', false);
		const grips = await page.evaluate(() => window.__casawalk.xr.input.controllers.map((c) => { c.grip.updateMatrixWorld(true); return new (c.grip.position.constructor)().setFromMatrixPosition(c.grip.matrixWorld).toArray(); }));
		const near = c0.every((t, i) => { const d = Math.hypot(...t.tip.map((v, k) => v - grips[i][k])); return d > 0.03 && d < 0.06; });
		check('touch: controllers have a poke point in front, and the trigger selects', c0.every((t) => t.kind === 'controller' && t.tracked) && near && c1.held && c1.value === 1, JSON.stringify({ kinds: c0.map((t) => t.kind), near, held: c1.held }));
		// The controller's tip nub presses keys by touch too.
		await openBoard();
		const v0 = await page.evaluate(() => window.__casawalk.xr.menus.dollhouse.get('seethrough').value);
		await pressKey('controller', 'right', 'dollhouse', 'seethrough');
		const v1 = await page.evaluate(() => window.__casawalk.xr.menus.dollhouse.get('seethrough').value);
		const nub = await page.evaluate(() => window.__casawalk.xr.input.active().every((c) => c.nubEnd.visible && (c.model ? c.model.mesh.visible && !c.body.visible : c.body.visible))); // (the real controller, or the bars until it loads: next-build asks §6)
		check('a controller\'s tip nub presses a key by touch', v1 === !v0 && nub, JSON.stringify({ v0, v1, nub }));
		await pressKey('controller', 'right', 'dollhouse', 'seethrough');
		await click('right', 'b-button');
	}
	const back = await page.evaluate(() => { const x = window.__casawalk.xr; return { note: x.ui.handsNote.mesh.visible, active: x.input.active().length, lasers: x.input.active().every((c) => c.line.visible && (c.body.visible || c.model?.mesh.visible)) }; });
	check('controllers again: the note goes, lasers back', !back.note && back.active === 2 && back.lasers, JSON.stringify(back));
	await restRight(); await restLeft(); await frames(5);
}

// Trigger on the model: jump in at 1:1.
await aimW('right', R, await modelTop()); await frames(6);
const mark = await page.evaluate(() => { const x = window.__casawalk.xr, m = x.modes.dollhouse.markers[x.input.hands.right.index]; return m.visible ? m.position.toArray() : null; });
// (The tunnel zoom, build 120's M2: watched every frame while it runs.)
await page.evaluate(() => {
	const x = window.__casawalk.xr, w = window.__tunnelSeen = { scale: 1, dim: 0, shown: false, black: null };
	const run = x.pause.runTunnel.bind(x.pause); // (the tunnel moved into js/pause.js, step 2a)
	x.pause.runTunnel = (f, cover) => { run(f, cover); const m = x.veil.tunnel; w.scale = Math.max(w.scale, x.stage.scale.x); if (m?.visible) { w.shown = true; w.dim = Math.max(w.dim, m.material.opacity); } if (w.black === null && x.veil.amount('layer') > 0) w.black = +f.t.toFixed(2); };
});
await click('right', 'trigger');
await settledMove(); // (the room's name shows for 1.5 s as you arrive: checked below, before the tools' arrival wait)
s = await state();
check('trigger on model enters 1:1 (through the dive)', s.mode === 'walk' && s.anchorScale === 1, JSON.stringify(s.rig.map((v) => +v.toFixed(2))));
const tunnel = await page.evaluate(() => { const x = window.__casawalk.xr; delete x.pause.runTunnel; return window.__tunnelSeen; });
check('walking in: the tunnel zoom, subtle (x1.4, dimmed to half at most, black from 1.25 s; build 120, M2)', tunnel.shown && Math.abs(tunnel.scale - 1.4) < 0.01 && tunnel.dim > 0.45 && tunnel.dim <= 0.5 && tunnel.black >= 1.24 && tunnel.black <= 1.36, JSON.stringify(tunnel)); // (seen on the first frame past 1.25 s: headless frames can be 0.1 s apart)
{
	const arr = await page.evaluate(() => { const x = window.__casawalk.xr; return { shown: x.arrival.mesh.visible, text: x.arrival.text, curtain: x.veil.amount('layer') > 0 }; });
	check('arriving inside: the room\'s name floats in front of you, the view uncovered', arr.shown && arr.text.length > 0 && !arr.curtain, JSON.stringify(arr));
	await settled(); // (then the tools arrive, D11)
}
{
	const at = await page.evaluate((p) => { const x = window.__casawalk.xr, V = x.rig.position.constructor, w = x.centerer.localToWorld(new V(...p)), h = x.headWorld();
		return { d: Math.hypot(h.x - w.x, h.z - w.z), feet: x.rig.position.y - x.lift - w.y }; }, mark ?? [0, 0, 0]);
	check('stepping inside lands where the marker stood', mark && at.d < 0.01 && Math.abs(at.feet) < 0.02, JSON.stringify(at));
}
await lookAhead();
await restRight();
await frames(10);
await shot('walk-trigger');
await holdBack('left', 'y-button');
await settled();
s = await state();
check('Y held 0.6 s: ← Back to the scale model (one layer up)', s.mode === 'dollhouse');
check('arriving back: no title at the scale model (it said only "Scale model")', await page.evaluate(() => !window.__casawalk.xr.arrival.mesh.visible));
await click('right', 'b-button');
check('at the scale model, a short B press does nothing (held, it would leave VR)', (await state()).presenting && (await state()).mode === 'dollhouse');

// The doors on the plinth: always there; the laser on Walk in → goes inside (where the wrist menu's Walk in lands).
{
	const doors = await page.evaluate(async () => {
		const x = window.__casawalk.xr, V = x.rig.position.constructor, d = x.modes.dollhouse.doors;
		const w = (slot) => d.keys.get(slot).face.getWorldPosition(new V());
		const head = x.headWorld(), inn = w('in');
		const size = (slot) => { const g = d.keys.get(slot).face.geometry; g.computeBoundingBox(); const b = g.boundingBox; return +(b.max.x - b.min.x).toFixed(3); };
		const iw = size('in'), back = d.keys.has('back');
		// Under the line from the eyes to the model: the doors' top edge is further below the horizon than any corner of the model.
		const down = (p) => Math.atan2(head.y - p.y, Math.hypot(p.x - head.x, p.z - head.z)) * 180 / Math.PI;
		const top = d.keys.get('in').face.localToWorld(new V(0, d.keys.get('in').h / 2, 0));
		const B = x.model.bounds, corners = [];
		for (const cx of [B.min.x, B.max.x]) for (const cy of [B.min.y, B.max.y]) for (const cz of [B.min.z, B.max.z]) corners.push(down(x.centerer.localToWorld(new V(cx, cy, cz))));
		return { back, in: inn.toArray(), iw, side: +x.stage.worldToLocal(inn.clone()).x.toFixed(3), shown: x.modes.dollhouse.doorGroup.visible && x.stage.visible,
			ahead: +Math.hypot(inn.x - head.x, inn.z - head.z).toFixed(2), below: +(head.y - inn.y).toFixed(2), topDown: +down(top).toFixed(1), modelDown: +Math.max(...corners).toFixed(1) };
	});
	check('the door at the scale model: Walk in → (no ← Back since 26 Nov 2026), 20 cm wide in the middle (C7c), at waist height within reach, under the line to the model, shown without opening a menu',
		doors.shown && doors.iw > 0.18 && doors.iw < 0.22 && !doors.back && Math.abs(doors.side) < 0.005 && doors.ahead < 0.45 && doors.below > 0.42 && doors.below < 0.58 && doors.topDown > doors.modelDown, JSON.stringify(doors));
	// The left controller resting in front at the waist (25 cm left, 20 cm ahead, 0.6 m below the eyes): does it hover over a
	// level key? A report, not a check: the Designer decides on the Quest 2 (the Tester's checklist, line 27d).
	{
		await restLeft(); await frames(10);
		const rest = await page.evaluate(() => { const d = window.__casawalk.xr.modes.dollhouse; return { hot: d.doors.list.filter((k) => k.hot).map((k) => k.slot), doorEyes: d.doorEyes }; });
		console.log(`RESTING POSE: the left controller at the waist hovers over ${rest.hot.length ? rest.hot.join(', ') : 'no key'} (a report for the Designer)`);
	}
	// Seated: the doors stay at waist height (50 cm below the eyes since build 247's C7). (The left hand at your side first: resting in front at the
	// waist, its tip hovers over the level keys, and the doors rightly never move under a fingertip.)
	await aim('left', [-0.45, 0.75, 0.05], [-0.6, 0.7, -1]); await restRight(); await frames(5); // (the right hand resting ready, pose R: near the doors, it never stops them following: C7c)
	await page.evaluate(() => window.__device.position.set(0, 1.1, 0)); await frames(10);
	await page.waitForFunction(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse; return Math.abs(x.stage.worldToLocal(x.headWorld()).y - d.doorEyes) < 0.08; }, null, { timeout: 5000, polling: 'raf' }).catch(() => {});
	const seatedInfo = await page.evaluate(() => { const x = window.__casawalk.xr, V = x.rig.position.constructor, d = x.modes.dollhouse; return { seated: +(x.headWorld().y - d.doors.keys.get('in').face.getWorldPosition(new V()).y).toFixed(2), eye: +x.stage.worldToLocal(x.headWorld()).y.toFixed(2), doorEyes: +d.doorEyes.toFixed(2), hot: d.doors.list.filter((k) => k.hot).map((k) => k.slot), rings: d.doors.rings.map((r) => !!r?.visible) }; });
	const seated = seatedInfo.seated;
	check('seated, the doors are still at waist height (the right hand resting ready, pose R: only a press stops them following, C7c)', seated > 0.42 && seated < 0.58, JSON.stringify(seatedInfo));
	const snapsBefore = await page.evaluate(() => window.__casawalk.xr.modes.dollhouse.doorSnaps ?? 0);
	await page.evaluate(() => window.__device.position.set(0, 1.6, 0)); await frames(10);
	{ // Standing up again (the eyes 50 cm higher): from the new eyes the doors where they were are past −60°, so their re-place
		// doesn't glide: it ends at once at its end place (build 247's C7d, the Designer after the emulator runs).
		const up = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse; return { snaps: d.doorSnaps ?? 0, gliding: !!d.doorGlide, inside: d.doorsInside(x.headWorld()), i11: (x.rules?.broken ?? []).filter((l) => /\bI11\b/.test(l)) }; });
		check('standing up: the doors\' re-place would start past −60°, so it snaps to its end place (never a glide through the limit), and I11 stays quiet (C7d)', up.snaps > snapsBefore && !up.gliding && up.inside && !up.i11.length, JSON.stringify({ ...up, snapsBefore }));
	}
	{ // I11's press exception (C7d; the Tester's step): a key held keeps its place under the finger, even past −60° as the eyes
		// move; on release the doors are placed again that frame. The chosen level key (pressing it does nothing; Walk in → would
		// walk in on release, and I11 doesn't apply in a move). Eyes 15 cm lower while held (the step as asked), then 25 cm higher
		// (the doors past −60° from there: the exception in use). I11 has no slack frames: the count unchanged proves both.
		const i11 = () => page.evaluate(() => (window.__casawalk.xr.rules?.broken ?? []).filter((l) => /\bI11\b/.test(l)).length);
		const target = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse, k = d.doors.list.find((k) => k.slot.startsWith('level') && k.spec?.look === 'chosen' && k.group.visible); return k ? { slot: k.slot, at: k.face.getWorldPosition(x.rig.position.clone()).toArray() } : null; });
		const before = await i11();
		const seen = [];
		for (const dy of [-0.15, 0.25]) {
			await aimW('right', await toLocal([target.at[0] + 0.05, target.at[1] + 0.25, target.at[2] + 0.30]), target.at); await frames(3); // (from 25 cm over it and 30 cm nearer you, in tracking space; at it, in the world)
			await page.waitForFunction((slot) => { const x = window.__casawalk.xr, d = x.modes.dollhouse.doors, h = d.hover[x.input.hands.right.index]; return h?.k === d.keys.get(slot) && h.t >= 0.3; }, target.slot, { timeout: 5000, polling: 'raf' }).catch(() => {}); // (the laser rests on it before the trigger: armed)
			await button('right', 'trigger', 1); await frames(5);
			// Frame by frame from here (inside the app's own frames): the lowest key seen while held, by the raw rule (no slack),
			// and the exact frame the press ends (keys.js `pressing` false again): the doors' snaps and every key's angle then.
			await page.evaluate(() => {
				const x = window.__casawalk.xr, d = x.modes.dollhouse, V = x.rig.position.constructor, own = d.followDoors;
				const low = () => Math.min(...d.doors.list.filter((k) => k.group.visible).map((k) => { const p = k.face.getWorldPosition(new V()), h = x.headWorld(); return Math.atan2(p.y - h.y, Math.hypot(p.x - h.x, p.z - h.z)) * 180 / Math.PI; }));
				const w = window.__press = { at: d.doorGroup.position.clone(), lowest: Infinity, moved: false, snaps: d.doorSnaps ?? 0, release: null };
				d.followDoors = function (door, dt) {
					const was = w.pressing, r = own.call(this, door, dt);
					w.pressing = !!door.pressing;
					if (door.pressing) { w.lowest = Math.min(w.lowest, low()); if (this.doorGroup.position.distanceTo(w.at) > 1e-6) w.moved = true; }
					else if (was && !w.release) w.release = { lowest: low(), inside: this.doorsInside(x.headWorld()), snaps: (this.doorSnaps ?? 0) - w.snaps, gliding: !!this.doorGlide, glideFrames: 0, glideOutside: 0 };
					else if (w.release?.gliding && !w.release.done) { // (a glide from the release: every frame of it judged, until it arrives)
						w.release.glideFrames++;
						if (!this.doorsInside(x.headWorld())) w.release.glideOutside++;
						if (!this.doorGlide) w.release.done = true;
					}
					return r;
				};
			});
			await page.evaluate((dy) => window.__device.position.set(0, 1.6 + dy, 0), dy); await frames(10);
			const mid = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse; return { press: !!d.doorPress, inside: d.doorsInside(x.headWorld()) }; });
			await button('right', 'trigger', 0); await frames(3);
			await page.waitForFunction(() => !window.__press.release?.gliding || window.__press.release.done, null, { timeout: 5000, polling: 'raf' }).catch(() => {}); // (a glide from the release: until it arrives, 0.25 s)
			const w = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse, w = window.__press; delete d.followDoors; return { lowest: +w.lowest.toFixed(1), moved: w.moved, release: w.release && { ...w.release, lowest: +w.release.lowest.toFixed(1) }, mode: x.mode }; });
			seen.push({ dy, mid, ...w });
			await page.evaluate(() => window.__device.position.set(0, 1.6, 0)); await restRight(); await frames(10);
		}
		const after = await i11();
		const [down, up] = seen;
		// On release the rule allows two ways (the Tester, 28 Nov): one snap to the end place, or a glide whose every frame, the
		// release frame included, keeps every key inside (a long release frame can carry the glide's first step inside). Which one
		// happened is recorded (`path`); the standing-up step above proves the snap path. A glide with a frame outside the
		// bands fails in either case (scripts/press-rule.js, tests/press-rule.test.js).
		for (const e of seen) e.path = pressPath(e);
		check('I11\'s press exception (C7d): a level key held keeps the doors still as the eyes move; from 25 cm higher a key is past −60° while held (the exception used), and on the frame the press ends every key is inside, the doors snapping once or gliding inside the bands every frame; I11 counted nothing',
			!!target && seen.every((e) => e.mid.press && !e.moved && e.release?.inside && e.release.lowest >= -60 && e.mode === 'dollhouse') && up.lowest < -60 && releaseOk(up, down) && after === before,
			JSON.stringify({ target: target?.slot, seen, i11: [before, after] }));
	}
	await restLeft(); await frames(3);
	await lookDown(-0.85); await frames(3);
	await shot('plinth-doors');
	await lookDown(); await frames(3);
	// A low aim at a near room, through Walk in → (build 247's C7c): the dot rests on Walk in →, no room marker shows, and the press
	// walks in at Walk in's own landing (both step inside; the dot showed which).
	const low = [0.05, 1.6 - 0.62, -0.1], through = await page.evaluate(({ low, at }) => { const x = window.__casawalk.xr, V = x.rig.position.constructor;
		x.rig.updateMatrixWorld(true); const from = x.rig.localToWorld(new V(...low)), p = new V(...at); return p.clone().add(p.clone().sub(from).normalize().multiplyScalar(0.6)).toArray(); }, { low, at: doors.in });
	await aimW('right', low, through); await frames(3);
	// (The laser rests on it first: 0.15 s of the app's own time, js/keys.js; a busy machine runs few frames in a fixed wait.)
	await page.waitForFunction(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse.doors, h = d.hover[x.input.hands.right.index]; return h?.k === d.keys.get('in') && h.t >= 0.3; }, null, { timeout: 5000, polling: 'raf' }).catch(() => {});
	const onIn = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse, h = d.doors.hover[x.input.hands.right.index]; const w = x.modes.walk.walkInPoint();
		return { on: h?.k?.slot ?? null, marker: d.markers.some((m) => m.visible), landing: [w.modelPt.x, w.modelPt.z] }; });
	await click('right', 'trigger'); await settled();
	s = await state();
	const landed = await page.evaluate(() => { const x = window.__casawalk.xr, p = x.centerer.worldToLocal(x.headWorld()); return [p.x, p.z]; });
	const off = Math.hypot(landed[0] - onIn.landing[0], landed[1] - onIn.landing[1]);
	check('a low aim at a near room through Walk in → (C7c): the dot on Walk in →, no room marker; the press walks in at Walk in\'s landing', onIn.on === 'in' && !onIn.marker && s.mode === 'walk' && s.anchorScale === 1 && off < 0.3,
		JSON.stringify({ ...onIn, mode: s.mode, landed: landed.map((v) => +v.toFixed(2)), off: +off.toFixed(2) }));
	await holdBack('left', 'y-button'); await settled(); await restRight(); await frames(3);
}
// Walk in → (the observer camera): from the plinth's door (it left the wrist in the next build).
await lookDown();
await page.evaluate(() => window.__casawalk.xr.menuAction('in')); await settled(); await frames(3);
s = await state();
check('Walk in enters 1:1', s.mode === 'walk' && s.anchorScale === 1 && s.walkSky, JSON.stringify({ rig: s.rig.map((v) => +v.toFixed(2)) }));
{
	const ob = await page.evaluate(() => { const x = window.__casawalk.xr, V = x.rig.position.constructor, o = x.model.observer; if (!o) return null;
		const p = x.centerer.localToWorld(new V(o.x / 100, 0, o.y / 100)), h = x.headWorld(), e = x.rig.rotation.y - (Math.PI - o.yaw);
		return { d: Math.hypot(h.x - p.x, h.z - p.z), yaw: Math.atan2(Math.sin(e), Math.cos(e)), menu: x.menu !== null }; });
	check('Walk in: at the observer, facing its way, menu closed', !ob || (ob.d < 0.01 && Math.abs(ob.yaw) < 1e-3 && !ob.menu), JSON.stringify(ob));
	await fingerprint('walk-observer');
}
await lookAhead();
await restRight();
await frames(10);
await shot('walk-in-observer');

// Right stick forward: teleport arc to the floor ahead; release to go there.
let h0;
await aim('right', R, [0.25, 0, -1.0]); // steeply down: lands about 1 m ahead
await lookDown(-0.6);
await stick('right', 0, -1); await frames(8);
s = await state();
check('teleport arc shows a valid landing', s.arc && s.ring && s.valid === true, JSON.stringify({ arc: s.arc, ring: s.ring, valid: s.valid }));
await shot('teleport-arc');
const land = s.ring;
await stick('right', 0, 0); await frames(25);
s = await state();
check('teleport moves you to the ring', s.head && Math.hypot(s.head[0] - land[0], s.head[2] - land[2]) < 0.05 && Math.abs(s.rig[1] - land[1]) < 0.05,
	`landed ${land.map((v) => v.toFixed(2))}, head ${s.head.map((v) => v.toFixed(2))}, feet ${s.rig[1].toFixed(2)}`);
check('arc hides after teleport', !s.arc);
await lookAhead();
await restRight();
await frames(5);
await shot('teleported');

// Hold a trigger, aim behind you (where you came from), release: teleport.
await aim('right', R, [0.25, 0, 0.8]); await frames(3);
h0 = (await state()).head;
await button('right', 'trigger', 1); await frames(8);
s = await state();
check('trigger shows the teleport arc', s.arc && s.valid === true, JSON.stringify({ arc: s.arc, ring: s.ring, valid: s.valid }));
const land2 = s.ring;
await button('right', 'trigger', 0); await frames(25);
s = await state();
check('trigger release teleports', land2 && Math.hypot(s.head[0] - land2[0], s.head[2] - land2[2]) < 0.05, `moved ${Math.hypot(s.head[0] - h0[0], s.head[2] - h0[2]).toFixed(2)} m`);
await restRight(); await frames(3);

// Aimed steeply up, the arc stays under door height (1.85 m above the feet), so it fits through doorways.
await aim('right', R, [0.25, 3.5, -1.2]); await frames(3);
await button('right', 'trigger', 1); await frames(6);
s = await page.evaluate(() => { const x = window.__casawalk.xr; return { top: Math.max(...x.modes.walk.arc.points.map((p) => p.y)) - (x.rig.position.y - x.lift), reach: x.modes.walk.arc.points.length }; });
await page.evaluate(() => { const x = window.__casawalk.xr; x.modes.walk.tele = null; x.modes.walk.arc.hide(); }); // cancel: no jump
await button('right', 'trigger', 0); await frames(5);
check('teleport arc stays under door height when aimed up', s.top < 1.86 && s.top > 1.5, `highest ${s.top.toFixed(2)} m above the feet`);
await restRight(); await frames(3);

// Furniture is not a floor: find a furniture top, check the arc flies
// through it to the floor below, and that standing there uses that floor.
s = await page.evaluate(async () => {
	const THREE = await import('three');
	const x = window.__casawalk.xr, b = x.model.bounds;
	// The one-level rule, whatever the test model is (restored below).
	const was = x.model.multiLevel;
	x.model.multiLevel = false;
	x._targets = null;
	const t = x.targets();
	const restore = (v) => { x.model.multiLevel = was; x._targets = null; return v; };
	const ray = new THREE.Raycaster();
	for (let i = 0; i < 400; i++) {
		const p = new THREE.Vector3(b.min.x + (i % 20 + 0.5) / 20 * (b.max.x - b.min.x), 0, b.min.z + (Math.floor(i / 20) + 0.5) / 20 * (b.max.z - b.min.z));
		x.centerer.localToWorld(p);
		ray.set(p.clone().setY(1.5), new THREE.Vector3(0, -1, 0));
		const h = ray.intersectObjects([...x.model.layers.main.children, ...x.model.layers.walls.children], false)[0];
		if (!h || !x.model.layers.main.children.includes(h.object) || h.point.y < 0.3 || h.point.y > 1.2) continue;
		if (h.face.normal.clone().transformDirection(h.object.matrixWorld).y < 0.9) continue;
		// Skip windows and anything else standing on a wall (walls do stop the arc).
		if (ray.intersectObjects(x.model.layers.walls.children, false).length) continue;
		const seg = x.modes.walk.hitSegment(h.point.clone().setY(h.point.y + 0.5), h.point.clone().setY(-0.05), t); // from above the top down past the floor
		const under = new THREE.Raycaster(h.point.clone().setY(h.point.y + 0.1), new THREE.Vector3(0, -1, 0)).intersectObjects([...t.walkable], false)[0];
		return restore({ top: +h.point.y.toFixed(2), topPoint: h.point.toArray(), arcEnds: seg ? +seg.point.y.toFixed(2) : null, land: seg?.land ? seg.land.toArray().map((v) => +v.toFixed(2)) : null, arcValid: seg?.valid, floorBelow: under ? +under.point.y.toFixed(2) : null });
	}
	return restore(null);
});
check('free teleport: the arc ends on a piece of furniture, the ring on the clear floor beside it (never on top)', s && s.arcValid === true && Math.abs(s.arcEnds - s.top) < 0.01 && s.land && s.land[1] < s.top - 0.25, JSON.stringify(s));

// More than one level: the same rule (furniture is never a landing; stairs and platforms are, in every home).
s = await page.evaluate(async (top) => {
	const THREE = await import('three');
	const x = window.__casawalk.xr;
	const was = x.model.multiLevel;
	x.model.multiLevel = true;
	x._targets = null; // the mesh sets are cached per model
	const t = x.targets(), p = new THREE.Vector3(...top);
	const seg = x.modes.walk.hitSegment(p.clone().setY(p.y + 0.5), p.clone().setY(-0.05), t);
	x.model.multiLevel = was;
	x._targets = null;
	return { land: seg?.land ? +seg.land.y.toFixed(2) : null, arcValid: seg?.valid };
}, s.topPoint);
check('several levels: the same rule, the ring beside the furniture', s.arcValid === true && s.land !== null && s.land < 0.25, JSON.stringify(s));

// Left stick forward: walk at about 0.75 m/s where the head looks. (XR_STEADY: held exactly 60 frames of 1/72 s each, inside
// the session's frame loop, so the walk is 0.75 × 60 / 72 = 0.625 m in every run: held from outside, its stop moved by cm.
// 60, not 40: the old hold, 40 frames of the test's 20 ms waits, walked 0.61-0.65 m, so older baselines still compare.)
h0 = (await state()).head;
if (STEADY) { await page.evaluate(() => window.__stickFrames('left', 0, -1, 60)); await frames(3); }
else { await stick('left', 0, -1); await frames(40); await stick('left', 0, 0); await frames(3); }
s = await state();
const walked = Math.hypot(s.head[0] - h0[0], s.head[2] - h0[2]);
check('left stick walks (about 0.75 m/s)', STEADY ? Math.abs(walked - 0.75 * 60 / 72) < 1e-3 : walked > 0.2 && walked < 1.0, `${walked.toFixed(3)} m`);
await steadyPlace();

// Hold a grip and pull the hand back: nothing moves (the slide went on 26 Nov 2026; the grip only takes tools).
h0 = (await state()).head; // (after steadyPlace: XR_STEADY may have set you where the baseline stood)
await aim('right', [0.2, 1.1, -0.5], [0.2, 1.1, -1.5]); await frames(3);
await button('right', 'squeeze', 1); await frames(3);
for (let i = 1; i <= 5; i++) { await aim('right', [0.2, 1.1, -0.5 + i * 0.06], [0.2, 1.1, -1.5]); await frames(2); }
await button('right', 'squeeze', 0); await frames(3);
s = await state();
const pulled = Math.hypot(s.head[0] - h0[0], s.head[2] - h0[2]);
check('grip and pull inside: no slide', pulled < 0.01, `${pulled.toFixed(2)} m`);
await restRight();

// Right stick right: one snap turn.
const ry0 = s.rigYaw;
h0 = s.head;
await stick('right', 1, 0); await frames(15); await stick('right', 0, 0); await frames(5);
s = await state();
const turned = THREE_deg(ry0 - s.rigYaw);
check(`right stick snap-turns ${s.snap}°`, Math.abs(turned - s.snap) < 0.5 && Math.hypot(s.head[0] - h0[0], s.head[2] - h0[2]) < 1e-3, `${turned.toFixed(1)}°`);

// Inside: the main hand's keys are the same two, ← Back (to the scale model) and Settings; Settings opens the inside board.
{
	await aim('right', [0.3, 1.2, -0.35], [0.4, 1.1, -1.2]); await frames(10);
	const cs = await keysSeen();
	const plate = await page.evaluate(() => { const k = window.__casawalk.xr.ui.wrist.keys; return { back: k.back.spec.caption, round: k.back.round, hold: k.back.spec.hold }; });
	check('inside, the main hand\'s keys: the same two, ← Back (round, held 1 s: to the scale model) and Settings; no Exit VR', cs.shown && JSON.stringify(cs.ids) === JSON.stringify(['back', 'settings'])
		&& plate.back === 'Scale model' && plate.round && plate.hold === 1, JSON.stringify({ ids: cs.ids, plate }));
	await shot('walk-hand-keys');
}
// Build 215's C7: inside, a hand's area is by the body, in metres: by the hip, out at arm's length, at the shoulder, each on its side;
// 14 cm left of the middle, held ahead, is already the left (by the angle from the eyes it was the centre).
{
	const saved = await page.evaluate(() => { const d = window.__device; return ['left', 'right'].map((h) => [d.controllers[h].position.toArray?.() ?? [d.controllers[h].position.x, d.controllers[h].position.y, d.controllers[h].position.z], [d.controllers[h].quaternion.x, d.controllers[h].quaternion.y, d.controllers[h].quaternion.z, d.controllers[h].quaternion.w]]); });
	// (Placed by the body: its direction (world) and the eyes, offsets x to the right, y from the floor under the eyes, z backwards; into the rig's space.)
	const place = (l, r) => page.evaluate(([l, r]) => { const x = window.__casawalk.xr, d = window.__device, V = x.rig.position.constructor, yaw = x.body.yaw, h = x.headWorld();
		const put = (c, [ox, oy, oz]) => { const w = new V(h.x + ox * Math.cos(yaw) + oz * Math.sin(yaw), h.y - 1.6 + oy, h.z - ox * Math.sin(yaw) + oz * Math.cos(yaw)); const p = x.rig.worldToLocal(w); c.position.set(p.x, p.y, p.z); };
		put(d.controllers.left, l); put(d.controllers.right, r); }, [l, r]);
	const areas = () => page.evaluate(() => { const x = window.__casawalk.xr, i = x.input.controllers; return [x.areas.hands[i.indexOf(x.input.hands.left)], x.areas.hands[i.indexOf(x.input.hands.right)]]; });
	const got = {};
	for (const [name, [sx, sy, sz]] of Object.entries({ hip: [0.22, 0.95, 0.05], arm: [0.6, 1.35, -0.1], shoulder: [0.2, 1.45, -0.15], ahead14: [0.14, 1.25, -0.4] })) {
		await place([-sx, sy, sz], [sx, sy, sz]); await frames(8);
		got[name] = (await areas()).join('/');
	}
	check('inside, the areas by the body (build 215, C7): by the hip, at arm\'s length, at the shoulder and 14 cm out ahead, each hand on its own side', Object.values(got).every((v) => v === 'left/right'), JSON.stringify(got));
	await page.evaluate((saved) => { const d = window.__device; ['left', 'right'].forEach((h, i) => { d.controllers[h].position.set(...saved[i][0]); d.controllers[h].quaternion.set(...saved[i][1]); }); }, saved);
	await frames(8);
}
await pressWrist('settings');
s = await state();
check('Settings opens the inside board', s.menu === 'walk' && await page.evaluate(() => window.__casawalk.xr.menu === window.__casawalk.xr.menus.walk && window.__casawalk.xr.menu.title === 'Settings'));
await shot('walk-menu');
check('General: Height, Main hand, Units, Sound (New visitor went: build 215, B4; Units came with the simpler tools, C10; Turn and Solid walls left the wing: 30° turns; the stick always stops at walls)', s.snap === 30 && await page.evaluate(() => { const p = window.__casawalk.xr.menus.walk; return !p.get('turn') && !p.get('solid') && p.tabs.find((t) => t.id === 'general').rows.flat().map((c) => c.id).join() === 'height,mainHand,units,sound'; }));
const feet = (await state()).rig[1] - (await state()).lift;
await clickMenu('height', 1.4);
s = await state();
check('Height 1.4 m puts the eyes at 1.29 m', s.height === 1.4 && Math.abs(s.head[1] - feet - 1.29) < 0.01, `eyes ${(s.head[1] - feet).toFixed(2)} m`);
await shot('height-1.4');
await clickMenu('height', 0);
s = await state();
check('Height back to your own', s.height === 0 && Math.abs(s.head[1] - feet - 1.6) < 0.01);
if ((await state()).menu) { await click('right', 'b-button'); await frames(3); } // (the board closed: an open wing owns the hands, and the wall checks below need a free one)

/**
 * Holds the left stick forward until pred(head) is true for the app (checked on
 * every animation frame, so a slow machine only takes longer: the app's time,
 * not the clock's), then lets go. Returns whether it got there in time.
 */
const walkUntil = async (pred, arg, timeout = 15000) => {
	await page.evaluate(() => { window.__walk = { last: null, still: 0 }; });
	await stick('left', 0, -1);
	const ok = await page.waitForFunction(pred, arg, { timeout, polling: 'raf' }).then(() => true, () => false);
	await stick('left', 0, 0); await frames(3);
	await steadyPlace();
	return ok;
};
// The stick stops at walls (always, since 26 Nov 2026): walking at a wall stops a body's width in front of it, and never goes through.
{
	const wallAt = (a) => page.evaluate(async (a) => {
		const THREE = await import('three');
		const x = window.__casawalk.xr, head = x.headWorld(), feet = x.rig.position.y - x.lift;
		const ray = new THREE.Raycaster();
		// side: start that far to the right of the head (metres), looking the same way.
		const look = (ang, side = 0) => {
			const o = new THREE.Vector3(head.x + Math.cos(ang) * side, feet + 1.0, head.z - Math.sin(ang) * side);
			ray.set(o, new THREE.Vector3(-Math.sin(ang), 0, -Math.cos(ang)));
			return ray.intersectObjects(x.model.layers.walls.children, false)[0]?.distance ?? null;
		};
		if (a !== null) return { a, d: look(a), head: head.toArray() };
		// The nearest flat stretch of wall (0.8 m wide, square to you) 0.5-2 m
		// away, so you walk straight at it: the end of a short wall would let
		// you slide round it, as it should.
		const flat = (ang, d) => [-0.4, 0.4].every((s) => { const e = look(ang, s); return e !== null && Math.abs(e - d) < 0.03; });
		let best = null;
		for (let i = 0; i < 144; i++) { const ang = i / 144 * Math.PI * 2, d = look(ang); if (d && d > 0.5 && d < 2 && (!best || d < best.d) && flat(ang, d)) best = { a: ang, d }; }
		return best && { ...best, head: head.toArray() };
	}, a);
	let w = await wallAt(null);
	// None near the walk-in spot (e.g. a glass pavilion): stand in each room's middle in turn until one is.
	const rooms = await page.evaluate(() => (window.__casawalk.xr.model.plan?.rooms ?? []).length);
	for (let i = 0; !w && i < rooms; i++) {
		const moved = await page.evaluate(async (i) => {
			const x = window.__casawalk.xr, r = x.model.plan.rooms[i], { roomLanding } = await import('/js/rooms.js');
			const l = roomLanding(r);
			if (!l) return false;
			x.modes.walk.placeUser(x.centerer.localToWorld(new (x.rig.position.constructor)(l.x, r.floorY, l.z)), null);
			return true;
		}, i);
		if (moved) { await frames(5); w = await wallAt(null); }
	}
	if (!w) {
		check('the stick stops at walls (needs a flat wall 0.5-2 m away)', false);
	} else {
		await page.evaluate((a) => { // face the wall
			const x = window.__casawalk.xr, V = x.rig.position.constructor;
			x.rig.updateMatrixWorld(true);
			const f = new V(0, 0, -1).transformDirection(x.camera.matrixWorld);
			x.turn(a - Math.atan2(-f.x, -f.z));
		}, w.a);
		// Walk until stopped: at least as far as the wall less a body's width, then no movement for 15 frames.
		await walkUntil(({ start, need }) => {
			const h = window.__casawalk.xr.headWorld(), k = window.__walk;
			const moved = k.last ? Math.hypot(h.x - k.last[0], h.z - k.last[2]) : 1;
			k.still = moved < 0.001 ? k.still + 1 : 0;
			k.last = [h.x, h.y, h.z];
			return Math.hypot(h.x - start[0], h.z - start[2]) > need && k.still >= 15;
		}, { start: w.head, need: w.d - 0.35 });
		const stopped = await wallAt(w.a);
		const walked = Math.hypot(stopped.head[0] - w.head[0], stopped.head[2] - w.head[2]);
		check('the stick walk stops a body\'s width in front of a wall (always, since 26 Nov 2026)', stopped.d !== null && stopped.d > 0.17 && stopped.d < 0.3 && walked > w.d - 0.35, `wall was ${w.d.toFixed(2)} m away; walked ${walked.toFixed(2)} m, now ${stopped.d?.toFixed(2)} m from it`);
		await shot('walk-solid-wall');
		// The wall portal: the right controller's tip touches the wall in front, 1.3 m up.
		// (Placed by reading the tip back and correcting twice: the grip pose sits apart from the device's position.)
		const touchWall = async (gap) => {
			let at = null;
			for (let i = 0; i < 3; i++) {
				at = await page.evaluate(({ a, gap, i }) => {
					const x = window.__casawalk.xr, V = x.rig.position.constructor, head = x.headWorld();
					const dir = new V(-Math.sin(a), 0, -Math.cos(a)), right = new V(Math.cos(a), 0, -Math.sin(a));
					const from = new V(head.x, x.rig.position.y + 1.3, head.z).addScaledVector(right, 0.15);
					x.raycaster.set(from, dir);
					x.raycaster.far = 3;
					const hit = x.raycaster.intersectObjects(x.model.layers.walls.children, false)[0];
					if (!hit) return null;
					const want = hit.point.clone().addScaledVector(dir, -gap);
					const c = x.input.controllers.find((k) => k.isController && k.handedness === 'right');
					const d = window.__device.controllers.right;
					x.rig.updateMatrixWorld(true);
					// (IWER's vectors take plain numbers.)
					if (i === 0) { const l = x.rig.worldToLocal(want.clone()); d.position.set(l.x, l.y, l.z); d.quaternion.set(0, 0, 0, 1); }
					else if (c?.touch.tracked) { const e = x.rig.worldToLocal(want.clone()).sub(x.rig.worldToLocal(c.touch.tip.clone())); d.position.set(d.position.x + e.x, d.position.y + e.y, d.position.z + e.z); }
					return { wall: hit.point.toArray(), tip: c?.touch.tracked ? c.touch.tip.toArray() : null, off: c?.touch.tracked ? +c.touch.tip.distanceTo(want).toFixed(3) : null };
				}, { a: w.a, gap, i });
				await frames(2);
			}
			return at;
		};
		const portal = () => page.evaluate(() => { const p = window.__casawalk.xr.portals; const u0 = p.uniforms.cwPortalHand.value, u2 = p.uniforms.cwPortalHand2.value; /* each hand its own portal since build 111: the slot the right hand took (the resting left controller's tip is at the wall too, and since rule 5 claims no aim near the tools, its own portal opens: §2.5, whatever the hand is doing) */ const mine = p.hands.findIndex((h) => h.c?.handedness === 'right'); if (mine >= 0) window.__portalSlot = mine; const u = window.__portalSlot === undefined ? (u2.w > u0.w ? u2 : u0) : window.__portalSlot ? u2 : u0; return { r: +u.w.toFixed(3), at: [u.x, u.y, u.z].map((v) => +v.toFixed(2)), touching: p.touching.size, hidden: p.hidden, meshes: p.meshes.length, mode: window.__casawalk.xr.mode, hand2: +p.uniforms.cwPortalHand2.value.w.toFixed(3), who: [...p.touching.keys()].map((c) => c.handedness), block: (() => { const x = window.__casawalk.xr, c = x.input.controllers.find((k) => k.isController && k.handedness === 'right'); return c?.touch.tracked ? x.aimBlock(c, c.touch.tip) : 'untracked'; })() }; });
		await touchWall(0.3); await frames(5); // (the resting controller reaches into the wall this close: away first)
		const touched = await touchWall(0.02); await frames(30);
		let pt = await portal();
		check('a fingertip touching a wall opens a 0.42 m portal, centred on the touch (0.1 m inside)', touched && pt.r === 0.42 && Math.hypot(pt.at[0] - touched.wall[0], pt.at[1] - touched.wall[1], pt.at[2] - touched.wall[2]) < 0.13, JSON.stringify({ pt, touched }));
		await shot('walk-portal');
		await touchWall(0.3); await frames(40);
		pt = await portal();
		check('pulled back 15 cm, the portal closes', pt.r === 0, JSON.stringify(pt));
		await restRight();
		// The eye portal: move the eyes to 0.35, 0.25 and 0.20 m from the wall ahead.
		const eyesAt = async (gap) => {
			await page.evaluate(({ a, gap }) => {
				const x = window.__casawalk.xr, V = x.rig.position.constructor, head = x.headWorld();
				const dir = new V(-Math.sin(a), 0, -Math.cos(a));
				x.raycaster.set(head, dir);
				x.raycaster.far = 5;
				const hit = x.raycaster.intersectObjects(x.model.layers.walls.children, false)[0];
				if (hit) x.rig.position.addScaledVector(dir, hit.distance - gap);
			}, { a: w.a, gap });
			await frames(3);
			return page.evaluate(() => +window.__casawalk.xr.portals.uniforms.cwPortalEye.value.w.toFixed(3));
		};
		const eye = [await eyesAt(0.35), await eyesAt(0.25), await eyesAt(0.2)];
		check('the eye portal: none at 0.35 m, opening at 0.25 m, 0.48 m radius at 0.20 m', eye[0] === 0 && eye[1] > 0 && eye[1] < 0.48 && eye[2] === 0.48, JSON.stringify(eye));
		await shot('walk-eye-portal');
		await eyesAt(0.6);
		const passed = await walkUntil(({ start, a, d }) => {
			const h = window.__casawalk.xr.headWorld();
			return (h.x - start[0]) * -Math.sin(a) + (h.z - start[2]) * -Math.cos(a) > d + 0.05;
		}, { start: w.head, a: w.a, d: w.d }, 4000);
		const through = await wallAt(w.a);
		const along = (through.head[0] - w.head[0]) * -Math.sin(w.a) + (through.head[2] - w.head[2]) * -Math.cos(w.a);
		check('the stick never walks through the wall (4 s of pushing)', !passed && along < w.d, `${along.toFixed(2)} m along, the wall at ${w.d.toFixed(2)} m`);
	}
}
if ((await state()).menu) { await click('right', 'b-button'); await frames(3); } // (the board, if still open; with nothing open, B inside is Back)
await pressWrist('back');
s = await state();
check('← Back on the wrist menu returns to the scale model', s.mode === 'dollhouse' && s.rig[0] === 0 && s.rig[2] === 0 && s.menu === null);
check('back from walking: eyes at 1.89 m again, gallery shown, lasers on', Math.abs(s.head[1] - 1.89) < 0.005 && s.showroom && !s.walkSky && (await lasers()) === 'left:on right:on', `eyes ${s.head[1].toFixed(3)}, lasers ${await lasers()}`);

// The tool fan (milestone C): the tools float over the left controller (no raise, no watch pose since the next build's step 1).
{
	await page.evaluate(() => window.__device.quaternion.set(Math.sin(-0.3 / 2), 0, 0, Math.cos(-0.3 / 2)));
	await page.evaluate(() => { const d = window.__device; d.controllers.left.position.set(-0.08, 1.35, -0.42); d.controllers.left.quaternion.set(Math.sin(0.35), 0, 0, Math.cos(0.35)); });
	await frames(20);
	const f0 = await page.evaluate(() => { const f = window.__casawalk.xr.fan; return { shown: f.group.visible, alpha: f.alpha, tools: f.slots.map((s) => s.name) }; });
	check('the tool fan floats over the left controller: marker, camera, meter (build 247\'s B4)', f0.shown && f0.alpha === 1 && f0.tools.join() === 'marker,camera,meter', JSON.stringify(f0));
	await shot('tool-fan');
	/** Puts the right controller's tip on a tool in the fan (corrected for where its tip really is). */
	const tipOn = async (name) => {
		for (let i = 0; i < 3; i++) {
			await page.evaluate((name) => {
				const x = window.__casawalk.xr, d = window.__device, V = x.rig.position.constructor, f = x.fan, c = x.input.hands.right;
				const at = f.slots.find((s) => s.name === name).home.getWorldPosition(new V());
				const p = d.controllers.right.position;
				const off = c.touch.tip.clone().sub(x.rig.localToWorld(new V(p.x, p.y, p.z)));
				const to = x.rig.worldToLocal(at.sub(off));
				d.controllers.right.quaternion.set(0, 0, 0, 1);
				p.set(to.x, to.y, to.z);
			}, name);
			await frames(4);
		}
	};
	await tipOn('meter');
	const hot = await page.evaluate(() => window.__casawalk.xr.fan.hot?.name ?? null);
	await click('right', 'squeeze'); await frames(10);
	const held = await page.evaluate(() => { const x = window.__casawalk.xr; return { tool: x.tools.held?.tool.name ?? null, grab: !!x.modes.dollhouse.grab, laser: x.input.hands.right.line.visible }; });
	check('the right tip touches the meter, the grip takes it (not the model); its laser goes', hot === 'meter' && held.tool === 'meter' && !held.grab && !held.laser, JSON.stringify({ hot, ...held, fan: await page.evaluate(() => { const x = window.__casawalk.xr, f = x.fan; return { alpha: f.alpha, busy: f.fanBusy, tip: x.input.hands.right.touch.tracked && x.input.hands.right.touch.tip.toArray().map((v) => +v.toFixed(2)), slots: f.slots.map((q) => q.home.getWorldPosition(new (x.rig.position.constructor)()).toArray().map((v) => +v.toFixed(2))), push: f.slots.map((q) => q.pushWorld?.length().toFixed(2)), keysYield: x.ui.wrist.yielded, hands: f.hands().fan?.handedness }; }) }));
	await shot('tool-held');
	// The laser meter (milestone E): its beam and dot on the model, the reading on its screen; two triggers: a line.
	{
		const aimMeter = (to) => page.evaluate((to) => {
			const x = window.__casawalk.xr, d = window.__device.controllers.right, V = x.rig.position.constructor;
			const p = d.position, from = x.rig.localToWorld(new V(p.x, p.y, p.z));
			// (The meter's laser runs along its tip's +Z; the controller's -Z points the same way in its hand.)
			const dir = new V(...to).sub(from).normalize();
			const q = new (x.rig.quaternion.constructor)().setFromUnitVectors(new V(0, 0, -1), dir);
			d.quaternion.set(q.x, q.y, q.z, q.w);
		}, to);
		// (Away from the fan first: near it, in dock mode, the trigger does nothing: build 215's C1.)
		// (0.3 m right: out of the left controller's reach of its keys, 0.35 m; since build 247's B4 the meter, on the fan's inner
		// side, is taken nearer the left controller, and at 0.2 m the keys were rightly still held within its reach.)
		await page.evaluate(() => { window.__device.controllers.right.position.set(0.3, 1.3, -0.35); }); await frames(30);
		// The Tester's C8 finding: the right controller back on its side after taking from the fan, its keys are over it within 0.5 s
		// (they froze mid-glide beside the left controller, in the middle of the view).
		const keysBack = await page.evaluate(() => { const x = window.__casawalk.xr, k = x.ui.wrist, V = k.pos.constructor; return { mode: k.mode, area: x.areas.hands[x.input.controllers.indexOf(k.holder)], settled: k.settled, off: +k.pos.distanceTo(k.anchorOf(k.holder, new V())).toFixed(3), reach: k.reach }; });
		// (Build 345's E2, the Designer's K1: with the left tip within reach, the keys stay where they settled, whatever their own
		// hand does: the left controller here, in front, is within reach of where they waited. Moved away, they go home.)
		const pinned = keysBack.reach && keysBack.settled;
		const t0 = await page.evaluate(() => { window.__device.controllers.left.position.set(-0.45, 1.2, -0.3); return window.__casawalk.xr.fan.t; });
		await page.waitForFunction((t0) => { const x = window.__casawalk.xr, k = x.ui.wrist; return (k.settled && !k.reach && x.fan.t - t0 > 0.02) || x.fan.t - t0 > 0.5; }, t0, { timeout: 20000, polling: 'raf' }).catch(() => {}); // (settled, or 0.5 s of the app's time: the Tester's review; the emulator's frames are slow)
		const keysHome = await page.evaluate((t0) => { const x = window.__casawalk.xr, k = x.ui.wrist, V = k.pos.constructor; return { mode: k.mode, area: x.areas.hands[x.input.controllers.indexOf(k.holder)], settled: k.settled, off: +k.pos.distanceTo(k.anchorOf(k.holder, new V())).toFixed(3), reach: k.reach, after: +(x.fan.t - t0).toFixed(2) }; }, t0);
		await page.evaluate(() => { window.__device.controllers.left.position.set(-0.08, 1.35, -0.42); }); await frames(10);
		check('the main hand\'s keys follow the right controller back from the fan: held still (settled, never mid-glide) while the left tip is within reach (K1), then where they belong within 0.5 s of it leaving (the Tester\'s C8 finding; build 345\'s E2)', (pinned || (keysBack.settled && !keysBack.reach)) && keysHome.settled && !keysHome.reach && (keysHome.area === 'right') === (keysHome.mode === 'home'), JSON.stringify({ keysBack, keysHome }));
		const box = await page.evaluate(() => { const b = window.__casawalk.xr.modes.dollhouse.modelBox(); return [b.min.toArray(), b.max.toArray()]; });
		const mid = (fx, fz) => [box[0][0] + (box[1][0] - box[0][0]) * fx, box[1][1], box[0][2] + (box[1][2] - box[0][2]) * fz];
		await aimMeter(mid(0.3, 0.5)); await frames(8);
		const m0 = await page.evaluate(() => { const m = window.__casawalk.xr.fan.meter; return { beam: m.beam.visible, dot: m.dot.visible, hit: !!m.hit }; });
		await click('right', 'trigger'); await frames(4);
		await aimMeter(mid(0.7, 0.5)); await frames(8);
		const dashed = await page.evaluate(() => { const m = window.__casawalk.xr.fan.meter; return { dashes: m.dashes.visible && m.dashes.count, screen: m.screen.px }; });
		await shot('meter-dashed');
		await click('right', 'trigger'); await frames(6);
		const solid = await page.evaluate(() => !window.__casawalk.xr.fan.meter.dashes.visible);
		check('the meter: after the first point a dashed line runs to the dot; the second point makes it a line (build 215, C4); its lit screen reads the distance (build 247, C1)', dashed.dashes > 0 && solid && dashed.screen > 60, JSON.stringify({ dashed, solid }));
		const m1 = await page.evaluate(() => { const m = window.__casawalk.xr.fan.meter; return { lines: m.m.lines.length, label: m.m.lines[0]?.label ?? null, marks: m.marks.length }; });
		check('the laser meter: a beam and dot on the model; two triggers measure a line with its label', m0.beam && m0.dot && m0.hit && m1.lines === 1 && m1.marks === 1 && /\d/.test(m1.label ?? ''), JSON.stringify({ m0, m1 }));
		await shot('meter-line');
		// The simpler tools (27 Nov 2026): the left controller's tip brought near the held meter shows nothing (no options row), and its trigger stays its own.
		await page.evaluate(() => { const x = window.__casawalk.xr, d = window.__device.controllers.left, V = x.rig.position.constructor;
			const at = x.fan.meter.object.getWorldPosition(new V()).add(new V(-0.09, 0.02, 0.02)), have = x.rig.localToWorld(new V(d.position.x, d.position.y, d.position.z));
			const off = x.input.hands.left.touch.tip.clone().sub(have), to = x.rig.worldToLocal(at.sub(off)); d.position.set(to.x, to.y, to.z); });
		await frames(8);
		const row = await page.evaluate(() => { const x = window.__casawalk.xr; return { dial: !!x.dial, options: x.tools.tools.some((t) => t.option), leftTrigger: x.input.hands.left.claim.trigger }; });
		check('reaching near the held meter shows nothing: no options row (the user\'s simpler tools)', !row.dial && !row.options && row.leftTrigger !== 'dial', JSON.stringify(row));
		// Build 215's C5: the words as drawn on real canvases (Kalam loaded): each key's at least its pad's smallest size, the long level names aside.
		const type = await page.evaluate(async () => { const x = window.__casawalk.xr, { labelRange } = await import('./js/keys.js');
			const of = (pad) => pad.list.filter((k) => k.group.visible && k.spec?.label).map((k) => ({ word: k.spec.label, px: k.labelPx, min: labelRange(k).min, max: labelRange(k).max }));
			return { fonts: document.fonts.check('700 40px Kalam'), hand: of(x.ui.wrist.pad), doors: of(x.modes.dollhouse.doors), tags: x.fan.slots.map((s) => s.label.px) }; });
		const keysOk = [...type.hand, ...type.doors].every((k) => k.px >= k.min && k.px <= k.max);
		check('the keys\' words, drawn: Kalam, each between its smallest and largest size (1.4-1.8° on the hand\'s keys; the doors and levels up to 1.5°, a name past a 14 cm key never under 1.2°) (build 215, C5)', type.fonts && keysOk && type.hand.length === 2, JSON.stringify(type));
		// Build 247's A2, the Tester's finding: a line measured on a wall's face (the house's front) shows its whole label, seen
		// head-on and from about 30° to the side: nothing of the model lies between the eyes and its middle or any corner (it sat in
		// the wall's plane, half hidden by it).
		await page.evaluate(() => window.__casawalk.xr.fan.meter.clear());
		const onFront = (fx) => mid(fx, 0.5).map((v, i) => i === 1 ? box[0][1] + (box[1][1] - box[0][1]) * 0.4 : i === 2 ? box[1][2] : v);
		await aimMeter(onFront(0.3)); await frames(8); await click('right', 'trigger'); await frames(4);
		await aimMeter(onFront(0.7)); await frames(8); await click('right', 'trigger'); await frames(6);
		const labelSeen = () => page.evaluate(() => {
			const x = window.__casawalk.xr, m = x.fan.meter, V = x.rig.position.constructor, L = m.labels, p = L.mesh.geometry.attributes.position;
			if (!m.m.lines.length) return { lines: 0 };
			L.mesh.updateMatrixWorld(true);
			const corners = [0, 1, 2, 3].map((j) => new V().fromBufferAttribute(p, j).applyMatrix4(L.mesh.matrixWorld));
			const middle = corners.reduce((a, c) => a.add(c), new V()).multiplyScalar(0.25), eye = x.headWorld();
			const hidden = [middle, ...corners].map((c) => { const d = c.distanceTo(eye), ray = new (x.raycaster.constructor)(eye, c.clone().sub(eye).normalize(), 0, d), h = ray.intersectObjects(x.targets().pointable, false)[0]; return h ? `${h.object.name || h.object.parent?.name || 'mesh'}@${(d - h.distance).toFixed(3)}` : false; });
			const n = m.marks[0]?.n ? m.marks[0].n.clone().transformDirection(x.centerer.matrixWorld) : null;
			return { lines: m.m.lines.length, hidden, angle: n ? +(n.angleTo(eye.clone().sub(middle)) * 180 / Math.PI).toFixed(0) : null };
		});
		await frames(4);
		const headOn = await labelSeen();
		const was = await page.evaluate(() => { const p = window.__device.position; return [p.x, p.y, p.z]; });
		await page.evaluate(() => { const d = window.__device; d.position.set(d.position.x + 0.6, d.position.y, d.position.z); }); await frames(8);
		const aside = await labelSeen();
		await shot('meter-wall-label');
		await page.evaluate((w) => window.__device.position.set(...w), was); await frames(4);
		// (Build 345's D2, the user's: at the scale model a measured line shows as its line only, no label. A2's check of a wall's
		// label in full view applies inside now; at the model it becomes: the line is there, no label drawn, from either side.)
		const noLabel = await page.evaluate(() => { const m = window.__casawalk.xr.fan.meter; return { lines: m.m.lines.length, items: m.labels.items.length, drawn: m.labels.mesh.visible, mode: window.__casawalk.xr.mode }; });
		check('at the scale model a line measured on a wall\'s face shows as its line, with no label, head-on and from about 30° aside (build 345\'s D2; build 247\'s A2 applies inside)',
			noLabel.mode === 'dollhouse' && headOn.lines === 1 && aside.lines === 1 && noLabel.items === 0 && !noLabel.drawn, JSON.stringify({ noLabel, headOn: headOn.lines, aside: aside.lines }));
		await restLeft(); await frames(6);
		await page.evaluate(() => window.__casawalk.xr.fan.meter.clear());
		// Brought home with the left controller held up beside it (its tip within reach of the meter): the magnet takes it (the
		// Tester's finding on C3).
		await aim('left', [-0.25, 1.05, -0.25], [-0.25, 2.0, -0.3]); await frames(20); // (held up, pointing up: its tip rises towards the tools)
		const home = async () => { for (let i = 0; i < 4; i++) { await page.evaluate(() => { const x = window.__casawalk.xr, V = x.rig.position.constructor, f = x.fan, m = f.meter, d = window.__device.controllers.right;
			if (!x.tools.held) return; const to = f.restWorld(f.slots.findIndex((s) => s.name === 'meter')).add(new V(0, 0, 0.05)), delta = x.rig.worldToLocal(to).sub(x.rig.worldToLocal(m.object.getWorldPosition(new V())));
			d.position.set(d.position.x + delta.x, d.position.y + delta.y, d.position.z + delta.z); }); await frames(4); } };
		await home();
		const back = await page.evaluate(() => ({ held: window.__casawalk.xr.tools.held?.tool.name ?? null }));
		check('the meter brought home with the other controller held up beside it: it goes home (the Tester\'s finding on C3)', !back.held, JSON.stringify(back));
		if (back.held) { await click('right', 'squeeze'); await frames(6); }
		await restLeft(); await frames(4);
	}
	// The marker (milestone F): take it, hold the trigger and move: a stroke, in its one ink; the stick press does nothing.
	{
		await tipOn('marker');
		await click('right', 'squeeze'); await frames(6);
		const held = await page.evaluate(() => window.__casawalk.xr.tools.held?.tool.name);
		await page.evaluate(() => { const d = window.__device.controllers.right; d.position.set(0.15, 1.3, -0.35); d.quaternion.set(0, 0, 0, 1); }); await frames(4);
		await button('right', 'trigger', 1); await frames(3);
		for (let i = 0; i < 12; i++) { await page.evaluate(() => { window.__device.controllers.right.position.x -= 0.02; }); await frames(2); }
		await button('right', 'trigger', 0); await frames(4);
		await click('right', 'thumbstick'); await frames(4);
		const mk = await page.evaluate(() => { const m = window.__casawalk.xr.fan.marker; return { strokes: m.strokes.length, points: m.strokes[0]?.n ?? 0, ink: '#' + m.material.color.getHexString() }; });
		check('the marker: holding the trigger draws a stroke in its one dark grey ink; the stick press changes nothing', held === 'marker' && mk.strokes === 1 && mk.points > 5 && mk.ink === '#3a3f45', JSON.stringify({ held, ...mk, open: await page.evaluate(() => [!!window.__casawalk.xr.ui.menu, !!window.__casawalk.xr.ui.guide, window.__casawalk.xr.ui.wrist.open, window.__casawalk.xr.tools.held?.tool.name, window.__casawalk.xr.fan.group.visible]) }));
		await shot('marker-stroke');
		await page.evaluate(() => window.__casawalk.xr.fan.marker.clear());
	}
	// The street camera (milestone D): taken like the others (it swaps the meter back); its back screen shows the view.
	await tipOn('camera');
	await click('right', 'squeeze'); await frames(6);
	await page.evaluate(() => { const d = window.__device.controllers.right; d.position.set(0.05, 1.35, -0.3); d.quaternion.set(0, 0, 0, 1); }); await frames(30);
	const cam = await page.evaluate(() => { const x = window.__casawalk.xr, c = x.fan.camera; return { tool: x.tools.held?.tool.name, meterBack: !x.fan.slots.find((s) => s.name === 'meter').held, frames: c.frames ?? 0, fov: +c.view.fov.toFixed(1) }; });
	check('the street camera is taken (the meter goes back); its viewfinder shows the view through the lens', cam.tool === 'camera' && cam.meterBack && cam.frames > 0 && cam.fov === 53.1, JSON.stringify(cam));
	await shot('camera-held');
	check('no instruction tag on the camera for now (build 247\'s B1)', await page.evaluate(() => !window.__casawalk.xr.fan.camera.object.getObjectByName('camera-tag')));
	// Held in use mode the camera switches on, and nothing glows (build 326's B6: the halo, rim and tint went, the user read the
	// orange as a glitch; the camera's screen and its red frame say it is on).
	{
		const glow = await page.evaluate(() => { const x = window.__casawalk.xr; let n = 0; x.scene.traverse((o) => { if (/^tool-(glow|halo)$/.test(o.name)) n++; }); return { mode: x.tools.held?.mode, on: x.fan.camera.on, glowing: n, screen: x.fan.camera.screen.material.color.getHex() === 0xffffff && !!x.fan.camera.screen.material.map }; });
		check('held in use mode, the camera switches on (its screen shows the view), with no glow, halo or tint (build 326, B6)', glow.mode === 'use' && glow.on && glow.screen && glow.glowing === 0, JSON.stringify(glow));
	}
	// The shutter: a 3:2 photo from the lens, kept for the page. (Called directly: from inside the
	// emulator's XR frame, saving to IndexedDB stalls in headless Chromium.)
	await page.evaluate(() => {
		const cam = window.__casawalk.xr.fan.camera, print = cam.print.bind(cam);
		window.__shot = null;
		cam.print = (blob) => { createImageBitmap(blob).then((b) => { window.__shot = [b.width, b.height]; }); print(blob); };
		cam.shoot();
	});
	await page.waitForFunction(() => window.__shot, null, { timeout: 30000 }).catch(() => {});
	const shot3 = await page.evaluate(() => window.__shot);
	check('the shutter takes a 3:2 photo (1920 x 1280) from the lens (kept for the page: checked after VR)', Array.isArray(shot3) && shot3[0] === 1920 && shot3[1] === 1280, JSON.stringify(shot3));
	await frames(6);
	await page.waitForFunction(() => window.__casawalk.xr.fan.camera.prints[0]?.bmp, null, { timeout: 10000 }).catch(() => {}); // (its words wait for the photo to be kept: IndexedDB may stall here, so they may not come; tests/xr-session.test.js checks them)
	const pr = await page.evaluate(() => { const c = window.__casawalk.xr.fan.camera, p = c.prints[0]; return { warmed: !!c.warmed, far: c.view.far, print: p?.bmp ? [p.bmp.width, p.bmp.height] : null, words: p?.words?.join(' / ') ?? null, card: p ? [p.m.geometry.parameters.width, p.m.geometry.parameters.height] : null }; });
	check('the camera is warmed up behind the start; the viewfinder sees 15 m; the print: 12 x 10.4 cm, its picture 384 x 256, what became of the photo on its border (build 247, C3)', pr.warmed && pr.far === 15 && pr.print?.[0] === 384 && pr.print?.[1] === 256 && pr.card?.[0] === 0.12 && (pr.words === null || /^(On the page \/ when you leave VR|Only the last 50 \/ are kept|Didn't work: \/ try again)$/.test(pr.words)), JSON.stringify(pr));
	await frames(14);
	await shot('camera-print');
	await restRight(); await frames(4);
	await click('right', 'squeeze'); await frames(6);
	check('a squeeze away from the fan puts the tool back', await page.evaluate(() => window.__casawalk.xr.tools.held === null));
	await restLeft(); await lookDown(); await frames(20);
	check('the tools stay over the lowered hand', await page.evaluate(() => window.__casawalk.xr.fan.group.visible && window.__casawalk.xr.fan.alpha === 1));
}

// The pause (js/pause.js), tips on: Walk in with controllers: the dark, the floor ring, the room's name, the teleport tip; Skip skips it (build 326's D2).
{
	await page.evaluate(() => { const x = window.__casawalk.xr; x.store.tips = { seen: new Set(), learnt: new Set() }; x.pause.tipsOn = true; x.menuAction('in'); }); // (this run has teleported already: the tips start over, as with New visitor)
	await page.waitForFunction(() => !!window.__casawalk.xr.pause.fx?.pause, null, { timeout: 10000, polling: 'raf' }).catch(() => {});
	await page.waitForFunction(() => (window.__casawalk.xr.pause.fx?.pause?.t ?? 0) > 1, null, { timeout: 10000, polling: 'raf' }).catch(() => {});
	const pz = await page.evaluate(() => { const P = window.__casawalk.xr.pause, p = P.fx?.pause; return { tip: p?.tip?.id ?? null, words: P.tipLabel.text, name: P.nameLabel.mesh.visible ? P.nameLabel.text : null, ring: P.floor.visible, dark: window.__casawalk.xr.veil.amount('layer'), demo: P.demo.playing, mode: window.__casawalk.xr.mode }; });
	check('the pause on the first Walk in: the dark, the floor ring and the teleport tip, inside already', pz.tip === 'teleport' && pz.words === 'Hold the trigger, aim, let go' && pz.ring && pz.dark === 1 && pz.demo && pz.mode === 'walk', JSON.stringify(pz));
	await shot('pause-walk-in');
	// Every tip at its full size, in this browser's font (the UX review's S7): one line, never shrunk, at most 60 cm wide.
	const widths = await page.evaluate(async () => {
		const x = window.__casawalk.xr, P = x.pause, { TIPS } = await import('./js/xr-menus.js'), was = P.tipLabel.text, out = [];
		for (const list of Object.values(TIPS)) for (const t of list) for (const kind of ['hands', 'controllers']) {
			P.tipLabel.set(t[kind]);
			out.push({ text: t[kind], cm: +(P.tipLabel.width * 100).toFixed(1), fits: P.tipLabel.fits, stop: /\.$/.test(t[kind]) });
		}
		P.tipLabel.set(was);
		return out;
	});
	const wide = widths.filter((w) => !w.fits || w.cm > 60 || w.stop);
	console.log(`The pause's tips at full size: ${widths.map((w) => `${w.cm} cm "${w.text}"`).join('; ')}`);
	check('every pause tip fits one line at full size, 60 cm at most, no full stop (the UX review\'s S7)', wide.length === 0, JSON.stringify(wide));
	// (A pull of one frame: a trigger held 0.3 s with an arc on the floor ring is the practice jump, by design, and the slower
	// emulated Quest 2 made one of a click (any aim lands within 2 s). Released as soon as the app has seen it pressed.)
	// (Held exactly one frame, in the session's own frame loop: from outside, under the load of two emulated headsets, a
	// press and its release spanned several slow frames and read as the 0.3 s practice jump. Build 215's runs.)
	// Build 326's D2: only the Skip key skips. A pull at nothing after 2 s does nothing; Skip shows from 2.0 s, a blue bar 0.50 m
	// from the eyes at 35° below, drawn over the dark with the fresh controllers (D3); a laser and trigger on it skip the tip.
	await page.waitForFunction(() => (window.__casawalk.xr.pause.fx?.pause?.t ?? 0) > 2.5, null, { timeout: 10000, polling: 'raf' }).catch(() => {});
	await page.evaluate(() => window.__pulse('right'));
	await frames(6);
	const still = await page.evaluate(() => { const p = window.__casawalk.xr.pause.fx?.pause; return { pause: !!p, ending: !!p?.ending }; });
	check('in the pause a pull at nothing no longer skips the tip: only Skip does (build 326, D2)', still.pause && !still.ending, JSON.stringify(still));
	const sk = await page.evaluate(() => {
		const x = window.__casawalk.xr, P = x.pause, V = x.rig.position.constructor, head = x.headWorld(), at = P.skipKey.group.getWorldPosition(new V()), to = at.clone().sub(head);
		let lifted = 0; x.input.hands.right.model?.root.traverse((m) => { if (m.isMesh && m.renderOrder >= 1003) lifted++; });
		return { shown: P.skipGroup.visible, alpha: +P.skipAlpha.toFixed(2), label: P.skipKey.spec.label, look: P.skipKey.spec.look, dist: +to.length().toFixed(2), below: +(Math.atan2(-to.y, Math.hypot(to.x, to.z)) * 180 / Math.PI).toFixed(1),
			keyOver: P.skipKey.face.renderOrder >= 1003, controllerOver: lifted > 0, photo: x.photoHidden.has(P.skipGroup), rig: P.skipGroup.position.toArray(),
			demoRing: (() => { const r = P.demo?.ring; if (!r) return null; for (let o = r; o; o = o.parent) if (!o.visible) return 'hidden'; const e = x.headWorld(), p = r.getWorldPosition(new (e.constructor)()), k = P.skipKey.face.getWorldPosition(new (e.constructor)()); return { shown: true, degFromSkip: +(p.clone().sub(e).angleTo(k.clone().sub(e)) * 180 / Math.PI).toFixed(1), nearer: p.distanceTo(e) < k.distanceTo(e) }; })() }; // (the blue ring seen under Skip: the tip demonstration's, the Tester's question)
	});
	check('Skip in the dark from 2.0 s: "Skip →", the blue bar, 0.50 m from the eyes at 35° below; it and the fresh controller drawn over the dark; never in photos (build 326, D2, D3)',
		sk.shown && sk.alpha === 1 && sk.label === 'Skip \u2192' && sk.look === 'filled' && Math.abs(sk.dist - 0.5) < 0.02 && Math.abs(sk.below - 35) < 1 && sk.keyOver && sk.controllerOver && sk.photo, JSON.stringify(sk));
	await shot('pause-skip');
	await aim('right', [0.12, 1.3, -0.15], sk.rig); await frames(20); // (the laser resting on Skip: its 0.15 s)
	await page.evaluate(() => window.__pulse('right'));
	await settled(); await frames(4);
	const after = await page.evaluate(() => { const x = window.__casawalk.xr; return { fx: !!x.layerFx, dark: x.veil.amount('layer'), learnt: x.pause.record.tips.learnt.has('teleport:controllers'), seen: x.pause.record.tips.seen.has('teleport:controllers'), attached: x.pause.attached, ring: !!x.scene.getObjectByName('first-target') }; });
	check('the laser and trigger on Skip skip it (seen, not learnt); the room fades in, the pause\'s content out of the scene, and no first-target ring (build 326, D2; the presence design\'s P2, Q4)', !after.fx && after.dark === 0 && !after.learnt && after.seen && !after.attached && !after.ring, JSON.stringify(after));
	// Build 326's D1 (the user's option 1): the tip not done is over with its pause: nothing of it comes into the lit room (no card,
	// no demonstration hand, no arc), and there is no Skip key over the main hand.
	await frames(6);
	const mc = await page.evaluate(() => { const x = window.__casawalk.xr, P = x.pause; return { card: x.moveCard !== undefined, group: P.group.visible, arc: P.arc.visible, demo: P.demo.playing, skip: 'skip' in x.ui.wrist.keys }; });
	check('the teleport tip not done: nothing of it in the lit room, no Skip over the main hand (build 326, D1)', !mc.card && !mc.group && !mc.arc && !mc.demo && !mc.skip, JSON.stringify(mc));
	await page.evaluate(() => { const x = window.__casawalk.xr; x.pause.tipsOn = false; x.menuAction('back'); }); await settled(); await frames(6);
	await restRight(); await restLeft(); await lookDown(); await frames(4);
}

// ← Back at the scale model leaves VR (a fade to white, then the page).
await lookDown();
await pressWrist('back');
await frames(10);
s = await state();
check('← Back at the scale model leaves VR (the wrist menu\'s, held 0.6 s)', !s.presenting);
bad = await leftovers();
check('leaving the dollhouse leaves nothing behind', !bad.length, bad.join(', '));
await fingerprint('2d-after-exit');
await shot('back-to-2d');

// Re-enter from another spot, facing another way: the room and plinth come to you.
await page.evaluate(() => {
	const d = window.__device;
	d.position.set(1.2, 1.15, 0.8); // sitting down this time
	const yaw = 0.9, a = -0.45;
	const qy = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], qx = [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
	const q = [qy[3] * qx[0] + qy[0] * qx[3] + qy[1] * qx[2] - qy[2] * qx[1], qy[3] * qx[1] - qy[0] * qx[2] + qy[1] * qx[3] + qy[2] * qx[0], qy[3] * qx[2] + qy[0] * qx[1] - qy[1] * qx[0] + qy[2] * qx[3], qy[3] * qx[3] - qy[0] * qx[0] - qy[1] * qx[1] - qy[2] * qx[2]];
	d.quaternion.set(...q);
});
await page.evaluate(() => { window.__casawalk.xr.pause.tipsOn = true; }); // (the Enter VR tip, this once: the audit's B1)
await enterVR.click();
{
	const et = await enterTip();
	check('Enter VR with controllers: the walk-in tip in the controllers\' words, 1.4 m in front of the head (sitting, turned), the rings under you', et.tip === 'walkin' && et.kind === 'controllers' && et.words === 'Trigger on a room: walk in' && Math.abs(et.dist - 1.4 * Math.cos(10 * Math.PI / 180)) < 0.1 && et.ahead > 0.98 && et.ring && et.ringUnder < 0.05, JSON.stringify(et));
	await page.evaluate(() => { window.__casawalk.xr.pause.tipsOn = false; });
}
await waitXR(); await frames(10);
s = await state();
check('re-entering puts the plinth in front of you', Math.abs(s.stage[0] - 1.2) < 0.02 && Math.abs(s.stage[2] - 0.8) < 0.02 && Math.abs(s.stage[3] - 0.9) < 0.02,
	`stage ${s.stage.map((v) => v.toFixed(2))}`);
check('menu does not open by itself on re-entry', s.menu === null);
check('sitting down: the eyes are still at 1.89 m', Math.abs(s.head[1] - 1.89) < 0.005 && Math.abs(s.rig[1] - 0.74) < 0.005, `eyes ${s.head[1].toFixed(3)} m, raised ${s.rig[1].toFixed(3)} m`);
// Stand up and recentre with the headset (the Meta button): measured again.
await page.evaluate(() => window.__device.position.set(1.2, 1.75, 0.8));
await frames(5);
await page.evaluate(() => { window.__casawalk.xr.pendingRecentre = true; });
await frames(5);
s = await state();
check('recentring measures the height again', Math.abs(s.head[1] - 1.89) < 0.005 && Math.abs(s.rig[1] - 0.14) < 0.005, `eyes ${s.head[1].toFixed(3)} m, raised ${s.rig[1].toFixed(3)} m`);
await fingerprint('reentered');
await shot('reentered');
await page.evaluate(() => window.__casawalk.xr.end());
await frames(5);

// The sample homes: "Try a sample home" shows a card per home; one tap opens it.
{
	await page.click('#open-sample');
	const cards = await page.evaluate(() => [...document.querySelectorAll('#samples button')].map((b) => ({ id: b.dataset.sample, name: b.querySelector('b').textContent, pic: b.querySelector('img').complete && b.querySelector('img').naturalWidth > 0 })));
	await page.click('#samples button[data-sample="pond-house"]');
	await page.waitForFunction(() => /Loaded pond-house/.test(document.getElementById('status').textContent), null, { timeout: 20000 }).catch(() => {});
	const ph = await page.evaluate(() => ({ status: document.getElementById('status').textContent, hidden: document.getElementById('samples').hidden }));
	check('Try a sample home: a card for Pond House, with its picture; one tap opens it', cards.length >= 1 && cards[0].id === 'pond-house' && cards[0].name === 'Pond House' && cards[0].pic && /Loaded pond-house/.test(ph.status) && ph.hidden, JSON.stringify({ cards, ...ph }));
}
// The example home (two storeys, lamps): level picker, lamps at night. (The tests' small fixture: opened directly.)
await page.evaluate(() => window.__casawalk.open('examples/example-home.sh3d'));
await page.waitForFunction(() => /Loaded example-home/.test(document.getElementById('status').textContent), null, { timeout: 20000 });
await page.evaluate(() => window.__device.position.set(0, 1.6, 0));
await lookDown();
await restRight();
await restLeft();
await enterVR.click();
await waitXR();
await frames(10);
const storeys = () => page.evaluate(() => {
	const x = window.__casawalk.xr, shown = new Set(), hidden = new Set();
	for (const g of [...Object.values(x.model.layers), x.model.lamps]) for (const m of g?.children ?? []) (m.visible ? shown : hidden).add(m.userData.storey ?? 0);
	const topCeilings = x.model.layers.ceilings.children.filter((m) => m.visible).map((m) => m.userData.storey);
	return { count: x.model.storeys, shown: [...shown].sort(), hidden: [...hidden].sort(), topCeilings, level: x.maxStorey ?? x.model.storeys - 1, keys: [...x.modes.dollhouse.doors.keys].filter(([k, v]) => k.startsWith('level') && v.group.visible).map(([, v]) => `${v.spec.label}:${v.spec.look}`).join(),
		pointable: x.targets().pointable.every((m) => m.visible), lamps: x.model.lamps?.children.length ?? 0, lampsOn: !!x.model.lamps?.visible, multi: x.model.multiLevel };
});
let lv = await storeys();
await fingerprint('example-entry');
check('example home: two storeys, all shown', lv.count === 2 && lv.multi && lv.hidden.length === 0 && lv.level === 1 && lv.keys === 'Ground floor:plain,First floor:chosen', JSON.stringify(lv));
{
	// Milestone B. Words: the scale model, never "dollhouse", on any headset text.
	const words = await page.evaluate(() => {
		const x = window.__casawalk.xr, texts = [];
		for (const p of Object.values(x.menus)) {
			texts.push(p.title, p.hint, ...p.tabs.map((t) => t.label));
			for (const c of p.cells.values()) texts.push(c.label, c.note ?? '', ...(c.options ?? []).map((o) => o.label));
		}
		for (const k of Object.values(x.ui.wrist.keys)) texts.push(k.spec?.label ?? '', k.spec?.caption ?? '');
		return { bad: texts.filter((t) => /dollhouse/i.test(t)), exit: texts.filter((t) => /exit vr/i.test(t)), titles: Object.values(x.menus).map((p) => p.title), tabs: x.menus.dollhouse.tabs.map((t) => t.label) };
	});
	check('the words: "scale model", never "dollhouse", no "Exit VR"; one title, Settings, at both layers; tabs How to move, View, General', !words.bad.length && !words.exit.length && words.titles.join() === 'Settings,Settings' && words.tabs.join() === 'How to move,View,General', JSON.stringify(words));
	check('the page says "scale model" too', !/dollhouse/i.test(await page.evaluate(() => document.querySelector('meta[name=description]').content + document.body.innerText)));
	// The plinth stands 60 cm in front of you, and its plate shows the true scale.
	const pl = await page.evaluate(() => {
		const x = window.__casawalk.xr, V = x.rig.position.constructor, head = x.headWorld();
		const front = x.stage.localToWorld(new V(0, 0, x.pedestal.position.z + x.plinthSize.D / 2)); // (the plinth's own front edge: bare hands widen it backwards)
		return { gap: Math.hypot(front.x - head.x, front.z - head.z), plate: x.plate.text, ratio: 1 / x.anchor.scale.x, onPlinth: x.plate.mesh.parent === x.pedestal && x.plate.mesh.visible };
	});
	check('the plinth\'s front edge is 45 cm in front of you (build 215, C6); its plate shows the scale', Math.abs(pl.gap - 0.45) < 0.01 && pl.plate === `1:${Math.round(pl.ratio)}` && pl.onPlinth, JSON.stringify(pl));
	// (The plinth may be mid-move after a hands/controllers change: wait for it, so the point aimed at stays where it was.)
	await frames(4);
	// Pointing at a room: the marker hops to its clear middle, with its name; you land there facing along the room.
	const room = await page.evaluate(async () => {
		const x = window.__casawalk.xr, V = x.rig.position.constructor, { roomLanding } = await import('/js/rooms.js');
		const r = x.model.plan.rooms.find((r) => r.name === 'Living room'), l = roomLanding(r, (a, b) => x.modes.dollhouse.isClear(a, r.floorY, b));
		const aim = x.centerer.localToWorld(new V(l.x + 0.4, r.floorY, l.z + 0.3));
		return { spot: [l.x, r.floorY, l.z], aim: aim.toArray(), above: aim.clone().setY(aim.y + 2.0 * x.anchor.scale.x).toArray() }; // (2 m of the home above the floor point: below the next storey, whatever the scale)
	});
	await aim('right', await toLocal(room.above), await toLocal(room.aim)); await frames(8); // (from straight above the room)
	const mk = await page.evaluate(() => { const x = window.__casawalk.xr, d = x.modes.dollhouse, i = x.input.hands.right.index, m = d.markers[i];
		const c = x.input.controllers.find((k) => k.handedness === 'right'); x.input.setRaycaster(c, x.raycaster); const ray = [x.raycaster.ray.origin.toArray().map((v) => +v.toFixed(2)), x.raycaster.ray.direction.toArray().map((v) => +v.toFixed(2))];
		return { shown: m.visible, at: m.position.toArray(), yaw: m.rotation.y, label: d.labels[i].text, labelShown: d.labels[i].mesh.visible, clear: d.isClear(m.position.x, m.position.y, m.position.z), ray, scale: x.anchor.scale.x, plinthH: x.plinthH, doll: d.doll.pos.toArray() }; });
	check('pointing at a room: the marker hops to its clear middle, named', mk.shown && Math.hypot(mk.at[0] - room.spot[0], mk.at[2] - room.spot[2]) < 1e-6 && mk.label === 'Living room' && mk.labelShown && mk.clear, JSON.stringify(mk));
	await shot('example-landing');
	await click('right', 'trigger'); await settled(); await frames(5);
	s = await state();
	const landed = await page.evaluate((spot) => { const x = window.__casawalk.xr, V = x.rig.position.constructor, h = x.headWorld(), f = new V(0, 0, -1).transformDirection(x.camera.matrixWorld), p = x.centerer.localToWorld(new V(...spot));
		return { d: Math.hypot(h.x - p.x, h.z - p.z), heading: Math.atan2(-f.x, -f.z) }; }, room.spot);
	const dYaw = Math.atan2(Math.sin(landed.heading - mk.yaw), Math.cos(landed.heading - mk.yaw));
	check('stepping inside: you stand there, facing the way the marker showed', s.mode === 'walk' && landed.d < 0.02 && Math.abs(dYaw) < 0.05, JSON.stringify({ ...landed, markerYaw: mk.yaw }));
	await lookAhead(); await restRight(); await frames(5);
	await shot('example-landed');
	await lookDown(); await holdBack('right', 'b-button'); await settled(); await frames(5);
	// Back at the scale model: the visit's one round scale, on the plate too.
	const zs = await page.evaluate(() => { const x = window.__casawalk.xr; return { ratio: 1 / (x.baseScale * x.modes.dollhouse.doll.zoom), plate: x.plate.text }; });
	check('back at the scale model: the same round scale, on the plate too', Number.isInteger(Math.round(zs.ratio)) && Math.abs(zs.ratio - Math.round(zs.ratio)) < 1e-6 && zs.plate === `1:${Math.round(zs.ratio)}`, JSON.stringify(zs));
	await shot('example-scale-plate');
	await page.evaluate(() => window.__casawalk.xr.modes.dollhouse.recentre()); await frames(5);
}
await openBoard();
await shot('example-menu');
check('Levels are not on the board', await page.evaluate(() => !window.__casawalk.xr.menu.get('levels')));
await page.evaluate(() => window.__casawalk.xr.menuAction({ id: 'levels', value: 0 })); // the ground floor key
await frames(5);
lv = await storeys();
check('Levels shows the ground floor only, without its ceilings', lv.shown.join() === '0' && lv.hidden.includes(1) && lv.topCeilings.length === 0 && lv.level === 0 && lv.pointable, JSON.stringify(lv));
await fingerprint('example-ground-floor');
await page.evaluate(() => window.__casawalk.lighting.setTime('night'));
await frames(5);
lv = await storeys();
check('lamps glow at night', lv.lamps > 0 && lv.lampsOn, JSON.stringify(lv));
await click('right', 'b-button'); await frames(10); // (the board closes: the doors, and the levels beside them, come back)
await shot('example-ground-floor-night');
await shot('levels-stack');
await page.evaluate(() => window.__casawalk.lighting.setTime('morning'));
await openBoard();
await page.evaluate(() => window.__casawalk.xr.menuAction({ id: 'levels', value: 1 })); // the top key: all levels again
await frames(5);
lv = await storeys();
check('Levels: All shows every storey again', lv.hidden.length === 0 && lv.level === 1 && !lv.lampsOn, JSON.stringify(lv));
{
	// Photos (the street camera brings them back in milestone D; the code
	// stays): the picture is kept for the page; nothing is downloaded in VR
	// (the Quest Browser's download prompt ends the session).
	await click('right', 'b-button'); await frames(3);
	let downloaded = false;
	const watch = () => { downloaded = true; };
	page.on('download', watch);
	const n0 = (await photos()).length;
	// (Called directly: there is no Photo key until the street camera. Triggered
	// from inside the emulator's XR frame, saving to IndexedDB stalls in headless
	// Chromium; milestone D checks the camera's own path on the headset.)
	await page.evaluate(() => window.__casawalk.xr.capturePhoto());
	await page.waitForFunction(async (n0) => (await (await import('/js/storage.js')).listPhotos()).length > n0, n0, { timeout: 20000 }).catch(() => {});
	await page.waitForTimeout(1000);
	page.off('download', watch);
	const kept = await photos();
	const fx = await page.evaluate(() => ({ busy: window.__casawalk.xr.photoBusy, menu: window.__casawalk.xr.menu !== null, note: !!window.__casawalk.xr.ui.photoNote }));
	check('a photo is kept for the page, nothing downloaded in VR; no note in front of the eyes (the camera\'s print says it: build 247, C3)', kept.length === n0 + 1 && !downloaded && /^CasaWalk \d{4}-\d\d-\d\d [\d.]+\.jpg$/.test(kept[0].name) && !fx.note,
		JSON.stringify({ kept: kept.length, downloaded, name: kept[0]?.name, ...fx }));
	await openBoard();
}
// Depth shading: switched on from the menu, prepared in the background, headset only.
const depth = () => page.evaluate(() => { const d = window.__casawalk.depth, x = window.__casawalk.xr; return { on: d.enabled, state: d.state, uniform: d.uniform.value, label: x.menus.dollhouse.get('depth').label, switched: x.menus.dollhouse.get('depth').value }; });
check('Depth starts off', (await depth()).switched === false && (await depth()).uniform === 0);
await clickMenu('depth');
await page.waitForFunction(() => window.__casawalk.depth.state === 'ready', null, { timeout: 300000 }).catch(() => {}); // (the bake is time-sliced: slow on a loaded machine)
await frames(5);
let dp = await depth();
check('Depth shading is prepared and shown in the headset', dp.on && dp.state === 'ready' && dp.uniform === 1 && dp.switched === true && dp.label === 'Depth shading', JSON.stringify(dp));
await page.evaluate(() => window.__casawalk.xr.menuAction({ id: 'levels', value: 0 })); // ground floor only, then walk in: every storey comes back
await click('right', 'b-button'); await frames(3);
await page.evaluate(() => window.__casawalk.xr.menuAction('in')); await settled();
await frames(15);
lv = await storeys();
s = await state();
check('walking shows every storey', s.mode === 'walk' && lv.hidden.length === 0, JSON.stringify({ mode: s.mode, hidden: lv.hidden }));
await fingerprint('example-walk');
{
	// Several levels: furniture stops the arc (stairs can be stood on), but doors and windows don't.
	const o = await page.evaluate(() => {
		const x = window.__casawalk.xr, t = x.targets(), main = x.model.layers.main.children;
		const openings = main.filter((m) => m.userData.opening);
		return { openings: openings.length, inSolid: openings.filter((m) => t.solid.includes(m)).length, furnitureSolid: t.solid.some((m) => main.includes(m) && !m.userData.opening) };
	});
	check('the arc passes doors and windows, not other furniture', o.openings > 0 && o.inSolid === 0 && o.furnitureSolid, JSON.stringify(o));
	// Stairs: an arc meeting a step's front (the riser) lands on its top (the tread), not red.
	const st = await page.evaluate(() => {
		const x = window.__casawalk.xr, t = x.targets(), V = x.rig.position.constructor;
		const W = (px, h, pz) => x.centerer.localToWorld(new V(px, h, pz)); // plan metres to world (the example home's Stairs at 7.45, 5.35)
		const out = [];
		for (const s of [1, -1]) for (const h of [0.1, 0.3]) {
			const seg = x.modes.walk.hitSegment(W(7.45, h, 5.35 + 2 * s), W(7.45, h, 5.35 - 2 * s), t);
			if (!seg) continue;
			const local = x.centerer.worldToLocal(seg.point.clone());
			out.push({ from: s, h, valid: seg.valid, y: +local.y.toFixed(3), up: +seg.normal.y.toFixed(2) });
		}
		return out;
	});
	check('stairs: an arc meeting a riser lands on the tread above it', st.some((r) => r.valid && r.up > 0.7 && r.y > r.h && r.y < r.h + 0.25), JSON.stringify(st));
}
await shot('example-walk-depth');
await page.evaluate(() => window.__casawalk.xr.end());
await frames(5);
bad = await leftovers();
check('leaving from walk mode leaves nothing behind', !bad.length, bad.join(', '));
{
	// After VR, the page offers the photos taken there; Save all downloads them as JPEGs (1920 x 1080).
	await page.waitForFunction(() => !document.getElementById('photos-section').hidden, null, { timeout: 5000 }).catch(() => {});
	const pg = await page.evaluate(() => ({ shown: !document.getElementById('photos-section').hidden, rows: document.querySelectorAll('#photos li').length, status: document.getElementById('status').textContent }));
	const download = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
	await page.click('#photos-save');
	const d = await download;
	const file = path.join(out, 'xr-photo.jpg');
	if (d) await d.saveAs(file);
	const jpeg = d ? fs.readFileSync(file) : null;
	let size = null; // width x height from the JPEG's frame header
	for (let i = 2; jpeg && i < jpeg.length - 9; i++) if (jpeg[i] === 0xff && jpeg[i + 1] >= 0xc0 && jpeg[i + 1] <= 0xc2) { size = [jpeg.readUInt16BE(i + 7), jpeg.readUInt16BE(i + 5)]; break; }
	check('after VR: the page offers the photos, and Save all downloads a JPEG (1920 x 1080 from the head, 1920 x 1280 from the camera)', pg.shown && pg.rows >= 1 && /photo/i.test(pg.status) && d && /^CasaWalk \d{4}-\d\d-\d\d [\d.]+\.jpg$/.test(d.suggestedFilename()) && ['1920x1080', '1920x1280'].includes(size?.join('x')) && jpeg.length > 30000,
		JSON.stringify({ ...pg, name: d?.suggestedFilename(), size, bytes: jpeg?.length }));
	await page.waitForTimeout(1500); // (the rest download one at a time)
	await page.evaluate(async () => { const s = await import('/js/storage.js'); for (const p of await s.listPhotos()) await s.removePhoto(p.id); });
}
await fingerprint('2d-after-walk-exit');
dp = await depth();
check('Depth shading is not applied on the 2D page', dp.on && dp.uniform === 0, JSON.stringify(dp));
check('the page switch follows the headset menu', await page.isChecked('#depth') && /ready/.test(await page.textContent('#depth-note')));
await page.click('label.switch:has(#depth)'); // back off, as the next run expects

// ---------------------------------------------------------------------------
// Across sessions and modes: a clean re-entry, trigger ownership, the photo's
// hidden interface, lasers, snap turn, two-hand pull, the fade, leaving in
// the middle of an action, and the headset's own re-centre. (After the last
// screenshot, so the screenshots keep their numbers.)
// ---------------------------------------------------------------------------
await page.evaluate(() => window.__device.position.set(0, 1.6, 0)); await lookDown(); await restRight(); await restLeft();
await enterVR.click(); await waitXR(); await frames(10);
bad = await entry();
check('re-entering after leaving from walk mode: a clean dollhouse', !bad.length, bad.join(', '));
const fpA = await fingerprint('reentry-after-walk');
const lv0 = await page.evaluate(() => window.__casawalk.xr.maxStorey); // (the level picked in the last session stays)

// Walking in and back: the lasers are on again at the scale model.
await aimW('right', R, await modelTop()); await frames(6); await click('right', 'trigger'); await settled();
const wkMode = (await state()).mode;
await restRight(); await holdBack('right', 'b-button'); await settled(); await frames(3);
s = await state();
const backLasers = await lasers();
check('walking in and back: lasers on at the scale model', wkMode === 'walk' && s.mode === 'dollhouse' && backLasers === 'left:on right:on' && Math.abs(s.head[1] - 1.89) < 0.005, JSON.stringify({ wkMode, backLasers }));

// Trigger ownership: with the wing open, a pull on the model does nothing; a pull at empty space closes it (build 120, M1).
await page.evaluate(() => window.__casawalk.xr.menuAction('settings')); await frames(6);
const opened = (await state()).menu;
await aimW('right', R, await modelTop()); await frames(5); await click('right', 'trigger');
s = await state();
const atModelW = { menu: s.menu, mode: s.mode };
await aim('right', [0.3, 1.45, -0.2], [1.2, 2.4, -1.5]); await frames(3); await click('right', 'trigger'); // (raised, clear of the doors at your waist: a hand within 15 cm of them never closes)
s = await state();
const whyW = await page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.controllers.find((c) => c.handedness === 'right'); x.input.setRaycaster(c, x.raycaster); return { not: x.ui.notEmpty(c, [c.touch.tracked ? c.touch.tip : null]) }; });
check('wing open: a pull on the model does nothing (never empty space); a pull at empty space closes it (build 120, M1)', opened && atModelW.menu && atModelW.mode === 'dollhouse' && !s.menu && s.mode === 'dollhouse', JSON.stringify({ opened, atModelW, menu: s.menu, whyW }));
await restRight(); await frames(3);

// How to move: the wing's first tab (its first opening at a place), for controllers, with the build at its foot; B closes it.
await page.evaluate(() => { const x = window.__casawalk.xr; delete x.store.tabs.dollhouse; x.menuAction('settings'); });
{
	await frames(30); // (the doors fade out over the board)
	const hp = await page.evaluate(() => { const x = window.__casawalk.xr, m = x.menu, c = m?.cells.get('guide'); return { tab: m?.tab ?? null, kind: c?.kind, foot: c?.foot ?? '', doors: x.modes.dollhouse.doorGroup.visible }; });
	await shot('dollhouse-help');
	check('Help shows the build at the foot of How to move, and that a newer version waits (reload after VR)', /^Build \d+/.test(hp.foot) && /Newer version: reload after VR$/.test(hp.foot), JSON.stringify(hp));
	await click('right', 'b-button');
	check('How to move, for controllers; the plinth doors gone while the wing is open; B closes it', hp.tab === 'move' && hp.kind === 'dollhouse-controllers' && !hp.doors && !(await page.evaluate(() => window.__casawalk.xr.boardOpen)), JSON.stringify(hp));
}

// Photo: nothing of the interface in the picture, all of it back afterwards.
await openBoard();
await aimW('left', L, await modelTop()); await frames(6); // a marker under the left laser
const seen = page.evaluate(() => new Promise((done) => {
	const S = window.__casawalk, x = S.xr, r = S.renderer, render = r.render;
	const ui = { menu: Object.values(x.menus).map((p) => p.mesh), feedback: [x.veil.mesh], arc: [x.modes.walk.arc.dots, x.modes.walk.arc.ring],
		markers: x.modes.dollhouse.markers, keys: [x.ui.wrist.group], hands: x.input.controllers.flatMap((c) => [c.ray, c.grip]) };
	const shown = (o) => { for (let a = o; a; a = a.parent) if (!a.visible) return false; return true; };
	// (Since A5 nothing is hidden for a photo: the interface is on its own layer, which the photo's camera doesn't show.)
	const showing = (camera = x.camera) => Object.keys(ui).filter((k) => ui[k].some((o) => { let seen = false; o.traverse((c) => { if (c.isMesh || c.isLine || c.isPoints) seen ||= c.layers.test(camera.layers); }); return shown(o) && seen; }));
	const before = showing();
	setTimeout(() => done({ before, timeout: true }), 15000);
	r.render = function (...args) {
		if (!r.xr.enabled && args[0] === S.scene) { r.render = render; const during = showing(args[1]); setTimeout(() => done({ before, during, after: showing() }), 0); } // the photo's draw
		return render.apply(this, args);
	};
}));
const nKept = (await photos()).length;
page.evaluate(() => window.__casawalk.xr.capturePhoto()); // (the street camera's job from milestone D; not awaited: the check watches the draw)
const ph = await seen;
await page.waitForFunction(async (n) => (await (await import('/js/storage.js')).listPhotos()).length > n, nKept, { timeout: 20000 }).catch(() => {});
// (The flash lasts 0.3 s of the app's time, which runs slower than the clock in the emulator.)
await page.waitForFunction(() => !window.__casawalk.xr.ui.photoFx, null, { timeout: 10000 }).catch(() => {});
await frames(3);
const pfx = await page.evaluate(() => { const x = window.__casawalk.xr; return { flash: x.veil.amount('flash') > 0, note: !!x.ui.photoNote, fx: x.ui.photoFx }; });
check('Photo: no menu, laser, controller, hand keys, arc, marker, flash or note in it; all back after',
	ph.during?.length === 0 && ph.before.join() === 'menu,markers,keys,hands' && ph.after.join() === 'menu,markers,keys,hands', JSON.stringify(ph));
await click('right', 'b-button');
check('Photo: the flash and the note go again', !pfx.flash && !pfx.note && pfx.fx === null, JSON.stringify(pfx));
await restLeft();

// Walking: lasers, the inside board, B, trigger ownership, snap, two-hand pull, fade.
await page.evaluate(() => window.__casawalk.xr.menuAction('in')); await settled(); await frames(4); // (Walk in → left the wrist: it is the plinth's door now)
await lookAhead(); await restRight(); await restLeft(); await frames(5);
const l0 = await lasers(); await page.evaluate(() => window.__casawalk.xr.menuAction('settings')); await frames(3); const l1 = await lasers();
check('walking: lasers hidden, shown while the wing is open', l0 === 'left:off right:off' && l1 === 'left:on right:on', `${l0} / ${l1}`);
const wm = await page.evaluate(() => { const x = window.__casawalk.xr, V = x.rig.position.constructor, head = x.headWorld(), p = x.menu.mesh.localToWorld(new V(0, -0.0525 /* CLOSE_LIFT, js/xr-ui.js */, 0)); // (the card and its Close key's middle: placed as one, build 326's D4)
	const nrm = new V(0, 0, 1).transformDirection(x.menu.mesh.matrixWorld).setY(0).normalize(), to = head.clone().sub(p).setY(0).normalize();
	return { dist: Math.hypot(p.x - head.x, p.z - head.z), drop: head.y - p.y, facing: Math.acos(Math.min(1, nrm.dot(to))) * 180 / Math.PI }; });
check('the inside wing: 0.55 m from the eyes (0.53 m across), 15° below, facing you', Math.abs(wm.dist - 0.53) < 0.02 && Math.abs(wm.drop - 0.142) < 0.02 && wm.facing < 1, JSON.stringify(wm));
{
	const stays = [];
	for (const [id, v] of [['height', 1.7], ['height', 0], ['seethrough']]) { await clickMenu(id, v); if ((await state()).menu !== 'walk') stays.push(id); }
	const agree = await page.evaluate(() => { const { dollhouse: d, walk: k } = window.__casawalk.xr.menus;
		return ['light', 'shadows', 'depth', 'seethrough', 'view'].filter((id) => d.get(id).value !== k.get(id).value || !!d.get(id).disabled !== !!k.get(id).disabled); });
	await clickMenu('seethrough');
	check('the inside board stays open for switches and options; both boards agree', !stays.length && !agree.length, `closed on ${stays}; differ ${agree}`);
}
if ((await state()).session === 'ar') {
	await clickMenu('view');
	const pt = await page.evaluate(() => { const x = window.__casawalk.xr; return { sky: x.walkSky.visible, ground: x.model.layers.ground.visible, menu: !!x.menu }; });
	await clickMenu('view');
	check('walking in passthrough: no sky and no ground', !pt.sky && !pt.ground && pt.menu && (await state()).walkSky, JSON.stringify(pt));
}
await click('right', 'b-button'); s = await state();
check('B with the board open closes it, and you keep walking', s.menu === null && s.mode === 'walk');
await aim('right', R, [0.25, 0, -1.0]); await frames(3);
h0 = (await state()).head;
await button('right', 'trigger', 1); await frames(6);
const aiming = (await state()).arc;
await page.evaluate(() => window.__casawalk.xr.menuAction('settings')); await button('right', 'trigger', 0); await frames(20); s = await state();
check('the wing opened while aiming cancels the teleport', aiming && s.menu && !s.arc && Math.hypot(s.head[0] - h0[0], s.head[2] - h0[2]) < 1e-3, JSON.stringify({ aiming, menu: s.menu, arc: s.arc }));
await click('right', 'trigger'); await frames(20); s = await state(); // the laser is on the floor, not the wing
check('wing open: a pull on the floor only closes it', !s.menu && !s.arc && Math.hypot(s.head[0] - h0[0], s.head[2] - h0[2]) < 1e-3);
{
	const y0 = (await state()).rigYaw;
	await stick('right', 0, -1); await frames(6); await stick('right', 0.9, -0.5); await frames(6);
	const mid = (await state()).rigYaw;
	await stick('right', 0, 0); await frames(25);
	const y1 = (await state()).rigYaw;
	for (let i = 0; i < 2; i++) { await stick('right', 1, 0); await frames(8); await stick('right', 0, 0); await frames(5); }
	s = await state();
	const two = THREE_deg(y1 - s.rigYaw);
	for (let i = 0; i < 2; i++) { await stick('right', -1, 0); await frames(8); await stick('right', 0, 0); await frames(5); }
	check('no snap turn while the stick aims; snap re-arms when the stick centres', Math.abs(mid - y0) < 1e-6 && Math.abs(y1 - y0) < 1e-6 && Math.abs(two - 2 * s.snap) < 0.5, `aiming ${THREE_deg(mid - y0).toFixed(1)}°, two snaps ${two.toFixed(1)}°`);
}
{
	await restLeft(); await aim('right', R, [0.25, 0, -1.0]); await frames(3);
	await button('right', 'trigger', 1); await frames(6);
	const valid = (await state()).valid;
	await button('right', 'trigger', 0);
	const dark = await page.waitForFunction(() => window.__casawalk.xr.veil.amount('teleport') > 0, null, { timeout: 1000, polling: 5 }).then(() => true, () => false);
	await frames(20);
	const fd = await page.evaluate(() => { const x = window.__casawalk.xr; return { fade: x.modes.walk.fade !== null, shown: x.veil.amount('teleport') > 0, opacity: x.veil.amount('teleport') }; });
	check('a teleport fades out and back in', valid && dark && !fd.fade && !fd.shown && fd.opacity === 0, JSON.stringify({ valid, dark, ...fd }));
}

// Leave in the middle of a teleport and a pull, with see-through on; come back.
await openBoard(); await seeThrough(true); await click('right', 'b-button');
await aim('right', R, [0.25, 0, -1.0]); await frames(3);
await button('right', 'trigger', 1); await button('left', 'squeeze', 1); await frames(6);
const busy = await page.evaluate(() => ({ tele: !!window.__casawalk.xr.modes.walk.tele, arc: window.__casawalk.xr.modes.walk.arc.dots.visible }));
await page.evaluate(() => window.__casawalk.xr.end()); await frames(10);
await button('right', 'trigger', 0); await button('left', 'squeeze', 0); await frames(3);
bad = await leftovers();
const glassOff = await page.evaluate(() => window.__casawalk.xr.seeThrough.meshes.every((m) => [].concat(m.material).every((mat) => mat.opacity === mat.userData.cwBase.opacity && mat.depthWrite === mat.userData.cwBase.depthWrite)));
check('leaving mid-teleport with see-through on: nothing left over, 2D shows the model as modelled', busy.tele && busy.arc && !bad.length && glassOff, `${JSON.stringify(busy)} ${bad.join(', ')} glass ${glassOff}`);
await page.evaluate(() => window.__device.position.set(0, 1.6, 0)); await lookDown(); await restRight(); await restLeft();
await enterVR.click(); await waitXR(); await frames(10);
{
	bad = await entry();
	const see = await page.evaluate(() => { const x = window.__casawalk.xr, m = x.seeThrough.meshes.flatMap((k) => [].concat(k.material)).find((mat) => !mat.userData.cwBase.transparent);
		return { amount: x.seeThroughAmount, keep: m.opacity / m.userData.cwBase.opacity, cell: x.menus.walk.get('seethrough').value }; });
	const sameAsBefore = diffs(fpA, await fingerprint('reentry-after-mid-teleport')).filter((d) => !/^\.(settings|menus|storage)\.|^\.draw\.[0-3] |see-through-depth/.test(d)); // (see-through is on now: the walls' depth pass adds draw calls; GPU memory counts vary)
	check('re-entering again: the same clean dollhouse; see-through remembered', !bad.length && see.amount === 0.75 && Math.abs(see.keep - (1 - 0.85 * 0.75)) < 1e-6 && see.cell === true && !sameAsBefore.length,
		`${bad} ${JSON.stringify(see)} ${sameAsBefore.slice(0, 3).join('; ')}`);
	await page.evaluate(() => window.__casawalk.xr.menuAction({ id: 'seethrough', value: false }));
}

// ---------------------------------------------------------------------------
// Stale input (the stale-input checks, S1-S10): the headset's word is a report,
// not the truth. A hand or controller it no longer sees, a press from under
// Meta's menu, an input switched mid-action: nothing acts on what is no longer
// true. (S1, a frozen bare hand, is checked with the bare hands above; S3, a
// controller put down, needs a tracked bare hand beside a controller, which
// IWER cannot do: its rules run in Node, tests/xr-input.test.js. S7 is in the
// re-centre checks below.)
// ---------------------------------------------------------------------------
{
	const until = (fn, arg, ms = 5000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 'raf' }).then(() => true, () => false);
	const right = () => page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.hands.right; return { lost: c.lost, active: x.input.active().includes(c), laser: c.line.visible, trigger: c.state.trigger, tracked: c.touch.tracked }; });
	const takeTool = (name, side, hand = false) => page.evaluate(({ name, side, hand }) => { const x = window.__casawalk.xr, c = x.input.controllers.find((e) => e.handedness === side && (hand ? e.isHand : e.isController)); x.rules?.skip(c); x.tools.take(x.fan.slots.find((s) => s.name === name).tool, c); }, { name, side, hand }); // (a shortcut past the selection: the rulebook's watch is told)
	const toUse = async () => { await page.evaluate(() => { window.__device.controllers.right.position.set(0.3, 1.3, -0.35); }); return until(() => window.__casawalk.xr.tools.held?.mode === 'use'); };
	for (const side of ['left', 'right']) for (const id of ['trigger', 'squeeze', side === 'left' ? 'y-button' : 'b-button']) await button(side, id, 0); // (nothing held from before)
	await page.evaluate(() => window.__device.quaternion.set(Math.sin(-0.3 / 2), 0, 0, Math.cos(-0.3 / 2)));
	await page.evaluate(() => { const d = window.__device; d.controllers.left.position.set(-0.45, 1.2, -0.3); d.controllers.left.quaternion.set(Math.sin(0.35), 0, 0, Math.cos(0.35)); d.controllers.right.position.set(0.5, 0.9, 0.1); });
	await until(() => { const f = window.__casawalk.xr.fan; return f.alpha > 0.5 && f.mode === 'home' && !f.gliding; }, null, 15000); // (the tools at home over the left hand: never waiting by the right, where the marker is used)

	// S5: the right controller, drawing with the marker, goes out of sight (behind the back): the stroke ends, its laser and
	// keys go; seen again with the trigger still held, nothing new is drawn until it is let go and pressed again.
	await takeTool('marker', 'right'); const used = await toUse();
	await button('right', 'trigger', 1); await until(() => !!window.__casawalk.xr.fan.marker.drawing);
	const drawing = await page.evaluate(() => !!window.__casawalk.xr.fan.marker.drawing);
	await page.evaluate(() => window.__lostGrip.add('right'));
	const lostSeen = await until(() => window.__casawalk.xr.input.hands.right.lost);
	const away = { ...(await right()), drawing: await page.evaluate(() => !!window.__casawalk.xr.fan.marker.drawing), held: await page.evaluate(() => window.__casawalk.xr.tools.held?.tool.name ?? null) };
	await page.evaluate(() => window.__lostGrip.delete('right')); await until(() => !window.__casawalk.xr.input.hands.right.lost); await frames(6);
	const back = { ...(await right()), drawing: await page.evaluate(() => !!window.__casawalk.xr.fan.marker.drawing) };
	await button('right', 'trigger', 0); await frames(4);
	await button('right', 'trigger', 1); const again = await until(() => !!window.__casawalk.xr.fan.marker.drawing, null, 2000);
	await button('right', 'trigger', 0); await frames(4);
	check('stale input S5: a controller out of sight mid-stroke is lost: the stroke ends, no laser, not active, the tool still held; seen again, the held trigger draws nothing until pressed again',
		used && drawing && lostSeen && away.lost && !away.active && !away.laser && !away.tracked && !away.drawing && away.held === 'marker' && !back.lost && back.active && !back.trigger && !back.drawing && again,
		JSON.stringify({ drawing, away, back, again, used }));
	// S5: ← Back held on B, the controller goes out of sight: the hold drains, nothing happens.
	await button('right', 'b-button', 1); await until(() => !!window.__casawalk.xr.ui.backHold);
	await page.evaluate(() => window.__lostGrip.add('right')); await until(() => window.__casawalk.xr.input.hands.right.lost);
	await frames(10);
	const bk = await page.evaluate(() => { const x = window.__casawalk.xr; return { hold: !!x.ui.backHold, moving: !!x.layerFx, mode: x.mode }; });
	await page.evaluate(() => window.__lostGrip.delete('right')); await until(() => !window.__casawalk.xr.input.hands.right.lost);
	await frames(40); // (B still held, seen again: ← Back must not start again)
	const bk2 = await page.evaluate(() => { const x = window.__casawalk.xr; return { hold: !!x.ui.backHold, moving: !!x.layerFx, mode: x.mode, presenting: !!x.session }; });
	await button('right', 'b-button', 0); await frames(4);
	check('stale input S5: ← Back held on a controller that goes out of sight drains; seen again with B still down, it does not start again', !bk.hold && !bk.moving && bk.mode === 'dollhouse' && !bk2.hold && !bk2.moving && bk2.presenting, JSON.stringify({ bk, bk2 }));

	// S6: Meta's menu opens (the session blurred) mid-stroke; the trigger, let go and pressed under it, is held as it comes back: nothing acts.
	await button('right', 'trigger', 1); await until(() => !!window.__casawalk.xr.fan.marker.drawing);
	await page.evaluate(() => window.__device.updateVisibilityState('visible-blurred')); await until(() => window.__casawalk.xr.hidden);
	const under = await page.evaluate(() => { const x = window.__casawalk.xr; return { hidden: x.hidden, drawing: !!x.fan.marker.drawing, fan: x.fan.group.visible, keys: x.ui.wrist.group.visible }; });
	await button('right', 'trigger', 0); await frames(4); await button('right', 'trigger', 1); await frames(4); // (under the menu: a click there)
	await page.evaluate(() => window.__device.updateVisibilityState('visible')); await until(() => !window.__casawalk.xr.hidden); await frames(10);
	const ret = { ...(await right()), drawing: await page.evaluate(() => !!window.__casawalk.xr.fan.marker.drawing), hidden: await page.evaluate(() => window.__casawalk.xr.hidden) };
	await button('right', 'trigger', 0); await frames(4);
	check('stale input S6: Meta\'s menu mid-stroke: the stroke ends, nothing of yours is drawn under it; back with the trigger held from a click under the menu, nothing is drawn',
		!under.drawing && !under.fan && !under.keys && !ret.hidden && !ret.trigger && !ret.drawing, JSON.stringify({ under, ret }));

	// S4: the controllers put down for bare hands mid-stroke: the stroke ends, the marker stays in the right hand (now the bare
	// hand's), and goes back to the right controller when it is picked up again.
	await button('right', 'trigger', 1); await until(() => !!window.__casawalk.xr.fan.marker.drawing);
	await page.evaluate(() => { const d = window.__device; d.hands.right.position.set(0.3, 1.2, -0.35); d.hands.left.position.set(-0.45, 1.2, -0.3); d.hands.left.quaternion.set(Math.sin(0.35), 0, 0, Math.cos(0.35)); d.primaryInputMode = 'hand'; }); // (the left hand in its own area: the tools stay home over it, far from the marker)
	const toHand = await until(() => { const h = window.__casawalk.xr.tools.held; return h?.c.isHand && h.c.handedness === 'right'; });
	const sw = await page.evaluate(() => { const x = window.__casawalk.xr, h = x.tools.held, o = h?.tool.object; return { tool: h?.tool.name ?? null, side: h?.c.handedness, hand: h?.c.isHand, inHold: o?.parent === h?.c.hold, drawing: !!x.fan.marker.drawing }; });
	await button('right', 'trigger', 0);
	await page.evaluate(() => { window.__device.primaryInputMode = 'controller'; });
	const toPad = await until(() => { const h = window.__casawalk.xr.tools.held; return h?.c.isController && h.c.handedness === 'right'; });
	const sw2 = await page.evaluate(() => { const h = window.__casawalk.xr.tools.held, o = h?.tool.object; return { tool: h?.tool.name ?? null, side: h?.c.handedness, onRay: o?.parent === h?.c.ray, visible: !!o?.visible }; });
	check('stale input S4: controllers put down for hands mid-stroke: the stroke ends, the marker moves to the right bare hand; picked up again, back on the right controller',
		toHand && sw.tool === 'marker' && sw.side === 'right' && sw.hand && sw.inHold && !sw.drawing && toPad && sw2.tool === 'marker' && sw2.side === 'right' && sw2.onRay && sw2.visible, JSON.stringify({ sw, sw2 }));
	await page.evaluate(() => window.__casawalk.xr.tools.putBack()); await frames(10);

	// S9: the main-hand switch interrupted. The new fan hand's controller vanishes mid-flight: the switch still lands, the tools
	// come to that hand when it is back. Then the card closed mid-switch: everything where it ends, at once.
	await restRight(); await openBoard();
	await page.evaluate(() => window.__casawalk.xr.handSwitch.start('left'));
	await until(() => (window.__casawalk.xr.handSwitch.run?.t ?? 0) > 1.5);
	await page.evaluate(() => { window.__device.controllers.right.connected = false; });
	const landed = await until(() => !window.__casawalk.xr.handSwitch.busy, null, 15000);
	const mid = await page.evaluate(() => { const x = window.__casawalk.xr; return { flight: !!x.fan.flight, away: x.ui.wrist.away, main: x.mainHand, dim: !!x.menu?.cells?.get('mainHand')?.dim }; });
	await page.evaluate(() => { const d = window.__device; d.controllers.right.connected = true; d.controllers.right.position.set(0.08, 1.35, -0.42); d.controllers.right.quaternion.set(Math.sin(0.35), 0, 0, Math.cos(0.35)); });
	const fanBack = await until(() => { const x = window.__casawalk.xr, f = x.fan; return f.alpha > 0.5 && f.hands().fan?.handedness === 'right'; }, null, 8000);
	check('stale input S9: the main-hand switch lands although the new fan hand\'s controller vanished mid-flight; nothing stranded; the tools come to it when it is back',
		landed && !mid.flight && !mid.away && mid.main === 'left' && !mid.dim && fanBack, JSON.stringify({ landed, mid, fanBack }));
	await page.evaluate(() => window.__casawalk.xr.handSwitch.start('right'));
	await until(() => (window.__casawalk.xr.handSwitch.run?.t ?? 0) > 1.5);
	await page.evaluate(() => window.__casawalk.xr.ui.closeMenu()); await frames(4);
	const cut = await page.evaluate(() => { const x = window.__casawalk.xr; return { busy: x.handSwitch.busy, flight: !!x.fan.flight, away: x.ui.wrist.away, main: x.mainHand, dim: !!x.menus.dollhouse.cells?.get('mainHand')?.dim, keys: x.ui.wrist.holder?.handedness ?? null }; });
	check('stale input S9: the card closed mid-switch: the switch ends at once, nothing stranded (the tools home, the keys back, the cell live)', !cut.busy && !cut.flight && !cut.away && cut.main === 'right' && !cut.dim, JSON.stringify(cut));
	await page.evaluate(() => { const d = window.__device; d.controllers.left.position.set(-0.08, 1.35, -0.42); d.controllers.left.quaternion.set(Math.sin(0.35), 0, 0, Math.cos(0.35)); }); await restRight(); await frames(10);

	// Bare hands for S10, S2 and S8: the tools over the left hand.
	await page.evaluate(() => { const d = window.__device; d.primaryInputMode = 'hand'; d.hands.left.position.set(-0.45, 1.2, -0.3); d.hands.left.quaternion.set(Math.sin(0.35), 0, 0, Math.cos(0.35)); d.hands.right.position.set(0.5, 0.9, 0.1); d.hands.right.quaternion.set(0, 0, 0, 1); }); // (the right hand away at first: tools waiting by it would stay put)
	const atHome = await until(() => { const f = window.__casawalk.xr.fan; return f.alpha > 0.5 && f.mode === 'home' && !f.gliding && f.hands().take?.isHand; }, null, 15000); // (the left hand in its own area: the tools at home over it, where a tool can be selected)
	// S10: the right fingertip within 12.5 cm of the camera's place selects it (it turns); the hand frozen there: nothing selected.
	for (let i = 0; i < 3; i++) {
		await page.evaluate(() => { const x = window.__casawalk.xr, d = window.__device, V = x.rig.position.constructor, c = x.input.controllers.find((e) => e.isHand && e.handedness === 'right');
			const at = x.fan.slots.find((s) => s.name === 'camera').home.getWorldPosition(new V()).add(new V(0, 0.03, 0.05)); const p = d.hands.right.position;
			const off = c.touch.tip.clone().sub(x.rig.localToWorld(new V(p.x, p.y, p.z))); const to = x.rig.worldToLocal(at.sub(off)); p.set(to.x, to.y, to.z); });
		await frames(5);
	}
	const picked = await until(() => window.__casawalk.xr.fan.selected?.slot.name === 'camera', null, 3000);
	await page.evaluate(() => { window.__frozen = 'right'; });
	const dropped = await until(() => !window.__casawalk.xr.fan.selected && !window.__casawalk.xr.fan.wouldTake, null, 5000);
	const sel = await page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.controllers.find((e) => e.isHand && e.handedness === 'right'); return { tracked: c.touch.tracked, selected: x.fan.selected?.slot.name ?? null, fan: +x.fan.alpha.toFixed(2) }; });
	await page.evaluate(() => { window.__frozen = false; });
	check('stale input S10: a frozen main hand at a tool selects nothing (no spin, no take): only a really tracked hand selects', atHome && picked && dropped && !sel.tracked && !sel.selected && sel.fan > 0.5, JSON.stringify({ atHome, picked, ...sel }));

	// S2: a tool held in a bare hand that then holds perfectly still (the frozen-hand rule's edge): it never drops; it fades
	// after a moment and comes back with the hand.
	await page.evaluate(() => { window.__device.hands.right.position.set(0.3, 1.2, -0.35); }); await until(() => window.__casawalk.xr.input.controllers.find((e) => e.isHand && e.handedness === 'right')?.touch.tracked);
	await takeTool('camera', 'right', true); await frames(10);
	await page.evaluate(() => { window.__frozen = 'right'; });
	const faded = await until(() => !window.__casawalk.xr.tools.held?.tool.object.visible, null, 8000);
	const still = await page.evaluate(() => window.__casawalk.xr.tools.held?.tool.name ?? null);
	await page.evaluate(() => { window.__frozen = false; });
	const shown = await until(() => window.__casawalk.xr.tools.held?.tool.object.visible, null, 5000);
	check('stale input S2: a held tool in a hand held perfectly still never drops: it fades, and comes back with the hand', faded && still === 'camera' && shown && await page.evaluate(() => window.__casawalk.xr.tools.held?.tool.name === 'camera'), JSON.stringify({ faded, still, shown }));
	await page.evaluate(() => window.__casawalk.xr.tools.putBack()); await frames(10);

	// S8: the headset taken off (the session hidden) while the right hand pinches; put back on, still pinching: no aim.
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(1)); await frames(2);
	await page.evaluate(() => window.__device.updateVisibilityState('hidden')); await until(() => window.__casawalk.xr.hidden);
	await page.evaluate(() => window.__device.updateVisibilityState('visible')); await until(() => !window.__casawalk.xr.hidden);
	await frames(30);
	const on = await page.evaluate(() => { const x = window.__casawalk.xr, c = x.input.controllers.find((e) => e.isHand && e.handedness === 'right'); return { held: c.gesture?.pinchHeld ?? null, spent: c.gesture?.pinchSpent ?? null, mode: x.mode, moving: !!x.layerFx, select: c.touch.select.held }; });
	await page.evaluate(() => window.__device.hands.right.updatePinchValue(0)); await frames(6);
	check('stale input S8: the headset off and on again mid-pinch: the pinch held from before neither aims nor presses', !on.held && !on.select && on.mode === 'dollhouse' && !on.moving, JSON.stringify(on));

	await page.evaluate(() => { window.__device.primaryInputMode = 'controller'; }); await until(() => window.__casawalk.xr.input.active().length === 2);
	await lookDown(); await restRight(); await restLeft(); await frames(10);
}

// The headset's own re-centre (holding the Meta button): the plinth comes back
// in front of you in the dollhouse, and stays put while walking. (Last: it
// moves the emulator's origin.)
await page.evaluate(() => { const d = window.__device; d.position.set(0.7, 1.6, -0.2); d.quaternion.set(0, Math.sin(0.25), 0, Math.cos(0.25)); }); await frames(3);
await page.evaluate(() => window.__casawalk.xr.modes.dollhouse.recentre()); await frames(3);
{
	const st0 = (await state()).stage;
	await page.evaluate(() => window.__device.recenter()); await frames(10); // IWER fires 'reset' on the reference space
	s = await state();
	check('re-centring the headset brings the plinth back in front', Math.hypot(st0[0], st0[2]) > 0.5 && Math.hypot(s.stage[0], s.stage[2]) < 0.02 && Math.abs(s.stage[3]) < 0.02 && Math.abs(s.head[1] - 1.89) < 0.005, `${st0.map((v) => v.toFixed(2))} → ${s.stage.map((v) => v.toFixed(2))}`);
	// The stale-input checks, S7: re-centring with Settings open: the card stays in its place beside the plinth (the plinth's frame).
	{
		const cardAt = () => page.evaluate(() => { const x = window.__casawalk.xr, m = x.menu?.mesh; return m ? { at: x.stage.worldToLocal(m.getWorldPosition(new (x.rig.position.constructor)())).toArray(), plinth: !!x.menu.placed?.plinth } : null; });
		await page.evaluate(() => window.__casawalk.xr.menuAction('settings')); await frames(5); // (Settings, as its key does)
		const c0 = await cardAt();
		await page.evaluate(() => { const d = window.__device; d.position.set(-0.4, 1.6, 0.3); d.quaternion.set(0, Math.sin(-0.3), 0, Math.cos(-0.3)); }); await frames(3);
		await page.evaluate(() => window.__device.recenter()); await frames(10);
		const c1 = await cardAt(), moved = (await state()).stage;
		check('stale input S7: re-centring with Settings open: the plinth comes in front and the card stays beside it', !!c0 && !!c1 && c1.plinth && Math.hypot(...c1.at.map((v, i) => v - c0.at[i])) < 0.01 && Math.hypot(moved[0], moved[2]) < 0.02,
			JSON.stringify({ c0, c1, stage: moved.map((v) => +v.toFixed(2)) }));
		await click('right', 'b-button'); await frames(4);
	}
	await page.evaluate(() => window.__casawalk.xr.menuAction('in')); await settled(); await frames(5);
	const st1 = (await state()).stage;
	await page.evaluate(() => window.__device.recenter()); await frames(5);
	s = await state();
	check('re-centring while walking leaves the plinth alone', s.mode === 'walk' && s.stage.every((v, i) => Math.abs(v - st1[i]) < 1e-9) && !(await page.evaluate(() => window.__casawalk.xr.pendingRecentre)));
}

// The feel kit (js/tween.js, js/haptics.js, js/sound.js; used from milestone C):
// vibration reaches the controller, tweens run on the frame clock, sound is
// unlocked by Enter VR and pauses when quiet, and every sound renders short,
// audible and below full scale.
{
	await page.evaluate(() => {
		const x = window.__casawalk.xr, c = x.input.hands.right, motor = c.source.gamepad.hapticActuators?.[0];
		window.__pulses = [];
		if (motor) { window.__realPulse = motor.pulse; motor.pulse = (s, ms) => { window.__pulses.push([s, ms]); return Promise.resolve(true); }; }
		x.haptics.play(c, 'shutter');
		window.__tweenDone = 0;
		x.tweens.start({ duration: 0.2, done: () => window.__tweenDone++ });
	});
	await page.waitForFunction(() => window.__pulses.length >= 2 && window.__tweenDone, null, { timeout: 5000 }).catch(() => {});
	// Quiet for 3 s of the app's time: the audio context pauses (the clock runs slower in the emulator).
	await page.waitForFunction(() => window.__casawalk.xr.sound.ctx?.state === 'suspended', null, { timeout: 15000 }).catch(() => {});
	const idle = await page.evaluate(() => window.__casawalk.xr.sound.ctx?.state ?? null);
	await page.evaluate(() => window.__casawalk.xr.sound.play('tick'));
	await page.waitForFunction(() => window.__casawalk.xr.sound.ctx?.state === 'running', null, { timeout: 3000 }).catch(() => {});
	const fk = await page.evaluate(async () => {
		const x = window.__casawalk.xr, motor = x.input.hands.right.source.gamepad.hapticActuators?.[0];
		if (motor) motor.pulse = window.__realPulse;
		const { RECIPES, schedule, recipeLength } = await import('/js/sound.js');
		const sounds = {};
		for (const [name, r] of Object.entries(RECIPES)) {
			const rate = 22050, len = recipeLength(r), end = Math.ceil((len + 0.02) * rate);
			const ctx = new OfflineAudioContext(1, Math.ceil((len + 0.1) * rate), rate);
			schedule(ctx, r, ctx.destination, 0);
			const data = (await ctx.startRendering()).getChannelData(0);
			let peak = 0, sum = 0, tail = 0;
			for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i]); if (i < end) { peak = Math.max(peak, v); sum += v * v; } else tail = Math.max(tail, v); }
			sounds[name] = { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / end).toFixed(4), tail: +tail.toFixed(5) };
		}
		return { pulses: window.__pulses, tween: window.__tweenDone, woke: x.sound.ctx?.state ?? null, sounds };
	});
	check('feel kit: vibration reaches the controller (the shutter\'s two pulses)', JSON.stringify(fk.pulses) === '[[0.6,18],[0.35,25]]', JSON.stringify(fk.pulses));
	check('feel kit: a tween runs on the frame clock and ends once', fk.tween === 1);
	check('feel kit: sound unlocked by Enter VR, paused when quiet, woken by a sound', idle === 'suspended' && fk.woke === 'running', `${idle} → ${fk.woke}`);
	check('feel kit: every sound is short, audible and never clips', Object.values(fk.sounds).every((v) => v.peak > 0.01 && v.peak < 1 && v.rms > 0.002 && v.tail < 1e-3), JSON.stringify(fk.sounds));
}
await page.evaluate(() => window.__casawalk.xr.end()); await frames(5);
check('leaving VR pauses the sound', await page.evaluate(() => new Promise((ok) => setTimeout(() => ok(window.__casawalk.xr.sound.ctx?.state), 200))) === 'suspended');
{ // Recording and replay (docs/INTERACTION_RULES.md §16.3, §17 step 4): a session recorded here, played back into the next one, makes the same state changes at the same moments.
	// (The recording must hold the whole scripted session: at least 1 s of the app's time, its ~75 frames at full speed. Seconds, not
	// frames: on a loaded machine the same session is fewer, longer frames; the Tester's finding, 28 Nov.)
	await restLeft();
	await enterVR.click(); await waitXR(); await frames(10);
	await aim('right', [0.25, 1.3, -0.3], [0, 1.0, -1.2]); await frames(10); // (onto the model: pointing)
	await button('right', 'squeeze', 1); await frames(15); // (a grab)
	await aim('right', [0.1, 1.35, -0.3], [-0.1, 1.0, -1.2]); await frames(15); // (turning it)
	await button('right', 'squeeze', 0); await frames(10);
	await aim('right', [0.45, 1.0, 0.1], [0.6, 0.5, -0.5]); await frames(10); // (away, at the floor)
	await page.evaluate(() => window.__casawalk.xr.end()); await frames(5);
	const rec = await page.evaluate(() => { const r = window.__casawalk.xr.recorder?.result; return r ? { frames: r.frames.length, seconds: r.seconds, log: r.rules?.log ?? [], bytes: JSON.stringify(r).length } : null; });
	await page.evaluate(() => { const x = window.__casawalk.xr; window.__replayLog = null; x.replay(x.recorder.result, () => { window.__replayLog = [...x.rules.log]; }); });
	await enterVR.click();
	await page.waitForFunction(() => !!window.__replayLog, null, { timeout: 90000, polling: 'raf' }).catch(() => {});
	const log = await page.evaluate(() => window.__replayLog);
	await page.evaluate(() => window.__casawalk.xr.end()); await frames(5);
	const first = log ? log.findIndex((l, i) => l !== rec?.log[i]) : -2;
	console.log(`RECORDING: ${rec?.frames} frames, ${rec?.seconds?.toFixed(1)} s, ${((rec?.bytes ?? 0) / 1024).toFixed(0)} KB, ${rec?.log.length} state changes`);
	check('recording and replay (§16.3, step 4): a session recorded in the emulator replays identically (the same state changes at the same moments)',
		!!rec && rec.seconds >= 1 && rec.log.some((l) => /grabbing/.test(l)) && !!log && first === -1 && log.length === rec.log.length,
		first >= 0 ? `first difference at line ${first}: recorded "${rec.log[first]}", replayed "${log[first]}"` : JSON.stringify({ frames: rec?.frames, lines: rec?.log.length, replayed: log?.length }));
}

const { landings = null, landingsReplayed = null } = STEADY ? await page.evaluate(() => ({ landings: window.__landings ?? null, landingsReplayed: window.__landingsReplayed ?? null })).catch(() => ({})) : {};
if (STEADY && baseline) {
	(landings ?? []).forEach((own, k) => steadyCheck('landing', k, own, baseline.landings?.[k] ?? null, STEADY_GAP.place, STEADY_GAP.placeDeg));
	check('steady replay: every landing, stick-walk stop and grabbed model where the baseline\'s was (the app\'s own, before the replay)', (landings?.length ?? 0) === (baseline.landings?.length ?? 0) && steadyPlaces.length === (baseline.places?.length ?? 0) && steadyDolls.length === (baseline.dolls?.length ?? 0),
		`landings ${landings?.length} / ${baseline.landings?.length}, places ${steadyPlaces.length} / ${baseline.places?.length}, models ${steadyDolls.length} / ${baseline.dolls?.length}`);
	console.log(`STEADY REPLAY: the largest gaps before replaying (cm): ${JSON.stringify(Object.fromEntries(Object.entries(steadyWorst).map(([k, v]) => [k, +v.toFixed(2)])))}`);
}
fs.writeFileSync(path.join(out, `xr-fingerprint-${DEVICE}.json`), JSON.stringify({ fixture: fixture.includes('/private/') ? 'private' : fixture, device: DEVICE, prints, ...(STEADY ? { landings, places: steadyPlaces, dolls: steadyDolls, replayed: { landings: landingsReplayed, places: steadyPlacesReplayed, dolls: steadyDollsReplayed }, geometriesAt } : {}) }, null, 1));
{ // The session's log on the page (?rules: docs/INTERACTION_RULES.md §16.1): text only, with Copy and Save.
	const log = await page.evaluate(async () => { const { showSessionLog } = await import('./js/page/session-log.js'); showSessionLog(['0.0 s  R free \u2192 pointing', '<b>not html</b>']); const s = document.getElementById('session-log'); return s ? { text: s.querySelector('pre').textContent, bold: !!s.querySelector('b'), buttons: [...s.querySelectorAll('button')].map((b) => b.textContent) } : null; });
	check('?rules: the session log on the page, as text, with Copy and Save', log && log.text.includes('R free') && !log.bold && log.buttons.join() === 'Copy,Save', JSON.stringify(log));
	await page.evaluate(() => document.getElementById('session-log')?.remove());
}
{ // The rulebook watching (docs/INTERACTION_RULES.md §17, steps 2 and 3): what each hand did, all run long, against its rules and invariants.
	const broken = await page.evaluate(() => window.__casawalk.xr.rules?.broken ?? null);
	fs.writeFileSync(path.join(out, `xr-rules-${DEVICE}.json`), JSON.stringify({ broken, steps: await page.evaluate(() => window.__casawalk.xr.rules?.steps ?? null), breaches: await page.evaluate(() => window.__casawalk.xr.rules?.breaches ?? null) }, null, 1)); // (all of it, to read)
	check('the rulebook watched the whole run', Array.isArray(broken));
	{ // Strict presence's watch (step P1: watching only): what today's code draws and lets act, against js/presence.js. Counted
		// and written out to read (xr-presence-<device>.json), not yet a check: the disagreements are the design's findings.
		const pr = await page.evaluate(() => { const p = window.__casawalk.xr.rules?.presence; return p ? { counts: p.counts, acted: p.acted, lines: p.lines } : null; });
		fs.writeFileSync(path.join(out, `xr-presence-${DEVICE}.json`), JSON.stringify(pr, null, 1));
		console.log(`PRESENCE (P1, watching only): ${pr ? `${pr.acted} actions reported; ${JSON.stringify(pr.counts)}` : 'no watch'}`);
	}
	{ // P9's watch, step 1 (presence.md §10): the one areas model beside today's two, for the tools and the keys. Written out
		// to read (xr-areas-<device>.json), not yet a check: the differences are what the switch-over will change.
		const ar = await page.evaluate(() => { const a = window.__casawalk.xr.rules?.areaWatch; return a ? { frames: a.frames, counts: a.counts, wait: Object.fromEntries(Object.entries(a.wait).map(([k, v]) => [k, { n: v.n, mean: +(v.sum / Math.max(1, v.n)).toFixed(2), max: +v.max.toFixed(2) }])), inCentre: a.inCentre, i5: a.i5, inner: a.inner, lines: a.lines } : null; });
		fs.writeFileSync(path.join(out, `xr-areas-${DEVICE}.json`), JSON.stringify(ar, null, 1));
		console.log(`AREAS (P9 step 1, watching only): ${ar ? `frames ${JSON.stringify(ar.frames)}; ride/wait differs ${JSON.stringify(ar.counts)}; waiting bearings ${JSON.stringify(ar.wait)}; today inside the new centre ${JSON.stringify(ar.inCentre)}; one model's own I5 ${JSON.stringify(ar.i5)}; inner reach ${JSON.stringify(ar.inner)}` : 'no watch'}`);
	}
	{ // S11, time running backwards: a frame time stepped back is held at 0, and only where the clocks meet (Enter VR).
		const clock = await page.evaluate(() => window.__casawalk.xr.clock);
		console.log(`CLOCK: frame times held: ${JSON.stringify(clock)}`);
		check('S11: a frame time never steps back but at Enter VR (the page\'s clock and the session\'s meeting); held at 0 there', clock && clock.elsewhere === 0, JSON.stringify(clock));
	}
	for (const [id, what] of [['I17', 'nothing of ours that follows a hand drawn under Meta\'s menu'], ['I5', 'the resting tools never in the main hand\'s area, but held out over the tool hand to the reaching main hand (V3, step 7(b))'], ['I11','no fixed interface past +10° or −60° (the doors: a re-place never glides through the limit, C7d)'], ['I18', 'no live door or level key, or the Levels title, covered by a full-size resting tool past 0.4 s (C7d)']])
		check(`${id}: ${what}, all run long`, !broken?.some((l) => new RegExp(`\\b${id}\\b`).test(l)), broken?.filter((l) => new RegExp(`\\b${id}\\b`).test(l)).slice(0, 3).join(' | '));
	{ // C5.3 (step 7(b)): a grip takes the selected tool only, and nothing while the tools move; the watch refuses no change into holding.
		const taken = await page.evaluate(() => { const f = window.__casawalk.xr.fan; return { ...f.taken, wrong: f.taken.wrong, last: f.takes.filter((t) => !t.still || (!t.swap && t.name !== t.selected)).slice(-3) }; });
		const into = broken?.filter((l) => /→ holding/.test(l) && !/ {2}I[0-9]+ /.test(l)) ?? [];
		check('C5.3: every take was of the selected tool (or a swap in the dock), the tools still; no refused change into holding, all run long', taken.all > 0 && taken.wrong === 0 && into.length === 0, JSON.stringify({ ...taken, into: into.slice(0, 3) }));
	}
	{ // Rule 5 (the Designer, 28 Nov): no pinch claimed by the tools and left with no action. The ladder never gives a pinch to
		// the fan, and every pinch the fist guard held ended let through, dropped for a closing hand, or let go first.
		const g = await page.evaluate(() => { const x = window.__casawalk.xr; return { ...x.guarded, waiting: (x.guards ?? []).filter((r) => r.wait !== null).length, fanAims: window.__fanAims ?? 0 }; });
		check('rule 5: no pinch claimed by the tools without an action, all run long (the fist guard\'s every hold ended)', g.fanAims === 0 && g.held === g.released + g.closed + g.opened + g.waiting && g.held > 0, JSON.stringify(g));
	}
	{ // 7(g), the stale-input class (§12.1, S1, S3, S5): a hand absent or arriving (lost, frozen, put down, or a controller seen
		// again before it moved or a button changed) points, aims, grabs, touches and selects nothing: no such refused change.
		const stale = broken?.filter((l) => / while (absent|arriving)\b/.test(l) && !/ {2}I[0-9]+ /.test(l)) ?? [];
		check('7(g): nothing acts for a hand absent or arriving (pointing, aiming, grabbing...), all run long', !!broken && stale.length === 0, stale.slice(0, 3).join(' | '));
		// One press, one owner (§3, §4): a hand never does two things at once (holding and aiming, grabbing...), the pause included.
		const both = broken?.filter((l) => / at once$/.test(l)) ?? [];
		check('one gesture, one owner: no hand holding, aiming or grabbing two at once, all run long', !!broken && both.length === 0, both.slice(0, 3).join(' | '));
	}
	check('I19 (S11): never a hand model and a controller drawn for the same side, all run long', !broken?.some((l) => /\bI19\b/.test(l)), broken?.filter((l) => /\bI19\b/.test(l)).slice(0, 3).join(' | '));
	check('I21 (S12, build 326\'s B1): the tools never jump (more than their hand\'s 5 cm or the glide in a frame) but at a place change, all run long', !broken?.some((l) => /\bI21\b/.test(l)), broken?.filter((l) => /\bI21\b/.test(l)).slice(0, 3).join(' | '));
	check('I20 (S12, build 326\'s B2): never a bare hand posed inside the face shell (under 15 cm from the eyes), all run long', !broken?.some((l) => /\bI20\b/.test(l)), broken?.filter((l) => /\bI20\b/.test(l)).slice(0, 3).join(' | '));
	// (A report, not a check, while it only watches (the invariants' breaches too): each finding is a place where today's app and the rulebook differ, for steps 6-7 to settle; all of them in xr-rules-<device>.json.)
	console.log(`RULEBOOK (watching): ${broken?.length ?? 0} findings${broken?.length ? `: ${[...new Set(broken.map((l) => l.replace(/^[0-9.]+ s  /, '').replace(/[0-9.]+ (s|cm)/g, 'n $1')))].join(' | ')}` : ''}`);
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(results.join('\n'));
await browser.close();
server.close();
process.exitCode = results.some((r) => r.startsWith('FAIL')) ? 1 : 0;
