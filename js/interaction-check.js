// The rulebook's watch (docs/INTERACTION_RULES.md §17, steps 2 and 3), for
// development only: it runs with ?log, ?rules or ?test (js/dev.js) and
// changes nothing. Once a frame, last, it reads what each hand is doing in
// today's app (holding a tool, grabbing the model, aiming, a fingertip on a
// key, a laser on a key or a room, a tool spinning for it, a press waiting to
// be let go), steps the rulebook (js/interaction.js), and checks the
// invariants (§14) on one snapshot of the frame. It keeps:
//   broken    every change the table refuses ("R absent → pointing") and
//             every invariant breached ("I5 the tools rest in the right
//             area"), with the last 2 s of state changes before it
//   changes   each hand's state changes, for those 2 s and the log
// With ?log or ?rules each also goes to the headset's log card (js/dev-log.js);
// with ?rules a label over each hand says its state, area, band, shell and
// who owns its point (§16.1). Never in photos.

import * as THREE from 'three';
import { stepHand, bandOf, shellOf, breaches, pointsAtInterface, isFresh, INV } from './interaction.js';
import { aimOwner } from './hand-owner.js';
import { BUTTONS } from './xr-input.js';
import { areaOf, yawTo, TOOLS, innerYaw, angleDiff } from './zones.js';
import { Label } from './panel.js';
import { PRESENCE } from './presence.js';
import { PAUSE } from './pause.js';

/**
 * Strict presence's watch (step P1): GRACE, how long (s) what is drawn may disagree with presence (a fade's own timing:
 * longer than any fade) before it counts (I-drawn, I-honest); SYNC, how long today's live may differ from presence's
 * (I-sync); and at least FRAMES frames either way (the emulator's long frames: one frame is not a finding).
 * Presence is stepped at a frame's start from the state the last frame left, so the watch compares it with what today's
 * code drew and let act at the end of the last frame (kept in this.presence.was): the same moment, to the frame.
 */
export const PRESENCE_WATCH = { GRACE: 0.35, SYNC: 0.05, FRAMES: 3 };

export const CHECK = { KEEP: 200, LOG: 20000, BEFORE: 2, LABEL_H: 0.022, ABOVE: 0.2, LOST_SLACK: 0.1, STILL: 0.003, CENTRE_STILL: 0.5 }; // (I5's resting: STILL, m from where a group is going, the glide's last centimetres not counted; CENTRE_STILL, s the centre has not moved) // (LOST_SLACK: s past the tools' lost-hold and fade, I5) the disagreements kept; the state changes kept with a breach (s); the ?rules label's height and its place over the wrist (m)
const PAD = { trigger: 0, grip: 1, stickPress: 3, a: 4, b: 5 }; // (the xr-standard gamepad's buttons: js/xr-input.js)
/** Whether o is really drawn: it and every parent visible. */
const shown = (o) => { for (let a = o; a; a = a.parent) if (!a.visible) return false; return !!o; };
/** Whether o is drawn in scene: it and every parent visible, and attached to it. */
const inScene = (o, scene) => { let a = o; for (; a; a = a.parent) { if (!a.visible) return false; if (a === scene) return true; } return false; };
/** Each presence element's layer (js/presence.js). */
const PRESENCE_LAYER = Object.fromEntries(PRESENCE.map((e) => [e.id, e.layer]));

export class InteractionCheck {
	/** xr: the XRExperience. labels: the ?rules label over each hand. */
	constructor(xr, { labels = false } = {}) {
		this.xr = xr;
		this.hands = []; // per input entry: { state, area, band, shell, owner, drawnFor, through }
		this.steps = []; // (the emulator only: each disagreement with the step it happened in, window.__step)
		this.broken = []; // every disagreement: "12.3 s  R holding and grabbing at once"
		this.breaches = []; // every invariant breach in full: { t, id, why, before (the state changes 2 s before) }
		this.changes = []; // the state changes: { t, line }
		this.log = []; // this session's state changes and disagreements, as lines (the last CHECK.LOG): a replay of its recording must give the same (js/record.js)
		this.t = 0;
		this.count = 0;
		this.was = new Set(); // (the invariants broken last frame: a breach is noted once, when it begins)
		this._p = new THREE.Vector3(); this._q = new THREE.Vector3(); this._pw = new THREE.Vector3();
		this.card = null; // (the open card's place last frame, and the stage's)
		this.presence = { counts: {}, lines: [], timers: {}, was: {}, vis: {}, acted: 0 }; // (strict presence's watch, P1: episodes by check and id, the lines, each id's timers, today's state at the last frame's end)
		this.labels = labels ? xr.input.controllers.map(() => { const l = new Label({ height: CHECK.LABEL_H }); l.mesh.name = 'rules-label'; xr.scene.add(l.mesh); return l; }) : [];
		if (this.labels.length) xr.hideFromPhotos('dev', ...this.labels.map((l) => l.mesh));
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

	/** Whether controller c has proved itself real since it arrived (moved, or a button changed): the rulebook's one verdict (js/interaction.js proofStep, kept by js/xr-input.js since 7(g)). */
	proved(c) { return isFresh(c); }

	/** What today's app shows entry c doing this frame (stepHand's `seen`). */
	seen(c) {
		const xr = this.xr, held = xr.tools?.held, doll = xr.mode === 'dollhouse' ? xr.modes.dollhouse : null, walk = xr.mode === 'walk' ? xr.modes.walk : null;
		const present = c.isHand ? !!c.source && c.hand.visible && !!c.hand.joints?.wrist?.visible : c.isController && !c.lost && !c.resting;
		const fresh = present && (c.isHand ? c.touch.tracked : this.proved(c));
		const doing = [];
		if (held?.c === c) doing.push(held.pressed ? 'using' : 'holding');
		if (doll?.grab?.c === c) doing.push('grabbing');
		if (walk?.tele?.c === c || doll?.handAim?.c === c || xr.layerFx?.pause?.aim?.c === c) doing.push('aiming');
		if (c.isController ? BUTTONS.some((k) => c.mask[k]) : (c.touch.tracked && c.touch.select.blocked) || !!c.gesture?.blocked) doing.push('blocked');
		if (xr.handViews[c.index]?.near) doing.push('touching');
		// In §4's ladder order, with selecting before pointing (the Designer, 28 Nov: while a controller's tip selects a tool its
		// laser stands aside): a tool selected, pointing at a key or the card (rung 4), pointing at the model (rung 6).
		if (xr.fan?.selected && xr.fan.hands().take === c) doing.push('selecting');
		const atKey = c.isController && pointsAtInterface(c) && !xr.layerFx; // (in a move the pause claims every trigger, as 'pause', so nothing acts: not pointing)
		if (atKey) doing.push('pointing');
		if (!atKey && (doll?.markers[c.index]?.visible || doll?.hover?.c === c)) doing.push('pointing'); // (the laser or aim ray on a room of the model)
		const took = xr.fan?.tookNow; // (a take this frame: by which hand, and whether of the selected tool: js/tool-fan.js)
		return { present, fresh, doing, holdsTool: held?.c === c, main: c.handedness === xr.mainHand, tookSelected: !!took && took.c === c && took.selected };
	}

	/** How far from the eyes (m) bare hand i's model was posed this frame (its wrist), or null if not posed this frame (I20). */
	posedAt(i, head) {
		const v = this.xr.handViews?.[i];
		if (!v?.posed || !v.posedWrist || !v.group.visible || !v.group.parent) return null;
		return v.group.parent.localToWorld(this._pw.copy(v.posedWrist)).distanceTo(head);
	}

	/** Whether anything of hand c's is drawn: a bare hand's model, a laser, an aim ray. */
	drawn(c) {
		const xr = this.xr, doll = xr.modes.dollhouse;
		return (c.isHand && !!xr.handViews[c.index]?.group.visible) || !!c.line?.visible || !!doll?.handRays?.[c.index]?.visible;
	}

	/** The area (left, centre, right) of world point p, as the hands' are measured (js/xr.js updateAreas), or null. */
	areaAt(p) {
		const xr = this.xr, centre = xr.areas?.centre;
		return centre ? areaOf(yawTo(xr.headWorld(), p), centre) : null;
	}

	/** How far (°) a group's inner edge (its middle at group's place, reaching `reach` m towards the centre, side +1 the left) reaches inside the centre; ≤ 0 outside; 0 with no centre (I5). */
	insideCentre(group, reach, side, head) {
		const centre = this.xr.areas?.centre;
		if (!centre) return 0;
		const edge = side > 0 ? centre.left : centre.right;
		return -THREE.MathUtils.radToDeg(side * angleDiff(edge, innerYaw(head, group.getWorldPosition(this._q), reach, side)));
	}

	/** The interface things placed round you, for I2 and I11: [{ what, d, deg, held, fixed }]. */
	placed(head) {
		const xr = this.xr, out = [], at = (what, o, fixed, group = null) => {
			const p = o.getWorldPosition(this._q), d = p.distanceTo(head);
			out.push({ what, d, deg: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp((p.y - head.y) / (d || 1), -1, 1))), held: false, fixed, group });
		};
		const keys = xr.ui.wrist;
		if (keys.group.visible) at('the hand\'s keys', keys.group, false); // (over the hand, or at the edge at the hand's height: carried by the hand)
		if (xr.fan?.group.visible) for (const s of xr.fan.slots) if (!s.held) at(`the ${s.name}`, s.object, false); // (likewise)
		for (const panel of xr.ui.openPanels()) at('the card', panel.mesh, true);
		if (xr.mode === 'dollhouse' && xr.modes.dollhouse.doorGroup.visible) for (const k of xr.modes.dollhouse.doors.list) if (k.group.visible) at(`the ${k.slot} key`, k.face, true, 'doors'); // (held to the bands since build 247's C7: about 51° down as placed, placed again past 56°)
		return out;
	}

	/** Once a frame, last (js/xr.js). */
	update(dt = 0) {
		const xr = this.xr;
		if (!xr.session) return;
		this.t += dt;
		this.dt = dt;
		const phase = this.phase(), head = xr.headWorld();
		const hands = xr.input.controllers.map((c, i) => {
			const seen = this.seen(c), prev = this.hands[i], skip = prev?.skip;
			const was = prev && prev.source === c.source ? prev.state : 'absent'; // (a new source on this hand, controllers ↔ hands: it arrives anew, §13)
			const r = stepHand(skip ? (seen.present && seen.fresh ? seen.doing[0] ?? 'free' : was) : was, seen, phase);
			const side = c.handedness === 'left' ? 'L' : c.handedness === 'right' ? 'R' : `#${i}`;
			const away = r.state === 'absent' || r.state === 'arriving';
			// Buttons held since before the controller was away (I14): marked while away, or on its first frame back (a
			// controller back with a button down proves itself fresh at once, so it is never seen arriving), kept while held down.
			const through = prev?.through ?? {}, back = !prev || prev.state === 'absent' || prev.state === 'arriving' || prev.source !== c.source;
			const gp = c.isController ? c.source?.gamepad : null;
			for (const k of BUTTONS) { const down = !!gp?.buttons[PAD[k]]?.pressed; through[k] = down && (through[k] || away || back); }
			const h = { state: r.state, side, area: xr.areas?.hands?.[i] ?? null, band: null, shell: null, owner: null, through,
				drawnFor: away && this.drawn(c) ? (prev?.drawnFor ?? 0) + dt : 0, atOnce: r.atOnce, selectBreak: r.selectBreak, began: r.began,
				unblocked: away ? [] : BUTTONS.filter((k) => through[k] && c.state[k]), source: c.source, posedAt: this.posedAt(i, head) };
			if (!away) {
				const p = c.isHand ? xr.input.joint(c, 'wrist', this._p) : c.grip.getWorldPosition(this._p);
				if (p) {
					const d = p.distanceTo(head);
					h.band = bandOf(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp((p.y - head.y) / (d || 1), -1, 1))));
					h.shell = shellOf(d);
				}
				h.owner = xr.claims ? aimOwner(c, c.gesture?.shape?.pinchAt ?? c.touch.tip, { ...xr.claims, held: xr.heldNow(), board: xr.boardOpen }, !!xr.handViews[c.index]?.near) : null;
			}
			if (r.state !== was) this.change(`${side} ${was} → ${r.state}`);
			for (const why of r.broke) this.note(`${side} ${why}`);
			return h;
		});
		this.hands = hands;
		this.checkInvariants(this.snapshot(phase, head));
		this.watchPresence();
		this.drawLabels(head);
	}

	/**
	 * Whether element id is drawn now, as the renderer will draw it: any of its roots in the scene, it and every parent
	 * visible, the element's own strength above zero where it keeps one, and not behind the full veil (the place layer).
	 */
	drawnNow(id) {
		const xr = this.xr, held = xr.tools?.held;
		if (id === 'held') return !!held && !held.faded && !!held.tool.object && inScene(held.tool.object, xr.scene);
		let any = false;
		for (const o of xr.presenceRoots.get(id) ?? []) if (inScene(o, xr.scene)) { any = true; break; }
		if (!any) return false;
		if (id === 'tools' && !(xr.fan.alpha > 0.01)) return false;
		if (id === 'keys' && !(xr.ui.wrist.alpha > 0.01)) return false;
		if (id === 'doors' && !(xr.modes.dollhouse.doorAlpha > 0)) return false;
		if (id === 'skip' && !(xr.pause.skipAlpha > 0)) return false;
		if (PRESENCE_LAYER[id] === 'place' && xr.veil?.opaque()) return false; // (in the pause's dark: hidden by it, not drawn)
		return true;
	}

	/** Whether today's code lets element id take input this frame (null: not known here). I-sync compares it with presence. */
	liveToday(id) {
		const xr = this.xr, fan = xr.fan, held = xr.tools?.held, p = xr.layerFx?.pause;
		switch (id) {
			case 'tools': return !!fan && fan.group.visible && fan.alpha > 0.5 && !fan.arriving && fan.slots.some((s) => !s.held && fan.live(s));
			case 'held': return !!held && !xr.layerFx && !held.faded && !(held.back !== null && held.back !== undefined && held.back < 0.15);
			case 'keys': return !!xr.ui.wrist.live;
			case 'card': case 'close': return xr.boardOpen && !xr.handSwitch?.moving;
			case 'doors': return xr.mode === 'dollhouse' && !!xr.modes.dollhouse.doorsLive && !xr.layerFx;
			case 'skip': return !!p && xr.pause.skipAlpha > 0 && p.t >= PAUSE.SKIP_AFTER && !p.ending;
			default: return null;
		}
	}

	/**
	 * Strict presence's watch (step P1: watching only, changes nothing). Each frame, for every element in the table:
	 *   I-drawn   drawn while presence says not seen (a leak), or live per presence and not drawn (a hidden live key),
	 *             past PRESENCE_WATCH.GRACE
	 *   I-honest  feedback drawn while its owner is not live (the "stand here" marker under the card: F9)
	 *   I-sync    today's code live where presence isn't, or the other way, past PRESENCE_WATCH.SYNC
	 * and, from the parts' own calls (acted), I-vis: an action on an element presence says is not live. Each counted once
	 * per episode (it begins, lasts, ends), into this.presence; never in `broken` (P1's disagreements are findings to read,
	 * not yet zero checks).
	 */
	watchPresence() {
		const xr = this.xr, st = xr.present, dt = this.dt ?? 0, was = this.presence.was;
		if (!st) return;
		for (const e of PRESENCE) {
			if (e.watch === false || e.kind === 'surface') continue;
			const r = st[e.id], w = this.presence.timers[e.id] ??= { leak: [0, 0], hidden: [0, 0], sync: [0, 0] };
			const last = was[e.id]; // (today's, as the last frame ended: what this frame's presence was stepped from)
			if (last) {
				const leak = last.drawn && (e.kind === 'feedback' ? !r.on : !r.seen);
				this.episode(w.leak, leak, dt, PRESENCE_WATCH.GRACE, e.kind === 'feedback' ? 'I-honest' : 'I-drawn', e.id, e.kind === 'feedback' ? `drawn, its owner (${e.owner}) not live` : `drawn, presence says not seen (${r.why})`);
				this.episode(w.hidden, e.kind === 'live' && r.live && r.p >= 1 && !last.drawn, dt, PRESENCE_WATCH.GRACE, 'I-drawn', e.id, 'live, not drawn');
				if (last.live !== null) this.episode(w.sync, last.live !== r.live, dt, PRESENCE_WATCH.SYNC, 'I-sync', e.id, last.live ? `live today, presence: ${r.why}` : 'inert today, presence: live');
			}
			const now = was[e.id] ??= { drawn: false, live: null };
			now.drawn = this.drawnNow(e.id); now.live = this.liveToday(e.id);
		}
		// I-leak (a), P2: the pause's content is in the scene exactly while a pause runs (js/pause.js attach, detach).
		this.episode(this.presence.timers['pause-layer'] ??= [0, 0], !!xr.pause?.attached !== !!xr.layerFx?.pause, dt, 0, 'I-leak', 'pause', xr.pause?.attached ? 'its content in the scene outside the pause' : 'the pause without its content');
	}

	/**
	 * One check's timer for one element, w = [seconds, frames]: counts an episode the frame it has lasted `after` seconds
	 * and PRESENCE_WATCH.FRAMES frames. A disagreement over, the timer starts again.
	 */
	episode(w, on, dt, after, check, id, why) {
		if (!on) { w[0] = w[1] = 0; return; }
		const counted = w[0] >= after && w[1] >= PRESENCE_WATCH.FRAMES;
		w[0] += dt; w[1]++;
		if (!counted && w[0] >= after && w[1] >= PRESENCE_WATCH.FRAMES) this.presenceFinding(check, id, why);
	}

	/**
	 * A part's action on element id (development: tool-fan's take, the keys' press and B/Y hold, the doors, Skip, the
	 * card and Close, a held tool's press): I-vis if presence says it isn't live. Called by the parts as `xr.rules?.acted`.
	 */
	acted(id, kind) {
		this.presence.acted++;
		const r = this.xr.present?.[id], frame = this.xr.frameNo, key = `${id} ${kind}`, last = this.presence.vis[key];
		this.presence.vis[key] = frame; // (an action reported every frame, as B or Y held: one finding per run of frames, the Tester's review)
		if (r && !r.live && last !== frame - 1) this.presenceFinding('I-vis', id, `${kind} while not live (${r.why})`);
	}

	/** A presence disagreement: counted by check and id, its line kept, and on the log card with ?log or ?rules. */
	presenceFinding(check, id, why) {
		const key = `${check} ${id}`, line = `${this.t.toFixed(2)} s  ${key}: ${why}${globalThis.__step ? `  [${globalThis.__step}]` : ''}`;
		this.presence.counts[key] = (this.presence.counts[key] ?? 0) + 1;
		this.presence.lines.push(line);
		if (this.presence.lines.length > CHECK.KEEP) this.presence.lines.shift();
		this.keep(`${this.t.toFixed(3)} s  presence ${key}: ${why}`);
		this.xr.devLog?.add(`presence: ${key}: ${why}`);
	}

	/**
	 * I21 (S12, build 326's B1): how far the drawn tools moved in the rig this frame, and how far they may: at most
	 * TOOLS.JUMP (their hand's own move; more glides), or the glide's INV.FAN_SPEED over a long frame. Null where a jump is
	 * allowed: not shown last frame, a move between places, the pause, Meta's menu, the main-hand switch's flight, or the
	 * rig moved or turned this frame (a teleport, a snap turn, the lift: the hand did not move).
	 */
	fanStep(phase) {
		const xr = this.xr, fan = xr.fan, last = this._fan;
		const bare = !!fan?.hands?.().fan?.isHand; // (S12 is a bare hand's: a controller is reported where it is, and the tests move one at once)
		const shown = bare && !!fan?.group.visible && fan.alpha > 0.01 && (phase === 'normal' || phase === 'card') && !fan.flight;
		if (!shown) { this._fan = null; return null; }
		xr.rig.updateWorldMatrix(true, false);
		const at = xr.rig.worldToLocal(fan.group.getWorldPosition(new THREE.Vector3())), rig = xr.rig.matrixWorld.clone();
		const moved = !last || !last.rig.equals(rig);
		this._fan = { at, rig, moved };
		if (moved || last.moved) return null; // (the rig moved this frame or the last: the fan placed itself before the move, and catches up the frame after)
		if (fan.gliding || fan.mode !== 'home') return null; // (a glide is the spring's own smooth motion, however fast it catches up on a long frame: I21 is about a snap, the tools following their hand rigidly)
		return { step: at.distanceTo(last.at), allowed: Math.max(TOOLS.JUMP, INV.FAN_SPEED * (this.dt ?? 0)) + INV.FAN_SLACK, how: `${fan.mode}${fan.gliding ? ', gliding' : ''}${fan.lock ? ', lock' : ''}${fan.shiftJumped ? ', shift' : ''}` }; // (how: for the finding's words)
	}

	/**
	 * I18 (build 247's C7d): a resting tool at full size (not making room) in front of a live door or level key, or the
	 * Levels title while its keys are live, as seen,
	 * and for how long; null when none. Not while the main hand selects a tool, a tool is held, the tools fly (not yet
	 * rested: the switch, or between home and the edge), or in a move: then a tool may cover a key at full size.
	 */
	keyCover(head) {
		const xr = this.xr, fan = xr.fan, last = this.cover;
		let what = null, where = null;
		if (fan?.group.visible && fan.alpha > 0.5 && fan.rested && !fan.flight && !fan.selected && !xr.tools?.held && !xr.layerFx) {
			const keys = xr.yieldKeys();
			for (const s of fan.slots) {
				if (s.held || s.glide) continue;
				const k = fan.coverOf(s, head, keys); // (the fan's own test: the drawn tool and its label, js/tool-fan.js)
				if (k) { what = `the ${s.name} over the ${k.slot}${k.slot === 'Levels title' ? '' : ' key'}`; where = `${fan.mode}, ${xr.mainHand} main hand, its hand ${fan.hands?.().fan?.isHand ? 'bare' : 'a controller'}`; break; } // (where: for the finding's words only)
			}
		}
		this.cover = what ? { what, where, for: (last?.what === what ? last.for : 0) + (this.dt ?? 0) } : null;
		return this.cover;
	}

	/**
	 * I19 (S11): a side drawn twice, a bare hand's model and a controller at once, and for how long; null when none.
	 * (The hand model of entry i is drawn for that entry's side, as is its controller: js/hands.js, js/xr-input.js.)
	 */
	doubled() {
		const xr = this.xr, last = this._doubled, sides = {};
		xr.input.controllers.forEach((c, i) => {
			const side = c.handedness;
			if (side !== 'left' && side !== 'right') return;
			const s = sides[side] ??= { hand: false, pad: false };
			if (shown(xr.handViews[i]?.group)) s.hand = true;
			if (shown(c.body) || shown(c.model)) s.pad = true;
		});
		// (A timer per side: one side clearing never restarts the other's.)
		const now = {};
		for (const k of ['left', 'right']) if (sides[k]?.hand && sides[k]?.pad) now[k] = (last?.[k] ?? 0) + (this.dt ?? 0);
		this._doubled = now;
		const side = ['left', 'right'].filter((k) => k in now).sort((a, b) => now[b] - now[a])[0];
		return side ? { side, for: now[side] } : null; // (the longest drawn twice)
	}

	/** One frame's snapshot for the invariants (js/interaction.js INVARIANTS). */
	snapshot(phase, head) {
		const xr = this.xr, fan = xr.fan, wrist = xr.ui?.wrist;
		// (I5: the centre still for CENTRE_STILL s. While ahead turns, inside as the body follows the head, the groups follow its
		// edges a frame late (the keys are placed before the areas are measured): gliding after a change, not resting.)
		const c = xr.areas?.centre, cw = this._cWas;
		this.centreStill = c && cw && Math.abs(c.left - cw.left) < 1e-3 && Math.abs(c.right - cw.right) < 1e-3 ? (this.centreStill ?? 0) + (this.dt ?? 0) : 0;
		this._cWas = c ? { left: c.left, right: c.right } : null;
		const still = this.centreStill >= CHECK.CENTRE_STILL;
		const snap = { phase, veiled: !!xr.veil?.opaque(), hands: this.hands, placed: this.placed(head), covered: null, keyCover: this.keyCover(head), doubled: this.doubled(), fanStep: this.fanStep(phase),
			pressed: xr.mode === 'dollhouse' && xr.modes.dollhouse.doorPress ? ['doors'] : [], // (I11's press exception: the door and level keys, one group, while a key of theirs is pressed)
			tools: (fan?.slots ?? []).map((s) => ({ name: s.name, slot: !s.held, hand: xr.tools.held?.tool === s.tool })),
			fan: fan?.group.visible && fan.alpha > 0.5 ? { shown: true, resting: still && !!fan.rested && !!fan._tt && fan.pos.distanceTo(fan._tt) < CHECK.STILL && !fan.flight && !(fan.lost > 0 && fan.lost < TOOLS.LOST_HOLD + TOOLS.LOST_FADE + CHECK.LOST_SLACK), carried: !!fan.lock, inside: this.insideCentre(fan.group, fan.reachToCentre(xr.fanSide()), xr.fanSide(), head) } : null,
			keys: wrist?.group.visible && wrist.alpha > 0.5 ? { shown: true, resting: still && !!wrist.settled && !!wrist.pos && wrist.pos.distanceTo(wrist._head) < CHECK.STILL && !(wrist.lost > 0 && !wrist.edgeLost), carried: !!wrist.reach, inside: this.insideCentre(wrist.group, wrist.reachToCentre(-xr.fanSide()), -xr.fanSide(), head) } : null,
			card: null };
		// The card at the scale model stays where it was put (I12), but in a switch or when the plinth moves (a recentre).
		const panel = xr.mode === 'dollhouse' ? xr.ui.menu : null;
		if (panel?.placed?.plinth) {
			const at = panel.mesh.getWorldPosition(new THREE.Vector3()), stage = xr.stage.position.clone();
			const last = this.card?.panel === panel ? this.card : null;
			snap.card = { moved: last ? at.distanceTo(last.at) : 0, free: !!last && !xr.handSwitch?.busy && last.stage.distanceTo(stage) < 1e-6 };
			this.card = { panel, at, stage };
		} else this.card = null;
		return snap;
	}

	/** While Meta's menu covers the app (js/xr.js runs nothing else): I17, nothing of ours that follows a hand is drawn. */
	covered() {
		const xr = this.xr, drawn = [];
		xr.input.controllers.forEach((c, i) => {
			if (shown(xr.handViews[i]?.group)) drawn.push('a hand');
			if (shown(c.line)) drawn.push('a laser');
			if (shown(c.body) || shown(c.model)) drawn.push('a controller');
		});
		if (shown(xr.ui.wrist.group)) drawn.push('the hand\'s keys');
		if (shown(xr.fan?.group)) drawn.push('the tools');
		this.checkInvariants({ phase: 'covered', hands: [], placed: [], tools: [], fan: null, card: null, covered: { drawn }, doubled: null });
	}

	/** The invariants on one snapshot: each breach noted once, as it begins. */
	checkInvariants(snap) {
		const now = new Set();
		for (const { id, why } of breaches(snap)) {
			now.add(id);
			if (this.was.has(id)) continue;
			const before = this.changes.filter((e) => e.t >= this.t - CHECK.BEFORE).map((e) => e.line);
			this.breaches.push({ t: this.t, id, why, before, where: this.where() });
			if (this.breaches.length > CHECK.KEEP) this.breaches.shift();
			this.note(`${id} ${why}`);
		}
		this.was = now;
	}

	/**
	 * A breach's context, to find its moment again: the emulator's step (window.__step, set by scripts/xr-test.js),
	 * the place, the head, each hand (wrist or grip) and the tools' group, in world metres (3 decimals).
	 */
	where() {
		const xr = this.xr, r = (v) => v ? v.toArray().map((n) => +n.toFixed(3)) : null;
		const hands = xr.input.controllers.map((c) => { const p = c.isHand ? xr.input.joint(c, 'wrist', new THREE.Vector3()) : c.isController ? c.grip.getWorldPosition(new THREE.Vector3()) : null; return { side: c.handedness ?? null, kind: c.isHand ? 'hand' : c.isController ? 'controller' : null, at: r(p) }; });
		return { step: globalThis.__step ?? null, mode: xr.mode, phase: this.phase(), head: r(xr.headWorld()), hands,
			tools: xr.fan?.group.visible ? { at: r(xr.fan.group.getWorldPosition(new THREE.Vector3())), mode: xr.fan.mode ?? null, rested: !!xr.fan.rested, gliding: !!xr.fan.gliding, flight: !!xr.fan.flight, reach: !!xr.fan.reach, lock: !!xr.fan.lock, still: !!xr.fan.still, lost: +(xr.fan.lost ?? 0).toFixed(2) } : null };
	}

	/** ?rules: a label over each hand (§16.1): its state (and held tool), area, band, shell, owner. */
	drawLabels(head) {
		const xr = this.xr, held = xr.tools?.held;
		this.labels.forEach((l, i) => {
			const c = xr.input.controllers[i], h = this.hands[i];
			const p = h && h.state !== 'absent' ? (c.isHand ? xr.input.joint(c, 'wrist', this._p) : c.grip.getWorldPosition(this._p)) : null;
			if (!p) { l.set(''); return; }
			const tool = held?.c === c ? ` ${held.tool.name ?? 'tool'} (${held.mode})` : '';
			l.set(`${h.side} ${h.state}${tool} · ${h.area ?? '—'} ${h.band ?? ''}/${h.shell ?? ''} · ${h.owner ?? 'no owner'}`);
			l.mesh.position.copy(p).y += CHECK.ABOVE;
			l.mesh.lookAt(head);
		});
	}

	/** A hand's state change, kept 2 s for a breach's report and in the full log. */
	change(line) {
		this.keep(`${this.t.toFixed(3)} s  ${line}`);
		this.changes.push({ t: this.t, line });
		while (this.changes.length && this.changes[0].t < this.t - CHECK.BEFORE) this.changes.shift();
		this.xr.devLog?.keep?.(line);
	}

	/**
	 * The tests' shortcuts (a tool put straight into a hand, skipping the
	 * selection a real take goes through): entry c's next change is not
	 * checked against the table. Never called by the app.
	 */
	skip(c) { const h = this.hands[c.index]; if (h) h.skip = true; }

	/** A disagreement: kept (the last CHECK.KEEP), and on the log card with ?log or ?rules. */
	note(text) {
		const line = `${this.t.toFixed(1)} s  ${text}`;
		this.keep(`${this.t.toFixed(3)} s  ${text}`);
		this.broken.push(line);
		if (this.broken.length > CHECK.KEEP) this.broken.shift();
		if (globalThis.__step) { this.steps.push(`${line}  [${globalThis.__step}]`); if (this.steps.length > CHECK.KEEP) this.steps.shift(); } // (the emulator: which step it was, xr-rules-<device>.json)
		this.count++;
		this.xr.devLog?.add(`rules: ${text} (frame time ${this.t.toFixed(1)} s)`); // (two clocks, labelled: the log's lines are wall time since Enter VR; the watch's own list and the breaches are frame time, which stops under Meta's menu)
	}

	/** A line of this session's log (state changes and disagreements, frame time to the millisecond). */
	keep(line) { this.log.push(line); if (this.log.length > CHECK.LOG) this.log.shift(); }

	/** The session ends (js/xr.js handleEnd): the hands forgotten, the session's log with them (what was broken stays, for the page and the tests). */
	end() { this.presence.timers = {}; this.presence.was = {}; this.presence.vis = {}; this.log = []; this.hands = []; this.changes = []; this.was = new Set(); this.card = null; this.cover = null; this._doubled = null; this.t = 0; for (const l of this.labels) l.set(''); }
}
