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
import { TOOLS, AREAS, HOLD, approachTrack, approachStep, holdStep, holdState, restPlace, drawnReach, keepFromEyes, dampTowards } from './zones.js';
import { REPORT_HOLD } from './dev.js';

export const BACK_HOLD = 1; // ← Back, round, is held this long (s), a ring filling; B and Y too (build 215's C8 and C9)
/**
 * The keys' hold (the Designer's K1, presence.md §9.3, bounded after the Tester's review): they hold still for a hand that is
 * coming, not for one that is merely near. On while a tip within REACH_CLEAR on their front side has come APPROACH (m) nearer in
 * APPROACH_T (s), and AFTER (s) more; while a tip is at a key (its hover, contact, press or hold); while a laser rests on one.
 * Without a contact or a trigger, one hold lasts MAX (s) at most. One rule with the tools' reach lock (js/zones.js HOLD).
 */
export const KEY_HOLD = HOLD;

export const KEYS = {
	ABOVE: 0.15, // over the hand (m), as the tools (js/tool-fan.js ABOVE)
	APART: WRIST.key + 0.012, // Settings beside ← Back, to the outer side (m)
	REST: 0.6, // their strength at rest; full while a tip is within reach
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
		this.settled = false;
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
		if (holder && at && xr.headLive) {
			if (this.edgeLost) { this.edgeLost = false; this.gliding = true; } // (their hand back: from the edge to over it on the spring, P6)
			this.holder = holder; this.lost = 0; this.aim(holder, at, head, dt);
		} else {
			if (!this.reach) this.lost += dt; // (a finger on them: they wait for their hand, still live, E2)
			if (this.lost >= KEYS.LOST_HOLD + KEYS.LOST_FADE && xr.session && xr.headLive) this.waitAtEdge(head, dt); // (P6: then they wait at the centre's edge)
		}
		// (Their hand gone (presence.md §2.7a, P6): they stay LOST_HOLD where it was, live for the other hand, fade out over
		// LOST_FADE there, inert from its first frame, then fade in at the centre's edge on their side over LOST_FADE, live from
		// half, seen and live till it comes back. Never seen before this session: at the edge too. Never a glide from a lost place.)
		const shown = !!xr.session && !!this.pos && (this.edgeLost || this.lost < KEYS.LOST_HOLD + KEYS.LOST_FADE);
		// (away: the main-hand switch, js/hand-switch.js: out in 0.2 s over the old main hand, back in 0.3 s over the new one.)
		// (D11, extended by the user: in a move and until the tools arrive in the new place, the keys fade out and stay hidden and
		// inert with them; then they fade in with them. In the pause only the hands show.)
		const arriving = !!xr.fan?.keysWaiting; // (on time without the tools while the fan hand is absent: js/tool-fan.js arriveStep)
		// (Build 345's D1, the user's: while any tool is held they are gone, B and Y with them: they fade out over 0.2 s, inert from
		// the take's first frame, and come back over 0.2 s once it is put back, live from half of it.)
		const held = !!xr.tools?.held;
		// (P9, presence.md §9.3: while the Settings card is open they are gone too, fading over 0.2 s, inert from its first frame;
		// it opens where they wait. B or Y short still closes the card: js/xr-ui.js buttons.)
		const card = !!xr.boardOpen;
		const pop = xr.fan?.popOf?.() ?? 1; // (D11a: they pop in with the first tool, opacity 1)
		if (pop < 1 && !arriving && shown) this.alpha = 1;
		this.pop = pop;
		this.alpha = !shown ? 0 : (this.away || arriving || held || card) ? Math.max(0, this.alpha - dt / 0.2) : pop < 1 ? 1 : this.edgeLost ? Math.min(1, this.alpha + dt / KEYS.LOST_FADE) : this.lost > KEYS.LOST_HOLD ? 1 - (this.lost - KEYS.LOST_HOLD) / KEYS.LOST_FADE : Math.min(1, this.alpha + dt / (this.wasAway ? 0.3 : 0.2));
		if (this.away) this.wasAway = true; else if (this.alpha >= 1) this.wasAway = false;
		this.group.visible = this.alpha > 0.01;
		if (!this.group.visible) { this.pad.update(dt, { active: false }); this.keysHot = false; return { action: null }; }
		this.group.position.copy(this.pos);
		this.group.lookAt(head);
		// The look: full strength while a tip is within reach. They never make room (K2, presence.md §9.3): full size always.
		const strength = (this.reach ? 1 : KEYS.REST) * this.alpha;
		for (const k of (this.keyList ??= Object.values(this.keys))) {
			k.group.scale.setScalar(Math.max(1e-3, this.pop ?? 1)); // (each about its own middle: Settings stays beside ← Back; popping in with the tools, D11a)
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
		// Ride or wait (one rule with the tools, both places: js/zones.js restPlace, presence.md §10): over the hand while that
		// leaves both keys outside the centre, else waiting at the centre's edge, ← Back's inner edge on it.
		let r = null;
		if (areas?.centre) {
			const q = this._restIn ??= { hand: {} }; // (reused: nothing allocated per frame)
			q.side = side; q.centre = areas.centre; q.eyes = head; q.inner = this.reachToCentre(side);
			q.hand.wrist = (this._hp ??= new THREE.Vector3()).copy(anchor); q.hand.wrist.y -= KEYS.ABOVE; // (the hand's point under the anchor)
			q.hand.at = anchor; q.hand.fresh = areas.hands[xr.input.controllers.indexOf(holder)] != null;
			q.was = this.mode === 'home' ? 'ride' : this.mode === 'edge' ? 'wait' : null;
			r = restPlace(q, this._rest ??= { at: new THREE.Vector3() });
		}
		if (!this.reach) this.mode = !r || r.mode === 'ride' ? 'home' : 'edge';
		this.mode ??= 'home';
		const first = !this.pos; // (their first frame this session: placed where they go, never gliding up from the bare anchor)
		this.pos ??= anchor.clone(); this.vel ??= new THREE.Vector3();
		this.carry();
		this.lastBelow = THREE.MathUtils.clamp(Math.atan2(head.y - anchor.y, Math.hypot(anchor.x - head.x, anchor.z - head.z)), AREAS.BELOW_MIN, AREAS.BELOW_MAX); // (P6: the height they wait at if their hand goes)
		const target = this._head.copy(anchor);
		// (No lift over the levels stack any more: the stack is inside the centre and the keys never rest in it, §10.)
		if (this.mode === 'edge') {
			if (this.reach) target.copy(this.pos);
			else target.copy(r.at);
		}
		if (this.reach && !first) target.copy(this.pos); // (a finger coming to press: pinned where they are, their own hand too, E2)
		keepFromEyes(target, head);
		if (this.reachEnded) { this.gliding = true; this.reachEnded = false; } // (the finger gone: back over their hand on the spring, never a snap)
		if (first) { this.pos.copy(target); this.was = this.mode; } // (arriving: already where they go; the Tester's review)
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
	 * The rig moved since last frame (a teleport, a snap turn, the lift): the place they are at, and their glide, move with it at
	 * once, so waiting at the edge they never fly across the room after a teleport (I21; the emulator run, build 326's fix round).
	 */
	carry() {
		const xr = this.xr;
		xr.rig.updateWorldMatrix(true, false);
		const rigNow = xr.rig.matrixWorld;
		if (this.pos && this._rigWas && !this._rigWas.equals(rigNow)) {
			const d = (this._rigD ??= new THREE.Matrix4()).copy(this._rigWas).invert().premultiply(rigNow);
			this.pos.applyMatrix4(d);
			const sp = this.vel.length(); if (sp > 0) this.vel.transformDirection(d).multiplyScalar(sp); // (the glide's speed turned with the rig)
		}
		(this._rigWas ??= new THREE.Matrix4()).copy(rigNow);
	}

	/**
	 * Their hand gone (presence.md §2.7a, P6): they wait at the centre's edge on their side, as when it is in the centre
	 * (js/zones.js restPlace with no hand), at the height it was last seen at (else 25° below), 0.5 m along the floor.
	 * They appear there (never gliding from the lost place: it may be stale, S1) and follow the edge on the spring.
	 */
	waitAtEdge(head, dt) {
		const xr = this.xr, areas = xr.areas;
		if (!areas?.centre) return;
		const q = this._edgeIn ??= { last: { below: 0 } };
		q.side = this.side === 'right' ? -1 : 1; q.centre = areas.centre; q.eyes = head; q.inner = this.reachToCentre(q.side); q.hand = null; q.was = 'wait';
		const last = this.lastBelow != null ? q.last : null;
		if (last) last.below = this.lastBelow;
		const r = restPlace({ side: q.side, centre: q.centre, eyes: q.eyes, inner: q.inner, was: 'wait', last }, this._rest ??= { at: new THREE.Vector3() });
		const first = !this.edgeLost;
		this.edgeLost = true; this.mode = this.was = 'edge'; this.gliding = false;
		this.pos ??= new THREE.Vector3(); this.vel ??= new THREE.Vector3();
		this.carry();
		const target = this._head.copy(r.at);
		keepFromEyes(target, head);
		if (first) { this.pos.copy(target); this.vel.set(0, 0, 0); }
		else if (!this.reach) dampTowards(this.pos, this.vel, target, dt);
		this.settled = this.pos.distanceTo(target) < 0.01;
	}

	/**
	 * Whether another hand's tip is within reach of a key (0.25 m, until 0.35 m away), or a laser rests on one (the Designer's
	 * K1, presence §9.3): only once the keys have settled where they go (never frozen mid-glide: C8). holder: the hand
	 * wearing them (or the last one, while it is lost).
	 */
	reachStep(holder, dt = 1 / 72) {
		const xr = this.xr, now = (this.holdClock = (this.holdClock ?? 0) + dt);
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
				const h = (this.tipPast ??= [])[c.index] ??= approachTrack(); // (its distances over the last APPROACH_T s, reused)
				if (approachStep(h, now, d, front)) approaching = true; // (coming: 2 cm nearer in 0.3 s, and 0.5 s after)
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
		const was = this.reach;
		this.reach = holdStep(this.hold ??= holdState(), approaching, atKey || laser, contact, this.settled, dt); // (3 s without a contact or a trigger: they go where they belong; it begins only once they have settled: never mid-glide, C8)
		if (was && !this.reach) this.reachEnded = true;
	}

	/**
	 * The keys' reach towards the centre from their middle (m), as drawn at full size (js/zones.js drawnReach): measured once per
	 * side the first time they show fully popped in; AREAS.REACH.keys until then.
	 */
	reachToCentre(side) {
		const m = this._reachM ??= {};
		if (m[side] === undefined && this.group.visible && this.alpha >= 1 && (this.pop ?? 1) >= 1) m[side] = drawnReach(this.group, side) ?? undefined;
		return m[side] ?? AREAS.REACH.keys;
	}

	/**
	 * The keys take any interaction (D11, the user's rule "hidden means no interaction, shortcuts included"): shown, the tools
	 * arrived, popped in past 0.8 (D11a). B / Y's hold of ← Back asks this too (js/xr-ui.js buttons).
	 */
	get live() { return this.xr.live('keys') && this.group.visible && !this.xr.fan?.keysWaiting && !this.xr.tools?.held && !this.xr.boardOpen && !this.away && this.alpha >= 0.5 && (this.pop ?? 1) >= 0.8; } // (inert from the first frame they go: a tool taken (D1), the Settings card opened (P9), the main-hand switch's fade over the old hand (F5); live coming back from half their fade (F14))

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
		this.alpha = 0; this.lost = 0; this.reach = this.reachEnded = false; this.hold = null; this.tipPast = null; this.edgeLost = false; this.lastBelow = null; this.backProgress = 0; this.away = this.wasAway = false;
		this.pos = this.vel = null; this.mode = this.was = null; this.gliding = false; this.settled = false; this._alast = null; this._rigWas = null;
		for (const k of Object.values(this.keys)) k.group.scale.setScalar(1);
		this.group.visible = false;
	}
}

