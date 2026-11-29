// Bare hands at the scale model (js/xr-dollhouse.js): a closed hand on the
// model holds it; the teleport gesture (pinch and hold, point at a room, let
// go once the marker has held still 0.3 s) steps inside; before any pinch, a
// faint hover ray. The palm towards your eyes, or the hand dropped: cancel.
// Methods of the one Dollhouse (mixed in by js/xr-dollhouse.js; moved there
// unchanged, 27 Nov 2026).

import * as THREE from 'three';
import { CLAIM } from './xr-targets.js';
import { HAND } from './theme.js';
import { handAimRay, pinchGate, momentBefore } from './gestures.js';
import { HOLD_REACH, WAIST } from './dollhouse-hold.js';
import { claim, isFresh } from './interaction.js'; // (the gate: a closing fist starts the grab only if its grip is free, rung 6)

// A bare hand steps inside on letting go once the ray has shown SHOWN_FOR, at the landing it showed LOOK_BACK before
// (against the flick of opening fingers): the same rule as walking inside (B6; the interaction harmony's conflict 5).
const SHOWN_FOR = 0.3, LOOK_BACK = 0.1;
const HOVER = { frames: 2, linger: 0.2, away: CLAIM.near, faint: 0.36, solid: 0.9 }; // the hover ray before a pinch: shown after 2 frames in the zone, gone 0.2 s after; not within 15 cm of the model; its opacity, and the aim's

/** The bare hand's aim: methods of the Dollhouse. */
export const aimPart = {
	/** A bare hand's pointing ray, one per hand (from the constructor). */
	initAim(xr) {
		this.handRays = xr.input.controllers.map(() => {
			const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
				new THREE.LineBasicMaterial({ color: HAND.ready, transparent: true, opacity: 0.9 }));
			l.visible = false; l.frustumCulled = false; l.name = 'hand-aim';
			xr.scene.add(l);
			return l;
		});
		xr.hideFromPhotos('room-aim', ...this.handRays);
	},

	/**
	 * Before any pinch (build 120's design, item 5: hover before select): the
	 * an empty bare hand between the eyes and the model, for 2 frames, shows a
	 * faint aim ray and the marker on the room, at once; a pinch then makes it
	 * the aim. Either hand (since 26 Nov 2026); the one already showing keeps it.
	 * Not with the hand at the model (it holds), at a key, or holding a tool,
	 * nor while a controller is in use (its laser points); it goes 0.2 s after the hand leaves. A ray that
	 * slips off the floor for a moment (a wall) keeps the room it was on.
	 */
	hoverAim(dt, spots, busy, box) {
		const xr = this.xr, head = xr.headWorld();
		const h = this.hover ??= { c: null, frames: 0, gone: 0, spot: null, slip: 0 };
		if (h.c && !isFresh(h.c)) this.endHover(); // (its hand lost or frozen: the ray and the room's marker go at once, never lingering on a hand that isn't there; §12.1, 7(g))
		// (The pinch gate: palm not towards you, 20 cm in front, between the waist and the eyes; the harmony's conflict 4.)
		const zone = (c) => {
			const shape = c.gesture?.shape, through = shape?.pinchAt;
			if (!through || !pinchGate(shape, head, xr.viewAxes().forward) || xr.aimBlock(c, through) || box.distanceToPoint(through) < HOVER.away) return false;
			const ray = this._hoverRay ??= new THREE.Ray();
			ray.origin.copy(head); ray.direction.subVectors(through, head).normalize();
			return ray.intersectsBox(box);
		};
		const hands = busy || this.grab || xr.input.active().length ? [] : xr.input.gestureHands().filter((c) => c.touch.tracked && xr.emptyHand(c));
		hands.sort((a, b) => (b === h.c) - (a === h.c)); // (the hand already showing first: the first one wins)
		const c = hands.find(zone) ?? null, inZone = !!c;
		if (inZone) { if (h.c !== c) { this.endHover(); h.c = c; } h.frames++; h.gone = 0; } else h.gone += dt;
		if (!h.c || h.frames < HOVER.frames) { if (!inZone) h.frames = 0; return; }
		if (h.gone > HOVER.linger) { this.endHover(); return; }
		const tip = h.c.gesture?.shape?.pinchAt ?? h.c.touch.tip;
		const { origin, dir } = handAimRay(head, xr.viewAxes().right, tip, h.c.handedness);
		xr.raycaster.set(origin, dir);
		xr.raycaster.far = 5;
		const hit = xr.raycaster.intersectObjects(xr.targets().pointable, false)[0];
		const line = this.handRays[h.c.index], end = hit ? hit.point : origin.clone().addScaledVector(dir, 3);
		const pos = line.geometry.attributes.position;
		pos.setXYZ(0, origin.x, origin.y, origin.z); pos.setXYZ(1, end.x, end.y, end.z);
		pos.needsUpdate = true;
		line.material.opacity = HOVER.faint;
		line.visible = true;
		const floor = hit ? xr.findFloor(hit.point, 0.01) : null;
		const spot = floor ? this.landing(floor) : null;
		if (spot) { h.spot = spot; h.slip = 0; } else if ((h.slip += dt) > HOVER.linger) h.spot = null;
		if (h.spot) spots[h.c.index] = h.spot;
	},

	/** The hover ray goes. */
	endHover() {
		const h = this.hover;
		if (!h?.c) return;
		if (this.handAim?.c !== h.c) this.handRays[h.c.index].visible = false;
		h.c = null; h.frames = 0; h.gone = 0; h.spot = null; h.slip = 0;
	},

	/** Cancels a bare hand's pointing (its ray and marker go). */
	cancelHandAim() {
		if (!this.handAim) return;
		this.handRays[this.handAim.c.index].visible = false;
		this.handAim = null;
	},

	/**
	 * Bare hands at the scale model: a closed hand on the model holds it; the
	 * teleport gesture (pinch and hold, point, let go) steps inside. spots: this frame's
	 * landing per input index (the hand's is added). Returns where to step
	 * inside, or null.
	 */
	handMoves(dt, spots) {
		const xr = this.xr, ui = xr.ui, input = xr.input;
		const box = this.modelBox(this._box2 ??= new THREE.Box3()), p = this._p2 ??= new THREE.Vector3();
		const busy = xr.boardOpen || !xr.live('model'); // (under the card, the switch's flight: presence, P3)
		let jump = null;
		for (const c of input.gestureHands()) {
			const palm = this.holdPoint(c, p);
			const d = palm ? box.distanceToPoint(palm) : Infinity;
			for (const e of c.gestures) {
				if (e.type === 'fist' && !this.grab && d < HOLD_REACH && !busy && claim(c, 'grip', 'model')) { this.cancelHandAim(); this.startGrab(c); } // (a fist on a fan tool is the fan's at the gate: it takes the tool)
				else if ((e.type === 'fistEnd' || e.type === 'lost') && this.grab?.c === c) this.release();
				else if ((e.type === 'open' || e.type === 'lost') && this.handAim?.c === c) { this.cancelHandAim(); xr.sound.play('release'); }
				// The pinch held aims; opening it steps inside (once shown SHOWN_FOR, the landing from LOOK_BACK before).
				// (Either empty hand aims; while one aims, the other's pinch does nothing: the first one wins.)
				else if (e.type === 'pinch' && !this.handAim && !busy && this.grab?.c !== c && xr.emptyHand(c) && !xr.aimBlock(c, c.gesture.shape?.pinchAt) && c.gesture.shape.pinchAt.y >= xr.headWorld().y - WAIST) { // (a hand at your side never aims)
					this.handAim = { c, spot: null, age: 0, past: [] };
					xr.sound.play('aim');
				} else if (e.type === 'pinchEnd' && this.handAim?.c === c) {
					const spot = this.spotBefore(this.handAim, LOOK_BACK);
					if (spot && this.handAim.age >= SHOWN_FOR) jump = spot;
					else { this.cancelHandAim(); xr.sound.play('release'); } // (a quick pinch-and-open, or let go off the model: a slip never moves you)
				}
			}
		}
		const a = this.handAim;
		if (!a) { this.hoverAim(dt, spots, busy, box); return jump; }
		this.endHover();
		if (busy || !a.c.touch.tracked) { this.cancelHandAim(); return null; }
		const through = a.c.gesture.shape?.pinchAt;
		if (!through) return jump;
		if (!jump && through.y < xr.headWorld().y - WAIST) { this.cancelHandAim(); xr.sound.play('release'); return null; } // (the hand dropped)
		const { origin, dir } = handAimRay(xr.headWorld(), xr.viewAxes().right, through, a.c.handedness);
		xr.raycaster.set(origin, dir);
		xr.raycaster.far = 5;
		const hit = xr.raycaster.intersectObjects(xr.targets().pointable, false)[0];
		const line = this.handRays[a.c.index], end = hit ? hit.point : origin.clone().addScaledVector(dir, 3);
		const pos = line.geometry.attributes.position;
		pos.setXYZ(0, origin.x, origin.y, origin.z); pos.setXYZ(1, end.x, end.y, end.z);
		pos.needsUpdate = true;
		line.visible = true;
		line.material.opacity = HOVER.solid;
		const floor = hit ? xr.findFloor(hit.point, 0.01) : null;
		a.spot = floor ? this.landing(floor) : null;
		if (a.spot) spots[a.c.index] = a.spot;
		// The last moments' landings (letting go uses the one LOOK_BACK ago).
		a.age += dt;
		a.past.push({ age: a.age, spot: a.spot });
		while (a.past.length > 2 && a.age - a.past[1].age > LOOK_BACK) a.past.shift();
		return jump;
	},

	/** The landing a hand's aim showed `back` seconds ago (or its oldest kept), else now's. */
	spotBefore(a, back) {
		return momentBefore(a.past, a.age, back)?.spot ?? a.spot;
	},
};
