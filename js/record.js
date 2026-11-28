// Recording and replay of the headset's input (docs/INTERACTION_RULES.md
// §16.3, §17 step 4), for development only: with ?record (js/dev.js) each
// frame's raw input is kept from Enter VR to leaving, at most RECORD.MAX
// seconds or RECORD.BYTES of input (the oldest go first: about 2 minutes with
// bare hands, 8 with controllers), and the page offers it as a file after
// leaving VR (js/page/session-log.js), written frame by frame (parts()), never
// as one string. A recording holds poses, buttons and times only: no image,
// no file content.
//
// In memory each frame is packed (pack()): its times as they were (64 bits),
// its numbers in one Float32Array (exact for the values kept, rounded to
// 0.00001 m and under about 128 m: everything recorded is in the headset's
// tracking space, a play area, never the home's world), and its
// sources' unchanging details (an id, a bare hand or not, handedness,
// profiles, ray mode, the gamepad's and the hand's sizes) as one shared
// object per kind. A bare-hand frame is about 2 KB; as plain arrays it was
// about ten times that (the Tester's finding: 10 minutes of bare hands would
// not fit a Quest 2's tab, nor its file one string).
//
// One frame (Recorder.capture, at the start of js/xr.js update, before
// anything reads input): its time step, the wall clock, whether Meta's menu
// covers the session, a recentre, the head (camera.matrix, rig space, and the
// frame's viewer pose), and
// per input entry its source (an id per connection, a bare hand or not, its
// handedness, profiles and ray mode), the ray and grip matrices (and
// whether each is shown), whether its position is only estimated (out of sight), its
// gamepad (buttons as [pressed, touched, value], axes) and a bare hand's
// joints (position, quaternion and radius each; null: not tracked).
//
// The Player puts a recording back into the same build, frame by frame,
// from the session's first frame (so the app starts where the recording
// did: Enter VR resets everything but the remembered settings). Each frame
// it stands in for the headset: the sources (a stand-in per recorded
// connection, announced with the same 'connected' and 'disconnected' events
// three.js sends; the real sources' events are held back), the matrices,
// the gamepads, the frame's pose queries (out of sight; the viewer pose),
// the covered state, the time step, and performance.now (the recorded wall
// clock, plus the real time since the frame began). The emulator replays a
// recording with the rulebook's invariants on (scripts/xr-test.js, and
// scripts/xr-replay.js for a file from the headset): the same input gives
// the same state changes, so a glitch seen once becomes a test.

import { SETTINGS, readSetting } from './settings.js';

export const RECORD = { VERSION: 1, MAX: 600, RING: 60, BYTES: 20 * 2 ** 20 }; // (the file's format; seconds kept with ?record; seconds kept for the report with ?rules alone, §16.3b; the most input kept, packed, bytes)
export const FRAME_OVER = 120; // (a packed frame's own object, its times and flags, about: bytes)

const r5 = (v) => Math.round(v * 1e5) / 1e5; // (0.01 mm, 0.00001 of a radian or a button's travel: below any rule's measure)
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); // (the replay's stand-in poses: js/xr-input.js reads only emulatedPosition)
const BTN = (b) => [b.pressed ? 1 : 0, b.touched ? 1 : 0, r5(b.value ?? 0)];

/** Whether the XR frame reports source's grip as only estimated (js/xr-input.js poseEstimated, read the same way). */
function estimated(xr, source) {
	const frame = xr.renderer.xr.getFrame?.(), ref = frame ? xr.renderer.xr.getReferenceSpace?.() : null;
	if (!frame || !ref || !source?.gripSpace) return false;
	try { return !!frame.getPose(source.gripSpace, ref)?.emulatedPosition; } catch { return false; }
}

export class Recorder {
	/** xr: the XRExperience. seconds: how much is kept (RECORD.MAX with ?record, RECORD.RING for the report alone). */
	constructor(xr, { seconds = RECORD.MAX, bytes = RECORD.BYTES } = {}) {
		this.xr = xr;
		this.seconds = seconds;
		this.budget = bytes;
		this.frames = []; // (packed: pack())
		this.bytes = 0;
		this.kinds = new Map(); // (a source's unchanging details, one shared object per kind: pack())
		this.on = false;
		this.t = 0;
		this.ids = new WeakMap(); // (a source object → its connection id)
		this.nextId = 1;
		this.wasRecentre = false;
		this.kept = null; // (the last session's recording, packed, from end() to the next begin())
		this.decoded = null;
	}

	/** Enter VR: a new recording, with the remembered settings it starts from (the main hand, units, sound, the view). */
	begin() { this.frames = []; this.bytes = 0; this.kinds.clear(); this.kept = this.decoded = null; this.on = true; this.t = 0; this.wasRecentre = false; this.settings = Object.fromEntries(Object.keys(SETTINGS).map((n) => [n, readSetting(n)])); }

	/** Leaving VR (before the rulebook's watch forgets the session: js/xr.js endingParts): the recording stops, kept for the page and the tests. */
	end() {
		if (this.on) this.kept = { seconds: r5(this.t), settings: this.settings ?? {}, rules: this.rulesNow(), frames: this.frames };
		this.frames = []; this.bytes = 0; this.on = false;
	}

	/** The last session's recording as a file's contents (JSON-able; Recorder.file()'s), or undefined. Small recordings only (the tests, the emulator): the page saves with parts(). */
	get result() { return this.kept ? (this.decoded ??= this.whole(this.kept)) : undefined; }

	/** The last session's recording as a file, in parts (one string per frame): new Blob(parts()) never builds it as one string. */
	parts() { return this.kept ? fileParts(this.kept) : []; }

	/** The last `seconds` of this session's input so far, packed (a report's, js/report.js): its frames shared, nothing copied. */
	last(seconds) {
		const from = this.t - seconds;
		return { seconds: r5(Math.min(seconds, this.t)), settings: this.settings ?? {}, rules: null, frames: this.frames.filter((f) => f.at >= from) };
	}

	/** One frame's input, before anything reads it (js/xr.js update). */
	capture(dt) {
		if (!this.on) return;
		const xr = this.xr;
		this.t += dt;
		const recentre = !!xr.pendingRecentre && !this.wasRecentre; // (a recentre asked for since the last frame: the reset event, or Enter VR)
		this.wasRecentre = !!xr.pendingRecentre;
		const f = this.pack({ at: this.t, dt, now: performance.now() / 1000, // (times as they were: a rounded step would drift the replay's clock)
			hidden: !!xr.hidden, recentre,
			head: Array.from(xr.camera.matrix.elements, r5), view: xr.viewerMatrix?.() ? Array.from(xr.viewerMatrix().elements, r5) : null, src: xr.input.controllers.map((c) => this.source(c)) });
		this.frames.push(f);
		this.bytes += f.data.byteLength + FRAME_OVER;
		let drop = 0;
		while (drop < this.frames.length - 1 && (this.t - this.frames[drop].at > this.seconds || this.bytes > this.budget)) this.bytes -= this.frames[drop++].data.byteLength + FRAME_OVER;
		if (drop) this.frames.splice(0, drop);
	}

	/**
	 * One frame packed: its numbers in one Float32Array (the head, the view,
	 * then per source its ray and grip matrices with whether each is shown,
	 * estimated, the gamepad's buttons and axes, and a bare hand's shown flag
	 * and joints, NaN for a joint not tracked), its sources' details shared.
	 */
	pack(f) {
		const v = [...f.head, ...(f.view ?? [])];
		const kinds = f.src.map((s) => {
			if (!s) return null;
			v.push(...s.ray, ...s.grip, s.est ? 1 : 0);
			if (s.gp) { for (const b of s.gp.b) v.push(...b); v.push(...s.gp.ax); }
			const joints = s.j ? Object.keys(s.j) : null;
			if (s.j) { v.push(s.hv ? 1 : 0); for (const n of joints) v.push(...(s.j[n] ?? NO_JOINT)); }
			const kind = { id: s.id, hand: s.hand, hd: s.hd, prof: s.prof, mode: s.mode, nb: s.gp ? s.gp.b.length : -1, na: s.gp ? s.gp.ax.length : 0, joints };
			const key = JSON.stringify(kind);
			if (!this.kinds.has(key)) this.kinds.set(key, kind);
			return this.kinds.get(key);
		});
		return { at: f.at, dt: f.dt, now: f.now, hidden: f.hidden, recentre: f.recentre, view: !!f.view, kinds, data: Float32Array.from(v) };
	}

	/** One input entry this frame, or null (no source). */
	source(c) {
		const s = c.source;
		if (!s) return null;
		let id = this.ids.get(s);
		if (!id) { id = this.nextId++; this.ids.set(s, id); }
		const gp = s.gamepad, mat = (o) => [...Array.from(o.matrix.elements, r5), o.visible ? 1 : 0]; // (the matrix always, and whether it is shown: three.js hides a group with no pose, keeping its last matrix, and the app hides some itself)
		const out = { id, hand: !!s.hand, hd: s.handedness ?? null, prof: [...(s.profiles ?? [])], mode: s.targetRayMode ?? null,
			ray: mat(c.ray), grip: mat(c.grip), est: estimated(this.xr, s), gp: gp ? { b: Array.from(gp.buttons, BTN), ax: Array.from(gp.axes, r5) } : null };
		if (s.hand) {
			out.hv = !!c.hand.visible;
			out.j = {};
			for (const [name, j] of Object.entries(c.hand.joints ?? {})) out.j[name] = j.visible ? [...j.position.toArray(), ...j.quaternion.toArray(), j.jointRadius ?? 0].map(r5) : null;
		}
		return out;
	}

	/** What the rulebook's watch saw this session (for the replay to compare), or null. */
	rulesNow() {
		const rules = this.xr.rules;
		return rules ? { log: [...rules.log], broken: [...rules.broken] } : null;
	}

	/** The recording so far as a file's contents (JSON-able): its frames, and what the rulebook's watch saw. */
	file() { return this.whole({ seconds: r5(this.t), settings: this.settings ?? {}, rules: this.rulesNow(), frames: this.frames }); }

	/** A packed recording as a file's contents. */
	whole(k) { return { version: RECORD.VERSION, seconds: k.seconds, settings: k.settings, frames: k.frames.map(unpack), rules: k.rules }; }
}

const NO_JOINT = Array(8).fill(NaN);

/** A packed recording ({ seconds, settings, rules, frames }) as a file, in parts: one string per frame. */
export function fileParts(k) {
	const out = [`{"version":${RECORD.VERSION},"seconds":${k.seconds},"settings":${JSON.stringify(k.settings)},"rules":${JSON.stringify(k.rules)},"frames":[`];
	k.frames.forEach((f, i) => out.push((i ? ',' : '') + JSON.stringify(unpack(f))));
	out.push(']}');
	return out;
}

/** A packed frame (Recorder.pack) back as the file's frame: the same numbers, rounded as recorded. */
export function unpack(p) {
	const d = p.data;
	let k = 0;
	const take = (n) => { const out = new Array(n); for (let i = 0; i < n; i++) out[i] = r5(d[k++]); return out; };
	const head = take(16), view = p.view ? take(16) : null;
	const src = p.kinds.map((kind) => {
		if (!kind) return null;
		const out = { id: kind.id, hand: kind.hand, hd: kind.hd, prof: kind.prof, mode: kind.mode, ray: take(17), grip: take(17), est: d[k++] === 1, gp: null };
		if (kind.nb >= 0) { const b = []; for (let i = 0; i < kind.nb; i++) b.push(take(3)); out.gp = { b, ax: take(kind.na) }; }
		if (kind.joints) {
			out.hv = d[k++] === 1;
			out.j = {};
			for (const n of kind.joints) { const j = take(8); out.j[n] = Number.isNaN(j[0]) ? null : j; }
		}
		return out;
	});
	return { at: p.at, dt: p.dt, now: p.now, hidden: p.hidden, recentre: p.recentre, head, view, src };
}

export class Player {
	/** xr: the XRExperience; rec: a recording (Recorder.file()). onDone(): when its last frame has played. */
	constructor(xr, rec, onDone = null) {
		if (rec?.version !== RECORD.VERSION) throw new Error(`A recording of version ${rec?.version} (this build reads ${RECORD.VERSION})`);
		this.xr = xr;
		this.rec = rec;
		this.onDone = onDone;
		this.k = 0;
		this.stands = new Map(); // (connection id → its stand-in source)
		this.done = false;
		this.installed = false;
	}

	/** Takes the headset's place: the frame's pose queries, the clock, the real sources' events (until done()). */
	install() {
		const xr = this.xr, wx = xr.renderer.xr, player = this;
		this.realGetFrame = wx.getFrame;
		wx.getFrame = function () {
			const real = player.realGetFrame?.call(wx) ?? null;
			return {
				getPose: (space, ref) => (space?.replay ? { emulatedPosition: !!space.est, transform: { matrix: IDENTITY } } : real?.getPose(space, ref) ?? null), // (only emulatedPosition is read: js/xr-input.js poseEstimated; the matrices come from the recording itself)
				getViewerPose: (ref) => (player.view ? { transform: { matrix: new Float32Array(player.view) }, views: real?.getViewerPose?.(ref)?.views ?? [] } : null),
				getJointPose: (...a) => real?.getJointPose?.(...a) ?? null,
				session: real?.session ?? xr.session,
			};
		};
		this.ownNow = Object.hasOwn(performance, 'now') ? performance.now : null; // (put back as it was: usually the prototype's)
		const now = performance.now;
		this.realNow = () => now.call(performance);
		this.frameReal = this.realNow();
		this.clock = 0;
		performance.now = () => this.clock * 1000 + (this.realNow() - this.frameReal);
		this.realDispatch = xr.input.controllers.map((c) => {
			const own = c.ray.dispatchEvent.bind(c.ray);
			c.ray.dispatchEvent = (e) => { if ((e.type === 'connected' || e.type === 'disconnected') && !e.data?.replay) return; own(e); }; // (the real sources' comings and goings are held back)
			return own;
		});
		this.installed = true;
	}

	/** The headset back: the frame, the clock and the events as they were. */
	uninstall() {
		if (!this.installed) return;
		const xr = this.xr;
		xr.renderer.xr.getFrame = this.realGetFrame;
		if (this.ownNow) performance.now = this.ownNow; else delete performance.now;
		xr.input.controllers.forEach((c, i) => { c.ray.dispatchEvent = this.realDispatch[i]; });
		this.installed = false;
	}

	/** At the start of each frame (js/xr.js update): the next recorded frame put in place; returns its time step (dt when done). */
	step(dt) {
		if (this.done) return dt;
		if (!this.installed) this.install();
		const f = this.rec.frames[this.k++];
		if (!f) { this.finish(); return dt; }
		const xr = this.xr;
		this.frameReal = this.realNow();
		this.clock = f.now;
		this.view = f.view; // (the frame's own viewer pose, as WebXR gave it: js/xr.js viewerMatrix)
		xr.setHidden(f.hidden);
		if (f.recentre && xr.mode === 'dollhouse') xr.pendingRecentre = true;
		const cam = xr.camera;
		cam.matrix.fromArray(f.head);
		cam.matrix.decompose(cam.position, cam.quaternion, cam.scale);
		cam.matrixWorldNeedsUpdate = true;
		xr.input.controllers.forEach((c, i) => this.entry(c, i, f.src[i] ?? null));
		return f.dt;
	}

	/** One input entry: its connection, gamepad, matrices and joints as recorded. */
	entry(c, i, r) {
		const want = r ? this.stand(r) : null;
		if (c.source !== want) { // (a new connection, one gone, or the real source still there at the first frame)
			if (c.source) this.realDispatch[i]({ type: 'disconnected', data: { replay: true } });
			if (want) this.realDispatch[i]({ type: 'connected', data: want });
		}
		if (!r) return;
		const s = want;
		s.gripSpace.est = r.est;
		if (s.gamepad && r.gp) {
			r.gp.b.forEach(([p, t, v], k) => { const b = s.gamepad.buttons[k]; b.pressed = !!p; b.touched = !!t; b.value = v; });
			r.gp.ax.forEach((v, k) => { s.gamepad.axes[k] = v; });
		}
		const put = (o, m) => { o.visible = m[16] === 1; o.matrix.fromArray(m); o.matrix.decompose(o.position, o.quaternion, o.scale); o.matrixWorldNeedsUpdate = true; };
		put(c.ray, r.ray);
		put(c.grip, r.grip);
		if (r.hand) {
			c.hand.visible = r.hv;
			c.hand.joints ??= {};
			for (const [name, v] of Object.entries(r.j ?? {})) {
				let j = c.hand.joints[name];
				if (!j) { j = c.hand.joints[name] = new c.hand.constructor(); j.name = name; j.matrixAutoUpdate = false; j.visible = false; c.hand.add(j); } // (three.js makes a hand's joints on its first tracked frame: the same here)
				j.visible = !!v;
				if (v) { j.position.fromArray(v, 0); j.quaternion.fromArray(v, 3); j.jointRadius = v[7]; j.matrix.compose(j.position, j.quaternion, j.scale); j.matrixWorldNeedsUpdate = true; }
			}
		}
	}

	/** The stand-in source for recorded connection r (made once; its gamepad updated in place each frame). */
	stand(r) {
		let s = this.stands.get(r.id);
		if (!s) {
			s = { replay: true, handedness: r.hd, profiles: r.prof, targetRayMode: r.mode, hand: r.hand ? new Map() : null,
				gamepad: r.gp ? { buttons: r.gp.b.map(() => ({ pressed: false, touched: false, value: 0 })), axes: r.gp.ax.map(() => 0), mapping: 'xr-standard' } : null,
				gripSpace: { replay: true, est: false }, targetRaySpace: { replay: true } };
			this.stands.set(r.id, s);
		}
		return s;
	}

	/** The last frame played: the headset back, and onDone. */
	finish() {
		this.done = true;
		this.uninstall();
		this.onDone?.();
	}
}
