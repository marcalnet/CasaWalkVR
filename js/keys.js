// Keys you press like real keys (milestone C0; SPEC.md "C0. Hands and touch"):
// a raised face with an icon, a hand-lettered word and a small caption,
// pressed by a fingertip or a controller's tip (js/touch.js), or by a
// controller's laser and trigger. Used by the wrist menu (js/wrist-menu.js)
// and by the doors at the scale model (js/xr-dollhouse.js).
//
// A KeyPad holds a few keys. Its owner places each key's group, sets what it
// shows (setSpec), and calls update() once a frame; update() returns the id of
// a pressed key. A key's look:
//   plain     white face (Settings, Help)
//   filled    filled blue door: one layer in (Walk in →)
//   outline   blue-outlined door: one layer back (← Back)
//   chosen    the board's accent colour, white words: the level chosen in the stack beside the doors
//   flat      not a key: flat, greyed (the "Inside" plate); touching it says no
//   primary   the thing to press, most prominent: the orange fill, white words (the Settings card's Close pill: build 326's D4)

import * as THREE from 'three';
import { canvasTexture } from './canvas-card.js';
import { TOUCH, touchState, stepTouch, reset as resetTouch, ringSize } from './touch.js';
import { WRIST, DOOR, COLOURS, KEY, FONT } from './theme.js';
import { pxFor } from './type-ramp.js';
import { holdsTool, isFree, claim } from './interaction.js'; // (the gate: who owns a button this frame)

export const PX_H = 256; // canvas height of a key face; the width follows its proportions
const RING_GEO = new THREE.RingGeometry(0.4, 0.5, 32); // the hover ring: 1 m across, scaled to ringSize()

export const LASER_REST = 0.15; // seconds a laser rests on a key before its trigger can arm it (laserOnRelease keys)

export class KeyPad {
	/**
	 * xr: the XRExperience; name: for the scene graph; type: how big its words
	 * are (build 215's C5, js/type-ramp.js): { readAt (m: the distance the keys
	 * are read from), label: [min, max] (degrees of the word's cap height: as
	 * large as max where it fits, never under min), fit (a square or round key:
	 * the share of its width the word may fill) }. Without one, the sizes of
	 * before (canvas px).
	 */
	constructor(xr, name, type, owner) {
		this.xr = xr;
		this.name = name;
		this.owner = owner; // (who a laser on these keys claims the trigger for, at the gate: one of js/interaction.js OWNERS, never a default: 'hand keys' or 'key')
		this.type = type;
		this.keys = new Map(); // slot -> key
		this.touches = []; // per input entry: { slot: touch state }
		this.rings = []; // per input entry: the ring under its fingertip
		this.lastClick = [];
		this.atlas = sharedAtlas();
		this.atlas?.addEventListener?.('load', () => this.redraw(true));
		globalThis.document?.fonts?.load?.(`700 40px ${WRIST.labelFont}`).then(() => this.redraw(true)).catch(() => {});
		this._v = new THREE.Vector3(); this._s = new THREE.Vector3();
		this.list = []; // the keys, as a list (no per-frame copies)
		this._faces = []; this._hot = new Set(); this._hits = [];
		this.armed = []; // per controller: the key its trigger went down on (laserOnRelease)
		this.hover = []; // per controller: { k, t }: the key its laser rests on, and for how long
	}

	/** Adds a key of w x h metres; returns it (place its group yourself). round: a round key (w across: the held ← Back); pill: fully rounded ends (D4's Close). */
	add(slot, w = WRIST.key, h = WRIST.key, { round = false, pill = false } = {}) {
		const k = makeKey(`${this.name}-${slot}`, w, round ? w : h, round, pill);
		k.slot = slot; k.w = w; k.h = round ? w : h; k.type = this.type;
		this.keys.set(slot, k);
		this.list = [...this.keys.values()];
		return k;
	}

	/** Removes a key (its group from the scene, its geometry, materials and picture freed): a key changing size is removed and added again. */
	remove(slot) {
		const k = this.keys.get(slot);
		if (!k) return;
		k.group.removeFromParent();
		k.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
		k.texture?.dispose();
		this.keys.delete(slot);
		this.list = [...this.keys.values()];
	}

	/** True if world point p is within margin (metres) of a shown key's face (the nearest point of its rectangle). */
	near(p, margin) {
		for (const k of this.list) {
			let o = k.group, shown = true;
			while (o) { if (!o.visible) { shown = false; break; } o = o.parent; }
			if (!shown) continue;
			const L = k.group.worldToLocal(this._v.copy(p)); // (keys are never scaled: local metres are world metres)
			const dx = Math.max(0, Math.abs(L.x) - k.w / 2), dy = Math.max(0, Math.abs(L.y) - k.h / 2);
			if (Math.hypot(dx, dy, L.z) < margin) return true;
		}
		return false;
	}

	/** What a key shows: { id (null: not pressable), look, icon, label, caption, hold (seconds: pressed only when held this long, a ring filling) }. */
	setSpec(slot, spec) {
		const k = this.keys.get(slot);
		if (k) { k.spec = spec; this.redrawKey(k); }
	}

	redraw(force = false) { for (const k of this.keys.values()) this.redrawKey(k, force); }

	redrawKey(k, force = false) {
		if (!k.spec) return;
		const sig = `${k.spec.id}|${k.spec.look}|${k.spec.label}|${k.spec.caption ?? ''}|${k.hot}|${k.flash > 0}`;
		if (!force && sig === k.sig) return;
		k.sig = sig;
		drawKey(k, k.spec, this.atlas);
		k.face.position.z = k.spec.look === 'flat' ? 0.0045 : WRIST.raise;
	}

	/** A sound (if sound is on) and, on a controller, a vibration. */
	feel(sound, c = null, haptic = null, gain = 1) {
		const xr = this.xr;
		if (sound && xr.soundLevel !== 'off') xr.sound.play(sound, gain);
		if (haptic && c?.isController) xr.haptics.play(c, haptic);
	}

	/**
	 * Once a frame. active: the keys can be pressed now; exclude: an input
	 * entry that may not press them (the hand wearing them). Lasers claim the
	 * trigger of a controller pointing at a key. Returns { action: { id } | null, near }.
	 * Options for keys that sit where hands rest (the doors at the scale model,
	 * the tester's finding): rules (js/touch.js DELIBERATE: a push from the
	 * front with some speed); tips 'hands' (a controller's tip never presses
	 * them); blockers (meshes that, hit first, take the laser: the model behind);
	 * laserOnRelease (a laser presses when the trigger goes down and is let go
	 * over the same key). A key with spec.hold is pressed only once held that
	 * long, by touch or laser (a ring fills; letting go early does nothing).
	 */
	update(dt, { active = true, exclude = null, skip = null, tips = 'all', blockers = null, laserOnRelease = false, rules = TOUCH, progress = null } = {}) {
		const xr = this.xr, input = xr.input, now = performance.now() / 1000;
		let action = null, laserHot = null, laserPress = false;
		const keys = this.list;
		for (const k of keys) k.progress = progress?.[k.slot] ?? 0; // (progress: a hold counted elsewhere, e.g. B or Y held for ← Back; skip(c): an input that may not press these keys this frame)
		// Lasers: a controller pointing at a key; the trigger presses it.
		if (active) {
			const faces = this._faces;
			faces.length = 0;
			for (const k of keys) if (k.out && k.group.visible) faces.push(k.face);
			for (const c of input.pointers()) { // (proved real: a controller seen again points at nothing until it moves or a button changes, §12.1)
				if (c === exclude || skip?.(c) || !isFree(c, 'trigger') || !faces.length) { this.armed[c.index] = null; if (this.hover[c.index]) this.hover[c.index].k = null; continue; } // (a trigger anyone owns already this frame, at the gate. A laser standing aside rests anew when it comes back: a press needs its 0.2 s on the key again)
				input.setRaycaster(c, xr.raycaster);
				const hits = this._hits;
				hits.length = 0;
				xr.raycaster.intersectObjects(faces, false, hits);
				const hit = hits[0];
				if (hit && blockers?.length) {
					hits.length = 0;
					xr.raycaster.intersectObjects(blockers, false, hits);
					if (hits[0] && hits[0].distance < hit.distance) { this.armed[c.index] = null; continue; } // (the model is in front)
				}
				if (!hit) { if (!c.state.trigger) this.armed[c.index] = null; if (this.hover[c.index]) this.hover[c.index].k = null; continue; }
				claim(c, 'trigger', this.owner); // (the gate: free, checked above)
				input.showHit(c, hit.distance);
				const k = hit.object.userData.key;
				laserHot = k;
				if (c.state.trigger) laserPress = true; // (a trigger held on a key: it is being pressed)
				const hv = this.hover[c.index] ??= { k: null, t: 0 };
				if (hv.k === k) hv.t += dt; else { hv.k = k; hv.t = 0; }
				if (k.spec?.hold) {
					// Held: the trigger goes down over the key and stays down for spec.hold.
					const a = this.armed[c.index];
					if (c.state.down.trigger) this.armed[c.index] = { k, t: 0, done: false };
					else if (a?.k === k && c.state.trigger && !a.done) {
						a.t += dt;
						k.progress = Math.max(k.progress, a.t / k.spec.hold);
						if (a.t >= k.spec.hold) { a.done = true; action = this.press(k, c) ?? action; }
					} else if (a && (a.k !== k || !c.state.trigger)) this.armed[c.index] = null;
					continue;
				}
				if (!laserOnRelease) { if (c.state.down.trigger) action = this.press(k, c) ?? action; continue; }
				// (Armed only if the laser rested on the key before the trigger went down: a pull
				// aimed through the doors at the model never presses one; the tester's finding.)
				if (c.state.down.trigger) this.armed[c.index] = hv.t >= LASER_REST ? k : null;
				if (c.state.up.trigger) { if (this.armed[c.index] === k) action = this.press(k, c) ?? action; this.armed[c.index] = null; }
			}
		}
		// Touch: every fingertip and controller tip but the excluded one.
		let near = false, pressing = !!laserPress;
		const hot = this._hot;
		hot.clear();
		for (const c of input.controllers) {
			const row = this.touches[c.index] ||= {};
			const ring = this.rings[c.index] ||= makeRing(xr);
			ring.visible = false;
			const can = active && c !== exclude && !skip?.(c) && c.touch.tracked && !holdsTool(c) && (tips !== 'hands' || c.isHand);
			for (const k of keys) {
				const st = row[k.slot] ||= Object.assign(touchState(), { lx: 0, ly: 0, seen: false });
				if (!can || !k.out || !k.group.visible) { if (st.phase !== 'away') resetTouch(st); st.seen = false; continue; }
				const L = k.group.worldToLocal(this._v.copy(c.touch.tip));
				const flat = k.spec?.look === 'flat';
				const faceZ = flat ? 0.0045 : WRIST.raise;
				const inside = Math.abs(L.x) <= k.w / 2 + TOUCH.MARGIN && Math.abs(L.y) <= k.h / 2 + TOUCH.MARGIN;
				const depth = (L.z - faceZ) - TOUCH.RADIUS / k.group.getWorldScale(this._s).x;
				const lateral = st.seen ? Math.hypot(L.x - st.lx, L.y - st.ly) : 0;
				st.lx = L.x; st.ly = L.y; st.seen = true;
				for (const e of stepTouch(st, { depth, inside, lateral, dt }, rules)) {
					if (e === 'contact') {
						st.noticed = xr.sound?.notice?.(flat ? 'touch-off' : 'touch') ?? true; // (a notice: at most once a meaning every 1.5 s, D4; its leaving sound with it)
						if (st.noticed) { if (flat) this.feel('deny', c, 'deny'); else this.feel('tick', c, 'tick', 0.5); }
						if (!flat && k.spec?.hold) st.holdT = 0; // (a held key fills from the first contact, with the touch sound: the asks 3.2; the UX review's C2)
					} else if (e === 'click' && !flat && k.spec?.hold) st.holdT ??= 0; // (held: counted below; a click doesn't restart it)
					else if (e === 'click' && !flat && now - (this.lastClick[c.index] ?? -1) >= TOUCH.PANEL_GAP) {
						this.lastClick[c.index] = now;
						action = this.press(k, c) ?? action;
					} else if (e === 'release' && st.noticed !== false) this.feel('release', null, null, 0.6);
				}
				// A held key: pressed once the tip has stayed on it (in contact or pushed in) for spec.hold.
				if (st.holdT != null) {
					if (st.phase !== 'pressed' && st.phase !== 'contact') st.holdT = null;
					else if (st.holdT >= 0) {
						st.holdT += dt;
						k.progress = Math.max(k.progress, st.holdT / k.spec.hold);
						if (st.holdT >= k.spec.hold) { st.holdT = -1; action = this.press(k, c) ?? action; } // (-1: done until released)
					}
				}
				if (st.phase === 'contact' || st.phase === 'pressed') pressing = true;
				if (st.phase === 'hover' || st.phase === 'contact' || st.phase === 'pressed') {
					hot.add(k);
					if (ring.parent !== k.group) k.group.add(ring);
					ring.position.set(L.x, L.y, faceZ + 0.001 - (flat ? 0 : st.push));
					ring.scale.setScalar(ringSize(Math.max(depth, 0)));
					ring.visible = true;
				}
			}
			// The blue fingertip lights up near a key.
			if (ring.visible) { near = true; if (xr.handViews?.[c.index]) xr.handViews[c.index].near = true; }
		}
		// Keys: pushed in with the finger, tinted when hovered, a flash when pressed.
		for (const k of keys) {
			let push = 0;
			for (const row of this.touches) if (row?.[k.slot]) push = Math.max(push, row[k.slot].push);
			if (k.spec?.look !== 'flat') k.face.position.z = WRIST.raise - Math.min(push, WRIST.raise - 0.001);
			k.hot = hot.has(k) || laserHot === k;
			k.flash = Math.max(0, k.flash - dt);
			this.redrawKey(k);
			if (k.spec?.hold) this.showProgress(k, dt);
		}
		return { action, near: near || !!laserHot, hot, pressing }; // (pressing: a tip in contact or pushed in, or a trigger held on a key)
	}

	/** A held key's ring round its edge (HoldRing): its track while touched or aimed at, filling while held (k.progress 0..1). */
	showProgress(k, dt) {
		if (!k.ring) {
			k.ring = new HoldRing(Math.min(k.w, k.h) / 2 + 0.001);
			k.ring.group.position.z = WRIST.raise + 0.002;
			k.group.add(k.ring.group);
		}
		k.ring.update(dt, Math.min(1, k.progress), k.hot || k.progress > 0);
	}

	/** A key pressed (by touch or laser): its action, with feedback. */
	press(k, c) {
		if (!k.spec?.id) { this.feel('deny', c, 'deny'); return null; }
		k.flash = 0.15;
		k.ring?.flash();
		this.feel('press', c, 'click');
		return { id: k.spec.id, by: c }; // (by: the input that pressed it: the report's pulse goes to that hand, js/report.js)
	}

	/** Forgets every touch in progress (closing, leaving VR): nothing completes. */
	reset() {
		for (const row of this.touches) for (const st of Object.values(row ?? {})) { resetTouch(st); st.seen = false; st.holdT = null; }
		this.armed.length = 0;
		for (const r of this.rings) if (r) r.visible = false;
	}
}

let atlas = null;
/** The icon atlas (assets/ui/wrist-keys.png), loaded once for every pad. */
function sharedAtlas() {
	if (typeof Image === 'undefined') return null;
	if (!atlas) { atlas = new Image(); atlas.src = WRIST.icons; }
	return atlas;
}

/**
 * The ring of a held key (the next-build asks 3.2): just outside its edge, a 4 mm
 * line in the theme's text colour; its track (25%) shows as soon as a fingertip
 * or laser is on the key, the fill (90%) grows clockwise from the top while it
 * is held, drains back in 0.2 s if let go early, and flashes once (0.1 s) when
 * full. The same ring fills on ← Back while B or Y is held (js/wrist-menu.js, js/xr-ui.js).
 */
export class HoldRing {
	/** r: the inner radius (m), just outside what it circles; colour: its track and fill (graphite round a key). */
	constructor(r, colour = COLOURS.text) {
		const mat = (opacity) => new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthTest: false, depthWrite: false });
		this.group = new THREE.Group();
		this.group.name = 'hold-ring';
		this.track = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.004, 64), mat(0.25));
		this.fill = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.004, 64, 1, Math.PI / 2, -Math.PI * 2), mat(0.9));
		this.fill.material.side = THREE.DoubleSide; // (swept clockwise, its triangles face away: one-sided, the fill was never drawn, build 247's A4)
		for (const m of [this.track, this.fill]) { m.renderOrder = 43; m.raycast = () => {}; this.group.add(m); }
		this.group.visible = false;
		this.shown = 0; // the fill drawn (it drains back after an early let-go)
		this.flashT = 0;
	}

	/** Once a frame: progress (0..1) held so far; on (a fingertip or laser on it, or held). */
	update(dt = 1 / 72, progress = 0, on = false) {
		this.shown = progress > 0 ? progress : Math.max(0, this.shown - dt / 0.2);
		this.flashT = Math.max(0, this.flashT - dt);
		this.group.visible = on || this.shown > 0 || this.flashT > 0;
		this.fill.geometry.setDrawRange(0, Math.floor(64 * Math.min(1, this.flashT > 0 ? 1 : this.shown)) * 6);
		this.fill.material.opacity = this.flashT > 0 ? (Math.sin(this.flashT / 0.1 * Math.PI) > 0 ? 1 : 0.5) : 0.9;
	}

	/** Full: one flash (0.1 s; t for a longer one, e.g. the Skip key appearing: 0.3 s). */
	flash(t = 0.1) { this.flashT = t; }
}

/** A key: a thin base and a raised face, w x h metres (round: a disc w across). */
function makeKey(name, w, h, round = false, pill = false) {
	const group = new THREE.Group();
	group.name = name;
	// (A square key's base follows its face's rounded corners, 44 of 256 px: square corners read as a grey frame on the pause's black, the Designer after D2.)
	const base = new THREE.Mesh(round ? new THREE.CylinderGeometry(w / 2, w / 2, 0.004, 40).rotateX(Math.PI / 2) : pill ? pillSlab(w, h, 0.004) : roundSlab(w, h, 0.004, Math.min(w, h) * 38 / PX_H), new THREE.MeshLambertMaterial({ color: WRIST.edge }));
	base.position.z = 0.002;
	const pxW = Math.round(PX_H * w / h);
	const { canvas, texture } = canvasTexture(pxW, PX_H);
	const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
	face.position.z = WRIST.raise;
	face.renderOrder = 40;
	face.raycast = raycastBothSides; // (a laser from the resting hand meets a wrist key from below its plane: build 215's A5)
	group.add(base, face);
	const k = { group, base, face, canvas, texture, w, h, round, pill, spec: null, sig: '', hot: false, flash: 0, out: true };
	face.userData.key = k;
	return k;
}

/** A slab w x h, d deep, its corners rounded by r, centred on its middle. */
function roundSlab(w, h, d, r) {
	const s = new THREE.Shape(), x = w / 2, y = h / 2;
	s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y);
	s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
	return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -d / 2);
}

/** A slab w x h, d deep, with fully rounded ends (a pill), centred on its middle. */
function pillSlab(w, h, d) {
	const r = Math.min(w, h) / 2, s = new THREE.Shape();
	s.absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
	s.absarc(-w / 2 + r, 0, r, Math.PI / 2, Math.PI * 1.5, false);
	return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 12 }).translate(0, 0, -d / 2);
}

/**
 * A key face takes a laser from either side. The keys face the eyes, so a
 * laser from the resting hand often meets them edge-on or from just behind
 * their plane (the wrist keys over the other wrist: build 215's A5, ← Back
 * by laser did nothing). Drawn one-sided as before; only the hit test is
 * two-sided.
 */
function raycastBothSides(raycaster, out) {
	const m = this.material, side = m.side;
	m.side = THREE.DoubleSide;
	THREE.Mesh.prototype.raycast.call(this, raycaster, out);
	m.side = side;
}

/**
 * Draws a key's face: its look, icon, word and caption. Square keys stack
 * them (icon above the word); wide keys put the icon on the left.
 */
function drawKey(k, s, atlas) {
	if (!k.canvas) return;
	const ctx = k.canvas.getContext('2d'), w = k.canvas.width, h = k.canvas.height, r = k.round || k.pill ? h / 2 - 6 : 44; // (round: a disc, so the shape itself says "hold"; a pill: its ends fully round)
	ctx.clearRect(0, 0, w, h);
	const flash = k.flash > 0;
	const fill = s.look === 'primary' ? (k.hot ? KEY.primaryHot : COLOURS.primary) : s.look === 'chosen' ? COLOURS.accent : s.look === 'filled' ? (k.hot ? '#3f70e0' : DOOR.fill) : s.look === 'flat' ? WRIST.flat : flash || k.hot ? COLOURS.hover : WRIST.face;
	const ink = s.look === 'primary' ? KEY.primaryText : s.look === 'chosen' ? COLOURS.accentText : s.look === 'filled' ? DOOR.text : s.look === 'outline' ? DOOR.outline : s.look === 'flat' ? WRIST.flatText : WRIST.text;
	roundRect(ctx, 6, 6, w - 12, h - 12, r);
	ctx.fillStyle = flash && s.look === 'filled' ? COLOURS.accent : fill;
	ctx.fill();
	ctx.lineWidth = s.look === 'outline' ? 12 : 4;
	ctx.strokeStyle = s.look === 'outline' ? DOOR.outline : k.hot && s.look !== 'flat' ? COLOURS.hoverEdge : WRIST.edge;
	if (s.look !== 'filled' && s.look !== 'chosen' && s.look !== 'primary') ctx.stroke();
	// The icon, from the atlas: dark, white (on blue) or blue (on the outline door).
	const row = s.look === 'filled' ? 1 : s.look === 'outline' ? 2 : 0;
	const col = WRIST.iconOrder.indexOf(s.icon);
	const icon = s.icon && atlas?.complete && atlas.naturalWidth && col >= 0;
	const n = WRIST.iconSize, hasText = !!s.caption, wide = w > h * 1.3, range = labelRange(k);
	const font = `700 %px ${WRIST.labelFont}`;
	ctx.fillStyle = ink;
	ctx.textBaseline = 'middle';
	if (wide) {
		// Icon on the left, the word and caption beside it; with no icon the word is centred in the key (the Designer, after D2).
		const size = 120, x0 = icon ? 40 + size + 24 : 40;
		if (icon) ctx.drawImage(atlas, col * n, row * n, n, n, 40, (h - size) / 2, size, size);
		ctx.textAlign = icon || hasText ? 'left' : 'center';
		const word = fitText(ctx, s.label, w - x0 - 30, range ? range.max : 70, font, range?.min, !!range);
		k.labelPx = word.px; k.labelText = word.text;
		ctx.fillText(word.text, icon || hasText ? x0 : (x0 + w - 30) / 2, hasText ? h * 0.42 : h / 2);
		if (hasText) {
			ctx.globalAlpha = 0.9;
			fitText(ctx, s.caption, w - x0 - 30, 34, `500 %px ${FONT}`);
			ctx.fillText(s.caption, x0, h * 0.72);
			ctx.globalAlpha = 1;
		}
	} else {
		ctx.textAlign = 'center';
		const flat = s.look === 'flat';
		const word = fitText(ctx, s.label, range ? w * k.type.fit : w - 30, range ? range.max : flat ? 50 : 44, font, range?.min, !!range);
		k.labelPx = word.px; k.labelText = word.text;
		let iconY, size, labelY, captionY;
		if (range) {
			// Sized in degrees: icon, word and caption stacked, the stack centred.
			const px = k.labelPx, cap = hasText ? CAPTION_PX : 0, gap = 8;
			size = s.icon ? (hasText ? 76 : 88) : 0;
			let y = (h - (size ? size + gap : 0) - px - (hasText ? gap + cap : 0)) / 2;
			iconY = y; y += size ? size + gap : 0;
			labelY = y + px / 2; y += px + gap;
			captionY = y + cap / 2;
		} else {
			iconY = hasText ? 30 : 44; size = hasText ? 92 : 104;
			labelY = flat ? (hasText ? 110 : 128) : hasText ? 156 : 186;
			captionY = flat ? 168 : 206;
		}
		if (icon) ctx.drawImage(atlas, col * n, row * n, n, n, (w - size) / 2, iconY, size, size);
		labelY -= (s.wordUp ?? 0) * (h / k.h); // (a word raised over something drawn in the key: Skip's bar, build 345's D5)
		ctx.font = font.replace('%', k.labelPx);
		ctx.fillText(word.text, w / 2, labelY);
		if (hasText) {
			ctx.globalAlpha = s.look === 'filled' ? 0.92 : 0.85;
			fitText(ctx, s.caption, w - 30, CAPTION_PX, `500 %px ${FONT}`);
			ctx.fillText(s.caption, w / 2, captionY);
			ctx.globalAlpha = 1;
		}
	}
	k.texture.needsUpdate = true;
}

/**
 * Sets ctx.font at px, smaller in steps of 2 while text is wider than maxW,
 * never under min; returns { px, text }. ellipsis: still too wide at min, the
 * word is cut and ends in "…" (a key's word never runs off it: build 215's C5).
 */
function fitText(ctx, text, maxW, px, font, min = 12, ellipsis = false) {
	let size = px;
	ctx.font = font.replace('%', size);
	while (size > min && ctx.measureText(text).width > maxW) { size = Math.max(min, size - 2); ctx.font = font.replace('%', size); }
	if (ellipsis && ctx.measureText(text).width > maxW) {
		let cut = [...text];
		while (cut.length > 1 && ctx.measureText(cut.join('').trimEnd() + '\u2026').width > maxW) cut.pop();
		text = cut.join('').trimEnd() + '\u2026';
	}
	return { px: size, text };
}

const CAPTION_PX = 26; // a square or round key's caption (canvas px): 0.65° on a 7 cm key at 0.45 m (tests/type-ramp.test.js)

/**
 * A key's word, smallest and largest (canvas px), from its pad's type (build
 * 215's C5): its cap height min and max degrees at readAt. Null: no type.
 */
export function labelRange(k) {
	const t = k.type;
	if (!t) return null;
	const mPerPx = k.h / PX_H, most = Math.floor(PX_H * 0.63); // (never taller than the key: a 3 cm level key, with more than six levels, gets 1.1°)
	return { min: Math.min(most, pxFor(t.label[0], 'kalam', mPerPx, t.readAt)), max: Math.min(most, pxFor(t.label[1], 'kalam', mPerPx, t.readAt)) };
}

function roundRect(ctx, x, y, w, h, r) {
	ctx.beginPath();
	ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
}

function makeRing(xr) {
	const ring = new THREE.Mesh(RING_GEO, new THREE.MeshBasicMaterial({ color: KEY.ring, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false }));
	ring.renderOrder = 42;
	ring.visible = false;
	ring.name = 'touch-ring';
	xr.hideFromPhotos('key-ring', ring);
	return ring;
}
