// The right hand's keys (build 215's C8, the user's decision; the UX/UI
// Designer's spec): ← Back and Settings, always showing, floating over the
// main hand the way the tools float over the other (js/tool-fan.js). It
// replaces the orb on the wrist and the keys it sprang out (milestone C0.3;
// the arc of 24 Nov): the orb hid the keys behind a touch nobody needed.
//
//   Where    15 cm above the hand (a bare hand: the middle of its palm, the
//            hold frame's origin, js/hold.js; a controller: its grip), world
//            up, over the wrist-to-palm middle, clear of the fingertips:
//            ← Back on the hand's vertical axis, Settings 8.2 cm to its outer
//            side (7 cm keys, 1.2 cm apart), facing the eyes, no roll, no bob.
//   Areas    over the hand while it is in its own area (the right, or the left
//            with Main hand: Left: js/zones.js); in the centre they wait,
//            grouped, at that edge, gliding on the tools' spring. While the
//            other hand's tip is within reach of a key (0.25 m, out at 0.35 m)
//            they stay where they are, pinned in the room: nothing moves them
//            away from a finger coming to press, not even their own hand (a bare
//            hand reaching across hides the other from the headset's cameras,
//            which then reports it jumping or lost: build 345's E2, the keys slid
//            away and faded). Pinned only once settled where they go, never on
//            the way there (passing near the fan hand mid-glide, they froze in
//            the middle of the view: the Tester's C8 finding). The finger gone,
//            they glide back over their hand.
//   Touch    every front touch of the other fingertip or controller tip (the
//            touch.js rules) presses a key, whatever the tools' reach, unless
//            that tip is itself on a tool (holding one, or within the fan's take
//            distance of one); their own hand never presses them. A laser click
//            acts as a touch; a laser held on ← Back fills its ring. ← Back is
//            held BACK_HOLD (a ring fills), as are B and Y (js/xr-ui.js).
//   Look     60% at rest, full while a tip is within reach. Over a live key (the
//            doors and levels, an open wing: the orb's old line-of-sight rule)
//            they make room: half size, 30%, touches unchanged. Each key shrinks about its own middle, and
//            never shrinks while a tip is within reach (it comes back to full
//            size): a key never slides or shrinks from under a finger. Tracking
//            lost: they stay 1 s, then fade; not while a tip is within reach (the
//            press goes on: E2).
//
// (The module keeps its name: xr.ui.wrist is these keys.)

import * as THREE from 'three';
import { WRIST } from './theme.js';
import { KeyPad, LASER_REST } from './keys.js';
import { SIGHT, YIELD, covers, TOOLS, edgeSpot, keepFromEyes, dampTowards, aboveStack } from './zones.js';
import { isOff } from './dev.js';
import { REPORT_HOLD } from './dev.js';

export const BACK_HOLD = 1; // ← Back, round, is held this long (s), a ring filling; B and Y too (build 215's C8 and C9)
/**
 * The keys' hold (the Designer's K1, presence.md §9.3, bounded after the Tester's review): they hold still for a hand that is
 * coming, not for one that is merely near. On while a tip within REACH_CLEAR on their front side has come APPROACH (m) nearer in
 * APPROACH_T (s), and AFTER (s) more; while a tip is at a key (its hover, contact, press or hold); while a laser rests on one.
 * Without a contact or a trigger, one hold lasts MAX (s) at most.
 */
export const KEY_HOLD = { APPROACH: 0.02, APPROACH_T: 0.3, AFTER: 0.5, MAX: 3 };

export const KEYS = {
	ABOVE: 0.15, // over the hand (m), as the tools (js/tool-fan.js ABOVE)
	APART: WRIST.key + 0.012, // Settings beside ← Back, to the outer side (m)
	REST: 0.6, // their strength at rest; full while a tip is within reach
	YIELD, // making room (js/zones.js: the resting tools make room the same way, C7d)
	LOST_HOLD: 1, LOST_FADE: 0.2, // tracking lost: they stay, then fade (s)
	TAKE: { hand: 0.07, controller: 0.05 },
	TYPE: { readAt: 0.45, label: [1.4, 1.8], fit: 0.8 }, // the words: Kalam, 1.4° at least, up to 1.8° where the word fits 80% of the key (build 215's C5: 11-14 mm capitals at 0.45 m) // a tip this near a tool in the fan is on it (the fan's take distance)
};

/**
 * What each key shows: ← Back (round, held BACK_HOLD: one key, one
 * behaviour: at the scale model it leaves VR, inside it goes back to the
 * scale model) and Settings (round; help is in Settings, How to move).
 */
export function keysFor(mode) {
	return {
		back: { id: 'back', look: 'outline', icon: 'back', label: '← Back', caption: mode === 'walk' ? 'Scale model' : 'Leave VR', hold: BACK_HOLD },
		settings: { id: 'settings', look: 'plain', icon: 'settings', label: 'Settings', caption: 'and help' },
		report: { id: 'report', look: 'plain', label: 'Report', hold: REPORT_HOLD }, // (development, ?record or ?rules: js/report.js; docs/INTERACTION_RULES.md §16.3b)
	};
}

export class WristMenu {
	constructor(xr) {
		this.xr = xr;
		this.side = 'right';
		this.group = new THREE.Group();
		this.group.name = 'hand-keys';
		this.group.visible = false;
		this.pad = new KeyPad(xr, 'hand-key', KEYS.TYPE, 'hand keys'); // (the ladder's rung 3, at the gate: js/interaction.js)
		this.keys = { back: this.pad.add('back', WRIST.key, WRIST.key, { round: true }), settings: this.pad.add('settings', WRIST.key, WRIST.key, { round: true }) };
		if (xr.reportKey) this.keys.report = this.pad.add('report', WRIST.key, WRIST.key, { round: true }); // (development only, with the switch on: js/report.js)
		for (const k of Object.values(this.keys)) this.group.add(k.group);
		this.holder = null; // the input entry they float over, while tracked
		this.alpha = 0; // shown 0..1 (tracking found or lost)
		this.lost = 0;
		this.reach = false; // the other tip within reach of a key
		this.sightYield = false; this.sightClear = 0; this.yieldK = 0; this.yieldTo = 0; this.settled = false;
		this.keysHot = false;
		this.backProgress = 0; // B or Y held (xr-ui.js), 0..1
		xr.scene.add(this.group);
		xr.hideFromPhotos('keys', this.group);
		this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._t = new THREE.Vector3(); this._head = new THREE.Vector3();
		this.setSide();
	}

	/** The hand that wears the keys: the main hand (the tool fan floats over the other). */
	setSide() {
		this.side = this.xr.toolFan === 'right' ? 'left' : 'right';
		const outer = this.side === 'right' ? 1 : -1; // (the group faces you: +X is your right)
		this.keys.back.group.position.set(0, 0, 0);
		this.keys.settings.group.position.set(outer * KEYS.APART, 0, 0);
		this.keys.report?.group.position.set(0, KEYS.APART, 0); // (8.2 cm above ← Back: §16.3b)
		this.redraw();
	}

	/** The input entry the keys float over (a tracked bare hand or a controller in use), or null. */
	get wearer() { return this.holder; }

	/** True while they make room (over a live key). */
	get yielded() { return !isOff('keysyield') && this.sightYield; } // (?off=keysyield: never, js/dev.js)

	/** The keys' content for this layer. */
	redraw() {
		const spec = keysFor(this.xr.mode);
		for (const [slot, k] of Object.entries(this.keys)) this.pad.setSpec(slot, spec[slot]);
	}

	/** Where the keys rest over their hand (world): 15 cm above its palm's middle (a bare hand) or its grip (a controller). */
	anchorOf(c, out) {
		const input = this.xr.input;
		if (c.isHand) {
			const w = input.joint(c, 'wrist', out), k = w && input.joint(c, 'middle-finger-phalanx-proximal', this._b);
			if (!k) return null;
			out.add(k).multiplyScalar(0.5);
		} else { c.grip.updateMatrixWorld(true); out.setFromMatrixPosition(c.grip.matrixWorld); }
		out.y += KEYS.ABOVE;
		return out;
	}

	/** True if input c may not press the keys this frame: their own hand, or a tip on a tool (holding one, or at one in the fan). */
	onTool(c) {
		const xr = this.xr, fan = xr.fan;
		if (xr.tools?.held?.c === c) return true;
		if (!fan || fan.alpha <= 0.5 || !c.touch?.tracked) return false;
		const reach = c.isHand ? KEYS.TAKE.hand : KEYS.TAKE.controller;
		return fan.slots.some((s, i) => !s.held && fan.restWorld(i, this._t).distanceTo(c.touch.tip) < reach);
	}

	/**
	 * Once a frame (before the wing): where the keys float, their look, and
	 * touches and lasers on them. Returns { action } for a pressed key ({ id }),
	 * else { action: null }.
	 */
	update(dt) {
		const xr = this.xr, input = xr.input, head = xr.headWorld();
		if (this.drawnFor !== xr.mode) { this.drawnFor = xr.mode; this.redraw(); } // (← Back's caption: Leave VR at the scale model, Scale model inside)
		const holder = input.wearers().find((c) => c.handedness === this.side) ?? null;
		const at = holder ? this.anchorOf(holder, this._a) : null;
		this.reachStep(holder ?? this.holder, dt);
		if (holder && at && xr.headLive) { this.holder = holder; this.lost = 0; this.aim(holder, at, head, dt); } else if (!this.reach) this.lost += dt; // (a finger on them: they wait for their hand, still live, E2)
		const shown = !!xr.session && this.holder && this.lost < KEYS.LOST_HOLD + KEYS.LOST_FADE;
		// (away: the main-hand switch, js/hand-switch.js: out in 0.2 s over the old main hand, back in 0.3 s over the new one.)
		// (D11, extended by the user: in a move and until the tools arrive in the new place, the keys fade out and stay hidden and
		// inert with them; then they fade in with them. In the pause only the hands show.)
		const arriving = !!xr.fan?.keysWaiting; // (on time without the tools while the fan hand is absent: js/tool-fan.js arriveStep)
		// (Build 345's D1, the user's: while any tool is held they are gone, B and Y with them: they fade out over 0.2 s, inert from
		// the take's first frame, and come back over 0.2 s once it is put back, live from half of it.)
		const held = !!xr.tools?.held;
		const pop = xr.fan?.popOf?.() ?? 1; // (D11a: they pop in with the first tool, opacity 1)
		if (pop < 1 && !arriving && shown) this.alpha = 1;
		this.pop = pop;
		this.alpha = !shown ? 0 : (this.away || arriving || held) ? Math.max(0, this.alpha - dt / 0.2) : pop < 1 ? 1 : this.lost > KEYS.LOST_HOLD ? 1 - (this.lost - KEYS.LOST_HOLD) / KEYS.LOST_FADE : Math.min(1, this.alpha + dt / (this.wasAway ? 0.3 : 0.2));
		if (this.away) this.wasAway = true; else if (this.alpha >= 1) this.wasAway = false;
		if (!shown && this.lost > KEYS.LOST_HOLD + KEYS.LOST_FADE) this.holder = null;
		this.group.visible = this.alpha > 0.01;
		if (!this.group.visible) { this.pad.update(dt, { active: false }); this.keysHot = false; return { action: null }; }
		this.group.position.copy(this.pos);
		this.group.lookAt(head);
		// The look: making room over a live key; full strength while a tip is within reach.
		this.sightYield = this.sightYieldNow(head, dt);
		this.yieldTo = this.reach ? 0 : this.yielded ? 1 : 0; // (a tip within reach: full size, never shrinking from under a finger, E2)
		this.yieldK += (this.yieldTo - this.yieldK) * (1 - Math.exp(-dt / YIELD.ease));
		const y = this.yieldK, strength = (this.reach ? 1 : KEYS.REST) * (1 - (1 - KEYS.YIELD.opacity) * y) * this.alpha;
		for (const k of Object.values(this.keys)) {
			k.group.scale.setScalar(Math.max(1e-3, (1 - (1 - KEYS.YIELD.scale) * y) * (this.pop ?? 1))); // (each about its own middle: Settings stays beside ← Back; popping in with the tools, D11a)
			k.face.material.opacity = strength;
			if (!k.base.material.transparent) { k.base.material.transparent = true; k.base.material.depthWrite = false; }
			k.base.material.opacity = strength;
		}
		// Touches and lasers (never their own hand; never a tip on a tool).
		const { action, hot } = this.pad.update(dt, { active: this.live, exclude: this.holder, skip: (c) => this.onTool(c), progress: { back: this.backProgress, report: this.xr.reporter?.progress ?? 0 } }); // (the Report key's ring: the thumbsticks' hold too)
		this.keysHot = hot.size > 0;
		return { action };
	}

	/**
	 * Where the keys go this frame, as the tools (js/tool-fan.js aim): over
	 * their hand while it is in its own area, else waiting at that edge of the
	 * centre; the glide between on the tools' spring; while the other tip is
	 * within reach, only their own hand moves them.
	 */
	aim(holder, anchor, head, dt) {
		const xr = this.xr, areas = xr.areas, side = this.side === 'right' ? -1 : 1; // (zones' side: +1 the left)
		const area = areas?.hands[xr.input.controllers.indexOf(holder)] ?? null;
		const home = !areas?.centre || area === null || area === this.side;
		if (!this.reach) this.mode = home ? 'home' : 'edge';
		this.mode ??= 'home';
		const first = !this.pos; // (their first frame this session: placed where they go, never gliding up from the bare anchor)
		this.pos ??= anchor.clone(); this.vel ??= new THREE.Vector3();
		// The rig moved since last frame (a teleport, a snap turn, the lift): the place they are at, and their glide, move with it at
		// once, so waiting at the edge they never fly across the room after a teleport (I21; the emulator run, build 326's fix round).
		xr.rig.updateWorldMatrix(true, false);
		const rigNow = xr.rig.matrixWorld;
		if (this.pos && this._rigWas && !this._rigWas.equals(rigNow)) {
			const d = (this._rigD ??= new THREE.Matrix4()).copy(this._rigWas).invert().premultiply(rigNow);
			this.pos.applyMatrix4(d);
			const sp = this.vel.length(); if (sp > 0) this.vel.transformDirection(d).multiplyScalar(sp); // (the glide's speed turned with the rig)
		}
		(this._rigWas ??= new THREE.Matrix4()).copy(rigNow);
		const target = this._head.copy(anchor);
		// Over the hand at the plinth: never over the levels stack either (the Designer's ruling before A2: at rest, pose R, ← Back
		// sat on level 0 and the keys shrank). The lift glides on its own spring; the keys still follow the hand at once.
		const lift = this._lift ??= new THREE.Vector3(), liftVel = this._liftVel ??= new THREE.Vector3();
		if (this.mode === 'home' && xr.mode === 'dollhouse') {
			const want = aboveStack(head, (this._lt ??= new THREE.Vector3()).copy(anchor), this.box(), xr.modes.dollhouse.stackPoints()).sub(anchor);
			// (Arriving (the keys not shown last frame) or unseen under the dark veil, the lift is set at once: the keys appear already
			// clear of the stack, never shrinking then rising (the Tester's review; as the doors catch up under the veil). Else it glides.)
			if (!this.group.visible || xr.veil?.opaque?.()) { lift.copy(want); liftVel.set(0, 0, 0); } else dampTowards(lift, liftVel, want, dt);
			target.add(lift);
		} else { lift.set(0, 0, 0); liftVel.set(0, 0, 0); }
		if (this.mode === 'edge') {
			if (this.reach) target.copy(this.pos);
			else {
				edgeSpot(head, areas.centre, side, anchor, target);
				// At the plinth, never over the levels stack (build 326's B9 addendum): raised along the view till their lowest point
				// is 3° over its top, as seen; the spring below glides it. (Over the hand, they make room by their own rule.)
				if (xr.mode === 'dollhouse') aboveStack(head, target, this.box(), xr.modes.dollhouse.stackPoints());
			}
		}
		if (this.reach && !first) target.copy(this.pos); // (a finger coming to press: pinned where they are, their own hand too, E2)
		keepFromEyes(target, head);
		if (this.reachEnded) { this.gliding = true; this.reachEnded = false; } // (the finger gone: back over their hand on the spring, never a snap)
		if (first) { this.pos.copy(target); this.was = this.mode; } // (arriving: already where they go, lifted clear of the levels stack; the Tester's review)
		if (this.mode !== this.was) this.gliding = true;
		this.was = this.mode;
		// S12, as the tools (js/tool-fan.js aim): at home, a bare hand's place jumping in one frame (in the rig) glides, never snaps.
		const here = xr.rig.worldToLocal((this._al ??= new THREE.Vector3()).copy(anchor));
		if (this.mode === 'home' && holder.isHand && this._alast && here.distanceTo(this._alast) > TOOLS.JUMP) this.gliding = true;
		(this._alast ??= new THREE.Vector3()).copy(here);
		if (this.reach) this.vel.set(0, 0, 0); // (pinned: no glide carried on)
		if (this.gliding || this.mode === 'edge') {
			dampTowards(this.pos, this.vel, target, dt);
			if (this.mode === 'home' && this.pos.distanceTo(target) < 0.01) this.gliding = false;
		} else { this.pos.copy(target); this.vel.set(0, 0, 0); }
		this.settled = !this.gliding || this.pos.distanceTo(target) < 0.01; // (home: over the hand; at the edge: arrived)
	}

	/**
	 * Whether another hand's tip is within reach of a key (0.25 m, until 0.35 m away), or a laser rests on one (the Designer's
	 * K1, presence §9.3): only once the keys have settled where they go (never frozen mid-glide: C8). holder: the hand
	 * wearing them (or the last one, while it is lost).
	 */
	reachStep(holder, dt = 1 / 72) {
		const xr = this.xr, K = KEY_HOLD, now = (this.holdClock = (this.holdClock ?? 0) + dt);
		let approaching = false, atKey = false, contact = false, laser = false;
		if (this.group.visible) {
			for (const c of xr.input.touches()) {
				if (c === holder) continue;
				// How near the tip is to a key, on the keys' front side (they face the eyes: +Z), and whether it is coming.
				let d = Infinity, front = false;
				for (const k of (this.keyList ??= Object.values(this.keys))) { // (the list once: nothing allocated per frame on a Quest 2)
					const dk = k.group.getWorldPosition(this._t).distanceTo(c.touch.tip);
					if (dk < d) { d = dk; front = k.group.worldToLocal((this._tf ??= new THREE.Vector3()).copy(c.touch.tip)).z > 0; }
				}
				const h = (this.tipPast ??= [])[c.index] ??= { at: [], n: 0, until: -Infinity }; // (its distances over the last APPROACH_T s, reused)
				const e = h.at[h.n % 32] ??= { t: 0, d: 0 }; h.n++; e.t = now; e.d = d; // (32: APPROACH_T at 72-90 fps is 22-27 frames; 16 cut it to 0.22 s, the Tester's review)
				let far = d;
				for (const p of h.at) if (now - p.t <= K.APPROACH_T && p.d > far) far = p.d;
				if (d < TOOLS.REACH_CLEAR && front && far - d >= K.APPROACH) h.until = now + K.AFTER; // (coming: 2 cm nearer in 0.3 s, and 0.5 s after)
				if (now <= h.until) approaching = true;
				// At a key: within its hover distance, in contact, pressing or holding (the pad's own touch states, from last frame).
				const sts = this.pad.touches[c.index];
				if (sts) for (const id in sts) { // (no array made per frame)
					const st = sts[id];
					if (st.phase === 'hover' || st.phase === 'contact' || st.phase === 'pressed' || st.holdT != null) atKey = true;
					if (st.phase === 'contact' || st.phase === 'pressed' || st.holdT != null) contact = true;
				}
			}
			for (const c of xr.input.controllers) { // (a laser rested on a key for LASER_REST: while it rests; with the trigger down, till it is let go)
				const hv = this.pad.hover[c.index];
				if (hv?.k && hv.t >= LASER_REST) { laser = true; if (c.state?.trigger) contact = true; }
			}
		}
		const want = approaching || atKey || laser, was = this.reach;
		if (!want) { this.holdAge = 0; this.holdSpent = false; }
		else if (this.reach && !contact) this.holdAge = (this.holdAge ?? 0) + dt;
		if (this.reach && !contact && this.holdAge > K.MAX) this.holdSpent = true; // (3 s without a contact or a trigger: they go where they belong, the tip still near)
		const fresh = approaching && !this.wasApproaching; // (a new approach starts a new hold)
		if (fresh && this.holdSpent) { this.holdSpent = false; this.holdAge = 0; }
		this.wasApproaching = approaching;
		this.reach = want && !this.holdSpent && (this.reach || this.settled); // (it begins only once they have settled: never mid-glide, C8)
		if (was && !this.reach) this.reachEnded = true;
	}

	/** The keys' extent about their place, as seen (m): ← Back in the middle, Settings to the outer side; at full size. */
	box() {
		const b = this._box ??= { left: 0, right: 0, below: WRIST.key / 2 }, half = WRIST.key / 2, outer = KEYS.APART + half;
		b.left = this.side === 'right' ? half : outer; b.right = this.side === 'right' ? outer : half;
		return b;
	}

	/**
	 * The keys between the eyes and a live key (the orb's old rule, the
	 * next-build asks 5.8): they make room at once, and come back once clear
	 * for SIGHT.CLEAR_FOR. A live key behind them always wins.
	 */
	sightYieldNow(eye, dt) {
		const xr = this.xr, live = xr.liveKeys?.() ?? [], r = WRIST.key / 2;
		const mine = Object.values(this.keys).map((k) => k.group.getWorldPosition(new THREE.Vector3()));
		const covering = live.some((k) => mine.some((p) => covers(eye, p, r, k.p, k.r, this.sightYield)));
		if (covering) { this.sightClear = 0; return true; }
		if (!this.sightYield) return false;
		this.sightClear += dt;
		return this.sightClear < SIGHT.CLEAR_FOR;
	}

	/**
	 * The keys take any interaction (D11, the user's rule "hidden means no interaction, shortcuts included"): shown, the tools
	 * arrived, popped in past 0.8 (D11a). B / Y's hold of ← Back asks this too (js/xr-ui.js buttons).
	 */
	get live() { return this.group.visible && !this.xr.fan?.keysWaiting && !this.xr.tools?.held && !this.away && this.alpha >= 0.5 && (this.pop ?? 1) >= 0.8; } // (inert from the first frame they go: a tool taken (D1), the main-hand switch's fade over the old hand (F5); live coming back from half their fade (F14))

	/** D11 (the user's extension): hidden at once while a move's dark is full (their update waits in a move), never seen fading out in the lit place after it. */
	hideNow() { this.alpha = 0; this.group.visible = false; this.keysHot = false; }

	/** B or Y held (js/xr-ui.js): ← Back's ring shows how far (0..1). */
	setBackProgress(p) { this.backProgress = p; }

	/** Full: ← Back's ring flashes (its hold done). */
	flashBack() { this.keys.back.ring?.flash(); }

	/** Leaving VR. */
	reset() {
		this.pad.reset();
		this.holder = null;
		this.alpha = 0; this.lost = 0; this.reach = this.reachEnded = false; this.holdAge = 0; this.holdSpent = this.wasApproaching = false; this.tipPast = null; this.backProgress = 0; this.away = this.wasAway = false;
		this.pos = this.vel = null; this.mode = this.was = null; this.gliding = false; this.settled = false; this.yieldTo = 0; this.yieldK = 0; this._alast = null; this._rigWas = null; this._lift?.set(0, 0, 0); this._liftVel?.set(0, 0, 0);
		for (const k of Object.values(this.keys)) k.group.scale.setScalar(1);
		this.group.visible = false;
	}
}

