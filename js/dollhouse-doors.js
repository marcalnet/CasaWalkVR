// The doors at the scale model (js/xr-dollhouse.js): Walk in → and the levels
// stack, about waist height in front of you, tilted up towards you; pressed by
// touch, a controller's tip or its laser (the press itself: js/keys.js). They
// follow a new head height or lean, fade while the Settings wing is open, and the
// levels stack is built per home. Methods of the one Dollhouse (mixed in by
// js/xr-dollhouse.js; moved there unchanged, 27 Nov 2026).

import * as THREE from 'three';
import { EYE_BELOW_TOP, DOLLHOUSE_PERSON } from './xr-scene.js';
import { KeyPad, PX_H } from './keys.js';
import { RAMP, pxFor, kalamEm } from './type-ramp.js';
import { Label } from './panel.js';
import { ease } from './tween.js';
import { INV } from './interaction.js';

// The door at the scale model, metres (the user's Quest 2 tests): Walk in →.
// (Its ← Back, held 0.6 s to leave VR, went on 26 Nov 2026: leaving is the
// wrist's ← Back, or the Meta button. Walk in → and the levels kept their places.)
// They float a little over waist height in front of you (on the plinth's edge
// you had to crouch to touch them with bare hands), close enough to touch, and
// low enough to stay under the line from the eyes to the model's near edge (at
// least 2° below it). Within the handbook's limits and the rulebook's band
// (docs/INTERACTION_RULES.md §2.2; the Designer, 28 Nov 2026, build 247's C7):
// their centre about 51° below the eye line and 0.64 m from the eyes, never a
// corner past 60° down, with a margin for the head moving within the follow.
// Walk in → in the middle, narrow (build 247's C7c: beside the main hand, C7b,
// it sat where the ready hand rests, hidden by it); the levels stack outside the
// off hand's line, so its lasers to the house never meet a level key (C7b);
// the stack mirrors with the main hand. A low aim at a near room may meet Walk
// in →: both step inside, and the dot shows which.
export const DOOR_IN = [0.20, 0.09]; // (0.32 wide until C7b: the label still fits, 18 mm capitals)
export const DOOR_IN_X = 0; // Walk in →'s middle (0.065 until C7b; 0.38 to the main hand's side in C7b)
const LEVELS_IN = 0.30; // the levels stack's inner edge, to the other side (mirrored with the main hand): outside that hand's own line, as Walk in → is (C7b, checks 5 and 9)
const DOOR_BELOW_EYES = 0.50; // about waist height (the user's word), standing or seated (the lift keeps the eyes at the same height); 0.62 until C7
const DOOR_AHEAD = 0.40; // in front of where your head was when they were placed; 0.36 until C7
const DOOR_MAX_BELOW = 56; // degrees: their centre seen further below the eyes than this (leaning forward), they are placed again
const DOOR_LEAN_MAX = 0.15; // they follow a head leaning at most this far forward or back (m): never further into the plinth
// Nearly upright (70° from flat, facing you): a push from the front is a push forward;
// a hand lowered onto it from above is far off its normal and never presses it.
const DOOR_TILT = 70;
// The levels: a stack of keys on the main hand's side (build 326's B9, the user's decision: the tools' side holds no live key, so
// the resting tools never cover one; before, the off hand's side), ground at the bottom like the building's section (the UX design of 25 Nov).
// The level keys (build 215's C5, the Designer's): 5 cm tall, 4 cm with more than six levels, big enough for 18 mm capitals.
// Every key in the stack takes one width: enough for its longest name at 1.4°, between 11 and 14 cm (levelKeyWidth). Its inner
// edge stays at LEVELS_IN (levelsX), out of the corridor to the house (−0.27 to +0.27) for every home; a wider stack grows
// outward (11 cm: to 0.41 m, 14 cm: to 0.44 m, about 48°; build 247's C7b, checks 5 and 9: until then it grew towards Walk in →).
export const LEVEL_KEY = [0.11, 0.05], LEVEL_KEY_MANY = 0.04, LEVEL_GAP = 0.012, LEVEL_W = [0.11, 0.14]; // (m)
// The words on the doors and levels (js/type-ramp.js): Kalam, read from about 0.72 m, up to 1.5°; a name too long for a
// 14 cm key shrinks, never under 1.2°, and past that ends in "…".
export const DOOR_TYPE = { readAt: 0.72, label: [1.2, 1.5], fit: 0.8 };
const LEVEL_PAD = 70; // a wide key's word has 40 px before it and 30 after (canvas px: js/keys.js)

/** The stack's one key width (m) for these names on keys h tall: the longest at 1.4°, between 11 and 14 cm. */
export function levelKeyWidth(names, h) {
	const mPerPx = h / PX_H, px = Math.min(Math.floor(PX_H * 0.63), pxFor(RAMP.kalam, 'kalam', mPerPx, DOOR_TYPE.readAt));
	const em = Math.max(0, ...names.map(kalamEm));
	return Math.min(LEVEL_W[1], Math.max(LEVEL_W[0], (em * px + LEVEL_PAD) * mPerPx));
}

/** The stack's middle (x, m; on the main hand's side: + for a right main hand, mirrored for a left) for keys w wide: its inner edge fixed at LEVELS_IN. */
export const levelsX = (w) => LEVELS_IN + w / 2;

const DOORS_FADE = 0.15; // seconds: the doors fade out while the board is open (they showed through it), and back
const DOOR_GLIDE = 0.25; // seconds: every re-place of the follow glides there, smoothstep (build 247's C7, the Designer, 28 Nov: up to 8 cm in one frame read as a glitch)
const DOOR_FOLLOW = 0.08; // the doors move to a new head height, or a head further forward or back, once it differs by this much (m)

const PLINTH_CLEAR = 0.02; // (m) any part of a key below the plinth's top stays at least this far in front of its front face

/**
 * The doors' height y (stage space) raised, if needed, so no key goes into
 * the plinth (the Tester's finding on 4f9be8a: a tall levels stack, or eyes a
 * little lower, reaches below the plinth's top, and leaning forward took it
 * behind the front face, hidden and unpressable). Raised, not held back: held
 * back, the keys came nearer under the eyes and Walk in →'s corners passed the
 * rulebook's 60° (§2.2); raised, they are seen less far down. z: the doors'
 * depth (forward is -z); spans: each key's local height range [low, high] in
 * the doors' group. The group tilts up towards you by (90° − DOOR_TILT), so a
 * key's upper part is further from you: every part of a key further than
 * PLINTH_CLEAR in front of the front face stands at or over the top. Pure.
 */
export function overPlinth(y, z, spans, { front, top }, tilt = DOOR_TILT) {
	const a = THREE.MathUtils.degToRad(90 - tilt), cos = Math.cos(a), sin = Math.sin(a);
	const behind = (z - front - PLINTH_CLEAR) / sin; // (the local height from which a key's face is less than PLINTH_CLEAR in front of the front face)
	for (const [low, high] of spans) {
		if (high <= behind) continue; // (wholly in front of the plinth: free to reach below its top)
		y = Math.max(y, top - Math.max(low, behind) * cos);
	}
	return y;
}

/** How far below the eye line (degrees) a point is seen from the eyes, both in one space. */
export const belowEyes = (eye, p) => Math.atan2(eye.y - p.y, Math.hypot(p.x - eye.x, p.z - eye.z)) * 180 / Math.PI;

/** The doors' and levels' methods of the Dollhouse. */
export const doorsPart = {
	/** The doors and the levels stack (from the constructor). */
	initDoors(xr) {
		// The door at the scale model (the user's Quest 2 tests): always there,
		// without opening anything. A big Walk in → in front of you at waist
		// height, tilted up towards you, the levels on its left. Pressed by
		// touch, a controller's tip or its laser.
		this.doors = new KeyPad(xr, 'plinth-door', DOOR_TYPE, 'key'); // (the ladder's rung 4, at the gate: js/interaction.js)
		this.doorGroup = new THREE.Group();
		this.doorGroup.name = 'plinth-doors';
		this.doorGroup.add(this.doors.add('in', ...DOOR_IN).group);
		this.doors.setSpec('in', { id: 'in', look: 'filled', icon: 'in', label: 'Walk in \u2192' }); // (no caption: it repeated the label; decision A5, the UX review's S6)
		this.levelCount = 0; // the keys in the stack now (level keys are slots 'level0', 'level1'... of the doors' pad)
		this.levelTitle = new Label({ height: 0.026 });
		this.levelTitle.set('Levels');
		this.doorGroup.add(this.levelTitle.mesh);
		xr.stage.add(this.doorGroup);
		xr.hideFromPhotos('doors', this.doorGroup);
		this.doorAlpha = 1; // 0 while the settings board is open (the Quest 2 design's item 7)
		this.placeDoors();
	},

	/**
	 * The doors in front of where you stand, at waist height for eyes at
	 * eyeY and the head at headZ (stage space, forward is -z; by default
	 * where the lift puts the eyes, over where you stand), the head's lean
	 * taken up to DOOR_LEAN_MAX, tilted up towards you: Walk in → in the
	 * middle, the levels beside the off hand (C7b, C7c). glide: the follow's
	 * re-place, which glides there (DOOR_GLIDE); otherwise (a new session or
	 * home, the main-hand swap behind the open wing) at once.
	 */
	placeDoors(eyeY = DOLLHOUSE_PERSON - EYE_BELOW_TOP, headZ = 0, { glide = false } = {}) {
		const side = this.doorSide = this.xr.mainHand === 'left' ? -1 : 1; // (+1: a right main hand, the levels on the right since build 326's B9; the one main-hand helper, js/xr.js mainHand)
		this.doors.keys.get('in').group.position.set(side * DOOR_IN_X, 0, 0);
		this.plateWant = -side; // (the scale plate on the other side, opposite the levels: they hid its ratio, the Designer after B9; sidePlate moves it)
		this.sidePlate(0, !this.plateSeen());
		// The levels: at the doors' height, on the main hand's side (build 326's B9).
		const n = this.levelCount, h = n > 6 ? LEVEL_KEY_MANY : LEVEL_KEY[1], x = side * levelsX(this.levelW ?? LEVEL_W[0]);
		for (let i = 0; i < n; i++) this.doors.keys.get(`level${i}`).group.position.set(x, (i - (n - 1) / 2) * (h + LEVEL_GAP), 0);
		this.levelTitle.mesh.position.set(x, ((n - 1) / 2) * (h + LEVEL_GAP) + h / 2 + 0.02, 0.002);
		let y = eyeY - DOOR_BELOW_EYES;
		const z = THREE.MathUtils.clamp(headZ, -DOOR_LEAN_MAX, DOOR_LEAN_MAX) - DOOR_AHEAD;
		// Never into the plinth: leaning forward with a tall stack (or eyes a little low), the doors
		// rise just enough for every key over the plinth to stand over its top. Every key counts,
		// whatever its side: the plinth may still be the last home's here (js/xr.js setModel).
		// (The levels' title stands over the stack's top key, so it clears the top with it.)
		if (this.xr.plinthSize) {
			const front = -(this.xr.plinthDistance - this.xr.plinthSize.D / 2);
			const slots = ['in', ...Array.from({ length: n }, (_, i) => `level${i}`)];
			const spans = slots.map((slot) => { const k = this.doors.keys.get(slot), ky = k.group.position.y; return [ky - k.h / 2, ky + k.h / 2]; });
			y = overPlinth(y, z, spans, { front, top: this.xr.plinthH });
		}
		if (glide) this.doorGlide = { from: this.doorGroup.position.clone(), to: new THREE.Vector3(0, y, z), t: 0 };
		else { this.doorGlide = null; this.doorGroup.position.set(0, y, z); }
		this.doorGroup.rotation.set(-(Math.PI / 2 - THREE.MathUtils.degToRad(DOOR_TILT)), 0, 0);
		this.doorEyes = eyeY;
		this.doorHeadZ = headZ;
	},

	/**
	 * The doors follow the head (sitting down, standing up, stepping or
	 * leaning forward or back): placed again once the eyes are 8 cm higher
	 * or lower, or 8 cm further forward or back, than when they were placed,
	 * or when their centre is seen more than 56° below the eyes (build 247's
	 * C7: never a corner past the rulebook's −60°). Never while a key is being
	 * pressed; a hand only near them never stops them (C7c). Each re-place
	 * glides there in DOOR_GLIDE, but only while every frame of the glide
	 * keeps every key inside the rulebook's bands (I11: +10° to −60° from the
	 * eyes at that moment); a frame that would leave them ends the glide at
	 * once at its end place (the Designer's ruling after the emulator runs,
	 * 28 Nov: sitting down or a deep lean, when the view is moving anyway).
	 * Under a press nothing moves, a snap included (a key never moves under a
	 * finger): a press begun mid-glide holds it where it is until let go, and
	 * the frame it is let go they are placed again by the same rule, so the
	 * first frame after a press is inside I11 (I11's press exception).
	 */
	followDoors(door, dt = 0) {
		this.doorPress = !!door.pressing; // (the rulebook's watch: I11 spares the doors only while they are pressed)
		if (door.pressing) return; // (a fingertip in contact or pushed in, or a trigger held on a key: js/keys.js)
		const eyes = this.xr.headWorld(), head = this.xr.stage.worldToLocal(eyes.clone());
		if (head.y <= 0.5) return; // (no pose yet, or nonsense)
		const moved = Math.abs(head.y - this.doorEyes) > DOOR_FOLLOW || Math.abs(head.z - this.doorHeadZ) > DOOR_FOLLOW;
		// (A head leaning past DOOR_LEAN_MAX can keep the centre past 56° below: then they are placed
		// again every frame, at the same place. Harmless: a few multiplications.)
		if (moved || belowEyes(head, this.doorGlide?.to ?? this.doorGroup.position) > DOOR_MAX_BELOW) this.placeDoors(head.y, head.z, { glide: true }); // (judged where they are going: a glide is never restarted by its own way there)
		const g = this.doorGlide;
		if (g) {
			g.t = Math.min(1, g.t + dt / DOOR_GLIDE);
			this.doorGroup.position.lerpVectors(g.from, g.to, ease.smoothstep(g.t));
			if (g.t >= 1 || !this.doorsInside(eyes)) { // (arrived, or this frame would leave the bands: at its end place now)
				if (g.t < 1) this.doorSnaps = (this.doorSnaps ?? 0) + 1; // (counted: the emulator shows one)
				this.doorGroup.position.copy(g.to); this.doorGlide = null;
			}
		}
	},

	/**
	 * Under the veil (the pause's dark, the fade of a move between places:
	 * fully opaque), once a frame: the doors catch up with the head at once,
	 * no glide, by followDoors' rule (moved 8 cm, past 56° below, or a key
	 * outside I11's bands). So the first frame the veil lets anything through
	 * shows them in their place, never gliding up from where the head left
	 * them (the Designer's ruling on the fuzz's finding, 28 Nov). Nothing can
	 * press them then (the modes wait: js/xr.js).
	 */
	catchUpDoors() {
		const eyes = this.xr.headWorld(), head = this.xr.stage.worldToLocal(eyes.clone());
		if (head.y <= 0.5) return; // (no pose yet, or nonsense)
		const moved = Math.abs(head.y - this.doorEyes) > DOOR_FOLLOW || Math.abs(head.z - this.doorHeadZ) > DOOR_FOLLOW;
		if (moved || this.doorGlide || belowEyes(head, this.doorGroup.position) > DOOR_MAX_BELOW || !this.doorsInside(eyes)) this.placeDoors(head.y, head.z);
		this.sideDoors(); // (the main hand changed inside: on its side before the place is lit, never fading in view)
	},

	/** Whether every shown door and level key is inside I11's bands (+10° to −60°) seen from the eyes (world). */
	doorsInside(eyes) {
		const p = this._dp ??= new THREE.Vector3();
		for (const k of this.doors.list) {
			if (!k.group.visible) continue;
			const up = -belowEyes(eyes, k.face.getWorldPosition(p));
			if (up < INV.BELOW || up > INV.ABOVE) return false;
		}
		return true;
	},

	/**
	 * The levels beside the off hand (C7b), checked each frame before the
	 * fade: after the main-hand switch they swap sides at once, while faded
	 * behind the open wing, and never travel.
	 */
	sideDoors() {
		if (this.doorSide !== (this.xr.mainHand === 'left' ? -1 : 1)) this.placeDoors(this.doorEyes, this.doorHeadZ);
	},

	/** Whether the scale plate can be seen changing sides now: in the lit scale model, no move under way. */
	plateSeen() { const xr = this.xr; return !!xr.session && xr.mode === 'dollhouse' && !xr.layerFx; },

	/**
	 * The scale plate on the off hand's side (presence.md §8, point 3): nothing changes place in view in one frame. When the
	 * main hand changes, the plate fades out over DOORS_FADE, is moved unseen, and fades in on its new side. Not seen (a move,
	 * inside, no session): at once. plateAway: fading out to change sides (presence: going).
	 */
	sidePlate(dt, now = false) {
		const plate = this.xr.plate?.mesh;
		if (!plate || this.plateWant === undefined) return;
		const want = this.plateWant, at = Math.sign(plate.position.x) || want, away = at !== want;
		plate.material.transparent = true;
		this.plateAlpha ??= 1;
		if (now) { plate.position.x = want * Math.abs(plate.position.x); this.plateAlpha = 1; }
		else if (away) {
			this.plateAlpha = Math.max(0, this.plateAlpha - dt / DOORS_FADE);
			if (this.plateAlpha === 0) plate.position.x = want * Math.abs(plate.position.x); // (unseen: moved)
		} else this.plateAlpha = Math.min(1, this.plateAlpha + dt / DOORS_FADE);
		this.plateAway = !now && away;
		plate.material.opacity = this.plateAlpha;
		plate.visible = this.plateAlpha > 0;
	},

	/** One key per level (a home with two or more), ground at the bottom; keys left over from a taller home stay hidden. */
	buildLevels() {
		const n = (this.xr.model?.storeys ?? 1) >= 2 ? this.xr.model.storeys : 0;
		const h = n > 6 ? LEVEL_KEY_MANY : LEVEL_KEY[1], w = this.levelW = levelKeyWidth(this.levelNames(n), h);
		for (let i = 0; i < n; i++) {
			const k = this.doors.keys.get(`level${i}`);
			if (k && (Math.abs(k.w - w) > 1e-6 || Math.abs(k.h - h) > 1e-6)) this.doors.remove(`level${i}`); // (another home's size: made again)
			if (!this.doors.keys.has(`level${i}`)) this.doorGroup.add(this.doors.add(`level${i}`, w, h).group);
		}
		this.levelCount = n;
		this.showDoors(); // (the faded materials are collected again)
		this.refreshLevels();
		this.placeDoors(this.doorEyes, this.doorHeadZ);
	},

	/** The level keys' words, ground first: each level's name (12 characters at most), or "Level i". */
	levelNames(n = this.levelCount) {
		const names = this.xr.model?.storeyNames ?? [];
		return Array.from({ length: n }, (_, i) => String(names[i] || `Level ${i}`).slice(0, 12));
	},

	/** What each level key shows: its name, the chosen one filled; hidden when the home has no such level. */
	refreshLevels() {
		const xr = this.xr, n = this.levelCount, names = this.levelNames(), chosen = xr.maxStorey ?? n - 1;
		for (const [slot, k] of this.doors.keys) {
			if (!slot.startsWith('level')) continue;
			const i = Number(slot.slice(5)), on = i < n;
			k.group.visible = k.out = on;
			if (on) this.doors.setSpec(slot, { id: `level:${i}`, look: i === chosen ? 'chosen' : 'plain', label: names[i] });
		}
		this.levelTitle.mesh.visible = n >= 2;
	},

	/**
	 * True while the doors and level keys take presses: not while a wing is
	 * open (they fade out). Only live keys guard anything (a press, the fan,
	 * the main hand's keys). (Until build 215's C8 they also faded to 30% while
	 * the wrist arc was open: the arc went with the orb.)
	 */
	get doorsLive() { return this.xr.live('doors'); }, // (presence decides: not under the card or in the switch, live at half their fade in, inert from a move's first frame: P3, P5)

	/**
	 * While the settings board is open, the doors fade out (and take no
	 * presses: doors.update below is inactive then), so they never show
	 * through or beside the board; they come back when it closes.
	 */
	fadeDoors(dt) {
		const target = this.xr.boardOpen ? 0 : 1;
		if (this.doorAlpha === target) return;
		this.doorAlpha = target > this.doorAlpha ? Math.min(target, this.doorAlpha + dt / DOORS_FADE) : Math.max(target, this.doorAlpha - dt / DOORS_FADE);
		// (Each material's own opacity is recorded once, on first sight, and never read back from a faded
		// state: build 120's B1, a new home loaded while the doors were faded kept them at 0 for good.)
		this.doorMaterials ??= (() => { const list = []; this.doorGroup.traverse((o) => { for (const m of [].concat(o.material ?? [])) if (!list.includes(m)) { m.userData.baseOpacity ??= m.opacity; list.push(m); } }); return list; })();
		for (const m of this.doorMaterials) { m.transparent = true; m.opacity = m.userData.baseOpacity * this.doorAlpha; }
		this.doorGroup.visible = this.doorAlpha > 0;
	},

	/** The doors shown in full at once (a new home, a new session). */
	showDoors() {
		this.doorAlpha = 1;
		for (const m of this.doorMaterials ?? []) m.opacity = m.userData.baseOpacity;
		this.doorMaterials = null; // (collected again: a new home may add level keys)
		this.doorGroup.visible = true;
	},

	/**
	 * What the scale model hands the one areas model as obstacles (presence.md §10.5; P9): Walk in →'s edges, the levels stack's
	 * and its title's corners while shown, the scale plate's corners, as world points. The model and its plinth are not
	 * obstacles (§10.5). A reused list, each frame.
	 */
	obstaclePoints() {
		const l = this._obst ??= { out: [], pool: [] };
		l.out.length = 0;
		const at = (obj, x, y) => l.out.push(obj.localToWorld((l.pool[l.out.length] ??= new THREE.Vector3()).set(x, y, 0)));
		const drawn = (o) => { if (!o?.parent) return false; for (; o; o = o.parent) if (!o.visible) return false; return true; };
		for (const k of this.doors.list) if (k.group.visible && k.slot === 'in') for (const sx of [-1, 1]) at(k.group, sx * k.w / 2, 0);
		if (drawn(this.doorGroup)) {
			let any = false;
			for (let i = 0; i < this.levelCount; i++) {
				const k = this.doors.keys.get(`level${i}`);
				if (!k?.group.visible) continue;
				any = true;
				for (const sx of [-1, 1]) for (const sy of [-1, 1]) at(k.group, sx * k.w / 2, sy * k.h / 2);
			}
			const t = this.levelTitle.mesh, g = t.geometry.parameters;
			if (any && t.visible) for (const sx of [-1, 1]) for (const sy of [-1, 1]) at(t, sx * g.width / 2, sy * g.height / 2);
		}
		const plate = this.xr.plate?.mesh;
		if (drawn(plate)) { const g = plate.geometry.parameters; for (const sx of [-1, 1]) for (const sy of [-1, 1]) at(plate, sx * g.width / 2, sy * g.height / 2); }
		return l.out;
	},
};
