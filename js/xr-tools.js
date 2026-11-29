// Hand-held tools (SPEC.md phase 17): the street camera, the laser meter and
// the marker, taken from a fan over one wrist and used with the other hand.
// This is the frame they plug into; the tools themselves arrive in
// milestones C-F.
//
// While a tool is held, its hand's trigger, grip and second button belong to
// it (claimed as 'tool' at the gate, js/interaction.js, before the menu and the mode each frame): the
// trigger uses the tool (in use mode: js/hold.js; near the fan, in dock mode,
// it does nothing, so taking a tool never fires it), the second button is A
// on the right hand or Y on
// the left (the fan switched sides), and the grip swaps or returns it. The
// other hand's trigger and both sticks keep their jobs, so no tool ever
// makes you jump.
//
// A tool is an object with:
//   name, object (its Object3D, never in photos),
//   take(c), putBack(), update(dt, c),
//   trigger(c, 'down' | 'up'),
//   secondary(c, 'press' | 'hold')  ('hold': kept down for HOLD seconds, e.g.
//                                     clear all; 'press': let go before that),
//   clear()  (forget what it made: measurements, strokes)
//
// What tools make (measurements, strokes) goes in `annotations`, in model
// space: it moves and scales with the dollhouse and stays put while walking.
// Nothing is saved: it is cleared on leaving VR or opening another model,
// and photos keep it (annotations are never hidden from photos).

import * as THREE from 'three';
import { HOLD as STICK, nextMode, holdFrame, toolPose } from './hold.js';
import { handAimRay } from './gestures.js';
import { claim, isFresh } from './interaction.js'; // (the gate: who owns a button this frame; freshness)
import { TOOLS_ARRIVE } from './zones.js';
export const HOLD = 1; // seconds: "hold A for a second"
// Bare hands (build 215's C2): in use mode the holding hand's pinch is the
// tool's trigger (the pinch's start, as a controller's trigger goes down; its
// end, as it comes up). A hand holding a tool never aims a teleport nor closes
// the wing (XRExperience.emptyHand), in either mode.
const NONE = [];

export class ToolSystem {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.tools = [];
		this.held = null; // { tool, c, hold (seconds the second button has been down), fired }
		this.annotations = new THREE.Group();
		this.annotations.name = 'annotations';
	}

	/** Adds a tool to the fan (milestone C). */
	add(tool) {
		this.tools.push(tool);
		if (tool.object) this.xr.hideFromPhotos('tool', tool.object);
	}

	/**
	 * A tool goes into hand `c` (the one held before goes back first). If its
	 * second button is already down, that press is not the tool's: it acts
	 * from the next press.
	 */
	take(tool, c) {
		if (this.held) this.putBack();
		this.held = { tool, c, hold: 0, fired: true, source: c.source, side: c.handedness,
			mode: 'dock', magnet: { armed: false }, pressed: false, lostT: 0, placed: false }; // (every take starts in dock mode: js/hold.js; source, side: whose it is, for a switch of input)
		this.held.buttons = ['trigger', ToolSystem.secondKey(c)]; // (the controller model lights these: js/controller-model.js)
		tool.take?.(c);
	}

	/** The held tool goes back to the fan. */
	putBack() {
		const h = this.held;
		if (!h) return;
		this.held = null;
		h.tool.putBack?.();
	}

	/** The held tool's buttons (xr-input names): its trigger and its second button. Empty if none. */
	buttons() {
		return this.held?.buttons ?? NONE;
	}

	/** The second button of the hand holding a tool: A on the right, Y on the left. */
	static secondKey(c) { return c.handedness === 'left' ? 'b' : 'a'; }

	/** A new model: the annotations follow it into model space, empty. */
	setModel() {
		this.xr.centerer.add(this.annotations);
		this.clear();
	}

	/**
	 * Each frame, before the menu and the mode: the held tool's buttons are
	 * its own, and its hand's laser is hidden (the modes leave a claimed
	 * hand's laser off).
	 */
	claim() {
		const h = this.held;
		if (!h?.c.source) return;
		for (const b of ['trigger', 'grip', ToolSystem.secondKey(h.c)]) claim(h.c, b, 'tool'); // (the gate, js/interaction.js: rung 1, claimed first each frame)
		this.xr.input.setLaser(h.c, false);
	}

	/**
	 * Each frame, after the mode and the fan: a bare hand's hold frame, the
	 * held tool's mode (js/hold.js: dock near the fan, use away from it), its
	 * trigger (the trigger, or a bare hand's pinch, in use mode only), its
	 * buttons, then it updates.
	 */
	update(dt) {
		const h = this.held;
		if (!h) return;
		if (h.c.source !== h.source && !this.followSwitch(h)) return;
		const { tool, c } = h, s = c.state, key = ToolSystem.secondKey(c);
		// In a move between places (D11, the user's extension) the held tool is hidden, never used, and stays held: a stroke or
		// measurement in progress ends; as the move ends it is back in the same hand, at once (it never left it).
		if (this.xr.layerFx) {
			if (h.pressed) { h.pressed = false; tool.trigger?.(c, 'up'); }
			h.keyDown = false; // (a second key held into the move: spent, R1)
			if (tool.object) tool.object.visible = false;
			h.moveHidden = true;
			return;
		}
		// Back from the move: in the same hand at once, over TOOLS_ARRIVE.FADE, usable from half of it; while that hand is not fresh
		// (absent, arriving) it waits hidden, and today's rule for a lost holding hand applies (the Designer's D11).
		if (h.moveHidden) { h.moveHidden = false; h.back = 0; }
		if (h.back !== null && h.back !== undefined) {
			if (!isFresh(c)) { if (tool.object) tool.object.visible = false; }
			else { h.back += dt; if (tool.object && !h.faded && c.isController) tool.object.visible = true; } // (a bare hand's hold frame shows it once placed: placeHold)
			if (h.back >= TOOLS_ARRIVE.FADE) h.back = null;
		}
		const inert = h.back !== null && h.back !== undefined && h.back < TOOLS_ARRIVE.FADE / 2; // (no press before it is half back)
		// Placed this frame by a fresh source: a bare hand's hold frame from its joints, or a controller in sight. Only then
		// do its place's rules act (the mode below, the fan's magnet): a pose not known to be fresh (a hand just arrived, its
		// hold frame still where an earlier hold left it; a controller out of sight) never sends it home (stale input, S4).
		h.placed = c.isHand ? this.placeHold(h, dt) : !!c.source && !c.lost;
		// The mode, from the held tool's distance to the dock's middle.
		const dock = this.xr.fan?.dockAt(this._dock ??= new THREE.Vector3());
		const was = h.mode;
		if (tool.object && h.placed) h.mode = dock ? nextMode(h.mode, tool.object.getWorldPosition(this._at ??= new THREE.Vector3()).distanceTo(dock)) : 'use'; // (no fan shown: no dock)
		if (h.mode !== was) {
			if (h.mode === 'use') { // (the tool switches on, no glow (build 326's B6): one soft tick, and a light tick in a controller's hand: build-215 asks C10 §5)
				if (this.xr.sound?.notice?.('tool-on') ?? true) { // (a notice: at most once every 1.5 s, D4)
					if (this.xr.soundLevel !== 'off') this.xr.sound.play('tick', 0.35);
					if (c.isController) this.xr.haptics.play(c, 'tick');
				}
			}
			if (h.mode === 'dock' && h.pressed) { h.pressed = false; tool.trigger?.(c, 'up'); } // (back near the fan: a stroke ends)
		}
		const use = h.mode === 'use';
		if (c.isHand) {
			for (const e of c.gestures ?? []) if (e.type === 'lost') tool.gesture?.(c, e);
			const sel = c.touch.select;
			if (use && sel.down && !inert) { h.pressed = true; tool.trigger?.(c, 'down'); this.xr.rules?.acted('held', 'pinch'); }
			if (h.pressed && (sel.up || sel.lost || !c.touch.tracked)) { h.pressed = false; tool.trigger?.(c, 'up'); }
			tool.update?.(dt, c);
			return;
		}
		if (!c.source) return;
		if (c.lost) { if (h.pressed) { h.pressed = false; tool.trigger?.(c, 'up'); } tool.update?.(dt, c); return; } // (out of sight: a stroke ends, nothing new starts; the stale-input checks, S5)
		if (use && s.down.trigger && !inert) { h.pressed = true; tool.trigger?.(c, 'down'); this.xr.rules?.acted('held', 'trigger'); }
		if (h.pressed && s.up.trigger) { h.pressed = false; tool.trigger?.(c, 'up'); }
		if (s.down[key] && !inert) { h.hold = 0; h.fired = false; h.keyDown = true; } // (its owner, the held tool, live: P4)
		if (h.keyDown && s[key] && !h.fired) {
			h.hold += dt;
			if (h.hold >= HOLD) { h.fired = true; tool.secondary?.(c, 'hold'); }
		}
		if (s.up[key]) { if (h.keyDown && !h.fired) tool.secondary?.(c, 'press'); h.keyDown = false; } // (a key already down as it came back does nothing till let go: I14)
		tool.update?.(dt, c);
	}

	/**
	 * The holding hand's input changed (the stale-input checks, S4): its
	 * controller put down for the bare hand, or picked up, or gone. A stroke
	 * or measurement in progress ends; the tool stays in that hand, moved to
	 * its new input at once (no spring, no sound), or waits, hidden, until the
	 * hand comes back. Returns whether the tool has a hand this frame.
	 */
	followSwitch(h) {
		if (h.pressed) { h.pressed = false; h.tool.trigger?.(h.c, 'up'); }
		const side = this.xr.input.controllers.filter((e) => e.source && e.handedness === h.side);
		const next = side.find((e) => (e.isController ? !e.resting && !e.lost : e.touch.tracked)) ?? side[0]; // (in use first: with hands and controllers reported together, not a controller lying on the table)
		if (!next) {
			if (h.tool.object) h.tool.object.visible = false;
			return false;
		}
		h.c = next; h.source = next.source; h.lostT = 0; h.faded = false; h.placed = false;
		if (next.isHand && h.tool.object) h.tool.object.visible = false; // (hidden until the new hand's hold frame places it: never drawn where an old hold left it)
		h.fired = true; // (a second button already down is not the tool's)
		h.buttons = ['trigger', ToolSystem.secondKey(next)];
		h.tool.take?.(next, true);
		return true;
	}

	/**
	 * A bare hand's hold frame (js/hold.js), from this frame's joints: the
	 * palm's middle, out of the palm and forward, the tool along the hand's
	 * aim ray. Tracking lost: the tool never drops; it stays where the hand
	 * was for STICK.LOST_HOLD, then fades over STICK.LOST_FADE, and comes back
	 * with the hand.
	 */
	placeHold(h, dt) {
		const xr = this.xr, c = h.c, input = xr.input, o = h.tool.object, hold = c.hold;
		if (!hold) return false;
		const shape = c.gesture?.shape;
		const wrist = c.touch.tracked && input.joint(c, 'wrist', this._w ??= new THREE.Vector3());
		const knuckle = wrist && input.joint(c, 'middle-finger-phalanx-proximal', this._k ??= new THREE.Vector3());
		if (knuckle && shape) {
			h.lostT = 0;
			const { dir } = handAimRay(xr.headWorld(), xr.viewAxes().right, shape.pinchAt, c.handedness);
			const f = holdFrame(wrist, knuckle, shape.normal, dir, this._frame ??= { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }, toolPose(h.tool.name, c.handedness)); // (each tool its own offsets from the palm)
			const parent = hold.parent;
			parent.updateWorldMatrix(true, false);
			hold.position.copy(parent.worldToLocal(f.position));
			hold.quaternion.copy(parent.getWorldQuaternion(this._pq ??= new THREE.Quaternion()).invert().multiply(f.quaternion));
			if (!o.visible || h.faded) { o.visible = true; h.faded = false; if (!this.xr.fan?.slots.find((s) => s.tool === h.tool)?.spring) o.scale.setScalar(1); }
			return true;
		}
		h.lostT += dt;
		if (h.lostT > STICK.LOST_HOLD) {
			const k = Math.max(0, 1 - (h.lostT - STICK.LOST_HOLD) / STICK.LOST_FADE);
			o.scale.setScalar(Math.max(1e-3, k));
			o.visible = k > 0;
			h.faded = true;
		}
		return false;
	}

	/**
	 * The held tool, if a fresh source placed it and still holds it (else
	 * null): what the fan's magnet may act on. (The fan runs before the tools
	 * each frame, so this frame's freshness is checked here too: a controller
	 * lost, a hand untracked or a source switched this frame never counts.)
	 */
	placedHeld() {
		const h = this.held, c = h?.c;
		return h?.placed && c.source === h.source && (c.isHand ? c.touch.tracked : !c.lost) ? h : null;
	}

	/** A press in progress ends (Meta's menu over the app: the stale-input checks, S6): a stroke stops, nothing is made. */
	drop() {
		const h = this.held;
		if (h?.pressed) { h.pressed = false; h.tool.trigger?.(h.c, 'up'); }
	}

	/** Forgets everything the tools made. */
	clear() {
		for (const tool of this.tools) tool.clear?.();
		for (const o of [...this.annotations.children]) {
			o.removeFromParent();
			o.traverse((m) => { m.geometry?.dispose(); for (const mat of [].concat(m.material ?? [])) mat.dispose(); });
		}
	}

	/** Leaving VR: the held tool goes back to the fan, and what the tools made is cleared. */
	end() {
		this.putBack();
		this.clear();
	}
}
