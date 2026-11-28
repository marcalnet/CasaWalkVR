// The rulebook's watch (docs/INTERACTION_RULES.md §17, step 2), for
// development only: it runs with ?log or ?test (js/dev.js) and changes
// nothing. Once a frame, last, it reads what each hand is doing in today's
// app (holding a tool, grabbing the model, aiming, a fingertip on a key, a
// laser on a key or a room, a tool spinning for it, a press waiting to be let
// go), steps the rulebook (js/interaction.js) and keeps every place where the
// app's picture breaks a rule ("R holding and grabbing at once", "L absent →
// pointing"), with ?log on the headset's log card too. Also, for the log and
// the later overlay: each hand's area, band and shell, and who the ladder
// says owns its point (js/hand-owner.js).

import * as THREE from 'three';
import { stepHand, bandOf, shellOf } from './interaction.js';
import { aimOwner } from './hand-owner.js';
import { BUTTONS, buttonChanged } from './xr-input.js';

export const CHECK = { KEEP: 200, PROVE_MOVE: 1e-5 }; // the disagreements kept; a controller has proved itself once moved this far (m: a bare hand's rule, js/xr-input.js STALE.MOVE) or a button changed (§12.1)

export class InteractionCheck {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.hands = []; // per input entry: { state, area, band, shell, owner }
		this.broken = []; // every disagreement this session: "12.3 s  R holding and grabbing at once"
		this.proof = []; // per entry: a controller's proof (§12.1: moved or a button changed since it arrived)
		this.t = 0;
		this._p = new THREE.Vector3();
	}

	/** The phase now (§2.6): covered, moving, pause, card, switch or normal. */
	phase() {
		const xr = this.xr, fx = xr.layerFx;
		if (xr.hidden) return 'covered';
		if (fx) return fx.pause ? 'pause' : 'moving';
		if (xr.boardOpen) return 'card';
		if (xr.handSwitch?.busy) return 'switch';
		return 'normal';
	}

	/** Whether controller c has proved itself real since it arrived (moved, or a button changed). */
	proved(c) {
		const r = this.proof[c.index] ??= { source: null, at: new THREE.Vector3(), ok: false };
		c.grip.updateMatrixWorld(true);
		const p = this._p.setFromMatrixPosition(c.grip.matrixWorld), scale = c.grip.matrixWorld.getMaxScaleOnAxis() || 1;
		if (r.source !== c.source) { r.source = c.source; r.at.copy(p); r.ok = false; }
		if (!r.ok && (p.distanceTo(r.at) / scale > CHECK.PROVE_MOVE || buttonChanged(c.state) || BUTTONS.some((k) => c.state[k]))) r.ok = true;
		return r.ok;
	}

	/** What today's app shows entry c doing this frame (stepHand's `seen`). */
	seen(c) {
		const xr = this.xr, held = xr.tools?.held, doll = xr.mode === 'dollhouse' ? xr.modes.dollhouse : null, walk = xr.mode === 'walk' ? xr.modes.walk : null;
		const present = c.isHand ? !!c.source && c.hand.visible && !!c.hand.joints?.wrist?.visible : c.isController && !c.lost && !c.resting;
		if (!present && this.proof[c.index]) this.proof[c.index].source = null; // (lost or put down: seen again, it proves itself anew, §12.1)
		const fresh = present && (c.isHand ? c.touch.tracked : this.proved(c));
		const doing = [];
		if (held?.c === c) doing.push(held.pressed ? 'using' : 'holding');
		if (doll?.grab?.c === c) doing.push('grabbing');
		if (walk?.tele?.c === c || doll?.handAim?.c === c || xr.layerFx?.pause?.aim?.c === c) doing.push('aiming');
		if (c.isController ? BUTTONS.some((k) => c.mask[k]) : (c.touch.tracked && c.touch.select.blocked) || !!c.gesture?.blocked) doing.push('blocked');
		if (xr.handViews[c.index]?.near) doing.push('touching');
		if ((c.isController && c.claim.trigger === 'ui' && !xr.layerFx) || doll?.markers[c.index]?.visible || doll?.hover?.c === c) doing.push('pointing'); // (in a move the pause claims every trigger as 'ui' so nothing acts: not pointing)
		if (xr.fan?.selected && xr.fan.hands().take === c) doing.push('selecting');
		return { present, fresh, doing, holdsTool: held?.c === c, main: c.handedness === xr.mainHand };
	}

	/** Once a frame, last (js/xr.js). */
	update(dt = 0) {
		const xr = this.xr;
		if (!xr.session) return;
		this.t += dt;
		const phase = this.phase(), head = xr.headWorld();
		xr.input.controllers.forEach((c, i) => {
			const seen = this.seen(c), skip = this.hands[i]?.skip;
			const prev = this.hands[i], was = prev && prev.source === c.source ? prev.state : 'absent'; // (a new source on this hand, controllers ↔ hands: it arrives anew, §13)
			const { state, broke } = stepHand(skip ? (seen.present && seen.fresh ? seen.doing[0] ?? 'free' : was) : was, seen, phase);
			const h = this.hands[i] = { state, area: xr.areas?.hands?.[i] ?? null, band: null, shell: null, owner: null, source: c.source };
			if (state !== 'absent' && state !== 'arriving') {
				const p = c.isHand ? xr.input.joint(c, 'wrist', this._p) : c.grip.getWorldPosition(this._p);
				if (p) {
					const d = p.distanceTo(head);
					h.band = bandOf(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp((p.y - head.y) / (d || 1), -1, 1))));
					h.shell = shellOf(d);
				}
				h.owner = xr.claims ? aimOwner(c, c.gesture?.shape?.pinchAt ?? c.touch.tip, { ...xr.claims, held: xr.heldNow(), board: xr.boardOpen }, !!xr.handViews[c.index]?.near) : null;
			}
			const side = c.handedness === 'left' ? 'L' : c.handedness === 'right' ? 'R' : `#${i}`;
			for (const why of broke) this.note(`${side} ${why}`);
		});
	}

	/**
	 * The tests' shortcuts (a tool put straight into a hand, skipping the
	 * selection a real take goes through): entry c's next change is not
	 * checked against the table. Never called by the app.
	 */
	skip(c) { const h = this.hands[c.index]; if (h) h.skip = true; }

	/** A disagreement: kept (the last CHECK.KEEP), and on the log card with ?log. */
	note(text) {
		const line = `${this.t.toFixed(1)} s  ${text}`;
		this.broken.push(line);
		if (this.broken.length > CHECK.KEEP) this.broken.shift();
		this.count = (this.count ?? 0) + 1;
		this.xr.devLog?.add(`rules: ${text}`);
	}

	/** The session ends (js/xr.js handleEnd): everything forgotten but the count. */
	end() { this.hands = []; this.proof = []; this.t = 0; }
}
