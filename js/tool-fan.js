// The tool fan (SPEC.md phase 17, milestone C2): the three tools, small,
// float in an arc about 15 cm above the fan hand (the left by default; Main
// hand: Left swaps both wrists), gently bobbing, full size, whenever that hand
// or controller is tracked: no watch pose, no fades (the next-build asks,
// section 5). While the fan hand is in its own area (the left: js/zones.js)
// they are home over it; out of it they wait, grouped, at the edge of the
// centre (never over the model or the keys), and glide between on a
// 0.25 s spring. While the other hand is coming to them (K1's question, as
// the main hand's keys: lockStep), nothing but the fan hand moves them: a
// tool never slides away from the hand reaching for it. Tracking lost: they
// stay 1 s, then fade.
//
// Taking a tool: reach over with the other hand. The tool you touch (the
// fingertip or the controller's tip within 5 cm) lifts a little (sound and
// vibration tick); squeeze that hand's grip, or close the bare hand, and it
// springs into the hand. Taking another the same way swaps them. Putting it
// back: with a controller, squeeze the grip away from the fan; with a bare
// hand, bring the tool back to its place in the fan. While a tool is held its
// hand's trigger, grip and second button are the tool's (js/xr-tools.js).
//
// Build 247's C5 (the user's decisions, the Designer's numbers): a taken
// tool's place shows a ghost of it (its shape, flat grey at 35%, no depth
// write), where the outline showed (within 37.5 cm, B3), fading in and out
// in 0.2 s; it is a place, not a tool: it never ticks nor takes a fist. (The
// outline's code stays one build, unused: OUTLINE_SHOWN.) And while the tools
// rest over the fan hand, the free, tracked main hand within 12.5 cm of a
// tool's place selects the nearest (2 cm nearer for 0.15 s to change): it
// turns slowly about its own vertical (90°/s, eased in over 0.3 s), and a
// grip (or a closing hand) takes it, and only it, once within today's reach;
// with none selected a grip takes nothing. A tool no longer selected finishes
// its turn at 180°/s, the same way round, easing out (about 2 s at most).
// Nothing turns while a tool glides home. No sound, no haptics; what a touch
// or a fist hits is the tool's resting place, never its turning shape.
// C5.3 (the user approved, 28 Nov): waiting at the centre's edge, the same
// selection, silent (no spin), and a grip takes the selected tool only. While
// the tools fly (home ↔ edge, the main-hand switch) or one glides home, and
// in a move, the pause or with the Settings card open, nothing is selected
// and a grip on a tool takes nothing: it is spent (never the model either),
// and never takes a tool that comes to rest under it later.
//
// Keeping the two wrists apart: while the taking hand is within reach of the
// tools (fanBusy: the reach, 0.25 m, let go at 0.35 m). (The orb ignored touches then; the keys that replaced it, build 215's C8, never do.)

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MarkerTool } from './marker-tool.js';
import { LaserMeter } from './laser-meter.js';
import { StreetCamera } from './street-camera.js';
import { ease } from './tween.js';
import { Label, LABEL_H } from './panel.js';
import { RAMP, pxFor } from './type-ramp.js';
import { TOOLS, TOOLS_ARRIVE, TOOLS_POP, AREAS, approachTrack, approachStep, holdStep, holdState, restPlace, drawnReach, keepFromEyes, dampTowards, covers } from './zones.js'; // (covers: a round thing over a key, as seen: I18's check)
import { HOLD, magnetStep, toolPose, Stillness } from './hold.js';
import { DEV } from './dev.js';
import { TOOL_OUTLINE } from './theme.js';
import { TOOL_COLOURS } from './tool-models.js';
import { bezierThrough, SWITCH } from './hand-switch.js';
import { claim, pointsAtInterface } from './interaction.js'; // (the gate: who owns a button this frame)

export const ABOVE = 0.15; // the fan's middle, above the fan hand (metres)
const SPACING = 0.115; // between tools in the arc (the marker and the meter lie across it, 9 and 11 cm long)
// How each tool shows in the fan (the user's note, 24 Nov): the camera from the front, its lens towards you; the meter and
// the marker from the side, their length across the fan like tools on a pegboard, nib to the left as you see it.
// The marker turns its cap end 40° towards you, so the ring on its back shows (build 215's B2: lying flat across the
// fan, the ring was seen edge-on).
const VIEW = { camera: Math.PI, meter: Math.PI / 2, marker: Math.PI / 2 - THREE.MathUtils.degToRad(40) };
// At rest in the fan the marker tilts its nib 45° down (build 326's D6, the user's decision; it lay flat): a turn about its own
// across axis (its local X; the nib is at its local -Z), about the pen's middle, inside the pose, so the yaw, the mirror and the
// selection's spin (about the vertical, like a pen on a turntable) all keep working. Held, its pose in the hand is unchanged.
export const FAN_TILT = { marker: -THREE.MathUtils.degToRad(45) };
// The marker rests 1.7 cm higher in its place, the meter 7 mm (build 345's D6, the Designer): tilted, the marker's nib hung
// under its middle and crossed its name tag as it turned while selected; the meter sat 1 mm over its tag, as if resting on it. Raised inside the tool's own rest (with the tilt), so its ghost and
// its cover disc rise with it; restWorld adds the same, so its touch place and its magnet home do too. Its tag stays.
export const FAN_RAISE = { marker: 0.017, meter: 0.007 }; // (each tool's lowest drawn point 8 mm or more over its own tag, measured: the marker's tilted nib, the meter's body; the camera clears it as it is)
// Each tool's name tag: 3 cm tall, 5 cm under it; its word hand-lettered, 1.4° from about 0.5 m (12 mm capitals: build 215's C5, js/type-ramp.js).
export const TAG = { height: 0.03, below: -0.05, readAt: 0.5 };
TAG.px = pxFor(RAMP.kalam, 'kalam', TAG.height / LABEL_H, TAG.readAt);
const NAMES = { camera: 'Camera', meter: 'Meter', marker: 'Marker' };
const REACH = 0.05; // a controller's tip this close to a tool touches it
const REACH_HAND = 0.07; // a bare fingertip: tracking is looser, and the tools are small (the marker is 9 cm)
const PALM_REACH = 0.09; // a closing bare hand: its palm this close to a tool still takes it (the fingers curl away from the tool as the hand closes)
const MEMORY = 0.6; // seconds a touched tool stays the one a closing hand takes
const FRONT = 0.005; // a tool held by a controller: its back this far in front of the laser's start (the controller's front face)
const OUTLINE_W = 0.0025; // the empty place's outline: 2.5 mm (TOOL_OUTLINE, 40%)
const FADE = 0.2; // seconds: the fan appears and goes (tracking found or lost)
// A touched tool (build 215's A7: the tick and the lift repeated like an alarm, faster or slower with the distance:
// the lift carried the tool out of reach, it dropped back, and was touched again): touched within the reach of where
// it rests (its lift and bob left out), let go only HOT_CLEAR further; its tick is a notice (at most once every 1.5 s: D4, js/sound.js).
const HOT_CLEAR = 0.02;
const OUTLINE_SHOWN = false; // (build 247's C5: the ghost replaces the outline; its code stays for one build, in case the headset prefers it)
export const GHOST = { held: 0.2, near: 0.35, fade: 0.2 }; // the taken tool's place: its shape at 20% from the take, 35% once the magnet arms near home (build 326's D5), each change over 0.2 s
export const SPIN = { near: 0.125, clear: 0.02, switchBy: 0.02, switchAfter: 0.15, speed: Math.PI / 2, easeIn: 0.3, settle: Math.PI, settleMax: 2 }; // (m, m, m, s, rad/s, s, rad/s on average, s at most)

export class ToolFan {
	/** xr: the XRExperience (its ToolSystem gets the tools). */
	constructor(xr) {
		this.xr = xr;
		this.group = new THREE.Group();
		this.group.name = 'tool-fan';
		this.group.visible = false;
		this.alpha = 0;
		this.t = 0;
		this.hot = null; // the slot a tip is touching
		this.fanBusy = false;
		this.target = null; // the slot a closing bare hand would take: the touched one, one touched a moment ago, or the one at the palm
		this.mem = null; // { slot, t }: the last slot a bare fingertip touched
		const make = (name, tool) => {
			const object = tool.object, slot = { name, object, home: new THREE.Group(), pose: new THREE.Group(), held: false };
			slot.pose.rotation.y = VIEW[name] ?? 0; // (the pose is the group's, so the tool's own rotation stays free)
			slot.rest = new THREE.Group(); // (the tool's own rest in its place: the marker's tilt, FAN_TILT; identity for the others)
			slot.pose.add(slot.rest);
			slot.rest.add(object);
			slot.home.add(slot.pose);
			slot.label = new Label({ height: TAG.height, px: TAG.px, font: 'kalam' });
			slot.label.set(NAMES[name] ?? name);
			slot.label.mesh.position.y = TAG.below;
			slot.home.add(slot.label.mesh);
			slot.outline = outlineOf(object); // (the empty place, while its armed tool is near: js/hold.js, the magnet; unused since build 247's C5)
			slot.home.add(slot.outline);
			slot.ghost = ghostOf(object); // (build 247's C5: the taken tool's shape, at its place)
			slot.rest.add(slot.ghost);
			slot.spin = { angle: 0, speed: 0, t: 0 };
			this.group.add(slot.home);
			const own = { take: tool.take?.bind(tool), putBack: tool.putBack?.bind(tool) };
			tool.take = (c, quiet = false) => { this.attach(slot, c, quiet); own.take?.(c); };
			tool.putBack = () => { this.detach(slot); own.putBack?.(); };
			slot.tool = tool;
			xr.tools.add(tool);
			return slot;
		};
		// The street camera works from milestone D (js/street-camera.js).
		this.camera = new StreetCamera(xr);
		this.meter = new LaserMeter(xr); // (milestone E)
		this.marker = new MarkerTool(xr); // (milestone F)
		this.slots = [ // (in the arc's order: build 247's B4, the user's decision: the marker on the fan hand's outer side, the camera over it, the meter on its inner side)
			make('marker', this.marker),
			make('camera', this.camera),
			make('meter', this.meter),
		];
		for (const s of this.slots) { s.object.scale.setScalar(s.object.userData.fanScale); s.ghost.scale.setScalar(s.object.userData.fanScale); tiltRest(s); }
		xr.scene.add(this.group);
		xr.hideFromPhotos('tools', this.group); xr.hideFromPhotos('tool', ...this.slots.map((s) => s.object));
		this.selected = null; // the tool a grip would take (it turns): { slot, rival, since }
		this.arriving = null; this.arrivedAt = null; // (D11: hidden and inert after a move till they arrive; when the arrival fade began)
		this.laserOff = null; // (the controller whose laser stands aside while its tip selects a tool: claim())
		this.takes = []; // (the last takes: { t, name, selected, still, mode, swap }; read by the emulator's zero checks, C5.3)
		this.taken = { all: 0, wrong: 0 }; // (every take this page, and those of a tool not selected or while the tools moved: C5.3's zero check)
		this.bob = 0.004; // how far the resting tools bob up and down (m; the emulator's steady runs set 0, so two runs draw the same)
	}

	/**
	 * Before the menu and the mode: a controller touching a tool in the fan
	 * owns its grip this frame (a squeeze that takes a tool never grabs the
	 * model or the space).
	 */
	claim() {
		const take = this.hands().take;
		// (As of last frame: what a grip or a closed hand would take (the selected tool within reach, C5), or the tip on a tool
		// while the selection catches up (up to SPIN.switchAfter): never the model too. The Tester's finding on C5.)
		const at = this.ruleOn ? (this.wouldTake ?? this.hot) : this.target ?? this.hot;
		if (at && take) claim(take, 'grip', 'fan', this.xr.live('tools')); // (the gate, js/interaction.js: rung 5, a resting tool within reach; refused if a held tool has it. A bare hand's grip is its closing fist, §12.3: it takes a tool, never the model too, the tester's finding)
		// While a controller's tip selects a tool (as of last frame), its laser stands aside (the Designer, 28 Nov: selecting comes
		// before pointing): the fan takes its trigger, so no key, card, room or teleport reads it, and the beam isn't drawn
		// (laserYields). A trigger already held when the selection begins keeps what it pressed until it is let go.
		const sel = this.ruleOn && !!this.selected && !!take?.isController;
		if (!sel) this.laserOff = null;
		else if (this.laserOff !== take && !take.state.trigger) this.laserOff = take;
		if (this.laserOff) claim(this.laserOff, 'trigger', 'fan');
	}

	/** The fan hand and the taking hand (input entries, or null). */
	hands() {
		const xr = this.xr, fanSide = xr.toolFan === 'right' ? 'right' : 'left', takeSide = fanSide === 'left' ? 'right' : 'left';
		const find = (side) => xr.input.controllers.find((c) => c.handedness === side && ((c.isController && !c.resting && !c.lost) || (c.isHand && c.touch.tracked))) ?? null;
		return { fan: find(fanSide), take: find(takeSide) };
	}

	/** Once a frame (after the mode): open or close, touch, take, swap, put back. */
	update(dt) {
		const xr = this.xr, input = xr.input;
		this.t += dt;
		this.tookNow = null; // (this frame's take only: exact even when a frame's time is held at 0, the Tester's review)
		const { fan, take } = this.hands();
		const held = xr.tools.held;
		// Where the fan floats: above the fan hand, facing you. (Reused vectors: nothing allocated per frame.)
		const head = xr.headWorld();
		const anchor = this._anchor ??= new THREE.Vector3(), at = this._at ??= new THREE.Vector3(), wrist = this._wr ??= new THREE.Vector3();
		if (fan && xr.session && xr.headLive) { // (not before the session's own head: js/xr.js takeHead)
			this.lost = 0;
			input.wristOf(fan).getWorldPosition(wrist);
			// Home: straight above the fan hand, the camera (the fan's middle) over it (build 247's B4). The keys wait on the other
			// side, over 100° away (presence.md §10), so nothing shifts the fan clear of them any more.
			anchor.copy(wrist);
			anchor.y += ABOVE;
			this.aim(fan, take, anchor, wrist, head, dt);
			if (this.flight) this.fly(this.flight);
		} else this.lost = (this.lost ?? 0) + dt;
		// (The pause's dark covers it between places: js/pause.js. Tracking lost: it stays LOST_HOLD, then fades.)
		this.arriveStep(dt);
		const open = !!xr.session && !!this.pos && this.lost < TOOLS.LOST_HOLD && !this.arriving; // (never before aim() has placed them this session: no stale place; never before they have arrived, D11)
		this.alpha = THREE.MathUtils.clamp(this.alpha + (open ? dt : -dt) / (open ? (this.arrivedAt !== null ? TOOLS_ARRIVE.FADE : FADE) : TOOLS.LOST_FADE), 0, 1);
		if (this.alpha >= 1) this.arrivedAt = null; // (the arrival fade done: the usual fade from now on)
		this.group.visible = this.alpha > 0;
		if (this.group.visible) this.place(head);
		// Touching a tool with the taking hand's tip (where it rests: see HOT_CLEAR).
		let hot = null;
		if (xr.live('tools') && take?.touch.tracked) { // (presence: not under the card, in flight, a move, or fading out: F13)
			const reach = take.isHand ? REACH_HAND : REACH;
			let best = Infinity;
			this.slots.forEach((s, i) => {
				if (s.held || !this.live(s)) return; // (D11a: not before it has popped in to 0.8)
				const d = this.restWorld(i, at).distanceTo(take.touch.tip);
				if (d < (s === this.hot ? reach + HOT_CLEAR : reach) && d < best) { best = d; hot = s; }
			});
		}
		this.hot = hot;
		// The selected tool (build 247's C5): it turns, and a grip takes it and only it.
		const rule = this.selectRule(take, held);
		this.ruleOn = rule; // (claim(), next frame: the selection decides what a grip takes)
		this.select(rule ? take : null, dt);
		this.turn(dt);
		// The touched tool lifts and ticks once (A7): with a selection, only the selected one (the cue never differs from the take).
		const touched = rule ? (hot && hot === this.selected?.slot ? hot : null) : hot;
		if (touched !== this.touched) {
			if (touched && (xr.sound?.notice?.('tool-touch') ?? true)) this.feel(take, 'tick', 'tick'); // (a notice: D4)
			this.touched = touched;
		}
		this.fanBusy = xr.live('tools') && this.reach; // (within reach of the tools, 0.25 m in, 0.35 m out; the next-build asks 5.4. The main hand's keys take a touch whatever it says: build 215's C8)
		// A closing bare hand takes the tool it touched (a moment ago: the fingers curl away as the hand closes) or holds in its palm.
		this.target = this.hot;
		if (take?.isHand && xr.live('tools') && take.touch.tracked) {
			if (this.hot) this.mem = { slot: this.hot, t: this.t };
			if (!this.target && this.mem && this.t - this.mem.t < MEMORY && !this.mem.slot.held) this.target = this.mem.slot;
			if (!this.target) {
				const palm = xr.modes.dollhouse.holdPoint(take, this._palm ??= new THREE.Vector3());
				let best = PALM_REACH;
				if (palm) for (const s of this.slots) {
					if (s.held) continue;
					const d = s.home.getWorldPosition(at).distanceTo(palm);
					if (d < best) { best = d; this.target = s; }
				}
			}
			if (this.target) this.fanBusy = true;
		} else this.mem = null;
		// Taking: the grip (controller) or a closed hand (bare hand) on the touched tool.
		this.wouldTake = null;
		if (take) {
			const grab = take.isController ? take.state.down.grip : take.gestures?.some((e) => e.type === 'fist');
			const may = this.mayTake(), on = take.isHand ? this.target : this.hot; // (on: the tool the hand is at)
			let aim = null; // (C5.3: the tools moving, or a phase that forbids it: a grip takes nothing)
			if (rule) aim = this.inReach(take, this.selected?.slot) ? this.selected.slot : null; // (the grip follows the selection: the selected tool once within today's reach, never another; none selected, nothing)
			else if (may && held?.c === take) aim = on; // (the hand holding a tool selects nothing: a fist or grip on another tool in the dock swaps)
			if (aim && !this.live(aim)) aim = null; // (D11a: nothing taken before it has popped in to 0.8)
			this.wouldTake = aim; // (the fan owns this hand's grip next frame only if it would take: claim())
			if (grab && aim && (!held || held.c !== take || held.mode !== 'use')) { // (in use mode the held tool owns its hand: js/hold.js)
				const t = { t: +this.t.toFixed(2), name: aim.name, selected: this.selected?.slot.name ?? null, still: this.still, mode: this.mode, swap: held?.c === take }; // (before this take changes the selection)
				this.takes.push(t); if (this.takes.length > 20) this.takes.shift();
				this.taken.all++; if (!t.still || (!t.swap && t.name !== t.selected)) this.taken.wrong++; // (C5.3's zero check: a take of a tool not selected, or while they move)
				this.tookNow = { c: take, selected: !!rule && t.name === t.selected }; // (the rulebook's watch: a selection and its take in one frame, free → selecting → holding)
				xr.rules?.acted('tools', 'take'); // (strict presence's watch, I-vis: development only)
				xr.tools.take(aim.tool, take);
			} else if (grab && held?.c === take && take.isController && (may || !on)) { // (a grip on a tool that may not be taken is spent: it puts nothing back either)
				// A squeeze away from the fan puts the held tool back (a soft falling pair: you did it, build 326's D10).
				xr.haptics.play(take, 'putBack');
				xr.tools.putBack();
			}
		}
		// The magnet (js/hold.js): an armed tool near its own place shows its ghost there, and within reach of it goes back.
		for (const s of this.slots) { s.outline.visible = false; s.ghostOn = false; }
		if (held && xr.live('tools') && xr.tools.placedHeld()) { // (only a tool a fresh hand placed: never one where a switch or a loss left it)
			const i = this.slots.findIndex((s) => s.tool === held.tool);
			if (i >= 0) {
				const place = this.restWorld(i, this._at2 ??= new THREE.Vector3()), tool = held.tool.object.getWorldPosition(at);
				const track = this._mag ??= { slot: -1, t: 0, path: new Stillness() };
				if (track.slot !== i) { track.slot = i; track.path.reset(); }
				track.t += dt;
				track.path.push(track.t, xr.rig.worldToLocal((this._at3 ??= new THREE.Vector3()).copy(tool))); // (in the room: a stick walk or turn moves nothing)
				const m = magnetStep(held.magnet ??= { armed: false }, held.mode, tool.distanceTo(place), { rests: !!this.rested && !this.flight && xr.live('tools'), still: track.path.still() }); // (no magnet while the tools are hidden or under half faded in: D11) // (only the person brings it home: js/hold.js)
				this.slots[i].outline.visible = OUTLINE_SHOWN && m.outline;
				this.slots[i].ghostOn = m.outline;
				if (m.fire) { if (held.c.isController) xr.haptics.play(held.c, 'putBack'); xr.tools.putBack(); if (xr.soundLevel !== 'off') xr.sound.play('tick', 0.6); } // (you brought it home: build 326's D10; an answer, D4)
			}
		} else if (this._mag) this._mag.slot = -1; // (no tool placed: the next one starts afresh)
		for (const s of this.slots) s.ghostA = ghostStep(s, dt); // (where it goes, from the take: 20%, 35% once the magnet arms; at once gone with its tool back in place or swapped)
		this.meter.fit(dt); // (the measured lines keep their size to the eye whatever the zoom; the scale model's practice lines fade: D12)
		this.marker.fit(dt); // (the scale model's strokes never show inside, and fade away: build 247's A1 and B6)
	}

	/**
	 * Build 326's D11: from a move's first frame the tools are arriving (hidden and inert: the usual alpha gates, every take,
	 * touch and selection needing alpha > 0.5, the magnet too); once the place is fully lit they wait TOOLS_ARRIVE.DELAY (or
	 * ?tools=<s>), then until they rest (at most EXTRA more, logged if it runs out), and fade in over FADE. Not after a
	 * teleport or snap turn: those are not moves between places.
	 * With the fan hand absent at that moment (a controller put down, a bare hand out of view), the tools keep waiting, and
	 * EXTRA isn't counted, till the hand is back: their place is only known from it (this.pos is not carried across a move
	 * without it), so popping in now would show them at the old place's spot, fading out, with a sound for nothing (the
	 * Tester's finding on D11). The main hand's keys don't wait for the other hand: they pop in on time (keysWaiting), and the
	 * first of the two to appear plays the one 'arrive' (D11a).
	 */
	arriveStep(dt) {
		const xr = this.xr;
		if (xr.layerFx || !xr.session) {
			this.arriving = { t: 0, extra: 0, keys: false, sound: false };
			this.keysPopAt = null;
			if (xr.veil?.opaque?.()) xr.ui?.wrist?.hideNow?.(); // (the main hand's keys go with the tools: in the pause only the hands show)
			return;
		}
		const a = this.arriving;
		if (!a) return;
		if ((xr.veil?.amount?.('layer') ?? 0) > 0) return; // (the place not yet fully lit: the count starts once it is)
		a.t += dt;
		const delay = DEV.tools ?? TOOLS_ARRIVE.DELAY;
		if (a.t < delay) return;
		if (!this.pos || this.lost >= TOOLS.LOST_HOLD) { // (the fan hand absent: the tools wait for it; the keys come in on time)
			a.extra = 0;
			if (!a.keys) { a.keys = true; this.keysPopAt = this.t; this.arriveSound(a, xr.toolFan === 'right' ? -0.6 : 0.6); } // (to the keys' side)
			return;
		}
		a.extra = (a.extra ?? 0) + dt;
		if (!this.rested && a.extra < TOOLS_ARRIVE.EXTRA) return;
		if (!this.rested) xr.devLog?.add('tools faded in unrested'); // (the extra wait ran out: a settling fault the delay would otherwise hide; ?log, ?rules)
		this.arriving = null; this.arrivedAt = this.t;
		// D11a: they pop in place (opacity 1 at once), nearest the centre first, the keys with the first (unless already in); a
		// soft 'arrive' to the tools' side, once.
		this.alpha = 1;
		const head = xr.headWorld(), fwd = xr.viewAxes().forward, at = this._pa ??= new THREE.Vector3();
		const off = this.slots.map((s, i) => { const p = this.restWorld(i, at).sub(head); return { s, a: Math.abs(Math.atan2(p.x * fwd.z - p.z * fwd.x, p.x * fwd.x + p.z * fwd.z)) }; });
		off.sort((p, q) => p.a - q.a).forEach((o, rank) => { o.s.popAt = this.t + rank * TOOLS_POP.STAGGER; });
		if (!a.keys) this.keysPopAt = this.t;
		this.arriveSound(a, xr.toolFan === 'right' ? 0.6 : -0.6);
	}

	/** D11a: the one soft 'arrive' of arrival a, at pan (the side of what appears first); never twice in one arrival. */
	arriveSound(a, pan) {
		if (a.sound) return;
		a.sound = true;
		this.xr.ui?.feel(null, 'arrive', null, 1, pan);
	}

	/** D11: the main hand's keys still wait to arrive (hidden and inert): until the tools pop in, or on time without them while the fan hand is absent. */
	get keysWaiting() { return !!this.arriving && !this.arriving.keys; }

	/** D11a: slot s's arrival scale now (0..1, ease.spring over TOOLS_POP.POP from its popAt); 1 once it is in. With s null, the main hand's keys' (keysPopAt). */
	popOf(s = null) {
		const at = s ? s.popAt : this.keysPopAt;
		if (at === undefined || at === null) return 1;
		const k = (this.t - at) / TOOLS_POP.POP;
		if (k >= 1) { if (s) s.popAt = null; else this.keysPopAt = null; return 1; }
		return k <= 0 ? 0 : ease.spring(k);
	}

	/** D11a: slot s may be touched, selected or taken (scaled in past TOOLS_POP.LIVE). */
	live(s) { return this.xr.live('tools') && ((s.popAt === undefined || s.popAt === null) || this.popOf(s) >= TOOLS_POP.LIVE); } // (presence first: not under the card, in flight, a move or their hand gone, P3)

	/**
	 * True while the tools are still where they rest (C5.3): arrived over the
	 * fan hand or at the centre's edge, not flying (home ↔ edge, the main-hand
	 * switch), none gliding home.
	 */
	get still() {
		if (!this.rested || this.flight || this.slots.some((s) => s.glide)) return false;
		return this.mode !== 'home' || !this.gliding; // (home: once the glide there has ended; waiting at the edge they follow the view, at rest within 2 cm)
	}

	/**
	 * True while a grip may take a resting tool (C5.3): shown, still, and the
	 * phase allows it (not in a move or the pause, not under Meta's menu, not
	 * with the Settings card open: the card owns both hands, §12.2).
	 */
	mayTake() {
		const xr = this.xr;
		return this.still && xr.live('tools'); // (presence: not hidden, fading, arriving, under the card, in a move or under Meta's menu: P5)
	}

	/**
	 * True while a tool may be selected (build 247's C5, C5.3): mayTake(), and
	 * the main hand free (holding nothing) and really tracked. At home the
	 * selected tool spins; at the centre's edge the selection is silent.
	 */
	selectRule(take, held) {
		return !!take?.touch.tracked && held?.c !== take && this.mayTake();
	}

	/** How near the main hand is to slot s's place: its tip, or for a bare hand the nearer of its tip and its palm (a closing hand). */
	handTo(take, s) {
		const at = this.restWorld(this.slots.indexOf(s), this._ht ??= new THREE.Vector3());
		let d = at.distanceTo(take.touch.tip);
		if (take.isHand) { const palm = this.xr.modes.dollhouse.holdPoint(take, this._hp ??= new THREE.Vector3()); if (palm) d = Math.min(d, at.distanceTo(palm)); }
		return d;
	}

	/** True if the main hand is within today's take reach of slot s: a controller's tip (5 cm); a bare hand's tip (7 cm), palm (9 cm), or a touch a moment ago. */
	inReach(take, s) {
		if (!s || s.held || !take) return false;
		const at = this.restWorld(this.slots.indexOf(s), this._ir ??= new THREE.Vector3());
		if (take.isController) return at.distanceTo(take.touch.tip) < REACH + (s === this.touched ? HOT_CLEAR : 0);
		if (at.distanceTo(take.touch.tip) < REACH_HAND + (s === this.touched ? HOT_CLEAR : 0)) return true;
		const palm = this.xr.modes.dollhouse.holdPoint(take, this._ip ??= new THREE.Vector3());
		if (palm && at.distanceTo(palm) < PALM_REACH) return true;
		return this.mem?.slot === s && this.t - this.mem.t < MEMORY;
	}

	/**
	 * The selected tool: the nearest place within 12.5 cm of the main hand (handTo), let go only past 14.5 cm; another takes over only
	 * 2 cm nearer for 0.15 s.
	 */
	select(take, dt) {
		let best = null, bestD = Infinity;
		if (take) for (const s of this.slots) {
			if (s.held) continue;
			const d = this.handTo(take, s);
			if (d < SPIN.near && d < bestD) { bestD = d; best = s; }
		}
		const cur = this.selected;
		const curD = cur && take && !cur.slot.held ? this.handTo(take, cur.slot) : Infinity;
		if (curD >= SPIN.near + SPIN.clear) { this.selected = best ? { slot: best, rival: null, since: 0 } : null; return; }
		if (!best) return; // (still within its let-go margin)
		if (best !== cur.slot && bestD < curD - SPIN.switchBy) {
			if (cur.rival === best) cur.since += dt; else { cur.rival = best; cur.since = 0; }
			if (cur.since >= SPIN.switchAfter) this.selected = { slot: best, rival: null, since: 0 };
		} else cur.rival = null;
	}

	/** Each tool's turn: the selected one at 90°/s (eased in over 0.3 s); the others finishing theirs at 180°/s, easing out. */
	turn(dt) {
		const TAU = Math.PI * 2;
		for (const s of this.slots) {
			const sp = s.spin;
			if (s.held) { sp.angle = 0; sp.speed = 0; sp.t = 0; sp.settle = null; continue; }
			if (this.selected?.slot === s && this.mode === 'home') { // (at the centre's edge the selection is silent: no spin, C5.3)
				sp.settle = null;
				sp.t += dt;
				sp.speed = SPIN.speed * Math.min(1, sp.t / SPIN.easeIn);
				sp.angle += sp.speed * dt;
				if (sp.angle >= TAU) sp.angle -= TAU;
			} else if (sp.angle > 0) {
				// Finishing its turn: the same way round, to rest, eased out, about 180°/s on average and within 2 s.
				sp.t = 0;
				if (!sp.settle) { const left = TAU - sp.angle; sp.settle = { from: sp.angle, left, T: Math.min(SPIN.settleMax, Math.max(0.3, left / SPIN.settle)), v0: sp.speed, k: 0 }; }
				const st = sp.settle;
				st.k = Math.min(1, st.k + dt / st.T);
				const m0 = Math.min(st.v0 * st.T / Math.max(st.left, 1e-6), 3), k = st.k; // (a cubic from its speed now to rest: never turning back)
				const h = m0 * (k ** 3 - 2 * k ** 2 + k) + (-2 * k ** 3 + 3 * k ** 2);
				sp.angle = k >= 1 ? 0 : st.from + st.left * Math.min(1, h);
				if (k >= 1) { sp.settle = null; sp.speed = 0; }
			}
		}
	}

	/**
	 * Where the tools go this frame (js/zones.js restPlace, presence.md §10): home over the fan hand while that leaves the
	 * whole fan outside the centre, else waiting at the centre's edge, the fan's inner edge on it; the glide
	 * between on the critically damped spring; within reach of the other hand,
	 * only the fan hand moves them (no glide starts, waiting they stay put):
	 * the reach lock, which holds only while that hand isn't busy elsewhere
	 * (not on the card, the main hand's keys or a key; the Designer, 28 Nov):
	 * then it isn't reaching for them, and they go where they belong. A hand
	 * holding a tool still holds the lock: it is bringing it back or swapping.
	 */
	aim(fan, take, anchor, wrist, head, dt) {
		const xr = this.xr, areas = xr.areas, side = xr.toolFan === 'right' ? -1 : 1; // (+1: the fan's side is the left)
		// Within reach: the other hand's tip near the nearest tool (hysteresis). (fanBusy reads it: the wrists kept apart.)
		let near = Infinity;
		if (take?.touch.tracked) for (const s of this.slots) if (!s.held) near = Math.min(near, s.home.getWorldPosition(this._rp ??= new THREE.Vector3()).distanceTo(take.touch.tip));
		this.reach = near < (this.reach ? TOOLS.REACH_CLEAR : TOOLS.REACH);
		this.lock = this.lockStep(take, near, dt); // (the reach lock: I5's one exception)
		// Ride or wait (one rule with the keys, both places): the fan's place over its hand, its inner edge as drawn.
		let r = null;
		if (areas?.centre) {
			const q = this._restIn ??= { hand: {} }; // (reused: nothing allocated per frame)
			q.side = side; q.centre = areas.centre; q.eyes = head; q.inner = this.reachToCentre(side);
			q.hand.wrist = wrist; q.hand.at = anchor; q.hand.fresh = areas.hands[xr.input.controllers.indexOf(fan)] != null;
			q.was = this.mode === 'home' ? 'ride' : this.mode === 'edge' ? 'wait' : null;
			r = restPlace(q, this._rest ??= { at: new THREE.Vector3() });
		}
		if (!this.lock) this.mode = !r || r.mode === 'ride' ? 'home' : 'edge';
		this.mode ??= 'home';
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
		const target = this._tt ??= new THREE.Vector3();
		if (this.mode === 'home') target.copy(anchor);
		else if (this.lock) target.copy(this.pos); // (waiting, with a hand reaching for them: they stay put)
		else target.copy(r.at);
		keepFromEyes(target, head); // (never at the face: pushed out, never hidden)
		if (this.mode !== this.was) this.gliding = true;
		this.was = this.mode;
		// S12 (build 326's B1): at home, a bare fan hand's wrist jumping in one frame (a hand reported in the wrong place, or found
		// again elsewhere) glides there: all three tools never snap 30-50 cm with one bad pose. Measured in the rig, so a teleport,
		// a turn or the lift (which move the rig, not the hand) still carry them at once. (Bare hands only: the Quest reports a
		// controller where it is, and a controller held still and moved by hand never jumps.)
		const here = xr.rig.worldToLocal((this._al ??= new THREE.Vector3()).copy(wrist));
		if (this.mode === 'home' && fan.isHand && this._alast && here.distanceTo(this._alast) > TOOLS.JUMP) this.gliding = true;
		(this._alast ??= new THREE.Vector3()).copy(here);
		if (this.gliding || this.mode === 'edge') {
			dampTowards(this.pos, this.vel, target, dt);
			if (this.mode === 'home' && this.pos.distanceTo(target) < 0.01) this.gliding = false;
		} else { this.pos.copy(target); this.vel.set(0, 0, 0); }
		this.rested = this.pos.distanceTo(target) < 0.02; // (arrived where it is going, at home or at the edge: the magnet acts only then, js/hold.js)
	}

	/**
	 * The reach lock asks K1's question (presence.md §9.3 and §10.4, the Designer's note; one rule with the main hand's keys,
	 * js/zones.js HOLD): is the main hand coming to the tools? On while its tip, within 0.35 m in front of the fan, has come
	 * 2 cm nearer in 0.3 s (and 0.5 s after); while it is at a tool (touching one, a closing hand's target, selecting, its held
	 * tool's magnet armed). Without a touch or a grip, one hold lasts 3 s at most: a tip only near, or still, holds nothing.
	 * Only while that hand is free for them (mainFree), and it begins only once they rest where they were going, never
	 * mid-glide (after a switch cut short they were caught in front of Walk in →, P9). As of last frame's touch and selection,
	 * as the keys read their pad's.
	 */
	lockStep(take, near, dt) {
		const free = this.mainFree(take), xr = this.xr, now = (this.holdClock = (this.holdClock ?? 0) + dt);
		let approaching = false, at = false, contact = false;
		if (free && this.group.visible) {
			const h = this.tipTrack ??= approachTrack();
			if (h.c !== take) { h.c = take; h.at.length = 0; h.n = 0; h.until = -Infinity; } // (a new hand starts afresh)
			const front = this.group.worldToLocal((this._tf ??= new THREE.Vector3()).copy(take.touch.tip)).z > 0; // (the fan faces the eyes: +Z)
			approaching = approachStep(h, now, near, front);
			const held = xr.tools.held, armed = !!(held && held.c === take && held.magnet?.armed && this.slots.some((s) => s.ghostOn));
			at = !!(this.hot || this.target || this.selected || armed);
			contact = !!(this.hot || armed || (at && take.isController && take.state.grip)); // (a touch, the magnet bringing it home, a grip at them)
		} else if (this.tipTrack) this.tipTrack.c = null;
		return holdStep(this.hold ??= holdState(), approaching, at, contact, this.rested, dt);
	}

	/**
	 * Whether the main hand may hold the reach lock: tracked, the Settings card
	 * closed (it owns both hands), not on a key (a fingertip on the main hand's
	 * keys or the doors, or its trigger the interface's), and no move between
	 * places. A held tool doesn't end it: the dock (swap, the magnet) is at the
	 * tools, wherever they wait.
	 */
	mainFree(take) {
		const xr = this.xr;
		if (!take?.touch.tracked || xr.boardOpen || xr.layerFx) return false;
		return !xr.handViews?.[take.index]?.near && !pointsAtInterface(take); // (a laser on a key or the card: the rulebook's one answer)
	}

	/**
	 * The fan's reach towards the centre from its middle (m), as drawn at full size (js/zones.js drawnReach): measured once per
	 * side the first time every tool rests in it, popped in, still and unselected; AREAS.REACH.tools until then.
	 */
	reachToCentre(side) {
		const m = this._reach ??= {};
		if (m[side] === undefined && this.group.visible && this.alpha >= 1 && !this.selected && !this.flight && this.slots.every((s) => !s.held && !s.popAt && !s.spin.angle)) m[side] = drawnReach(this.group, side) ?? undefined;
		return m[side] ?? AREAS.REACH.tools;
	}

	/** True while the fan floats over the right hand (Main hand: Left): its order mirrors, the marker still on its outer side. */
	get mirrored() { return this.xr.toolFan === 'right'; }

	/**
	 * Slot i's place in the arc (the fan's own space, without the lift and the
	 * bob): the marker on the fan hand's outer side, the camera in the middle,
	 * the meter on its inner side, either hand (build 247's B4: as seen over
	 * the left hand, marker, camera, meter; mirrored over the right hand: the
	 * Tester's finding on build 215's B1).
	 */
	slotAt(i, out = new THREE.Vector3()) {
		const m = this.mirror, k = (i - 1) * m;
		return out.set(k * SPACING, Math.cos((i - 1) * 0.5) * 0.02 - 0.02 + (1 - Math.abs(m)) * (i - 1) * SWITCH.STACK, 0); // (crossing in the main-hand switch: stacked, never through each other)
	}

	/** The arc's order: +1 over the left hand, -1 mirrored over the right; between the two while the main-hand switch carries the tools across. */
	get mirror() { return this.flight ? this.flight.mirror : this.mirrored ? -1 : 1; }

	/**
	 * The main-hand switch (js/hand-switch.js, build 247's B10): the tools fly
	 * from where they were, through a point ahead of the chest, to where they
	 * belong now (aim()'s target, followed live), at f.k (0..1, eased).
	 */
	fly(f) {
		f.from ??= this.pos.clone();
		bezierThrough(f.from, f.through, this._tt, f.k, this.pos);
		this.vel.set(0, 0, 0);
		this.gliding = false;
	}

	/** Where slot i rests in the fan (world): its place in the arc, without the touched lift or the bob. */
	restWorld(i, out = new THREE.Vector3()) {
		this.group.updateWorldMatrix(true, false);
		this.slotAt(i, out).y += FAN_RAISE[this.slots[i].name] ?? 0; // (the tool's own rest: D6's raise, in the fan's frame)
		return this.group.localToWorld(out);
	}

	/**
	 * The key (of keys: { p, r, slot }) that slot s's tool covers as seen from eye, or null (C7d; the Designer's third
	 * ruling, 28 Nov: a tool tests as itself). Two discs: the drawn tool, its model's half-width as seen, and its label,
	 * which hides a key as much. was: it covered last frame (SIGHT's 3° out, not 1° in). Since build 326's B9 the tools
	 * never make room (no shrink, no fade): this is the rulebook's I18 check (js/interaction-check.js), which must stay
	 * quiet because the tools' side holds no live key and the centre includes the keys.
	 */
	coverOf(s, eye, keys, was = false) {
		if (!keys.length) return null;
		const [tool, label] = this.discsOf(s);
		return keys.find((k) => covers(eye, tool.p, tool.r, k.p, k.r, was) || covers(eye, label.p, label.r, k.p, k.r, was)) ?? null;
	}

	/** Slot s's two discs in the world at full size: [{ p, r } the tool, { p, r } its label]. Their sizes measured once, in its place's own frame. */
	discsOf(s) {
		if (!s.disc) {
			s.home.updateWorldMatrix(true, true);
			const inv = new THREE.Matrix4().copy(s.home.matrixWorld).invert(), m = new THREE.Matrix4(), part = new THREE.Box3();
			const box = (o) => { const out = new THREE.Box3(); o.traverse((c) => { if (!c.isMesh || !c.geometry) return; if (!c.geometry.boundingBox) c.geometry.computeBoundingBox(); out.union(part.copy(c.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inv, c.matrixWorld))); }); return out; };
			const disc = (b) => { const z = b.getSize(new THREE.Vector3()); return { c: b.getCenter(new THREE.Vector3()), r: Math.max(z.x, z.y) / 2 }; }; // (as seen: the place faces you)
			// The label: its pill as drawn (Label.width; the plane is sized for the longest name), at the label's place.
			const lm = s.label.mesh, lw = m.multiplyMatrices(inv, lm.matrixWorld), gh = lm.geometry.parameters.height;
			s.disc = [disc(box(s.object)), { c: new THREE.Vector3().setFromMatrixPosition(lw), r: Math.max(s.label.width || gh, gh) / 2 * new THREE.Vector3().setFromMatrixScale(lw).x }];
		}
		const o = s.home.getWorldPosition(this._dO ??= new THREE.Vector3()), k = s.home.scale.x || 1, sc = Math.abs(s.home.parent?.getWorldScale(this._dS ??= new THREE.Vector3()).x ?? 1);
		return (s.discs ??= [{ p: new THREE.Vector3(), r: 0 }, { p: new THREE.Vector3(), r: 0 }]).map((d, i) => {
			s.home.localToWorld(d.p.copy(s.disc[i].c)).sub(o).divideScalar(k).add(o); // (the full-size place: undoing the room made, about the place)
			d.r = s.disc[i].r * sc;
			return d;
		});
	}

	/** The fan where aim() put it, turned to face you; tools bob gently. */
	place(head) {
		this.group.position.copy(this.pos ?? this._anchor);
		this.group.lookAt(head);
		const shown = this.alpha > 0.05;
		this.slots.forEach((s, i) => {
			const lift = s === this.touched ? 0.012 : 0;
			const bob = this.bob * Math.sin(this.t * 2 + i * 1.7);
			this.slotAt(i, s.home.position).y += lift + bob;
			s.pose.rotation.y = this.mirror * (VIEW[s.name] ?? 0) + s.spin.angle; // (mirrored over the right hand: the marker's cap still turns to you; plus its turn while selected, C5)
			if (!s.held) s.object.visible = shown;
			s.home.scale.setScalar(Math.max(1e-3, this.popOf(s))); // (D11a: popping in about its own middle, its label with it)
		});
		for (const s of this.slots) s.label.mesh.visible = !s.held && shown; // (the name tags go while the tool is in your hand)
	}

	/**
	 * A tool springs into hand c (js/hold.js, "How each tool sits on the
	 * hand"): a bare hand holds it in its hold frame (c.hold, placed each frame
	 * by the ToolSystem), a controller along its pointing ray (target-ray
	 * space, not its grip: the lens, the beam and the nib point where you aim),
	 * just in front of its front face. Each tool sits its own way (toolPose),
	 * its grip point at the frame's origin. quiet: moved to the same hand's
	 * new input (controllers put down for bare hands, or picked up): no spring,
	 * no sound.
	 */
	attach(slot, c, quiet = false) {
		const xr = this.xr, o = slot.object;
		slot.spin.angle = slot.spin.speed = slot.spin.t = 0; // (to the hand at once in its hold pose: the turn's angle never matters, C5)
		if (this.selected?.slot === slot) this.selected = null;
		if (slot.glide) { xr.tweens.stop(slot.glide); slot.glide = null; }
		slot.held = true;
		const at = c.isHand ? this.holdGroup(c) : c.ray;
		at.add(o);
		const pose = toolPose(slot.name, c.handedness);
		o.scale.setScalar(1);
		o.rotation.set(...pose.rotation);
		const grip = o.getObjectByName('grip')?.position ?? new THREE.Vector3();
		o.position.fromArray(pose.position).sub(grip.clone().applyEuler(o.rotation));
		if (!c.isHand) o.position.z -= FRONT + (pose.controller === 'grip' ? 0 : backOf(o)); // (its back just in front of the controller's front face; the marker, its grip point there: held by its middle, build 247's A3)
		o.visible = true;
		if (quiet) return;
		const s0 = slot.object.userData.fanScale;
		slot.spring = xr.tweens.start({ duration: 0.3, ease: ease.spring, step: (k) => o.scale.setScalar(s0 + (1 - s0) * k), done: () => { slot.spring = null; } });
		this.feel(c, 'grab', 'take'); // (build 326's D10: the take its own strong squeeze; a swap plays only this)
	}

	/** The group a bare hand holds its tool in (in the rig; the ToolSystem places it each frame from the joints). */
	holdGroup(c) {
		if (!c.hold) {
			c.hold = new THREE.Group();
			c.hold.name = `hold-${c.index}`;
			c.wrist.parent.add(c.hold);
			c.hold.position.copy(c.wrist.position); c.hold.quaternion.copy(c.wrist.quaternion); // (until the first frame places it)
		}
		return c.hold;
	}

	/** The tool glides back to its place in the fan (HOLD.GLIDE, easing out; at once when the fan is not shown). */
	detach(slot) {
		const o = slot.object, xr = this.xr;
		slot.held = false;
		if (slot.spring) { xr.tweens.stop(slot.spring); slot.spring = null; }
		if (slot.tool === this.camera) this.camera.clearPrints(); // (no print left floating over the fan)
		const fs = o.userData.fanScale;
		if (this.alpha > 0.05 && xr.session && o.parent) {
			o.updateWorldMatrix(true, false); slot.rest.updateWorldMatrix(true, false);
			slot.rest.attach(o); // (where it is now, in the place's space: it glides from there)
			const p0 = o.position.clone(), q0 = o.quaternion.clone(), s0 = o.scale.x, q1 = new THREE.Quaternion();
			slot.glide = xr.tweens.start({ duration: HOLD.GLIDE, ease: ease.out, step: (k) => {
				o.position.copy(p0).multiplyScalar(1 - k);
				o.quaternion.slerpQuaternions(q0, q1, k);
				o.scale.setScalar(s0 + (fs - s0) * k);
			}, done: () => { slot.glide = null; o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(fs); } });
		} else {
			slot.rest.add(o);
			o.position.set(0, 0, 0);
			o.rotation.set(0, 0, 0);
			o.scale.setScalar(fs);
		}
		o.visible = this.alpha > 0.05;
		if (xr.soundLevel !== 'off') xr.sound.play('whoosh', 0.6);
	}

	/** Where the dock's middle is (world): the fan's middle, over the fan hand or waiting at the edge (js/hold.js); null while the fan is not shown (no dock: a held tool is in use). */
	dockAt(out = new THREE.Vector3()) { return this.alpha > 0 ? this.group.getWorldPosition(out) : null; }

	feel(c, sound, haptic) {
		const xr = this.xr;
		if (sound && xr.soundLevel !== 'off') xr.sound.play(sound);
		if (haptic && c?.isController) xr.haptics.play(c, haptic);
	}

	/** The session ends (js/xr.js handleEnd): the fan put away (the tools themselves: js/xr-tools.js end). */
	end() { this.reset(); }

	/** Leaving VR: closed, nothing touched. */
	reset() {
		this.alpha = 0;
		this.group.visible = false;
		this.hot = this.touched = this.wouldTake = this.selected = null;
		this.laserOff = null;
		this.ruleOn = false;
		this.target = this.mem = null;
		this.fanBusy = false;
		this.pos = this.vel = null; this.mode = this.was = null; this.gliding = false; this.rested = false; this.reach = this.lock = false; this.hold = this.tipTrack = null; this.lost = 0;
		this._alast = this._shiftLast = null; this._rigWas = null;
		this.keysPopAt = null;
	}
}

/** How far a tool reaches behind its own origin (+Z, its back), at its own rotation (m). */
function backOf(o) {
	const box = new THREE.Box3(), m = new THREE.Matrix4().makeRotationFromEuler(o.rotation);
	o.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(o.matrixWorld).invert();
	o.traverse((c) => { if (c.isMesh && c.geometry) { c.geometry.computeBoundingBox(); box.union(c.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld))); } });
	box.applyMatrix4(m);
	const grip = o.getObjectByName('grip')?.position.clone().applyMatrix4(m) ?? new THREE.Vector3();
	return box.isEmpty() ? 0 : Math.max(0, box.max.z - grip.z);
}

/**
 * The outline of a tool's place in the fan (C1, the magnet): a thin frame
 * round the tool as it sits in the fan (its box at fan scale, facing you),
 * TOOL_OUTLINE's colour at 40%, 2.5 mm wide. Hidden until its armed tool is near.
 */
/**
 * A slot's rest (build 326's D6): its tool's tilt in the fan (FAN_TILT), a
 * turn about its own X axis through the middle of its body (its box at fan
 * scale), so the middle stays where it was; then its raise (FAN_RAISE, build
 * 345's D6), up the place's own vertical. The tool sits at identity in it.
 */
export function tiltRest(s) {
	const a = FAN_TILT[s.name] ?? 0;
	s.rest.position.set(0, 0, 0); s.rest.quaternion.identity();
	s.disc = null; // (its cover disc measured again)
	if (!a) { s.rest.position.y = FAN_RAISE[s.name] ?? 0; return; }
	s.object.parent?.updateWorldMatrix(true, false); // (the rest at identity: its frame is the pose's)
	s.object.updateMatrix();
	const c = new THREE.Box3().setFromObject(s.object, true).getCenter(new THREE.Vector3()); // (world)
	const local = s.object.parent ? s.object.parent.worldToLocal(c.clone()) : c; // (the middle in the rest's own frame)
	s.rest.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), a);
	s.rest.position.copy(local).sub(local.clone().applyQuaternion(s.rest.quaternion)); // (about the middle: p' = c + R(p - c))
	s.rest.position.y += FAN_RAISE[s.name] ?? 0; // (the pose turns about the vertical only: its y is the place's up)
}

/**
 * The taken tool's ghost at its place (build 247's C5; build 326's D5): from
 * the take at GHOST.held, at GHOST.near while the magnet is armed (slot.ghostOn),
 * each change over GHOST.fade; gone at once when its tool is back or swapped
 * (not held). Sets its opacity and visibility; returns its opacity.
 */
export function ghostStep(s, dt) {
	const to = s.held ? (s.ghostOn ? GHOST.near : GHOST.held) : 0;
	let a = s.held ? s.ghostA ?? 0 : 0;
	if (to !== s.ghostTo) { s.ghostTo = to; s.ghostRate = Math.abs(to - a) / GHOST.fade; } // (each change over GHOST.fade, whatever its size: the Tester's review)
	if (a !== to) a = a < to ? Math.min(to, a + dt * s.ghostRate) : Math.max(to, a - dt * s.ghostRate);
	s.ghost.material.opacity = a;
	s.ghost.visible = a > 0.005;
	return a;
}

/** A taken tool's ghost (build 247's C5): its body's shape, unlit flat grey, no depth write, never hit by a ray. */
function ghostOf(object) {
	object.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(object.matrixWorld).invert(), parts = [];
	object.traverse((m) => {
		if (!m.isMesh || !m.name.startsWith(`${object.name}:`)) return; // (the body: not its screens, viewfinder or prints)
		const g = new THREE.BufferGeometry().setAttribute('position', m.geometry.attributes.position.clone());
		if (m.geometry.index) g.setIndex(m.geometry.index.clone());
		parts.push(g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
	});
	const geo = parts.length > 1 ? mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false) : parts[0] ?? new THREE.BufferGeometry();
	const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: TOOL_COLOURS.soft, transparent: true, opacity: 0, depthWrite: false }));
	mesh.name = 'tool-ghost';
	mesh.raycast = () => {};
	mesh.visible = false;
	return mesh;
}

function outlineOf(object) {
	const box = new THREE.Box3();
	object.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(object.matrixWorld).invert();
	object.traverse((c) => { if (c.isMesh && c.geometry) { c.geometry.computeBoundingBox(); box.union(c.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld))); } });
	const k = object.userData.fanScale ?? 1, size = box.isEmpty() ? new THREE.Vector3(0.05, 0.05, 0.05) : box.getSize(new THREE.Vector3());
	const w = Math.max(size.x, size.z) * k + 0.01, h = size.y * k + 0.01, t = OUTLINE_W;
	const mat = new THREE.MeshBasicMaterial({ color: TOOL_OUTLINE.color, transparent: true, opacity: TOOL_OUTLINE.opacity, depthWrite: false });
	const g = new THREE.Group();
	for (const [x, y, bw, bh] of [[0, h / 2, w, t], [0, -h / 2, w, t], [-w / 2, 0, t, h], [w / 2, 0, t, h]]) {
		const bar = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), mat);
		bar.position.set(x, y, 0);
		bar.raycast = () => {};
		g.add(bar);
	}
	g.name = 'place-outline';
	g.visible = false;
	return g;
}
