// The doors at the scale model (js/xr-dollhouse.js): Walk in → and the levels
// stack, at waist height in front of you, tilted up towards you; pressed by
// touch, a controller's tip or its laser (the press itself: js/keys.js). They
// follow a new head height, fade while the Settings wing is open, and the
// levels stack is built per home. Methods of the one Dollhouse (mixed in by
// js/xr-dollhouse.js; moved there unchanged, 27 Nov 2026).

import * as THREE from 'three';
import { EYE_BELOW_TOP, DOLLHOUSE_PERSON } from './xr-scene.js';
import { KeyPad, PX_H } from './keys.js';
import { RAMP, pxFor, kalamEm } from './type-ramp.js';
import { Label } from './panel.js';

// The door at the scale model, metres (the user's Quest 2 tests): Walk in →.
// (Its ← Back, held 0.6 s to leave VR, went on 26 Nov 2026: leaving is the
// wrist's ← Back, or the Meta button. Walk in → and the levels kept their places.)
// They float at waist height in front of you (on the plinth's edge you had to
// crouch to touch them with bare hands), close enough to touch, and low enough
// to stay under the line from the eyes to the model's near edge (at least 2°
// below it). Within the handbook's limits (26 Nov 2026, the Designer): Walk in
// about 60° below the eye line, the levels about 40° to the left and 53° down,
// all about 0.72 m from the eyes (never more than 60° down or 45° of neck turn).
export const DOOR_IN = [0.32, 0.09];
const DOOR_IN_X = 0.065; // Walk in →'s middle, right of where you stand (where it was beside ← Back)
const LEVELS_X = -0.30; // the levels stack's middle, left of where you stand (about 16 cm from Walk in)
const DOOR_BELOW_EYES = 0.62; // waist height (the user's word), standing or seated (the lift keeps the eyes at the same height)
const DOOR_AHEAD = 0.36; // in front of where you stand
// Nearly upright (70° from flat, facing you): a push from the front is a push forward;
// a hand lowered onto it from above is far off its normal and never presses it.
const DOOR_TILT = 70;
// The levels: a stack of keys to the left of the doors, ground at the bottom like the building's section (the UX design of 25 Nov).
// The level keys (build 215's C5, the Designer's): 5 cm tall, 4 cm with more than six levels, big enough for 18 mm capitals.
// Every key in the stack takes one width: enough for its longest name at 1.4°, between 11 and 14 cm (levelKeyWidth). Its left
// edge stays where an 11 cm stack's is (levelsX): where the left area starts never depends on what a file names its levels;
// a wider stack grows towards Walk in, 12-15 cm from it (ten times the handbook's 12 mm between targets).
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

/** The stack's middle (x, m) for keys w wide: its left edge fixed where 11 cm keys round LEVELS_X put it. */
export const levelsX = (w) => LEVELS_X - LEVEL_W[0] / 2 + w / 2;

const DOORS_FADE = 0.15; // seconds: the doors fade out while the board is open (they showed through it), and back
const DOOR_FOLLOW = 0.08; // the doors move to a new head height once it differs by this much

/** The doors' and levels' methods of the Dollhouse. */
export const doorsPart = {
	/** The doors and the levels stack (from the constructor). */
	initDoors(xr) {
		// The door at the scale model (the user's Quest 2 tests): always there,
		// without opening anything. A big Walk in → in front of you at waist
		// height, tilted up towards you, the levels on its left. Pressed by
		// touch, a controller's tip or its laser.
		this.doors = new KeyPad(xr, 'plinth-door', DOOR_TYPE);
		this.doorGroup = new THREE.Group();
		this.doorGroup.name = 'plinth-doors';
		this.doorGroup.add(this.doors.add('in', ...DOOR_IN).group);
		this.doors.setSpec('in', { id: 'in', look: 'filled', icon: 'in', label: 'Walk in \u2192' }); // (no caption: it repeated the label; decision A5, the UX review's S6)
		this.levelCount = 0; // the keys in the stack now (level keys are slots 'level0', 'level1'... of the doors' pad)
		this.levelTitle = new Label({ height: 0.026 });
		this.levelTitle.set('Levels');
		this.doorGroup.add(this.levelTitle.mesh);
		xr.stage.add(this.doorGroup);
		xr.hideFromPhotos(this.doorGroup);
		this.doorAlpha = 1; // 0 while the settings board is open (the Quest 2 design's item 7)
		this.placeDoors();
	},

	/**
	 * The doors in front of where you stand, at waist height for eyes at
	 * eyeY (stage space; by default where the lift puts them), tilted up
	 * towards you: Walk in → a little right of the middle, the levels on the left.
	 */
	placeDoors(eyeY = DOLLHOUSE_PERSON - EYE_BELOW_TOP) {
		this.doors.keys.get('in').group.position.set(DOOR_IN_X, 0, 0);
		// The levels: at the doors' height, their stack's middle at LEVELS_X.
		const n = this.levelCount, h = n > 6 ? LEVEL_KEY_MANY : LEVEL_KEY[1], x = levelsX(this.levelW ?? LEVEL_W[0]);
		for (let i = 0; i < n; i++) this.doors.keys.get(`level${i}`).group.position.set(x, (i - (n - 1) / 2) * (h + LEVEL_GAP), 0);
		this.levelTitle.mesh.position.set(x, ((n - 1) / 2) * (h + LEVEL_GAP) + h / 2 + 0.02, 0.002);
		this.doorGroup.position.set(0, eyeY - DOOR_BELOW_EYES, -DOOR_AHEAD);
		this.doorGroup.rotation.set(-(Math.PI / 2 - THREE.MathUtils.degToRad(DOOR_TILT)), 0, 0);
		this.doorEyes = eyeY;
	},

	/** The doors follow a new head height (sitting down, standing up), never while being pressed. */
	followDoors(door) {
		if (door.near || door.hot.size) return; // (hot: the keys a fingertip is on)
		const eye = this.xr.stage.worldToLocal(this.xr.headWorld()).y;
		if (eye > 0.5 && Math.abs(eye - this.doorEyes) > DOOR_FOLLOW) this.placeDoors(eye);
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
		this.placeDoors(this.doorEyes);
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
	get doorsLive() { return !this.xr.boardOpen; },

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

	/** The doors' and levels' edges (world): the centre always covers them (js/zones.js scaleCentre). */
	keyPoints() {
		const pts = [];
		for (const k of this.doors.list) {
			if (!k.group.visible) continue;
			for (const sx of [-1, 1]) pts.push(k.group.localToWorld(new THREE.Vector3(sx * k.w / 2, 0, 0)));
		}
		return pts;
	},
};
