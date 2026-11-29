// Random-input testing (docs/INTERACTION_RULES.md §16.4, §17 step 5): long
// seeded random input in the emulated headset (Meta's IWER), with the
// rulebook's invariants checked every frame (js/interaction-check.js, ?rules).
//   node scripts/xr-fuzz.js                 60 s of the app's time, seed 1
//   XR_FUZZ_SECONDS=600 XR_FUZZ_SEED=7 node scripts/xr-fuzz.js   (the nightly run: 10 minutes)
//   XR_FUZZ_BREAK=block node scripts/xr-fuzz.js   (a rule broken on purpose: the run must catch it)
// XR_OUT (default test-output), XR_PORT, XR_DEVICE (metaQuest2) as for scripts/xr-test.js.
//
// The input is driven inside the session's own frame loop, so it is the same,
// frame by frame, for one seed: hand and controller moves (biased towards the
// edges: the tools' reach and selection, the keys, the doors, the model, the
// plinth's edge), presses (trigger, grip, A, B, the sticks), pinches and closed
// hands, tracking lost and found (sometimes with a press held through it), a hand frozen, a hand reported in the wrong
// place for 1-30 frames (at the other hand's, or before the eyes: S12), controllers ↔ hands, Meta's
// menu, recentres, presses aimed at Walk in →, the levels, ← Back and the
// rooms (so the place changes), and slow frames (100-300 ms). No press lasts
// longer than 30 s. The app's clock runs on fixed steps (1/72 s, or the slow
// frame's), not the machine's, so a slow machine only takes longer.
//
// Every invariant breach is printed. The known violations still open (the
// rulebook's §17, step 3: closed by steps 7-8) are counted apart and do not
// fail the run; any other breach does, and the run saves its recordings
// (fuzz-<seed>-<session>.json, one per session: replay one with
// scripts/xr-replay.js) and its log. A held ← Back or B / Y at the scale model
// leaves VR: the run enters again and goes on. The wall clock still reaches
// the app in a few places (freshness, put-down), so a seed is near, not
// exactly, the same run twice: the recordings are the exact ones.

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './serve.js';

const root = path.resolve(import.meta.dirname, '..');
const SECONDS = Number(process.env.XR_FUZZ_SECONDS) || 60, SEED = Number(process.env.XR_FUZZ_SEED) || 1, BREAK = process.env.XR_FUZZ_BREAK || '';
const out = path.resolve(root, process.env.XR_OUT || 'test-output');
fs.mkdirSync(out, { recursive: true });
const PORT = Number(process.env.XR_PORT) || 8132, DEVICE = process.env.XR_DEVICE || 'metaQuest2';
const home = 'examples/example-home.sh3d';

// The breaches still open, each with its cause, until the rulebook's plan closes it (§17: step 3's known
// violations V1-V3, and what these runs found). Each matches one invariant and only the breaches whose words
// (and phase, where given) fit, so a new cause of the same invariant still fails the run. Counted, not failed;
// remove a line when its step lands.
const KNOWN = [
	{ id: 'I2', why: /cm from the eyes/, cause: 'V2: keys or tools 19-29 cm from the eyes (step 7)' },
	{ id: 'I12', why: /the card moved/, phase: 'card', cause: 'the open card moved 6.6 cm just after a fingertip touched it, at the scale model: not yet diagnosed. To reproduce: XR_FUZZ_SEED=2, at 27.5 s of the app\'s time, bare hands, "L free → touching" on the card (step 8)' },
];
const knownOf = (b) => KNOWN.find((k) => k.id === b.id && k.why.test(b.why) && (!k.phase || k.phase === b.where?.phase));

// Broken on purpose (XR_FUZZ_BREAK), to prove the run catches a broken rule.
const BREAKS = {
	// A press held through Meta's menu or a tracking loss is no longer blocked (S5, S6): I14 must fire.
	block: 'window.__casawalk.xr.input.block = () => {};',
};
if (BREAK && !BREAKS[BREAK]) { console.error(`XR_FUZZ_BREAK: one of ${Object.keys(BREAKS).join(', ')}`); process.exit(2); }

const server = await startServer(PORT);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-audio-output'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript({ path: path.join(root, 'node_modules/iwer/build/iwer.min.js') });
await page.addInitScript(({ name, seed, seconds }) => {
	const d = new IWER.XRDevice(IWER[name]);
	d.stereoEnabled = false;
	d.installRuntime({ forceInstall: true });
	window.__device = d;
	// The seeded random numbers (mulberry32): the same seed, the same input, frame by frame.
	let s = seed >>> 0;
	const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
	const between = (a, b) => a + (b - a) * rnd(), pick = (list) => list[Math.floor(rnd() * list.length)];
	/** One of the weighted choices { name: weight }. */
	const choose = (w) => { let r = rnd() * Object.values(w).reduce((a, b) => a + b, 0); for (const [k, v] of Object.entries(w)) if ((r -= v) < 0) return k; return Object.keys(w)[0]; };
	const smooth = (t) => t * t * (3 - 2 * t);

	// The hands tremble as real ones do (scripts/xr-test.js: a hand perfectly still counts as frozen), except a frozen one.
	let frozen = { left: false, right: false }, parity = 0;
	const was = { left: 0, right: 0 }, wasC = { left: 0, right: 0 };
	const tremble = () => { parity++; const n = (parity % 2 ? 1 : -1) * 0.75e-4; for (const side of ['left', 'right']) { d.controllers[side].position.x += n / 4 - wasC[side]; wasC[side] = n / 4; if (frozen[side]) continue; d.hands[side].position.x += n - was[side]; was[side] = n; } };

	const fz = window.__fuzz = { on: false, T: 0, frames: 0, slow: 0, done: false, events: {}, seconds };
	const note = (what) => { fz.events[what] = (fz.events[what] ?? 0) + 1; };
	let V, Q, M, X; // (three.js's classes and the app, once the session runs)

	/** A point near something worth reaching (world), at a distance from it often near a rule's edge. */
	const target = () => {
		const x = X, kind = choose({ tool: 4, wristKey: 2, door: 2, model: 2, edge: 1, card: 1, body: 2 });
		let p = null;
		if (kind === 'tool') p = pick(x.fan.slots).object.getWorldPosition(new V());
		else if (kind === 'wristKey') p = pick(Object.values(x.ui.wrist.keys)).group.getWorldPosition(new V());
		else if (kind === 'door' && x.modes.dollhouse.doors) p = pick(x.modes.dollhouse.doors.list).group.getWorldPosition(new V());
		else if (kind === 'model' && x.mode === 'dollhouse') p = x.modes.dollhouse.modelBox().getCenter(new V());
		else if (kind === 'edge' && x.mode === 'dollhouse') p = x.stage.localToWorld(new V(between(-0.4, 0.4), x.plinthH, -(x.plinthDistance - x.plinthSize.D / 2)));
		else if (kind === 'card' && x.menu?.mesh) p = x.menu.mesh.getWorldPosition(new V());
		const head = x.headWorld();
		p ??= head.clone().add(new V(between(-0.6, 0.6), between(-0.8, 0.1), between(-0.7, 0.1)));
		// The distance from it: on it, at the selection's 12.5 cm, the reach's 25 / 35 cm, or anywhere near.
		const r = pick([between(0, 0.03), between(0.11, 0.145), between(0.23, 0.27), between(0.33, 0.37), between(0, 0.5)]);
		return p.add(new V(between(-1, 1), between(-1, 1), between(-1, 1)).normalize().multiplyScalar(r));
	};
	/** The device's pose (rig space) that puts a source at world point p, pointing at world point at. */
	const poseAt = (p, at) => {
		const x = X; x.rig.updateMatrixWorld(true);
		const lp = x.rig.worldToLocal(p.clone()), la = x.rig.worldToLocal(at.clone());
		const q = new Q().setFromRotationMatrix(new M().lookAt(lp, la, new V(0, 1, 0)));
		return { p: lp, q };
	};

	// Each actor (the head, each hand, the system) runs one action at a time; an action is a step function over its time.
	const actors = { head: null, left: null, right: null, system: null };
	const held = { left: new Set(), right: new Set() }; // (what a hand holds down: let go at the action's end, and at the run's)
	const BUTTON = { trigger: 'trigger', grip: 'squeeze', a: 'a-button', b: 'b-button', stick: 'thumbstick' };
	const press = (side, b, v) => {
		const c = d.controllers[side], id = b === 'a' ? (side === 'left' ? 'x-button' : 'a-button') : b === 'b' ? (side === 'left' ? 'y-button' : 'b-button') : BUTTON[b];
		c.updateButtonValue(id, v);
		if (v) held[side].add(id); else held[side].delete(id);
	};
	const letGo = (side) => { for (const id of held[side]) d.controllers[side].updateButtonValue(id, 0); held[side].clear(); d.hands[side].updatePinchValue(0); d.hands[side].poseId = 'default'; d.controllers[side].updateAxes('thumbstick', 0, 0); };
	const glide = (dev, to, dur) => { const p0 = dev.position.clone ? dev.position.clone() : { x: dev.position.x, y: dev.position.y, z: dev.position.z }, q0 = [dev.quaternion.x, dev.quaternion.y, dev.quaternion.z, dev.quaternion.w]; const qa = new Q(...q0); return (k) => { const e = smooth(k); dev.position.set(p0.x + (to.p.x - p0.x) * e, p0.y + (to.p.y - p0.y) * e, p0.z + (to.p.z - p0.z) * e); const q = qa.clone().slerp(to.q, e); dev.quaternion.set(q.x, q.y, q.z, q.w); }; };

	const handAction = (side) => {
		const x = X, kind = choose({ move: 6, press: 4, act: 2, stick: 1, lose: 1, loseHeld: 1, freeze: 1, teleport: 1, rest: 2 });
		note(`${side} ${kind}`);
		const dur = kind === 'rest' ? between(0.2, 2) : kind === 'lose' ? pick([between(0.1, 0.5), between(1, 3), between(0.1, 3)]) : kind === 'freeze' ? between(0.2, 2) : between(0.2, 1.5);
		const head = x.headWorld();
		if (kind === 'move' || kind === 'press') {
			const p = target(), to = poseAt(p, p.clone().add(p.clone().sub(head).setY(0).normalize())); // (pointing away from the eyes, as a reaching hand does)
			const moves = [glide(d.controllers[side], to, dur), glide(d.hands[side], to, dur)];
			const b = kind === 'press' ? pick(['trigger', 'trigger', 'grip', 'grip', 'a', 'b', 'stick', 'pinch', 'fist']) : null, at = between(0, 0.9), hold = pick([between(0.05, 0.3), between(0.3, 2), between(2, 6)]);
			return { dur: Math.max(dur, at * dur + hold), step: (t, k) => {
				for (const m of moves) m(Math.min(1, t / dur));
				if (!b) return;
				const on = t >= at * dur && t < at * dur + hold;
				if (b === 'pinch') d.hands[side].updatePinchValue(on ? 1 : 0);
				else if (b === 'fist') d.hands[side].poseId = on ? 'fist' : 'default';
				else press(side, b, on ? 1 : 0);
			} };
		}
		if (kind === 'act') { // (a press aimed at Walk in →, a level, ← Back or a room: the place changes)
			const what = choose({ in: 2, level: 1, back: 2, room: 2, settings: 1 });
			note(`act ${what}`);
			let p = null;
			if (what === 'in' || what === 'level') { const k = x.modes.dollhouse.doors?.list.filter((k) => k.group.visible && (what === 'in' ? k.slot === 'in' : k.slot.startsWith('level'))); if (k?.length) p = pick(k).group.getWorldPosition(new V()); }
			else if (what === 'back' || what === 'settings') p = x.ui.wrist.keys[what].group.getWorldPosition(new V());
			else if (x.mode === 'dollhouse') { const b = x.modes.dollhouse.modelBox(), c = b.getCenter(new V()); p = c.set(between(b.min.x, b.max.x), b.min.y + 0.01, between(b.min.z, b.max.z)); }
			if (!p) return { dur: 0.1, step: () => {} };
			const from = head.clone().lerp(p, 0.4).add(new V(side === 'left' ? -0.1 : 0.1, -0.15, 0)), to = poseAt(from, p);
			const moves = [glide(d.controllers[side], to, 0.3), glide(d.hands[side], to, 0.3)], hold = what === 'back' ? between(0.8, 1.4) : between(0.05, 0.3);
			return { dur: 0.3 + hold + 0.1, step: (t) => { for (const m of moves) m(Math.min(1, t / 0.3)); const on = t >= 0.3 && t < 0.3 + hold; press(side, 'trigger', on ? 1 : 0); d.hands[side].updatePinchValue(on ? 1 : 0); } };
		}
		if (kind === 'stick') { const ax = [between(-1, 1), between(-1, 1)]; return { dur, step: (t) => d.controllers[side].updateAxes('thumbstick', ...ax) }; }
		if (kind === 'loseHeld') { // (a press held through a tracking loss and after it: back, it must wait to be let go, never act; S5, I14)
			const b = pick(['trigger', 'trigger', 'grip', 'a', 'b']), gone = between(0.1, 1), after = between(0.3, 1.5);
			const set = (on) => { d.controllers[side].connected = on; d.hands[side].connected = on; };
			return { dur: 0.2 + gone + after, step: (t) => { press(side, b, 1); d.hands[side].updatePinchValue(1); set(!(t >= 0.2 && t < 0.2 + gone)); }, end: () => set(true) };
		}
		if (kind === 'lose') { d.controllers[side].connected = false; d.hands[side].connected = false; return { dur, step: () => {}, end: () => { d.controllers[side].connected = true; d.hands[side].connected = true; } }; }
		if (kind === 'freeze') { frozen[side] = true; return { dur, step: () => {}, end: () => { frozen[side] = false; } }; }
		if (kind === 'teleport') { // (S12, build 326's B1 and B2: the bare hand reported in the wrong place, at the other hand's or 12 cm before the eyes, for 1-30 frames, then back)
			const where = choose({ other: 2, face: 1 }), n = Math.round(between(1, 30)), h = d.hands[side], o = d.hands[side === 'left' ? 'right' : 'left'];
			const saved = { x: h.position.x, y: h.position.y, z: h.position.z }, back = () => h.position.set(saved.x, saved.y, saved.z);
			note(`teleport ${where} ${n} frames`);
			let left = n;
			return { dur: n / 72 + 0.3, step: () => {
				if (left-- <= 0) return back();
				if (where === 'other') h.position.set(o.position.x, o.position.y, o.position.z);
				else { const e = X.headWorld(), a = poseAt(e.clone().add(new V(0, -0.05, -0.12)), e).p; h.position.set(a.x, a.y, a.z); }
			}, end: back };
		}
		return { dur, step: () => {} };
	};
	const headAction = () => {
		const dur = between(0.5, 3), yaw = between(-1, 1) * pick([0.3, 1.0]), pitch = between(-0.7, 0.15), p = { x: between(-0.15, 0.15), y: 1.6 + between(-0.1, 0.05), z: between(-0.15, 0.1) };
		const q = new Q().setFromEuler(new (X.rig.rotation.constructor)(pitch, yaw, 0, 'YXZ'));
		const m = glide(d, { p, q }, dur);
		return { dur, step: (t) => m(Math.min(1, t / dur)) };
	};
	const systemAction = () => {
		const kind = choose({ wait: 10, switch: 2, cover: 1, recentre: 1, slow: 2 });
		note(`system ${kind}`);
		if (kind === 'switch') { d.primaryInputMode = d.primaryInputMode === 'hand' ? 'controller' : 'hand'; return { dur: between(1, 4), step: () => {} }; }
		if (kind === 'cover') { d.updateVisibilityState(pick(['visible-blurred', 'hidden'])); return { dur: between(0.3, 3), step: () => {}, end: () => d.updateVisibilityState('visible') }; }
		if (kind === 'recentre') { d.recenter(); return { dur: between(0.5, 2), step: () => {} }; }
		if (kind === 'slow') { fz.slow = Math.round(between(2, 12)); return { dur: 0.5, step: () => {} }; }
		return { dur: between(1, 5), step: () => {} };
	};
	const make = { head: headAction, left: () => handAction('left'), right: () => handAction('right'), system: systemAction };

	/** One frame of input (before the app's own frame). T: the app's seconds since the run began. */
	const drive = (T) => {
		for (const name of Object.keys(actors)) {
			let a = actors[name];
			if (a && T - a.from >= Math.min(a.dur, 30)) { a.step(a.dur); a.end?.(); if (name === 'left' || name === 'right') letGo(name); a = actors[name] = null; }
			if (!a) { a = actors[name] = make[name](); a.from = T; }
			a.step(T - a.from);
		}
	};
	const finish = () => { for (const side of ['left', 'right']) { letGo(side); frozen[side] = false; d.controllers[side].connected = d.hands[side].connected = true; } d.updateVisibilityState('visible'); fz.done = true; };

	// The app's clock: fixed steps (1/72 s; 100-300 ms while slow frames run), whatever the machine's frames take.
	let last = null;
	const request = navigator.xr.requestSession.bind(navigator.xr);
	navigator.xr.requestSession = async (...args) => {
		const session = await request(...args), raf = session.requestAnimationFrame.bind(session);
		session.requestAnimationFrame = (cb) => raf((t, frame) => {
			let step = 1000 / 72;
			if (fz.on && !fz.done) {
				if (fz.slow > 0) { step = between(100, 300); fz.slow--; note('slow frame'); }
				fz.T += step / 1000; fz.frames++;
				if (fz.T >= fz.seconds) finish(); else drive(fz.T);
			}
			tremble(); // (after the moves: a move that has arrived sets its pose every frame, and would otherwise hold it perfectly still, as no real hand or controller is)
			last = (last ?? t) + step;
			cb(last, frame);
		});
		return session;
	};
	/** Starts the random input (once the session runs and the place has shown). */
	fz.start = async () => {
		const THREE = await import('three');
		V = THREE.Vector3; Q = THREE.Quaternion; M = THREE.Matrix4; X = window.__casawalk.xr;
		fz.on = true;
	};
	/** The zero checks' hooks: before the first Enter VR, so its own dark counts too. */
	fz.hook = () => {
		X = window.__casawalk.xr;
		// Zero checks beside the invariants (the Lead's and the Designer's conditions on I11 under the veil, 28 Nov):
		// the doors take nothing while a move or the pause runs (their keys never run: no laser, touch or press), and
		// the first frame the veil lets anything through at the scale model shows them in their place, not gliding.
		const z = fz.zero = { inertRuns: 0, cleared: 0, clearedBad: [] }, d = X.modes.dollhouse, pad = d.doors.update.bind(d.doors);
		d.doors.update = (...a) => { if (X.layerFx) z.inertRuns++; return pad(...a); };
		let veiled = false;
		const watch = X.rules.update.bind(X.rules);
		X.rules.update = (dt) => {
			watch(dt);
			const now = X.veil.opaque();
			if (veiled && !now && X.mode === 'dollhouse') { z.cleared++; if (d.doorGlide || !d.doorsInside(X.headWorld())) z.clearedBad.push(+X.rules.t.toFixed(2)); }
			veiled = now;
		};
	};
}, { name: DEVICE, seed: SEED, seconds: SECONDS });

let code = 1;
try {
	await page.goto(`http://localhost:${PORT}/?test&rules&record&model=${encodeURIComponent(home)}`);
	await page.waitForFunction(() => window.__casawalk?.ready, null, { timeout: 60000 });
	const enter = async () => {
		await page.locator('#xr-buttons button', { hasText: 'Enter VR' }).click();
		// (The pause's tips stay on, so the dark lasts a tip's reading time on the fixed clock: at least 4.5 s, about 330 of the emulator's slow frames.)
		await page.waitForFunction(() => window.__casawalk.xr.session && window.__casawalk.xr.mode && !window.__casawalk.xr.layerFx, null, { timeout: 180000, polling: 500 });
	};
	await page.evaluate(() => window.__fuzz.hook());
	await enter();
	if (BREAK) { await page.evaluate(BREAKS[BREAK]); console.log(`Broken on purpose: ${BREAK}`); }
	await page.evaluate(() => window.__fuzz.start());
	console.log(`Fuzzing ${SECONDS} s of the app's time, seed ${SEED}, ${DEVICE}, ${home}`);
	const began = Date.now(), deadline = began + Math.max(120000, SECONDS * 20000), recs = [];
	// Until the app's time is up: a session left (← Back held at the scale model, B / Y held) is entered again,
	// its recording kept (the app's frames, and so the random input, wait while out of VR).
	while (!(await page.evaluate(() => window.__fuzz.done))) {
		if (Date.now() > deadline) throw new Error(`timed out at the app's ${await page.evaluate(() => window.__fuzz.T.toFixed(1))} s`);
		if (!(await page.evaluate(() => !!window.__casawalk.xr.session))) {
			recs.push(await page.evaluate(() => window.__casawalk.xr.recorder.result ?? null));
			await page.waitForTimeout(300);
			await enter();
		}
		await page.waitForTimeout(500);
	}
	const res = await page.evaluate(() => {
		const x = window.__casawalk.xr, r = x.rules, f = window.__fuzz;
		return { frames: f.frames, events: f.events, zero: f.zero, taken: { ...x.fan.taken, last: x.fan.takes.filter((t) => !t.still || (!t.swap && t.name !== t.selected)).slice(-3) }, breaches: r.breaches.map((b) => ({ t: +b.t.toFixed(2), id: b.id, why: b.why, before: b.before, where: b.where })), broken: [...r.broken], mode: x.mode, clock: x.clock, presence: r.presence ? { counts: r.presence.counts, acted: r.presence.acted, lines: r.presence.lines.slice(0, 40) } : null, areas: r.areaWatch ? { frames: r.areaWatch.frames, counts: r.areaWatch.counts, inCentre: r.areaWatch.inCentre, i5: r.areaWatch.i5, lines: r.areaWatch.lines.slice(0, 10) } : null };
	});
	await page.screenshot({ path: path.join(out, `fuzz-${SEED}-last.png`) });
	recs.push(await page.evaluate(() => { const x = window.__casawalk.xr; x.recorder.end(); return x.recorder.result; }));
	await page.evaluate(() => window.__casawalk.xr.end());

	console.log(`${res.frames} frames in ${((Date.now() - began) / 1000).toFixed(0)} s, ${recs.length} session${recs.length > 1 ? 's' : ''}; ended at the ${res.mode === 'walk' ? 'inside' : 'scale model'}`);
	console.log(`Frame times held (S11): ${JSON.stringify({ ...res.clock, where: undefined })}`);
	if (res.clock.elsewhere) { console.log(`FAIL: a frame time stepped back outside Enter VR: ${JSON.stringify(res.clock.where)}`); }
	const zeroBad = res.zero.inertRuns > 0 || res.zero.clearedBad.length > 0;
	const stale = res.broken.filter((l) => / while (absent|arriving)\b/.test(l) && !/ {2}I[0-9]+ /.test(l)); // (7(g): nothing acts for a hand absent or arriving: §12.1, the stale-input class)
	console.log(`${stale.length ? 'FAIL' : 'Zero'}: acting for a hand absent or arriving: ${stale.length}${stale.length ? ` (${stale.slice(0, 3).join(' | ')})` : ''}`);
	const both = res.broken.filter((l) => / at once$/.test(l)); // (one press, one owner: never holding and aiming, grabbing..., the pause included)
	console.log(`${both.length ? 'FAIL' : 'Zero'}: a hand doing two things at once: ${both.length}${both.length ? ` (${both.slice(0, 3).join(' | ')})` : ''}`);
	const takeBad = res.taken.wrong > 0 || res.broken.some((l) => /[a-z]+ → holding/.test(l) && !/ {2}I[0-9]+ /.test(l)); // (C5.3: a take of a tool not selected, or while the tools move, or a change into holding the table refuses)
	console.log(`${takeBad ? 'FAIL' : 'Zero'}: ${res.taken.all ? '' : '(no take at this seed: the check proves nothing here) '}of ${res.taken.all} takes, ${res.taken.wrong} of a tool not selected or while the tools moved${res.taken.last.length ? ` (${JSON.stringify(res.taken.last)})` : ''}; refused changes into holding: ${res.broken.filter((l) => /→ holding/.test(l) && !/ {2}I[0-9]+ /.test(l)).length}`);
	console.log(`${zeroBad ? 'FAIL' : 'Zero'}: the doors' keys ran during a move or the pause ${res.zero.inertRuns} times; the veil cleared at the scale model ${res.zero.cleared} times, the doors gliding or outside the bands on the first visible frame ${res.zero.clearedBad.length} times${res.zero.clearedBad.length ? ` (at ${res.zero.clearedBad.join(', ')} s)` : ''}`);
	if (res.presence) console.log(`Presence (P1, watching only, not a check): ${res.presence.acted} actions reported; ${JSON.stringify(res.presence.counts)}${res.presence.lines.length ? `; first: ${res.presence.lines.slice(0, 3).join(' | ')}` : ''}`);
	if (res.areas) console.log(`Areas (P9 step 1, watching only, not a check): frames ${JSON.stringify(res.areas.frames)}; ride/wait differs ${JSON.stringify(res.areas.counts)}; today inside the new centre ${JSON.stringify(res.areas.inCentre)}; one model's own I5 ${JSON.stringify(res.areas.i5)}`);
	console.log(`What the input did: ${Object.entries(res.events).sort().map(([k, v]) => `${k} ${v}`).join(', ')}`);
	const byCause = new Map(); // (a known cause, or the invariant's id for the breaches no known cause fits)
	for (const b of res.breaches) { const key = knownOf(b) ?? b.id; if (!byCause.has(key)) byCause.set(key, []); byCause.get(key).push(b); }
	const unknown = [...byCause.keys()].filter((k) => typeof k === 'string');
	for (const [k, list] of byCause) {
		const known = typeof k !== 'string';
		console.log(`${known ? 'KNOWN' : 'BREACH'}  ${known ? k.id : k}: ${list.length} time${list.length > 1 ? 's' : ''}${known ? ` (${k.cause})` : ''}`);
		for (const b of list.slice(0, 3)) console.log(`    at ${b.t} s${b.where?.phase && b.where.phase !== 'normal' ? `, ${b.where.phase}` : ''}: ${b.why}`);
	}
	const refused = res.broken.filter((l) => !/ {2}I[0-9]+ /.test(l));
	if (refused.length) console.log(`Refused changes (the table's, not invariants): ${refused.length}; first: ${refused.slice(0, 3).join(' | ')}`);
	if (unknown.length || res.clock.elsewhere || zeroBad || takeBad || stale.length || both.length) {
		const files = recs.map((rec, i) => { const f = path.join(out, `fuzz-${SEED}-${i + 1}.json`); if (rec) fs.writeFileSync(f, JSON.stringify(rec)); return rec ? path.relative(root, f) : null; }).filter(Boolean);
		fs.writeFileSync(path.join(out, `fuzz-${SEED}-log.txt`), JSON.stringify(res, null, 1));
		console.log(`FAIL: ${[...unknown, ...(res.clock.elsewhere ? ['S11 clock'] : []), ...(zeroBad ? ['the doors under the veil'] : []), ...(takeBad ? ['C5.3 takes'] : []), ...(stale.length ? ['acting while absent or arriving'] : []), ...(both.length ? ['two things at once'] : [])].join(', ')}. Saved ${files.join(', ')} (one per session: node scripts/xr-replay.js <file>) and the log.`);
	} else {
		console.log(`PASS: no breach beyond the known ones (seed ${SEED}).`);
		code = 0;
	}
	if (errors.length) { console.log(`page errors: ${errors.slice(0, 3).join(' | ')}`); code = 1; }
} finally {
	await browser.close();
	server.close();
}
process.exitCode = code;
