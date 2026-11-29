// The pause (the next-build asks, "Tip screens"; the code audit's step 2): it
// owns every move between places (Enter VR, Walk in, ← Back, leaving VR) and,
// while there is something left to learn, holds a short pause in the dark on
// the way: a floor ring, one short tip, and for the moves a looping hand.
//
//   Enter VR  the pause from the first frame (the void, the floor ring, the
//             "walk in" tip), until the scale-model room is ready (ready:
//             below); then a fade into it.
//   Walk in   the tunnel to black (or the model grows: WALK_IN_ZOOM), then
//             the pause with the room's name over the tip; the teleport tip
//             can be practised on the floor ring: the practice jump is the
//             step inside. With no tip left: the room's name for 1.5 s, after it.
//   ← Back    a fade; the grab tip while it is unlearnt and unseen this
//             session; then the home settles onto the plinth.
//   leaving   a gentle fade to white, then the page. Never a tip.
//
// Ready (the next-build asks §1, revised 27 Nov): the place has drawn behind
// the veil and each of its last 10 frames took at most 3.5 refresh intervals
// (about 49 ms at 72 Hz) and under 100 ms (a shader compile or a texture upload
// restarts the count). Steady, not fast: a home at 36 fps, or one mixing one-
// and two-refresh frames, is ready. At most 3 real seconds from its first
// draw, then it fades in anyway. Every move
// waits for it; with no tip left that is the plain fade's dark gap, and only
// past 0.3 s does the wait show the void, the rings and the place's name (the
// home's at Enter VR and ← Back, the room's at Walk in): never plain black.
//
// How long a tip shows (build 215's C9, the user's decision: Walk in was too
// fast to read the tip): from its words, 1.5 s to find it and focus plus 0.4
// s a word (about 150 a minute: careful reading, for a newcomer in VR), the
// room's name counted in, and never less than one demonstration loop plus 1.5
// s; and 2 s more (build 247's B8: the intro "could last one or two seconds
// more"): 3.5 s plus 0.4 s a word, at least 6.5 s: tipTime(). Counted from the moment it is fully shown; it then ends
// once the place is also ready. Doing the tip's move ends it from 0.8 s (it is
// learnt); Skip, a blue bar key that shows from 2.0 s, is the one way to skip
// it (build 326's D2: a stray press no longer skips it unseen). While the dark
// is up your hands, controllers and a held tool are drawn over it (D3). Nothing waits in the dark (build 247's C4: ?tipwait and its
// Skip tips key went), and nothing comes into the lit place either (build
// 326's D1, the user's option 1: the move cards of C4 went): a tip is over
// with its pause, learnt or not. The turn can be done in the pause: a flick
// swings the void 45°, and it is learnt.
//
// A tip is learnt once you have done its action (anywhere: note()); each
// shows at most once a session, learnt or not; each Enter VR starts fresh
// (nothing about tips is stored: the headset passes from person to person).
// A tip learnt with controllers is still shown once for bare hands. With no
// tip left a move is today's plain fade: no ring, no wait.
//
// The pause draws over the veil's dark (js/veil.js: renderOrder 1002; the
// tip, the ring, the hand and the practice arc are 1003): everything else,
// the main hand's keys, the tools and the lasers, stays hidden behind it. Timings are data
// (PAUSE); which tip is next is pure (nextTip), and so is "ready".

import * as THREE from 'three';
import { ease } from './tween.js';
import { Label } from './panel.js';
import { VOID } from './theme.js';
import { TIPS } from './xr-menus.js';
import { TipDemo, DEMO as TIP_DEMO } from './tip-demo.js';
import { handAimRay } from './gestures.js';
import { DEV, isOff } from './dev.js';
import { claim, isFresh } from './interaction.js'; // (the gate: the pause claims every trigger, §17 step 7(h))
import { KeyPad } from './keys.js';
import { DOOR_TYPE } from './dollhouse-doors.js'; // (Skip's word in Walk in →'s type: the Designer, after D2)

/** The pause's timings (seconds) and places (metres, degrees). */
export const PAUSE = {
	TIP_IN: 0.3, // the tip fades in, once the view is black
	SHOWN_BASE: 3.5, PER_WORD: 0.4, SHOWN_MIN: TIP_DEMO.LENGTH + 3.5, // a tip's time fully shown: 3.5 s + 0.4 s a word, at least a loop + 3.5 s (tipTime; build 247's B8: 2 s longer)
	LEARN_AFTER: 0.8, // doing the tip's move ends it from then on (learnt)
	SKIP_AFTER: 2.0, // Skip shows and can be pressed from then on (build 215's C9: 0.8 s let a moving hand skip it unseen; since build 326's D2 only the Skip key skips)
	TIP_OUT: 0.3, REVEAL: 0.2, // the tip fades out, then the place fades in
	CHOOSE_WAIT: 0.3, // Enter VR: the tip is chosen once the head has a pose and a controller is in, or this long after the pose (bare hands)
	READY_LIMIT: 3, READY_FRAMES: 10, READY_REFRESHES: 3.5, READY_SPIKE: 0.1, // ready: drawn once and the last 10 frames each at most 3.5 refreshes long, none 100 ms or more; never more than 3 s from the first draw
	GAP: 0.3, // with no tip, the dark gap a plain fade has anyway: only a longer wait shows the void, the rings and the place's name
	AHEAD: 1.4, BELOW: 10, NAME_ABOVE: 0.8, // the tip: 1.4 m ahead, its centre 10° below eye level; the room's name 0.8° above it
	// The tip's size (the UX review's S7): capitals 1.2° tall (29 mm at 1.4 m), never shrunk; the pill widens up to
	// 60 cm (the label's whole canvas: 768 px over 0.60 m), one line. The room's name above it: capitals 1.5°.
	TIP_H: 0.0875, TIP_PX: 53, NAME_H: 0.101,
	AWAY: 40, AWAY_FOR: 1, FOLLOW: 0.4, // turned more than 40° away for over 1 s: the tip glides back in front of you over 0.4 s
	// Skip (build 326's D2, the Designer's): one blue bar key, the same key as Walk in → ("Skip →": it takes you on into the place),
	// centred on the line ahead, 0.50 m from the eyes at 35° below, tilted 70° towards you; it fades in over 0.3 s at SKIP_AFTER.
	SKIP: { size: [0.20, 0.09], dist: 0.5, below: 35, tilt: 70, fade: 0.3, type: DOOR_TYPE }, // (its word drawn as Walk in →'s, the same bar: the Designer, after D2)
	// Skip's bar (build 345's D5): the tip's time, filling left to right at a steady pace from the tip fully shown; full and the
	// place not ready, it breathes. 0.17 m x 6 mm, its lower edge 8 mm over the key's, 1 mm before the face; the word up 5 mm.
	BAR: { size: [0.17, 0.006], above: 0.008, before: 0.001, track: 0.3, fill: 0.95, breathe: 0.55, wordUp: 0.005 },
	OVER_VEIL: 1003, // (build 326's D3: what is drawn over the pause's dark, the veil being 1002: js/veil.js)
	RINGS: [[0.75, 0.25]], // the floor rings round you: radius (m), opacity
	OUTER: 0.1, // the outer floor ring's opacity: it lies where the demonstration lands (demoReach), so the demo lands on a ring you can see
	DEMO_REACH: 2.5, // the demonstration lands this many times the eyes' height ahead, at least this far (m): above Skip as seen, for every height (the Designer, after D2)
	PRACTICE_SHOWN: 0.3, // the practice arc shown this long before letting go jumps (as inside)
};

/**
 * Stepping inside as a tunnel zoom (build 120, item 7; on since the user's word of 26 Nov 2026, made
 * subtle by the UX/UI Designer's M2): a dim closes in from the view's edge to a clear circle 60°
 * across on the landing spot (dimmed to half, never black: js/veil.js), and inside it the whole room
 * and the model scale up x1 -> x1.4 about that spot (smootherstep: a soft start and stop), then the
 * view fades to black on the dive chime's last ringing note. Off: the model grows (WALK_IN_GROW).
 */
export const WALK_IN_ZOOM = true;
/** Stepping inside without the tunnel: how long the model grows towards you (s), eased in and out, before the fade. */
export const WALK_IN_GROW = 1.3;
const ZOOM = { close: 0.5, from: 0.2, to: 1.3, x: 1.4, black: 1.25, end: 1.6 }; // (seconds, and the scale at the end)

/** How long a tip shows, fully visible (s), from its words and the room's name over it (build 215's C9). */
export function tipTime(words, name = '') {
	const n = `${name} ${words}`.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
	return Math.max(PAUSE.SHOWN_MIN, PAUSE.SHOWN_BASE + PAUSE.PER_WORD * n);
}

/** A tip's key in the session's record: its id and the input kind ('hands' | 'controllers'). */
export const tipKey = (id, kind) => `${id}:${kind}`;

/**
 * The tip to show for a transition ('enter' | 'in' | 'back'), or null: the
 * first in TIPS order not yet seen or learnt this session for this input kind
 * (store: the session's, js/session-store.js). all (?tips): every move shows
 * the next tip of all of them, in turn, never retiring one.
 */
export function nextTip(transition, store, kind, { all = false } = {}) {
	if (all) {
		const every = Object.values(TIPS).flat();
		return every[store.cycle++ % every.length];
	}
	const { seen, learnt } = store.tips;
	return (TIPS[transition] ?? []).find((t) => !seen.has(tipKey(t.id, kind)) && !learnt.has(tipKey(t.id, kind))) ?? null;
}

/**
 * Ready (pure): drawn at least once, and each of the last READY_FRAMES frames
 * took at most READY_REFRESHES refresh intervals (`interval`: the headset's,
 * 1/72 s if unknown) and less than READY_SPIKE. A frame of one, two or three
 * refreshes is steady (a home between 36 and 72 fps mixes them); a shader
 * compile or a texture upload is not, and restarts the count. (The frame clock
 * caps a frame at 0.1 s, so a longer spike reads 0.1.)
 */
export function isReady(frameTimes, interval = 1 / 72) {
	const n = PAUSE.READY_FRAMES;
	if (frameTimes.length < n) return false;
	const most = Math.min(PAUSE.READY_REFRESHES * interval, PAUSE.READY_SPIKE - 1e-9);
	return frameTimes.slice(-n).every((dt) => dt <= most);
}

/**
 * The practice arc (pure): from `origin` along `dir` (world), thrown at 6 m/s
 * under gravity, down to the floor at height floorY. Returns the points and
 * where it lands (null if it never comes down within 2 s).
 */
export function practiceArc(origin, dir, floorY, out = []) {
	const v = 6, g = 9.8, dt = 0.04;
	out.length = 0;
	const p = origin.clone(), vel = dir.clone().normalize().multiplyScalar(v);
	for (let t = 0; t < 2; t += dt) {
		out.push(p.clone());
		const next = p.clone().addScaledVector(vel, dt);
		next.y -= g * dt * dt / 2;
		vel.y -= g * dt;
		if (next.y <= floorY) {
			const k = (p.y - floorY) / (p.y - next.y);
			const land = p.clone().lerp(next, k);
			out.push(land.clone());
			return { points: out, land };
		}
		p.copy(next);
	}
	return { points: out, land: null };
}

export class Pause {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.fx = null; // the move between places in progress (was XRExperience.layerFx)
		this.tipsOn = !isOff('tips'); // (?off=tips, js/dev.js; the tests switch the tips off, but for their own checks)
		this.colour = 0x000000;
		// The pause's content lives in its own containers, attached only during the pause (the presence design's P2): one in
		// the rig (the tip, the floor rings, Skip) and one in the world (the practice arc, the demonstration hand). Detached,
		// nothing of it can be drawn, hit, lifted over the dark or leak into the lit place.
		this.layer = { rig: new THREE.Group(), world: new THREE.Group() };
		this.layer.rig.name = 'pause-layer'; this.layer.world.name = 'pause-layer-world';
		// The tip and the room's name over it, world-locked (in the rig).
		this.group = new THREE.Group();
		this.group.name = 'pause';
		this.group.visible = false;
		this.tipLabel = new Label({ height: PAUSE.TIP_H, px: PAUSE.TIP_PX });
		this.nameLabel = new Label({ height: PAUSE.NAME_H });
		for (const l of [this.tipLabel, this.nameLabel]) { l.mesh.renderOrder = 1004; l.mesh.material.depthTest = false; this.group.add(l.mesh); } // (over the practice arc and the looping hand: 1003)
		// The floor rings: lines, one draw call (opacity per vertex).
		this.floor = buildRings();
		this.layer.rig.add(this.group, this.floor);
		// The practice arc.
		this.arcPts = [];
		this.arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
			new THREE.LineBasicMaterial({ color: 0x4d8dff, depthTest: false, transparent: true }));
		this.arc.renderOrder = 1003;
		this.arc.frustumCulled = false;
		this.arc.visible = false;
		this.layer.world.add(this.arc);
		// (The room's name on arrival inside is the place's, js/arrival-title.js; the first-target ring went: the user's Q4.)
		this.demo = new TipDemo(xr, this.layer.world);
		// Skip (D2): the pause's own key, at the gate as 'pause'; never in photos.
		this.skipPad = new KeyPad(xr, 'pause-skip', PAUSE.SKIP.type, 'pause');
		this.skipKey = this.skipPad.add('skip', ...PAUSE.SKIP.size);
		this.skipPad.setSpec('skip', { id: 'skip', look: 'filled', label: 'Skip \u2192', wordUp: PAUSE.BAR.wordUp });
		// Its bar (D5): a track and a fill, flat, in the key (they tilt and move with it); the fill scaled along its length.
		const B = PAUSE.BAR, bar = (opacity) => new THREE.Mesh(roundBar(B.size[0], B.size[1]), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false, toneMapped: false }));
		this.barTrack = bar(0); this.barFill = bar(0);
		this.barTrack.name = 'skip-bar'; this.barFill.name = 'skip-bar-fill';
		const y = -PAUSE.SKIP.size[1] / 2 + B.above + B.size[1] / 2, z = this.skipKey.face.position.z + B.before;
		this.barTrack.position.set(0, y, z);
		this.barFill.position.set(-B.size[0] / 2, y, z + 0.0002);
		this.barFill.geometry.translate(B.size[0] / 2, 0, 0); // (its left end at its origin: it grows rightwards)
		for (const m of [this.barTrack, this.barFill]) { m.raycast = () => {}; m.renderOrder = 1; this.skipKey.group.add(m); }
		this.barFill.scale.x = 1e-3; this.barK = B.fill;
		this.skipGroup = new THREE.Group();
		this.skipGroup.name = 'pause-skip';
		this.skipGroup.rotation.order = 'YXZ';
		this.skipGroup.visible = false;
		this.skipGroup.add(this.skipKey.group);
		this.skipAlpha = 0;
		this.layer.rig.add(this.skipGroup);
		this.lifted = new Map(); // (D3: the objects drawn over the dark, and what each mesh was)
		this.liftedMats = new Map(); // (and each material they changed: what it was, and how many lifted meshes use it)
		xr.hideFromPhotos('pause', this.group); xr.hideFromPhotos('pause-floor', this.floor); xr.hideFromPhotos('practice', this.arc);
		xr.hideFromPhotos('skip', this.skipGroup); // (each with its presence id: js/presence.js)
		this._v = new THREE.Vector3(); this._w = new THREE.Vector3();
	}

	/** The headset's refresh interval (s): from the session's frame rate, 1/72 s if it doesn't say. */
	interval() { const r = this.xr.session?.frameRate; return r > 0 ? 1 / r : 1 / 72; }

	/** The clock the 3 s cap is counted on: real seconds (the tests drive it). It runs on under Meta's menu: a pause covered by it may end its dark there, and the place shows on the first frames back. */
	clock() { return performance.now() / 1000; }

	/** This session's record (js/session-store.js): cleared at Enter VR. */
	get record() { return this.xr.store; }

	/** The input in use: controllers if any is held, else bare hands. */
	kind() { return this.xr.input.active().length ? 'controllers' : 'hands'; }

	/**
	 * You did something a tip teaches ('walkin', 'teleport', 'turn', 'portal',
	 * 'grab'), anywhere: that tip is learnt for this session and input kind. In
	 * the pause, doing the tip on show ends it at once (the press sound).
	 */
	note(event) {
		this.record.tips.learnt.add(tipKey(event, this.kind()));
		const p = this.fx?.pause;
		if (p?.tip?.id === event && p.t >= PAUSE.LEARN_AFTER && !p.ending) this.endTip(true);
	}

	/** The session ends (js/xr.js handleEnd): any move between places, its tip and rings put away. */
	end() { this.stop(); }

	/** Leaving VR: everything put away. */
	stop() {
		this.fx = null;
		this.group.visible = this.floor.visible = this.arc.visible = false;
		this.hideSkip();
		this.liftOverVeil(false);
		this.demo.stop();
		this.detach();
	}

	/** The pause's content into the scene (its start): the rig's part and the world's. */
	attach() {
		if (!this.layer.rig.parent) this.xr.rig.add(this.layer.rig);
		if (!this.layer.world.parent) this.xr.scene.add(this.layer.world);
	}

	/** And out of it (its end): detached, nothing of it can be drawn, hit or lifted. */
	detach() {
		this.layer.rig.removeFromParent();
		this.layer.world.removeFromParent();
	}

	/** Whether the pause's content is in the scene now (only during a pause: the presence design's I-leak a). */
	get attached() { return !!this.layer.rig.parent || !!this.layer.world.parent; }

	/**
	 * Enter VR: the dark from the first frame, the tip if any, until the
	 * scale-model room draws smoothly (at most READY_LIMIT), then a fade in.
	 */
	enter() {
		this.colour = VOID.color;
		this.fx = { dir: 'enter', go: () => {}, t: 0, done: true };
		this.xr.veil.set('layer', 1, this.colour);
		this.startPause('enter');
	}

	/**
	 * Moves one layer, running `go` while the view is covered: 'in' (the
	 * tunnel, or the model grows, then the dark; sound dive), 'back' (a fade,
	 * then the home shrinks down onto the plinth; sound surface) or 'out' (a
	 * gentle fade to white, then the page). Menus close; the modes wait until
	 * it is over (was XRExperience.goLayer).
	 */
	go(dir, go, spot = null) {
		const xr = this.xr;
		if (this.fx || !xr.session) return;
		xr.ui.closeAll();
		xr.arrival?.end(); // (the room's name on arrival goes with its place)
		if (dir !== 'out' && xr.soundLevel !== 'off') xr.sound.play(dir === 'in' ? 'dive' : 'surface');
		if (dir === 'in') this.note('walkin');
		this.fx = { dir, go, t: 0, done: false };
		if (dir === 'in' && WALK_IN_ZOOM && spot && xr.mode === 'dollhouse') {
			// (Where the zoom centres: the landing spot in the world, and what it scales from.)
			this.fx.tunnel = { at: xr.centerer.localToWorld(spot.clone()), stage: xr.stage.position.clone(), anchor: xr.anchor.position.clone(), scale: xr.anchor.scale.x };
		}
		this.colour = dir === 'out' ? 0xffffff : VOID.color;
	}

	/** Once a frame: the move in progress (the modes wait meanwhile). */
	update(dt) {
		if (this.fx) this.run(dt);
		this.liftOverVeil(!!this.fx?.pause); // (D3: your hands, controllers and a held tool seen in the dark)
	}

	/**
	 * Build 326's D3 (the Designer's): while the pause's dark is up, what is
	 * yours draws over it (the veil is at renderOrder 1002: js/veil.js): each
	 * fresh hand as drawn, each fresh controller's model and its touch point,
	 * a held tool (its working parts left out: the meter's beam, dot and
	 * dashes, the camera's frame and print, the marker's dot), Skip, and a
	 * laser resting on Skip. Freshness decides (§12.1): a hand absent,
	 * arriving or put down is not lifted, so nothing frozen shows. The resting
	 * tools, the keys and other lasers stay under the dark. Lifted meshes join
	 * the transparent pass (opaque ones are drawn before the veil whatever
	 * their order) at OVER_VEIL, their own order kept within it.
	 */
	liftOverVeil(on) {
		if (!on && !this.lifted.size) return; // (each frame, in and out of the pause: nothing to do, nothing allocated; the Tester's review)
		const xr = this.xr, want = this._want ??= new Set();
		want.clear();
		if (on) {
			for (const c of xr.input?.controllers ?? []) {
				if (!isFresh(c)) continue;
				if (c.isHand) { const v = xr.handViews?.[c.index]; if (v?.group.visible) want.add(v.group); }
				if (c.isController) { if (c.model?.root) want.add(c.model.root); if (c.nubEnd) want.add(c.nubEnd); if (c.line?.visible && this.skipPad.hover?.[c.index]?.k) { want.add(c.line); want.add(c.dot); } } // (a laser only while it rests on Skip: every other stays under the dark, D2)
			}
			// (A held tool is not shown in the pause: only the hands (D11, the user's extension); it stays held, js/xr-tools.js.)
			if (this.skipGroup.visible) want.add(this.skipGroup);
		}
		for (const o of this.lifted.keys()) if (!want.has(o)) this.drop(o); // (deleting the entry being visited is safe in a Map's iteration)
		for (const o of want) if (!this.lifted.has(o)) this.lift(o);
	}

	lift(o) {
		const was = [];
		o.traverse((m) => {
			if (!m.isMesh && !m.isLine && !m.isPoints) return;
			if (/^(meter-beam|meter-dot|meter-dashes|framing-guide|print|marker-aim|measurements|measurement-labels|stroke)/.test(m.name)) return; // (a held tool's working parts stay under the dark)
			const mats = [].concat(m.material ?? []);
			was.push({ m, order: m.renderOrder, mats });
			m.renderOrder = PAUSE.OVER_VEIL + Math.max(0, Math.min(0.9, (m.renderOrder + 100) / 2000)); // (over the dark, in their own order)
			for (const x of mats) { const r = this.liftedMats.get(x) ?? { transparent: x.transparent, n: 0 }; r.n++; this.liftedMats.set(x, r); x.transparent = true; } // (a material two lifted meshes share: put back once, by the last)
		});
		this.lifted.set(o, was);
	}

	drop(o) {
		for (const { m, order, mats } of this.lifted.get(o) ?? []) {
			m.renderOrder = order;
			for (const x of mats) { const r = this.liftedMats.get(x); if (r && --r.n <= 0) { x.transparent = r.transparent; this.liftedMats.delete(x); } }
		}
		this.lifted.delete(o);
	}

	cover(v) { this.xr.veil.set('layer', v, this.colour); }

	run(dt) {
		const xr = this.xr, f = this.fx, doll = xr.modes.dollhouse;
		f.t += dt;
		if (f.pause) { this.runPause(dt); return; }
		const GROW = f.dir === 'in' ? WALK_IN_GROW : 0.3, OUT = f.dir === 'in' ? 0.15 : 0.1, IN = f.dir === 'in' ? PAUSE.REVEAL : 0.15, WHITE = 0.3;
		if (f.dir === 'out') {
			this.cover(Math.min(1, f.t / WHITE));
			if (f.t >= WHITE && !f.done) { f.done = true; this.fx = null; f.go(); }
			return;
		}
		if (f.dir === 'in') {
			if (!f.done && f.tunnel) { this.runTunnel(f); return; }
			if (!f.done) {
				// Only the model grows (the gallery stays still, a fixed frame), eased in and out, with a soft vignette; then the dark.
				const g = Math.min(1, f.t / GROW);
				if (xr.mode === 'dollhouse') { doll.doll.zoom = 1 + 0.6 * ease.inOut(g); doll.apply(); }
				xr.veil.setVignette(Math.min(1, f.t / 0.3) * (WALK_IN_GROW > 0.5 ? 1 : 0));
				this.cover(THREE.MathUtils.clamp((f.t - GROW) / OUT, 0, 1));
				if (f.t >= GROW + OUT) {
					xr.veil.setVignette(0);
					doll.doll.zoom = 1; // (the scale model is as you left it when you come back)
					this.arrived(f);
				}
			} else {
				this.cover(Math.max(0, 1 - f.t / IN));
				if (f.t >= IN) { this.cover(0); this.fx = null; }
			}
			return;
		}
		// 'back': the fade, then (a pause, then) the home settles back onto the plinth.
		if (!f.done) {
			this.cover(Math.min(1, f.t / OUT));
			if (f.t >= OUT) this.arrived(f);
		} else {
			this.cover(Math.max(0, 1 - f.t / IN));
			const g = Math.min(1, f.t / GROW);
			if (xr.mode === 'dollhouse') { doll.doll.zoom = 1 + 0.6 * (1 - ease.out(g)); doll.apply(); }
			if (f.t >= GROW) { doll.doll.zoom = 1; if (xr.mode === 'dollhouse') doll.apply(); this.cover(0); this.fx = null; }
		}
	}

	/** The view is covered: run the move, then the pause (a tip left) or straight on. */
	arrived(f) {
		const xr = this.xr;
		f.done = true; f.t = 0;
		f.go();
		// Every arrival at the scale model puts the plinth in front of you, the model
		// level on it, here behind the dark (you may have turned and walked inside).
		if (f.dir === 'back' && xr.mode === 'dollhouse') xr.recentreHere();
		this.startPause(f.dir); // (with a tip, or only until the place is ready: the plain fade's dark gap)
	}

	/**
	 * The tunnel zoom (WALK_IN_ZOOM): the dim closes in to a 60° circle on the
	 * landing spot (0-0.5 s, eased out), the room and the model scale x1 ->
	 * x1.4 about it (0.2-1.3 s, smootherstep), the view fades to black
	 * (1.25-1.6 s), then inside the pause or the fade lifts. The floor under
	 * your feet never moves: the spot is ahead of you, below the eyes.
	 */
	runTunnel(f) {
		const xr = this.xr, z = f.tunnel, t = f.t;
		const k = Math.min(1, Math.max(0, (t - ZOOM.from) / (ZOOM.to - ZOOM.from))), s = 1 + (ZOOM.x - 1) * ease.smooth(k); // (smootherstep: no jolt at either end)
		xr.stage.scale.setScalar(s);
		xr.stage.position.copy(z.stage).sub(z.at).multiplyScalar(s).add(z.at);
		xr.anchor.position.copy(z.anchor).sub(z.at).multiplyScalar(s).add(z.at);
		xr.anchor.scale.setScalar(z.scale * s);
		xr.anchor.updateMatrixWorld(true);
		xr.veil.setTunnel(ease.out(Math.min(1, t / ZOOM.close)), xr.camera.worldToLocal(z.at.clone())); // (closes in eased out)
		this.cover(THREE.MathUtils.clamp((t - ZOOM.black) / (ZOOM.end - ZOOM.black), 0, 1));
		if (t >= ZOOM.end) {
			xr.veil.setTunnel(0);
			xr.stage.scale.setScalar(1); xr.stage.position.copy(z.stage); // (the scale model as you left it)
			xr.modes.dollhouse.apply();
			f.tunnel = null;
			this.arrived(f);
		}
	}

	// -----------------------------------------------------------------------
	// The pause itself
	// -----------------------------------------------------------------------

	/**
	 * Begins the pause for a transition: with a tip if one is left, else only
	 * until the place is ready (the plain fade's dark gap; past it, the void,
	 * the rings and the place's name). Returns true if a tip shows.
	 */
	startPause(transition) {
		const f = this.fx;
		this.attach(); // (the pause's content into the scene, for the pause only: P2)
		f.pause = { transition, tip: null, kind: this.kind(), t: 0, since: null, count: 0, shown: 0, frames: [], waited: 0, ending: null, aim: null, away: 0, follow: null, waiting: false };
		this.cover(1);
		this.floor.visible = false;
		// Enter VR: nothing to place yet. The 2D page's camera is still the camera, and no controller has
		// connected: the tip is chosen and placed once the head has a pose (choose(), from runPause).
		if (transition === 'enter') { f.pause.choosing = { poses: 0, since: 0 }; return false; }
		return this.chooseTip(f.pause);
	}

	/** Chooses the pause's tip for the input in hand, and shows it in front of the head. Returns true if one shows. */
	chooseTip(p) {
		const xr = this.xr, kind = this.kind(), transition = p.transition;
		const tip = this.tipsOn ? nextTip(transition, this.record, kind, { all: DEV.tips }) : null;
		Object.assign(p, { tip, kind });
		if (tip) {
			this.record.tips.seen.add(tipKey(tip.id, kind));
			const name = transition === 'in' ? xr.roomHere() : '';
			this.placeTip(name);
			this.showTip(tip, kind);
			p.shownFor = tipTime(tip[kind] ?? tip.hands, name); // (its words, the room's name counted in: build 215's C9)
		}
		this.floor.visible = !!tip;
		return !!tip;
	}

	/**
	 * Enter VR, each frame until chosen: the head needs a pose that has been
	 * drawn once (the camera then follows it), and the input a moment to
	 * connect (a controller, or CHOOSE_WAIT for bare hands). Then the tip.
	 * Returns true while still waiting.
	 */
	choose(p, dt) {
		const c = p.choosing;
		if (!this.xr.viewerMatrix()) return true;
		c.poses++;
		c.since += dt;
		if (c.poses < 2 || (!this.xr.input.controllers.some((k) => k.source) && c.since < PAUSE.CHOOSE_WAIT)) return true;
		p.choosing = null;
		p.t = 0; // (the tip's own clock: its fade in, its 2.0-3.5 s, the skip after 0.8 s)
		this.chooseTip(p);
		return false;
	}

	/** The place's name, shown while a tip-less wait runs long: the room's at Walk in, the home's otherwise. */
	placeName(transition) {
		const xr = this.xr;
		return (transition === 'in' ? xr.roomHere() : '') || xr.model?.name || '';
	}

	/** The tip in front of you, world-locked: 1.4 m ahead, 10° below eye level; the room's name above it. */
	placeTip(name = this.nameLabel.text) {
		const xr = this.xr, head = xr.camera.matrix, yaw = yawOf(head), below = THREE.MathUtils.degToRad(PAUSE.BELOW);
		const p = this._v.setFromMatrixPosition(head);
		this.group.position.set(p.x - Math.sin(yaw) * PAUSE.AHEAD * Math.cos(below), p.y - PAUSE.AHEAD * Math.sin(below), p.z - Math.cos(yaw) * PAUSE.AHEAD * Math.cos(below));
		this.group.rotation.set(0, yaw, 0);
		this.nameLabel.set(name || '');
		this.nameLabel.mesh.visible = !!name;
		this.nameLabel.mesh.position.set(0, PAUSE.TIP_H / 2 + PAUSE.AHEAD * Math.tan(THREE.MathUtils.degToRad(PAUSE.NAME_ABOVE)) + PAUSE.NAME_H / 2, 0); // (0.8° above the tip's top edge)
		// The floor rings: at your real floor, centred under you.
		this.floor.position.set(p.x, 0.002, p.z);
		this.floor.outer.scale.setScalar(demoReach(p.y)); // (the outer ring where the demonstration lands)
		// Skip (D2): on the same line ahead, 0.50 m from the eyes at 35° below, tilted towards you; it moves with the tip.
		const sb = THREE.MathUtils.degToRad(PAUSE.SKIP.below), sd = PAUSE.SKIP.dist;
		this.skipGroup.position.set(p.x - Math.sin(yaw) * sd * Math.cos(sb), p.y - sd * Math.sin(sb), p.z - Math.cos(yaw) * sd * Math.cos(sb));
		this.skipGroup.rotation.set(-(Math.PI / 2 - THREE.MathUtils.degToRad(PAUSE.SKIP.tilt)), yaw, 0);
	}

	/** Shows a tip's words (and its demonstration, if it has one). */
	showTip(tip, kind) {
		const xr = this.xr;
		this.tipLabel.set(tip[kind] ?? tip.hands);
		this.tipLabel.mesh.material.opacity = 0;
		this.group.visible = true;
		this.demo.stop();
		if (tip.demo) {
			// (The demonstration's arc lands on the outer floor ring ahead, at your real floor: demoReach, above Skip as seen.)
			const yaw = xr.viewYaw(), head = xr.headWorld(); // (in the world: the rig may be turned)
			const floorY = xr.rig.localToWorld(this._w.set(0, 0, 0)).y, reach = demoReach(head.y - floorY);
			const to = new THREE.Vector3(head.x - Math.sin(yaw) * reach, floorY + 0.01, head.z - Math.cos(yaw) * reach);
			this.demo.play(kind, to, { demo: tip.demo });
		}
	}

	runPause(dt) {
		const xr = this.xr, f = this.fx, p = f.pause;
		p.t += dt;
		p.count++;
		p.frames.push(dt);
		if (p.frames.length > PAUSE.READY_FRAMES) p.frames.shift();
		p.since ??= this.clock(); // (the place's first draw)
		p.waited = this.clock() - p.since; // (real seconds: a frame's dt is capped at 0.1 s, so a long stall would count for little: the audit's S7)
		if (p.choosing && this.choose(p, dt)) return; // (Enter VR: the dark until the head has a pose)
		const ready = isReady(p.frames, this.interval()) || p.waited >= PAUSE.READY_LIMIT;
		this.demo.update(dt);
		if (!p.tip) { // (no tip: the dark until the place is ready)
			if (ready) { this.reveal(); return; }
			// Longer than the plain fade's dark gap: the void, the rings and the place's name where a tip would be (never plain black).
			if (p.t > PAUSE.GAP && !p.waiting) {
				p.waiting = true;
				this.placeTip('');
				this.tipLabel.set(this.placeName(p.transition));
				this.group.visible = this.floor.visible = true;
			}
			if (p.waiting) this.setTipAlpha(Math.min(1, (p.t - PAUSE.GAP) / PAUSE.TIP_IN));
			return;
		}
		// The tip fades in, is shown, fades out; the place then fades in.
		if (p.ending) {
			p.ending.t += dt;
			const a = Math.max(0, 1 - p.ending.t / PAUSE.TIP_OUT);
			this.setTipAlpha(a);
			this.setSkipAlpha(Math.min(this.skipAlpha, a)); // (Skip fades out with the tip)
			if (a <= 0 && ready) this.reveal();
			return;
		}
		const a = Math.min(1, p.t / PAUSE.TIP_IN);
		this.setTipAlpha(a);
		if (a >= 1) p.shown += dt;
		this.follow(dt);
		if (this.runSkip(dt, p)) return; // (D2: the one way to skip, before the practice, so a trigger on Skip is Skip's)
		this.runBar(p, ready);
		this.practise(dt);
		if (p.ending) return;
		if (p.shown >= p.shownFor && ready) { this.endTip(false); return; }
	}

	setTipAlpha(a) {
		this.tipLabel.mesh.material.opacity = a;
		this.nameLabel.mesh.material.opacity = a;
		this.floor.material.opacity = a;
	}

	/** The tip ends: learnt (you did it: the press sound) or not (its time, or a skip). */
	endTip(learnt) {
		const xr = this.xr, p = this.fx?.pause;
		if (!p || p.ending) return;
		if (learnt && xr.soundLevel !== 'off') xr.sound.play('press');
		p.ending = { t: 0, learnt };
		this.demo.fadeOut();
		this.arc.visible = false;
	}

	/** The pause is over: the place fades in. */
	reveal() {
		const f = this.fx, p = f.pause;
		// How long the dark lasted (real seconds since the first draw, frames) and whether the room was ready or the cap ended it: read by the emulator test.
		this.last = { transition: p.transition, waited: p.waited, frames: p.count, capped: !isReady(p.frames, this.interval()) && p.waited >= PAUSE.READY_LIMIT };
		f.pause = null;
		f.t = 0;
		this.group.visible = this.floor.visible = this.arc.visible = false;
		this.hideSkip();
		this.demo.stop();
		this.liftOverVeil(false);
		this.detach(); // (the pause's content leaves the scene with it: P2)
		// (A tip ends with the pause: none comes into the lit place, build 326's D1, the user's option 1; the move cards of build 247's C4 went.)
		if (f.dir === 'enter') f.dir = 'in'; // (the same fade in as stepping inside)
		else if (p.transition === 'in' && !p.tip) this.xr.arrival.show(this.xr.roomHere() || 'Inside'); // (no tip left: the room's name, 1.5 s: the place's, js/arrival-title.js)
	}

	/**
	 * Turned away more than AWAY degrees for over AWAY_FOR s: the tip glides
	 * back in front of you over FOLLOW s. Never head-locked.
	 */
	follow(dt) {
		const xr = this.xr, p = this.fx.pause;
		if (p.follow) {
			p.follow.t += dt;
			const k = ease.inOut(Math.min(1, p.follow.t / PAUSE.FOLLOW));
			this.group.position.lerpVectors(p.follow.from, p.follow.to, k);
			this.group.rotation.y = p.follow.yaw0 + angleDiff(p.follow.yaw0, p.follow.yaw1) * k;
			this.skipGroup.position.lerpVectors(p.follow.skipFrom, p.follow.skipTo, k); // (Skip glides with the tip: D2)
			this.skipGroup.rotation.y = this.group.rotation.y;
			if (k >= 1) p.follow = null;
			return;
		}
		const yaw = yawOf(xr.camera.matrix), at = this.group.position, head = this._v.setFromMatrixPosition(xr.camera.matrix);
		const off = Math.abs(angleDiff(yaw, Math.atan2(-(at.x - head.x), -(at.z - head.z))));
		p.away = off > THREE.MathUtils.degToRad(PAUSE.AWAY) ? p.away + dt : 0;
		if (p.away > PAUSE.AWAY_FOR) {
			const from = this.group.position.clone(), yaw0 = this.group.rotation.y, skipFrom = this.skipGroup.position.clone();
			this.placeTip();
			p.follow = { t: 0, from, to: this.group.position.clone(), yaw0, yaw1: this.group.rotation.y, skipFrom, skipTo: this.skipGroup.position.clone() };
			this.group.position.copy(from); this.group.rotation.y = yaw0;
			this.skipGroup.position.copy(skipFrom); this.skipGroup.rotation.y = yaw0;
			p.away = 0;
			if (p.tip?.demo) this.showTip(p.tip, p.kind);
		}
	}

	/**
	 * The pause's input: the teleport tip can be practised (pinch and hold,
	 * or hold a trigger: an arc onto the floor ring; let go once it has shown
	 * PRACTICE_SHOWN: learnt, and the jump is the step inside). Only Skip
	 * skips (runSkip: build 326's D2).
	 */
	practise(dt) {
		const xr = this.xr, p = this.fx.pause, input = xr.input;
		if (p.tip?.id === 'turn' && !p.ending && this.practiseTurn()) return; // (the turn: a flick swings the void)
		if (p.aim && !isFresh(p.aim.c)) { p.aim = null; this.arc.visible = false; } // (the hand or controller gone, out of sight, put down or not yet real: the practice ends without a jump; the stale-input checks, S5; the fuzz, 7(g))
		for (const c of input.active()) {
			if (!claim(c, 'trigger', 'pause')) continue; // (nothing else acts during the pause. A held tool's trigger stays its own at the gate, rung 1, and is never also the pause's: one press, one owner; the Tester's finding on 1aa0e4e)
			if (this.skipPad.hover[c.index]?.k && p.aim?.c !== c) continue; // (a laser on Skip: its trigger is Skip's, never the practice aim's: D2)
			if (c.state.down.trigger) p.aim = { c, age: 0 };
			if (p.aim?.c === c && !c.state.trigger) { this.letGo(); return; }
		}
		for (const c of input.gestureHands?.() ?? []) {
			if (!xr.emptyHand(c)) continue; // (a bare hand holding a tool: its pinch is the tool's, never also the pause's)
			for (const e of c.gestures ?? []) {
				if (e.type === 'pinch') p.aim = { c, age: 0 };
				else if ((e.type === 'pinchEnd' || e.type === 'open' || e.type === 'lost') && p.aim?.c === c) { if (e.type === 'pinchEnd') this.letGo(); else { p.aim = null; this.arc.visible = false; } return; }
			}
		}
		if (!p.aim) return;
		p.aim.age += dt;
		if (!p.tip?.practise) return; // (other tips are only watched)
		// The arc: from the pinch (aimed from the shoulder through it) or along the controller's ray, onto your real floor.
		const c = p.aim.c, head = xr.headWorld(), floorY = xr.rig.localToWorld(this._w.set(0, 0, 0)).y;
		let origin, dir;
		if (c.isHand) {
			const at = c.gesture?.shape?.pinchAt;
			if (!at) return;
			({ origin, dir } = handAimRay(head, xr.viewAxes().right, at, c.handedness));
		} else {
			input.setRaycaster(c, xr.raycaster);
			origin = xr.raycaster.ray.origin; dir = xr.raycaster.ray.direction;
		}
		const { points, land } = practiceArc(origin, dir, floorY, this.arcPts);
		p.aim.land = land;
		this.arc.geometry.setFromPoints(points);
		this.arc.visible = !!land;
	}

	/**
	 * The turn tip in the pause (build 247's C4): a flick of the turn stick
	 * (the right one, as walking: pushed past 0.7 from below), or a bare
	 * hand's wrist flick, swings the void 45° (the tip and the looping hand
	 * with it; the floor rings, round you, look the same) and the turn is
	 * learnt. Only from LEARN_AFTER: a stick already held sideways, or a flick
	 * on the way in, never ends it unseen (the Tester's finding). Returns true
	 * if it did.
	 */
	practiseTurn() {
		const xr = this.xr, input = xr.input, p = this.fx.pause;
		const right = input.hands.right, k = right && input.active().includes(right) ? right.state.stick : null;
		const x = k && Math.abs(k.x) > Math.abs(k.y) ? k.x : 0, was = this.turnX ?? 0;
		this.turnX = x; // (read every frame of the tip, so a stick held from before is never an edge)
		if (p.t < PAUSE.LEARN_AFTER) return false;
		let dir = Math.abs(x) > 0.7 && Math.abs(was) <= 0.7 ? -Math.sign(x) : 0;
		for (const c of input.gestureHands?.() ?? []) for (const e of c.gestures ?? []) if (e.type === 'turn') dir = e.dir;
		if (!dir) return false;
		// The void swings: the tip's group about your head, by 45° the other way (as the world turns in a snap turn).
		const head = this._v.setFromMatrixPosition(xr.camera.matrix), a = -dir * THREE.MathUtils.degToRad(45);
		this.group.position.sub(head).applyAxisAngle(_up, a).add(head);
		this.group.rotation.y += a;
		this.note('turn');
		this.endTip(true);
		return true;
	}

	/** Letting go in the pause: a practice jump (learnt); otherwise nothing (since build 326's D2 only the Skip key skips). */
	letGo() {
		const p = this.fx.pause, aim = p.aim;
		p.aim = null;
		this.arc.visible = false;
		if (p.tip?.practise && aim?.land && aim.age >= PAUSE.PRACTICE_SHOWN) { this.note(p.tip.id); this.endTip(true); }
	}

	/**
	 * Skip (build 326's D2): shown from SKIP_AFTER, fading in over 0.3 s (never
	 * shown before it can be pressed); pressed by touch (a fingertip or a
	 * controller's tip) or by a controller's laser and trigger, never a bare
	 * pinch (a pinch is the practice teleport). In the pause a laser shows only
	 * while it rests on Skip. Pressed: the tip ends, seen and not learnt.
	 * Returns true if it skipped.
	 */
	runSkip(dt, p) {
		const xr = this.xr, on = p.t >= PAUSE.SKIP_AFTER && !p.ending;
		if (on && !this.skipGroup.visible) { this.skipGroup.visible = true; this.skipFlash = true; }
		this.setSkipAlpha(on ? Math.min(1, this.skipAlpha + dt / PAUSE.SKIP.fade) : this.skipAlpha);
		const { action } = this.skipPad.update(dt, { active: xr.live('skip') }); // (presence: from 2.0 s, live from half its fade in, F12; not as the tip ends)
		if (this.skipFlash && this.skipKey.ring) { this.skipFlash = false; this.skipKey.ring.flash(0.3); } // (its ring flashes once as it arrives, to draw the eye)
		for (const c of xr.input.pointers()) xr.input.setLaser(c, !!(on && this.skipPad.hover[c.index]?.k)); // (a laser only on Skip)
		if (action?.id !== 'skip') return false;
		xr.rules?.acted('skip', 'press'); // (strict presence's watch, I-vis: development only)
		this.endTip(false);
		return true;
	}

	/**
	 * Skip's bar (build 345's D5): the share of the tip's time gone (the pause's own count, from the tip fully shown), at a
	 * steady pace; full with the place not ready, it breathes 95% ↔ 55% once a second. It stops where it is when the tip ends
	 * (this isn't called then) and fades with the key (setSkipAlpha).
	 */
	runBar(p, ready) {
		const B = PAUSE.BAR, k = Math.min(1, p.shownFor > 0 ? p.shown / p.shownFor : 1);
		this.barFill.scale.x = Math.max(1e-3, k);
		this.barK = k >= 1 && !ready ? (B.fill + B.breathe) / 2 + (B.fill - B.breathe) / 2 * Math.cos(2 * Math.PI * (p.shown - p.shownFor)) : B.fill;
		this.setSkipAlpha(this.skipAlpha);
	}

	/** Skip's strength (0..1): its face and base faded together, its bar with them. */
	setSkipAlpha(a) {
		this.skipAlpha = a;
		const k = this.skipKey;
		for (const m of [k.face.material, k.base.material]) { m.transparent = true; m.opacity = a; }
		this.barTrack.material.opacity = PAUSE.BAR.track * a; this.barFill.material.opacity = (this.barK ?? PAUSE.BAR.fill) * a;
		this.skipGroup.visible = a > 0.001 || (this.skipGroup.visible && a > 0);
		if (a <= 0) this.skipGroup.visible = false;
	}

	/** Skip put away (the pause ends, or the session). */
	hideSkip() { this.barFill.scale.x = 1e-3; this.barK = PAUSE.BAR.fill; this.setSkipAlpha(0); this.skipFlash = false; for (const c of this.xr.input?.controllers ?? []) if (this.skipPad.hover[c.index]) this.skipPad.hover[c.index].k = null; }

}

/** A flat bar w x h (m) with fully rounded ends, centred at its origin, facing +Z (Skip's bar, D5). */
function roundBar(w, h) {
	const r = h / 2, s = new THREE.Shape();
	s.moveTo(-w / 2 + r, -r); s.lineTo(w / 2 - r, -r); s.absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
	s.lineTo(-w / 2 + r, r); s.absarc(-w / 2 + r, 0, r, Math.PI / 2, Math.PI * 1.5, false);
	return new THREE.ShapeGeometry(s, 8);
}

/**
 * How far ahead (m) the tip's demonstration lands for eyes eyeH above the floor: 2.5 times that height, at least 2.5 m
 * (the Designer, after D2: at 2 m it landed about 39° down, under Skip at 30-40°; now about 22° down for everyone, its
 * near edge about 5° over Skip's top). Pure.
 */
export const demoReach = (eyeH) => Math.max(PAUSE.DEMO_REACH, PAUSE.DEMO_REACH * eyeH);

/** The floor rings (PAUSE.RINGS, and the outer one, a unit ring scaled to demoReach as `.outer`): line objects, opacity per vertex. */
function buildRings() {
	const m = ringLines(PAUSE.RINGS);
	m.outer = ringLines([[1, PAUSE.OUTER]], m.material); // (scaled to where the demonstration lands: placeTip)
	m.outer.visible = true; m.outer.name = 'pause-floor-outer';
	m.add(m.outer);
	return m;
}

function ringLines(rings, material = null) {
	const pts = [], cols = [], line = new THREE.Color(VOID.line);
	for (const [r, a] of rings) {
		const n = 96;
		for (let i = 0; i < n; i++) {
			for (const k of [i, i + 1]) {
				const u = (k / n) * Math.PI * 2;
				pts.push(Math.cos(u) * r, 0, Math.sin(u) * r);
				cols.push(line.r, line.g, line.b, a);
			}
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
	g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 4));
	const m = new THREE.LineSegments(g, material ?? new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, depthWrite: false }));
	m.renderOrder = 1003;
	m.frustumCulled = false;
	m.visible = false;
	m.name = 'pause-floor';
	return m;
}

/** The heading of a camera matrix (radians about the vertical; 0 looks along -Z), as XRExperience's yawOfMatrix. */
const _f = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function yawOf(m) {
	_f.set(0, 0, -1).transformDirection(m);
	return Math.atan2(-_f.x, -_f.z);
}

/** The shortest signed angle from a to b (radians). */
function angleDiff(a, b) { return Math.atan2(Math.sin(b - a), Math.cos(b - a)); }
