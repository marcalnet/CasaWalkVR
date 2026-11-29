// XR session (SPEC.md, "Experience and controls"): the headset's two modes,
// the menus and the tools, and the order of work in each frame.
//
//   dollhouse  the home on a plinth in a gallery room (VR view) or floating
//              over passthrough (AR view): js/xr-dollhouse.js
//   walk       the home at 1:1: js/xr-walk.js
//   menus      what they say and do: js/xr-menus.js; the wrist menu:
//              js/wrist-menu.js; the board, help and notes:
//              js/xr-ui.js
//   layers     page → scale model → inside, one step at a time: goLayer()
//              (the moves and the tips on the way: js/pause.js)
//   tools      hand-held tools (milestones C-F): js/xr-tools.js
//   scenery    gallery, plinth, skies, markers: js/xr-scene.js
//   rules      what lasers, the arc and the feet may hit: js/xr-targets.js
//   feel       tweens, vibration and sound for feedback: js/tween.js,
//              js/haptics.js, js/sound.js
//
// See-through (both modes, headset only) fades walls and furniture towards
// a glass house: js/walls.js.
//
// One session for both views: when the browser supports it, an
// immersive-ar session is used and "VR" simply draws an opaque world over
// the passthrough, so the menu can switch between them.
//
// Scene graph (owned by main.js):
//   scene
//   ├─ rig ─ camera, controllers, menu   moved to place the user
//   ├─ stage ─ gallery room, plinth      what recentring moves
//   └─ anchor ─ centerer ─ model         anchor: dollhouse position/yaw/scale
//                                        centerer: puts the model's bottom-centre at the origin
//
// The parts (modes, ui, menus, tools) are given this XRExperience. They may
// use its scene objects (renderer scene camera rig anchor centerer stage
// showroom gallery pedestal walkSky), input and raycaster, shared state
// (session sessionMode model mode menu menus view vrView lift maxStorey
// baseScale plinthSize plinthDistance and the settings snapAngle personHeight
// seeThroughAmount toolFan), its services (lighting depth seeThrough ui modes
// pause tools fan tweens haptics sound) and its methods. Each part owns what it
// creates and reads shared values when it needs them, never keeping copies.

import * as THREE from 'three';
import { XRInput, BUTTONS } from './xr-input.js';
import { HandView } from './hands.js';
import { SafetyNet } from './safety.js';
import { Veil } from './veil.js';
import { HandReadout } from './hand-readout.js';
import { FrameStats } from './frame-stats.js';
import { DevLog } from './dev-log.js';
import { InteractionCheck } from './interaction-check.js';
import { Recorder, Player, RECORD } from './record.js';
import { DEV, isOff } from './dev.js';
import { attachTransientPointer } from './transient-pointer.js';
import { SeeThrough, SEE_THROUGH_MAX } from './walls.js';
import { Portals } from './portal.js';
import { Pause } from './pause.js';
import { SessionStore } from './session-store.js';
import { aimOwner, handGuard, OWNER } from './hand-owner.js';
import { followBody, areaOf, yawTo, SIGHT, TOOLS, AREAS, aheadOf, centreOf } from './zones.js';
import { takePhoto, photoName, saveFile, INTERFACE_LAYER } from './photo.js';
import { readSetting, forgetRetired } from './settings.js';
import { buildShowroom, buildStage, fitPlinth, placePlate, buildWalkSky, recolourSphere, PLINTH_HEIGHT } from './xr-scene.js';
import { ScalePlate } from './panel.js';
import { roomAt } from './rooms.js';
import { targetSets, findFloor } from './xr-targets.js';
import { buildMenus, updateLabels, menuAction, SEE_THROUGH_ON } from './xr-menus.js';
import { XRUI } from './xr-ui.js';
import { Dollhouse, roundScaleUp } from './xr-dollhouse.js';
import { Walk } from './xr-walk.js';
import { ToolSystem } from './xr-tools.js';
import { ToolHint } from './tool-hint.js';
import { ArrivalTitle } from './arrival-title.js';
import { HandSwitch } from './hand-switch.js';
import { ToolFan } from './tool-fan.js';
import { Tweens } from './tween.js';
import { Haptics } from './haptics.js';
import { Sound } from './sound.js';
import { GESTURE } from './gestures.js';
import { newPresence, newSnapshot, stepPresence } from './presence.js';
import { KEYS } from './wrist-menu.js';

// Clip planes for the headset, set explicitly: left alone they come from how
// the 2D page framed the model, which can clip things held near the face.
const XR_NEAR = 0.05, XR_FAR = 300;
export const DOLLHOUSE_SIZE = 1.2; // metres across at most (build 215's C6: back to the size before build 120; with the plinth 45 cm away the whole model lies 18-41° below the eyes, and the wings have room)
export class XRExperience {
	/**
	 * @param opts.renderer, opts.scene, opts.camera, opts.rig, opts.anchor, opts.centerer
	 * @param opts.lighting  Lighting (time of day, shadows): the menu changes it
	 * @param opts.depth     DepthShading (corner gradients, headset only): the menu switches it
	 * @param opts.onEnd()  called after the session ends (2D page restores its view)
	 * @param opts.onPhoto(blob, name) -> Promise<{ dropped }|null>  keeps a photo taken in VR
	 *        (the page's photo roll: nothing is downloaded during VR, where the
	 *        browser's download prompt would end the session); without it, the
	 *        photo is downloaded at once
	 */
	constructor({ renderer, scene, camera, rig, anchor, centerer, lighting, depth, onEnd, onPhoto }) {
		Object.assign(this, { renderer, scene, camera, rig, anchor, centerer, lighting, depth, onEnd, onPhoto });
		this.model = null; // { group, layers, bounds, observer, skyColor }
		this.session = null;
		this.sessionMode = null; // 'vr' | 'ar' (the session type)
		forgetRetired(); // (settings that went: their stored values cleared)
		this.view = readSetting('view'); // what is shown (AR sessions only)
		this.mode = null; // 'dollhouse' | 'walk': which of this.modes runs
		this.lift = 0; // the rig's height above the floor the user stands on
		this.snapAngle = 30; // snap turn, degrees (fixed: the Turn setting left the board, the user's call)
		this.personHeight = readSetting('height'); // (per session: 'Yours' at every Enter VR)
		this.store = new SessionStore(); // what belongs to this VR session only: the tips, the first tabs (js/session-store.js)
		// See-through walls and furniture (headset only): 0 = as modelled, 1 = glass house.
		this.seeThroughAmount = readSetting('seeThrough') > 0 ? SEE_THROUGH_ON : 0; // (a switch: an older stored amount counts as on)
		this.seeThrough = new SeeThrough();
		this.portals = new Portals(); // the wall portal (js/portal.js)
		this.soundLevel = readSetting('sound'); // off | effects | all (effects and ambience)
		this.toolFan = readSetting('mainHand') === 'left' ? 'right' : 'left'; // the hand the tool fan floats over: the one that is not the main hand (the main hand wears the wrist menu and takes tools)
		this.frameDt = 1 / 72;
		this.body = null; // inside: the body's direction ({ yaw, following }), following the head slowly (js/zones.js)
		this.areas = null; // { centre, hands }: updateAreas()
		this.centreHalf = DEV.centre !== null ? THREE.MathUtils.degToRad(DEV.centre) : AREAS.VIEW; // the centre's half-width (presence.md §10; ?centre=<°> to try: js/dev.js)
		this.maxStorey = null; // dollhouse: highest storey shown (null = all)
		this.pendingRecentre = false;
		this.photoPending = false;
		this.photoHidden = new Set(); // never in a photo: see hideFromPhotos()
		this.presenceRoots = new Map(); // presence id → its drawn roots (tagPresence: the rulebook's watch reads them, I-drawn)
		this.present = newPresence(); // strict presence, this frame: every element's { on, p, seen, live, why } (js/presence.js; step P1: watched only)
		this.presenceSnap = newSnapshot(); // (the frame's snapshot it is stepped from, one object reused)
		camera.layers.enable(INTERFACE_LAYER); // (the headset shows the interface; photos don't: js/photo.js)
		this.raycaster = new THREE.Raycaster();
		this.raycaster.firstHitOnly = true;
		this.raycaster.layers.enableAll(); // (lasers hit the interface too; every cast names what it may hit)
		this.floorRay = new THREE.Raycaster(); // all hits, so the first upward face is found
		this.floorRay.layers.enableAll();
		this.input = new XRInput(renderer, rig);
		this.input.setVisible(false);
		this.hideFromPhotos('controller', ...this.input.controllers.flatMap((c) => [c.ray, c.grip, c.wrist])); // lasers, controllers, and what they carry (tools)
		this.handViews = this.input.controllers.map((c) => new HandView(c)); // bare hands, drawn (milestone C0.2)
		this.readout = DEV.hands ? new HandReadout(this) : null; // (?hands: the bare-hand tuning readout, for development)
		this.frameStats = DEV.stats ? new FrameStats(this) : null; // (?stats: fps and draw calls in the headset, for measuring)
		this.sessionFrames = 0; // frames of this session so far (frame())
		this.clock = { back: 0, atEntry: 0, elsewhere: 0, long: 0, where: [] }; // frame times held by frameStep, all page long (noteClock)
		this.devLog = DEV.log || DEV.rules ? new DevLog(this) : null; // (?log: the last warnings and ownership changes on a card, for development)
		this.rules = DEV.log || DEV.rules || DEV.record || DEV.test ? new InteractionCheck(this, { labels: DEV.rules }) : null; // (the rulebook watching and its invariants, docs/INTERACTION_RULES.md §17 steps 2-3: development only, it changes nothing)
		this.recorder = DEV.record || DEV.test ? new Recorder(this) : DEV.rules ? new Recorder(this, { seconds: RECORD.RING }) : null; // (?record: each frame's input, from Enter VR, for the page and the replay, js/record.js; ?rules alone: the last 60 s, for the report)
		this.player = null; this.replayNext = null; // (a recording played back from the next Enter VR: replay())
		// (The report capture, §16.3b: the thumbsticks always, js/report.js. Loaded only in development, with fflate: a normal session loads neither.)
		this.reporter = null;
		this.reporterReady = this.recorder ? import('./report.js').then(({ Reporter }) => { this.reporter = new Reporter(this); if (this.session) this.reporter.begin(); return this.reporter; }) : Promise.resolve(null);
		this.reportKey = DEV.record || DEV.rules; // (and the Report key over the main hand's keys, with the switch on)
		// The safety net (js/safety.js): errors show a calm card; repeated ones end the session.
		this.safety = new SafetyNet({
			showCard: (ending) => this.ui?.showError(ending),
			hideCard: () => this.ui?.hideError(),
			endSession: () => this.end(),
			critical: () => !!this.layerFx, // (an error halfway through a move between places: end cleanly rather than leave a half state)
		});
		this.hidden = false; // the session is covered by Meta's menu (visibilityState not 'visible'): input and sound pause
		this.hideFromPhotos('hand', ...this.handViews.map((v) => v.group));
		// Scenery: the gallery and its sky, the stage with the plinth, the walk sky.
		Object.assign(this, buildShowroom(scene)); // showroom, showroomSky
		Object.assign(this, buildStage(scene)); // stage, gallery, pedestal, plinthMaterials
		this.plate = new ScalePlate(); // the model's true scale, on the plinth (SPEC.md B2)
		this.tagPresence('plate', this.plate.mesh); // (in photos: part of the scene, but an element with its presence)
		this.plinthH = PLINTH_HEIGHT; // the plinth's height (one for both inputs since 26 Nov 2026; never changes)
		this.setPlinth(1.2, 0.9);
		this.walkSky = buildWalkSky(camera);
		Object.assign(this, buildMenus(rig)); // menus: the settings wing, one per place
		this.hideFromPhotos('card', ...Object.values(this.menus).map((p) => p.mesh));
		// The one sphere round the eyes (js/veil.js): the teleport fade, the move between places
		// (dark for in and back, white for leaving VR) and the photo flash.
		this.veil = new Veil(camera);
		this.hideFromPhotos('veil', this.veil.mesh);
		this.modes = { dollhouse: new Dollhouse(this), walk: new Walk(this) };
		this.ui = new XRUI(this);
		this.tools = new ToolSystem(this);
		this.arrival = new ArrivalTitle(this); // the room's name on arrival inside (no tip left): the place's (P2)
		this.toolHint = new ToolHint(this); // a bare hand's hint for the tool it holds, in use mode (build 326's D7: js/tool-hint.js)
		this.fan = new ToolFan(this); // the tool fan over the left hand (milestone C)
		this.handSwitch = new HandSwitch(this); // the slow main-hand switch at the scale model (build 247's B10)
		this.tweens = new Tweens();
		this.pause = new Pause(this); // every move between places, and the tips on the way (js/pause.js)
		this.haptics = new Haptics();
		this.sound = new Sound();
		this.sound.setLevel(this.soundLevel);
	}

	/** The open settings board (a Panel), or null. */
	get menu() { return this.ui.menu; } // the settings wing (right)
	/** True while the Settings wing (How to move is its first tab) is open: nothing else claims the hands then. */
	get boardOpen() { return !!this.ui.menu; }

	/** A move between places in progress (js/pause.js), or null: the modes wait meanwhile. */
	get layerFx() { return this.pause?.fx ?? null; }
	/** The room's name inside (js/pause.js). */
	// (The room's name on arrival inside: this.arrival, js/arrival-title.js, the place's own since the presence design's P2.)

	/** Objects never drawn in a photo (the interface); hiding one hides what it carries. */
	/**
	 * The interface: never in a photo. Puts the objects and everything under
	 * them on the interface layer (js/photo.js, INTERFACE_LAYER). What is added
	 * under them later (a key's ring, a tool in a hand, a print) is moved there
	 * by markInterface(), run before every photo and viewfinder frame.
	 */
	hideFromPhotos(...objects) {
		if (typeof objects[0] === 'string') this.tagPresence(objects.shift(), ...objects); // (the elements' presence id first: js/presence.js)
		for (const o of objects) { this.photoHidden.add(o); o.traverse((c) => c.layers.set(INTERFACE_LAYER)); }
	}

	/**
	 * Strict presence (P3): true if element id is live this frame (js/presence.js). Every pad and hit test asks it: a hidden,
	 * fading, arriving or covered thing takes no touch, laser, grip, aim or shortcut (live ⇒ seen).
	 */
	live(id) { return !!this.present?.[id]?.live; }

	/** Strict presence: drawn roots carry their element's id (userData.presence, in js/presence.js's table), kept by id. */
	tagPresence(id, ...objects) {
		const roots = this.presenceRoots.get(id) ?? [];
		this.presenceRoots.set(id, roots);
		for (const o of objects) { o.userData.presence = id; if (!roots.includes(o)) roots.push(o); }
	}

	/**
	 * Strict presence, once a frame (after the input is read, before any claim): this frame's snapshot (js/presence.js),
	 * filled in place, and every element stepped into this.present. Step P1: only the rulebook's watch reads it.
	 */
	stepPresence(dt) {
		const s = this.presenceSnap, fx = this.layerFx, p = fx?.pause ?? null, fan = this.fan, wrist = this.ui?.wrist, held = this.tools?.held ?? null;
		s.session = !!this.session && !!this.model;
		s.covered = !!this.hidden;
		s.pause = !!p;
		s.moving = !!fx && !p;
		s.reveal = s.moving && !!fx.done && fx.dir !== 'out';
		s.veilFull = !!this.veil?.opaque();
		s.pauseT = p?.t ?? 0;
		s.tip = !!p?.tip;
		s.ending = !!p?.ending;
		s.place = this.mode === 'dollhouse' ? 'model' : this.mode === 'walk' ? 'inside' : null;
		s.card = this.boardOpen;
		s.flight = !!this.handSwitch?.moving;
		s.away = !!wrist?.away;
		s.toolsArriving = !!fan?.arriving;
		s.keysArriving = !!fan?.keysWaiting;
		s.fanGone = !fan?.pos || (fan.lost ?? 0) >= TOOLS.LOST_HOLD;
		s.mainGone = !wrist?.pos || (wrist.lost >= KEYS.LOST_HOLD && !wrist.edgeLost); // (P6: with their hand gone they fade out, then wait at the edge, present)
		s.held = !!held;
		s.heldGone = !!held?.faded;
		s.heldUse = held?.mode === 'use';
		s.heldBare = !!held?.c?.isHand;
		s.plateAway = !!this.modes?.dollhouse?.plateAway;
		s.keysBack = !!wrist?.wasAway;
		s.keysPop = !!fan?.keysWaiting || (fan?.keysPopAt !== undefined && fan?.keysPopAt !== null);
		stepPresence(this.present, s, dt);
		// R1 through presence (P5, presence.md §4.5): an element that stops being live has what it owns cancelled this frame,
		// before anything reads input, without acting; a move makes every place element not live at once, and every button
		// down on its first frame is spent until let go (I14).
		const was = this._liveWas ??= {};
		for (const id in this.present) { const live = this.present[id].live; if (was[id] && !live) this.cancelOwnedBy(id); was[id] = live; }
		const move = s.moving || s.pause;
		if (move && !this._moveWas) for (const c of this.input.controllers) { // (every button, a bare pinch or a closed hand held at the move's first frame: spent until let go, §2.9; an entry at rest is left alone, the Tester's review of d827d48)
			const held = BUTTONS.some((b) => c.state?.[b]) || !!c.touch?.select?.held || !!c.gesture?.fist || !!c.gesture?.pinch;
			if (held) this.input.block(c);
		}
		this._moveWas = move;
	}

	/**
	 * R1 (P5, presence.md §2.9 and §4.5): what element id owns ends at once, without acting: no sound, no vibration, no
	 * completion. Called by stepPresence on the frame id stops being live (a move, the card opening, a tool taken, a hand
	 * gone). A held tool is a state, not an action: only its press ends.
	 */
	cancelOwnedBy(id) {
		const ui = this.ui, doll = this.modes?.dollhouse, walk = this.modes?.walk;
		switch (id) {
			case 'keys': ui?.wrist?.pad.reset(); if (ui) ui.backHold = null; ui?.wrist?.setBackProgress(0); break; // (← Back's ring drains at once)
			case 'doors': doll?.doors?.reset(); break;
			case 'card': case 'close': ui?.forgetTouches(); ui?.closePad?.reset(); break;
			case 'skip': this.pause?.skipPad?.reset(); break;
			case 'tools': if (this.fan) { this.fan.selected = null; this.fan.hot = this.fan.target = this.fan.wouldTake = this.fan.mem = null; } break; // (the spin settles; nothing taken)
			case 'model':
				if (doll?.grab) doll.release(true); // (let go where it is, silently: it floats, then goes home, as under Meta's menu)
				doll?.cancelHandAim?.();
				doll?.markers?.forEach((m, i) => { m.visible = false; if (doll.labels?.[i]) doll.labels[i].mesh.visible = false; });
				break;
			case 'floor': if (walk?.tele) { walk.tele = null; walk.hideAim(); } break;
			case 'walls': this.portals?.resetHand?.(); break;
			case 'held': {
				const h = this.tools?.held;
				if (h?.pressed) { h.pressed = false; h.tool.trigger?.(h.c, 'up'); } // (a stroke ends where it is; the shutter half pressed takes nothing)
				h && (h.keyDown = false);
				const m = h?.tool?.m;
				if (m?.pending) { m.pending = null; if (h.tool.pendingMark) h.tool.pendingMark.visible = false; } // (an open measurement point is dropped; finished lines stay)
				break;
			}
		}
	}

	/** Every object under the interface's roots on the interface layer (cheap: a few hundred objects). */
	markInterface() {
		for (const o of this.photoHidden) o.traverse((c) => c.layers.set(INTERFACE_LAYER));
	}

	/** Sizes the plinth for a model footprint of w x d metres, with the scale plate on it. */
	setPlinth(w, d) {
		this.plate.mesh.removeFromParent(); // (fitPlinth rebuilds the plinth's parts)
		const { W, D, distance } = fitPlinth(this, w, d, this.plinthH);
		this.plinthSize = { W, D };
		this.plinthDistance = distance; // from where you stand to the plinth's centre
		placePlate(this.plate.mesh, this.pedestal, W, D, this.plinthH, this.mainHand === 'left' ? 1 : -1); // (on the off hand's side, opposite the levels)
	}

	// -----------------------------------------------------------------------
	// Model and session
	// -----------------------------------------------------------------------

	/** model: { group, layers, bounds (Box3, model space, no ground), observer, skyColor, multiLevel, plan (rooms and walls, js/sh3d.js; null for OBJ and GLB) } */
	setModel(model) {
		this.model = model;
		if (this.session && this.fan) this.fan.arriving = { t: 0 }; // (a new home in VR: the tools arrive after it, as after a move: build 326's D11)
		this._targets = null; // mesh sets for raycasts, rebuilt on demand
		this.maxStorey = null;
		this.modes.dollhouse.setModel(model); // the landing markers
		const size = model.bounds.getSize(new THREE.Vector3());
		this.baseScale = 1 / roundScaleUp(Math.max(size.x, size.z, 0.01) / DOLLHOUSE_SIZE); // a round scale (1:25, not 1:23) that still fits the plinth
		this.setPlinth(size.x * this.baseScale, size.z * this.baseScale);
		// Everything casts and receives shadows (used only when shadows are on),
		// except the ground (nothing below it) and glass, so sun comes in
		// through the windows.
		// (Every mesh at any depth: merged, a layer holds meshes; with ?nomerge it holds the pieces' groups.)
		for (const [name, layer] of Object.entries(model.layers)) {
			layer.traverse((m) => {
				if (!m.isMesh || !m.material) return;
				const glass = [].concat(m.material).some((mat) => mat?.transparent && mat.opacity < 0.9);
				m.castShadow = name !== 'ground' && !glass;
				m.receiveShadow = true;
			});
		}
		this.seeThrough.setModel(model.layers);
		this.applySeeThrough();
		this.portals.setModel(model.layers);
		this.tools.setModel(); // nothing the tools made carries over to another model
		this.updateSky();
		this.updateLabels();
	}

	static async supported() {
		const xr = navigator.xr;
		if (!xr) return { vr: false, ar: false };
		const check = (m) => xr.isSessionSupported(m).catch(() => false);
		const [vr, ar] = await Promise.all([check('immersive-vr'), check('immersive-ar')]);
		return { vr, ar };
	}

	/** kind: 'ar' (both views, switchable in the menu) or 'vr' (VR only). */
	async start(kind) {
		if (!this.model || this.session || this.starting) return;
		this.starting = true;
		this.sound.unlock(); // (still inside the Enter VR click: browsers allow sound only after one)
		// hand-tracking: hand joints for touch (milestone C0); bare hands still do nothing until the touch menus exist (C0.1).
		const init = { requiredFeatures: ['local-floor'], optionalFeatures: ['bounded-floor', 'hand-tracking'] };
		let session;
		try {
			try {
				session = await navigator.xr.requestSession(kind === 'ar' ? 'immersive-ar' : 'immersive-vr', init);
			} catch (e) {
				// Passthrough refused or unavailable: plain VR still works.
				if (kind !== 'ar') throw e;
				kind = 'vr';
				session = await navigator.xr.requestSession('immersive-vr', init);
			}
		} catch (e) {
			this.sound.suspend(); // (no session: no sound left running on the page)
			throw e;
		} finally {
			this.starting = false;
		}
		this.renderer.xr.setReferenceSpaceType('local-floor');
		this.renderer.xr.setFramebufferScaleFactor(1);
		await this.renderer.xr.setSession(session);
		this.renderer.xr.setFoveation(1);
		this.session = session;
		this.sessionMode = kind;
		this.depth?.setActive(true); // depth shading shows in the headset only
		this.saved = { background: this.scene.background };
		this.applySeeThrough(); // (headset only, like depth shading)
		this.camera.near = XR_NEAR;
		this.camera.far = XR_FAR;
		this.camera.updateProjectionMatrix();
		this.scene.background = null; // the sky spheres draw the VR view; null shows passthrough
		session.addEventListener('end', () => this.handleEnd());
		this.safety.begin();
		// Meta's menu over the app: hands and lasers must not act behind it, and the sound pauses.
		session.addEventListener('visibilitychange', () => this.setHidden(session.visibilityState !== 'visible'));
		this.hidden = false;
		this.setHidden(!!session.visibilityState && session.visibilityState !== 'visible'); // (it may start covered)
		attachTransientPointer(this, session); // (Apple Vision Pro's look-and-pinch; nothing on a Quest)
		// Holding the Meta button re-centres the headset: follow it.
		this.renderer.xr.getReferenceSpace()?.addEventListener?.('reset', () => {
			if (this.mode === 'dollhouse') this.pendingRecentre = true;
		});
		this.input.setVisible(true);
		this.stage.position.set(0, 0, 0);
		this.stage.rotation.set(0, 0, 0);
		this.updateLabels();
		this.modes.dollhouse.begin();
		this.setMode('dollhouse', { measure: false }); // no head pose yet: measured below, with the first one
		this.fan.camera.warm(); // the camera's drawing programs, before anyone takes it (behind the start)
		// The floor origin is not necessarily where you stand (it can be
		// anywhere in your play area), so place the plinth in front of the
		// head as soon as the first head pose arrives.
		this.pendingRecentre = true;
		this.headLive = false; // (the camera still holds the 2D page's view until this session's first viewer pose: takeHead())
		this.store.start(); // (each Enter VR starts fresh: the headset passes from person to person)
		this.recorder?.begin(); // (development: ?record, ?rules, ?test)
		this.reporter?.begin();
		if (this.replayNext) { this.player = this.replayNext; this.replayNext = null; } // (development: a recording takes the headset's place from this session's first frame)
		this.personHeight = readSetting('height');
		this.pause.enter(); // the pause from the first frame: the dark until the room draws smoothly (js/pause.js)
	}

	end() { this.session?.end()?.catch?.(() => {}); } // (ending twice, or a session already gone, is not an error)

	/**
	 * Development (js/record.js; the emulator and scripts/xr-replay.js): the next
	 * Enter VR plays recording `rec` (Recorder.file()) instead of the headset's
	 * input, frame by frame from its first; onDone() after its last frame.
	 */
	replay(rec, onDone = null) { this.replayNext = new Player(this, rec, onDone); }

	/**
	 * The session is covered (Meta's menu) or shown again. While covered, no
	 * input is read (XRExperience.update returns early), an aim or a hold in
	 * progress is dropped (nothing happens on return), the sound and the
	 * vibration stop, and nothing of yours stays drawn frozen in the world:
	 * hands, controllers and what they carry (a held tool), the main hand's
	 * keys and the tool fan (a store check, Input.4). Shown again, the
	 * controllers come back here and the rest with the next frame's update,
	 * and a button or pinch still held from under the menu counts only once
	 * let go (the stale-input checks, S6 and S8: the headset taken off and put
	 * back hides the session too).
	 */
	setHidden(hidden) {
		if (hidden === this.hidden) return;
		this.hidden = hidden;
		if (hidden) {
			this.sound.suspend();
			this.haptics.stop();
			for (const m of Object.values(this.modes)) m.drop?.();
			this.tools.drop(); // (a stroke in progress ends)
			this.ui.forgetTouches(); // (a fingertip resting on ← Back: its hold starts again from a fresh contact; the Tester's finding on S6)
			this.ui.wrist.group.visible = false;
			this.input.setVisible(false);
			for (const c of this.input.controllers) c.wrist.visible = false; // (a bare hand's held tool)
			for (const v of this.handViews) v.hide();
			this.readout?.hide(); // (?hands: its cards over the hands and keys, frozen in the world otherwise; drawn again on return)
			if (this.fan) this.fan.group.visible = false;
		} else {
			this.sound.wake();
			this.input.block(); // (what is held now was pressed under the menu: never a press here)
			this.input.setVisible(true);
			for (const c of this.input.controllers) c.wrist.visible = true;
		}
	}

	/**
	 * One headset frame, inside the safety net: errors show the card instead of freezing the view.
	 * dt is held to 0–FRAME_MAX s: a frame time from the page's clock or the session's can step back at the change between
	 * them (Enter VR), and a backward step ran every frame-time fade backwards. Seen as both hand models drawn beside the
	 * controllers at an entry (the stale-input class, S11: a hand view's fade grew past 1 and took half a second to fade).
	 */
	frame(dt, more) {
		const raw = dt, first = !this.sessionFrames++; // (a session's first frame: Enter VR, where the two clocks meet)
		dt = frameStep(raw);
		if (dt !== raw && !this.player) this.noteClock(raw, first); // (while a recording plays, its own clock stands in, performance.now with it, and its own time steps are used: js/record.js Player.step)
		this.safety.frame(dt, () => { this.update(dt); more?.(); });
	}

	/**
	 * A frame time the headset held (frameStep): counted (this.clock, which the emulator reads), and with ?log or ?rules
	 * one line in the log, so a report shows whether the page's clock and the session's ever cross at Enter VR.
	 * back: times stepped back, at a session's first frame (atEntry) or any other (elsewhere); long: stalls past FRAME_MAX.
	 */
	noteClock(raw, first) {
		const c = this.clock;
		if (raw > FRAME_MAX) { c.long++; return; } // (a stall: common and harmless, counted, never logged)
		c.back++;
		if (first) c.atEntry++;
		else { c.elsewhere++; if (c.where.length < 10) c.where.push({ frame: this.sessionFrames, dt: +raw.toFixed(4), step: globalThis.__step ?? null }); } // (where: to find it again; the emulator's step name, js/interaction-check.js where())
		this.devLog?.add(`dt < 0 held: ${Number.isNaN(raw) ? 'NaN' : `${raw.toFixed(3)} s`}${first ? ' (Enter VR)' : ''}`);
	}

	handleEnd() {
		for (const m of Object.values(this.modes)) m.exit(); // (drops grabs, aims, pulls and any teleport)
		this.session = null;
		this.sessionFrames = 0; // (the next session's first frame: js/xr.js frame())
		this.hidden = false;
		this.mode = null;
		this.pendingRecentre = false;
		this.body = null; this.areas = null; this.headLive = false;
		this.photoPending = false;
		this.present = newPresence(); // (presence starts fresh at the next Enter VR, as every hand state: the shared headset)
		this.shadowsBusy = false; // (its tween goes below: the switch would read "Shadows …" and ignore presses: the audit's C2)
		if (this.player && !this.player.done) this.player.finish(); // (a replay cut short: the headset's own input back)
		this.player = null;
		for (const part of this.endingParts()) part?.end(); // (each part puts itself away: a new part joins the list)
		this.applySeeThrough(); // the 2D page shows the model as modelled
		this.walkSky.visible = false;
		this.showroom.visible = false;
		this.stage.visible = false;
		this.stage.scale.setScalar(1); // (a session ended mid walk-in, in the tunnel zoom: the gallery would come back too big: the audit's S5)
		this.applyStoreys(); // the 2D page shows every storey
		this.rig.position.set(0, 0, 0);
		this.rig.rotation.set(0, 0, 0);
		this.lift = 0;
		this.anchor.position.set(0, 0, 0);
		this.anchor.rotation.set(0, 0, 0);
		this.anchor.scale.setScalar(1);
		if (this.model) this.model.layers.ground.visible = true;
		this.scene.background = this.saved?.background ?? null;
		this.onEnd?.();
	}

	/**
	 * The parts that put themselves away when the session ends (handleEnd),
	 * in this order, each with end(): depth shading, the wing and notes (and
	 * the main hand's keys), the pause, the veil, the drawn hands, the ?hands,
	 * ?stats and ?log readouts, the tools (back in the fan, measurements and
	 * drawings cleared), the fan, the tweens, vibration,
	 * sound, the lasers and controllers. (Each "stuck after leaving VR" bug
	 * was one more line here by hand: the audits' S5, C1, C2.)
	 */
	endingParts() {
		return [this.depth, this.ui, this.pause, this.veil, ...this.handViews, this.readout, this.frameStats, this.devLog, this.recorder, this.reporter, this.rules, this.handSwitch, this.tools, this.toolHint, this.arrival, this.fan, this.tweens, this.haptics, this.sound, this.input];
	}

	/**
	 * Switches mode: leaves the current one, closes the menu and enters
	 * `name` with `args` (dollhouse: { measure }; walk: model-space floor
	 * point and heading).
	 */
	setMode(name, ...args) {
		if (this.mode && this.mode !== name) this.modes[this.mode].exit();
		this.mode = name; // (set first: applyStoreys() and applyView() read it)
		this.ui.closeAll();
		this.modes[name].enter(...args);
	}

	// -----------------------------------------------------------------------
	// Layers: page → scale model → inside (SPEC.md C0, "Layers")
	// -----------------------------------------------------------------------

	/**
	 * The areas (js/zones.js; presence.md §10, one model for both places), once a frame: the centre, VIEW (50°, ?centre=) each
	 * side of ahead, widened past the place's obstacles (at the scale model: Walk in →, the levels stack, the plate) to 55° at
	 * most; ahead is the plinth's middle at the scale model and the body's direction inside (it follows the head slowly, held
	 * while a hand is at the tools or the keys: D7). Each hand's area by the angle from the eyes to its wrist (or grip), 5° of
	 * hysteresis; a wrist almost under the eyes keeps its area. this.areas = { centre, hands: [area per input entry] }.
	 */
	/** The tools' side for the areas (js/zones.js): +1 the left, -1 the right (Main hand: Left). */
	fanSide() { return this.toolFan === 'right' ? -1 : 1; }

	updateAreas(dt) {
		if (!this.headLive) { this.areas = null; return; } // (no head of this session's yet: no areas, so none is kept for the next frame's hysteresis)
		const head = this.headWorld(), prev = this.areas?.hands ?? [];
		let centre = null;
		if (this.mode === 'dollhouse' && this.model) {
			const plinth = this.stage.localToWorld((this._pc ??= new THREE.Vector3()).set(0, this.plinthH, -this.plinthDistance));
			centre = centreOf(aheadOf(head, plinth), head, this.modes.dollhouse.obstaclePoints(), this.centreHalf);
		} else if (this.mode === 'walk') {
			this.body = followBody(this.body, this.viewYaw(), dt, !!(this.fan?.lock || this.ui?.wrist?.reach)); // (D7: held while a tip or a laser is at the tools or the keys)
			centre = centreOf(aheadOf(head, null, this.body.yaw), head, [], this.centreHalf);
		}
		const w = this._aw ??= new THREE.Vector3();
		const hands = this.input.controllers.map((c, i) => {
			if (!centre || !(c.isHand ? c.touch.tracked : c.isController && !c.resting)) return null;
			const p = this.input.wristOf(c).getWorldPosition(w);
			if (Math.hypot(p.x - head.x, p.z - head.z) < AREAS.UNDER) return prev[i] ?? 'centre'; // (under the eyes: no steady angle)
			return areaOf(yawTo(head, p), centre, prev[i]);
		});
		this.areas = { centre, hands };
	}

	/** Moves one layer (js/pause.js: the move, and the tips on the way). */
	goLayer(dir, go, spot = null) { this.pause.go(dir, go, spot); }

	/** The room, plinth and doors in front of where the head is now (behind a fade), the model level on the plinth. */
	recentreHere() {
		const head = this.viewerMatrix() ?? this.camera.matrix.clone();
		this.rig.updateMatrixWorld(true); // (the rig was just reset by the mode's enter(): the head's world place is fresh again)
		this.modes.dollhouse.recentre(head.premultiply(this.rig.matrix));
	}

	/** The name of the room you are standing in (walking), or ''. */
	roomHere() {
		if (this.mode !== 'walk' || !this.model?.plan) return '';
		this.rig.updateMatrixWorld(true);
		const head = this.camera.getWorldPosition(new THREE.Vector3());
		const feet = this.centerer.worldToLocal(new THREE.Vector3(head.x, this.rig.position.y - this.lift, head.z));
		return roomAt(this.model.plan, feet.x, feet.y, feet.z)?.name ?? '';
	}

	/** The head pose for this frame (rig space), straight from WebXR. */
	viewerMatrix() {
		const frame = this.renderer.xr.getFrame?.();
		const space = this.renderer.xr.getReferenceSpace?.();
		const pose = frame && space ? frame.getViewerPose(space) : null;
		return pose ? new THREE.Matrix4().fromArray(pose.transform.matrix) : null;
	}

	/**
	 * Enter VR's first frames: three.js puts the viewer pose into the camera
	 * only when it draws (after update), so on the session's first frame the
	 * camera still holds the 2D page's orbit view, metres from the head. This
	 * frame's viewer pose goes into the camera instead (three.js then draws
	 * with the same). True once the camera holds this session's head; until
	 * then the areas, the tools and the main hand's keys wait (step 4a's replay
	 * found it: the tools started from the page's view and glided through the
	 * face, at a place that depended on the page, not on the input).
	 */
	takeHead() {
		const v = this.viewerMatrix();
		if (!v) return false;
		const cam = this.camera;
		cam.matrix.copy(v);
		cam.matrix.decompose(cam.position, cam.quaternion, cam.scale);
		cam.matrixWorldNeedsUpdate = true;
		return true;
	}

	/** True when the opaque VR world is shown (always, in a VR-only session). */
	get vrView() { return this.sessionMode !== 'ar' || this.view === 'vr'; }

	/** Shows the VR world or the passthrough for the current mode. */
	applyView() {
		const vr = this.vrView;
		if (this.mode === 'dollhouse') {
			this.showroom.visible = vr;
			this.gallery.visible = vr;
			this.pedestal.visible = vr;
			this.walkSky.visible = false;
			this.model.layers.ground.visible = false;
			this.setLift(this.modes.dollhouse.viewLift()); // (the same in passthrough: the model stays put)
		} else if (this.mode === 'walk') {
			this.showroom.visible = false;
			this.walkSky.visible = vr;
			this.model.layers.ground.visible = vr;
		}
	}

	/**
	 * Dollhouse level picker: shows the storeys up to `maxStorey` and takes the
	 * ceilings off the highest one shown, so you look straight into it. Walk
	 * mode and the 2D page always show every storey.
	 */
	applyStoreys() {
		if (!this.model) return;
		const count = this.model.storeys ?? 1;
		const max = this.maxStorey;
		const filtered = this.mode === 'dollhouse' && max !== null && max < count - 1;
		const groups = [...Object.entries(this.model.layers), ['lamps', this.model.lamps]];
		for (const [name, group] of groups) {
			for (const m of group?.children ?? []) {
				const s = m.userData.storey ?? 0;
				m.visible = !filtered || s < max || (s === max && name !== 'ceilings');
			}
		}
		this._targets = null; // hidden storeys cannot be pointed at
		this.lighting?.refresh(); // and cast no shadows
	}

	/** Raises the rig by `lift` above the floor the user stands on. */
	setLift(lift) {
		this.rig.position.y += lift - this.lift;
		this.lift = lift;
		this.rig.updateMatrixWorld(true);
	}

	/** Shows the current settings on the Settings wing (js/xr-menus.js). */
	updateLabels() { updateLabels(this); }

	/** Runs a menu target: { id }, { id, value } or a bare id (js/xr-menus.js). */
	menuAction(target) { menuAction(this, target); }

	/**
	 * See-through, in the headset only (the 2D page shows the model as
	 * modelled). Faded walls and furniture stop casting shadows, like glass.
	 */
	applySeeThrough() {
		const amount = this.session ? this.seeThroughAmount : 0;
		this.seeThrough.set(amount);
		const faded = 1 - SEE_THROUGH_MAX * amount < 0.9;
		let changed = false;
		for (const m of this.seeThrough.meshes) {
			const glass = [].concat(m.material).some((mat) => { const b = mat.userData.cwBase ?? mat; return b.transparent && b.opacity < 0.9; });
			const cast = !glass && !faded;
			if (m.castShadow !== cast) { m.castShadow = cast; changed = true; }
		}
		if (changed) this.lighting?.refresh();
	}

	/** Recolours the gallery sky and the walk-mode sky for the time of day. */
	updateSky() {
		const { top, horizon } = this.lighting?.skyColors() ?? { top: this.model?.skyColor ?? 0xcce4fc, horizon: 0xf5f7f9 };
		recolourSphere(this.showroomSky.geometry, 40, top, horizon);
		recolourSphere(this.walkSky.geometry, 200, top, horizon);
	}

	/**
	 * What the lasers, the arc and the feet may hit (js/xr-targets.js), built
	 * once per model and storey choice: this is asked for several times every
	 * frame. Only what is shown.
	 */
	targets() {
		this._targets ??= targetSets(this.model);
		return this._targets;
	}

	/** Floor under a world point (cast down from `lift` above it): a world point or null. */
	findFloor(worldPoint, lift) { return findFloor(this.raycaster, this.targets().floors, worldPoint, lift); }

	/** Head position in the world (from the rig and this frame's head pose). */
	headWorld(out = new THREE.Vector3()) {
		this.rig.updateMatrixWorld(true);
		return out.setFromMatrixPosition(this.camera.matrix).applyMatrix4(this.rig.matrixWorld);
	}

	/**
	 * The live keys the main hand's keys must never hide (the next-build asks
	 * 5.8, the orb's rule until build 215's C8): the doors and level keys while
	 * they take presses, and the open wing (as one key: its cells, tabs and
	 * close line); not the main hand's own keys. Each
	 * { p (world centre), r (half-diagonal, m) }.
	 */
	liveKeys() {
		const l = this.keyList('live');
		this.padKeys(l);
		for (const panel of this.ui.openPanels()) {
			const g = panel.mesh.geometry.parameters;
			panel.mesh.getWorldPosition(this.keyAt(l, Math.hypot(g.width, g.height) / 2).p);
		}
		// While a hand is within reach of the tools, they are live keys for the main hand's keys' line of sight: those never hide the tool you reach for.
		if (this.fan?.reach) for (const s of this.fan.slots) if (!s.held) s.home.getWorldPosition(this.keyAt(l, SIGHT.TOOL_R).p);
		return l.out;
	}

	/**
	 * One reused list of round things for a line of sight ({ p, r, slot }), emptied: its entries and array come from a
	 * pool kept per name, so the lists asked for every frame allocate nothing (the Quest 2 budget; the Tester on 6ec2026).
	 * What it returns is good until the same list is asked for again.
	 */
	keyList(name) {
		const l = (this._keyLists ??= {})[name] ??= { out: [], pool: [], n: 0 };
		l.out.length = 0; l.n = 0;
		return l;
	}

	/** The next entry of list l, radius r (and slot), its p for the caller to fill. */
	keyAt(l, r, slot = null) {
		const e = l.pool[l.n++] ??= { p: new THREE.Vector3(), r: 0, slot: null };
		e.r = r; e.slot = slot;
		l.out.push(e);
		return e;
	}

	/** The live door and level keys, shown, as round things for a line of sight, into list l: { p (world), r, slot } (liveKeys; the resting tools make room for them, js/tool-fan.js, C7d). */
	padKeys(l = this.keyList('pads')) {
		for (const pad of this.livePads()) {
			for (const k of pad.list) {
				let o = k.group, shown = true;
				while (o) { if (!o.visible) { shown = false; break; } o = o.parent; }
				if (shown) k.face.getWorldPosition(this.keyAt(l, Math.hypot(k.w, k.h) / 2, k.slot).p);
			}
		}
		return l.out;
	}

	/**
	 * What the resting tools make room for (build 247's C7d; the Designer: the
	 * stack and its title as one): the live door and level keys, and the
	 * Levels title while its keys are live. (The main hand's keys don't make
	 * room for the title: liveKeys has the keys only.) Measured once a frame
	 * (the fan and the rulebook's I18 ask the same frame), into a reused list.
	 */
	yieldKeys() {
		const l = this._keyLists?.yield;
		if (l && l.frame === this.frameNo) return l.out;
		const y = this.keyList('yield'), t = this.modes.dollhouse.levelTitle?.mesh;
		y.frame = this.frameNo;
		this.padKeys(y);
		let o = t, shown = !!t && y.out.length > 0;
		while (shown && o) { if (!o.visible) shown = false; o = o.parent; }
		if (shown) { const g = t.geometry.parameters; t.getWorldPosition(this.keyAt(y, Math.hypot(g.width * t.scale.x, g.height * t.scale.y) / 2, 'Levels title').p); }
		return y.out;
	}

	/**
	 * The keys that take presses now, as pads (one source for liveKeys and
	 * nearKey: the next-build asks 5.8, the code audit's S8): the plinth's
	 * doors and levels while they are live.
	 */
	livePads() {
		const out = this._livePads ??= [];
		out.length = 0;
		if (this.mode === 'dollhouse' && this.modes.dollhouse.doorsLive) out.push(this.modes.dollhouse.doors);
		return out;
	}

	/**
	 * True if world point p is within `margin` of any key you could press: the
	 * plinth doors and levels, the main hand's keys, an open options row, an
	 * open wing (its rectangle). by: the input whose point it is: the main
	 * hand's keys ride over that hand, so they never count for it. (One check
	 * for the empty-space close and the fan's reach.)
	 */
	nearKey(p, margin, { by = null } = {}) {
		const wrist = this.ui.wrist, own = !!by && wrist.wearer === by;
		for (const pad of this.livePads()) if (pad.near(p, margin)) return true; // (only live keys: faded doors guard nothing; an open row's keys do)
		if (!own && wrist.group.visible && wrist.pad.near(p, margin)) return true;
		const q = this._nk2 ??= new THREE.Vector3();
		for (const panel of this.ui.openPanels()) {
			panel.mesh.updateMatrixWorld(true);
			const g = panel.mesh.geometry.parameters, L = panel.mesh.worldToLocal(q.copy(p));
			if (Math.hypot(Math.max(0, Math.abs(L.x) - g.width / 2), Math.max(0, Math.abs(L.y) - g.height / 2), L.z) < margin) return true;
		}
		return false;
	}

	/**
	 * Bare hands teleport (and point at a room) with either empty hand: one
	 * that holds no tool (the user's decision, 26 Nov 2026; until then only the
	 * main hand). Keys, the model and the wings still claim a hand first
	 * (aimBlock, the places' own checks); while one hand aims, the other's
	 * pinch does nothing.
	 */
	emptyHand(c) { return this.tools?.held?.c !== c; }

	/** The hand that wears the wrist menu and takes tools ('right' by default; the Main hand setting). */
	get mainHand() { return this.toolFan === 'right' ? 'left' : 'right'; }

	/**
	 * Why bare hand c's pinch may not aim a teleport here (the design of 24
	 * Nov: a pinch near something belongs to it), or null. p: the pinch point
	 * (world). 'board', 'hand keys', 'key', 'fan', 'model', 'tool': the hand
	 * arbiter's ladder (js/hand-owner.js), on this frame's snapshot.
	 */
	aimBlock(c, p) {
		const s = this.claims ?? this.claimSnapshot();
		// (What can change within the frame is read now: a tool taken, a wing opened.)
		return aimOwner(c, p, { ...s, held: this.heldNow(), board: this.boardOpen }, !!this.handViews[c.index]?.near);
	}

	/** The held tool's hand and where it is (world), or null. */
	heldNow() {
		const held = this.tools?.held?.c;
		return held ? { c: held, at: held.isHand ? this.input.joint(held, 'wrist') : held.grip.getWorldPosition(new THREE.Vector3()) } : null;
	}

	/**
	 * Each bare hand's events this frame, before anything reads them (ladder
	 * rule 5, the Designer, 28 Nov):
	 * - the fist guard (js/hand-owner.js fistGuard): a pinch within
	 *   OWNER.NEAR of a waiting tool is held back 0.15 s more, and dropped if
	 *   the hand starts closing. A wait ends, counted as let go ('opened'),
	 *   when the hand's gestures are blocked (Meta's menu, a loss: S6, S8) or a
	 *   move between places begins: a pinch from before never aims after it;
	 * - edge 6: a hand that really aims (its arc, room aim or practice aim, as
	 *   of last frame) and then closes into a fist
	 *   (the fist itself, FIST_HOLD 0.15 s: a moment's curl of the fingers
	 *   never drops an ordinary teleport) drops the aim with no jump (an
	 *   'open' is added, which every aim treats as cancel), and that hand
	 *   takes or grabs nothing until it is seen open (its fist events are
	 *   withheld until a fistEnd). Everywhere: one gesture is never an aim and
	 *   a take or grab (the Designer, 28 Nov; at the scale model a grab after
	 *   a cancelled room aim needs the hand opened first).
	 * Counted in this.guarded (development: the emulator's checks).
	 */
	guardPinches(dt) {
		const fan = this.fan, pts = this._guardPts ??= [];
		pts.length = 0;
		if (fan?.group.visible && fan.alpha > 0.5) for (const s of fan.slots) if (!s.held) pts.push(s.home.getWorldPosition(s._guardAt ??= new THREE.Vector3()));
		this.guards ??= this.input.controllers.map(() => ({ wait: null, noTake: false })); // (js/hand-owner.js handGuard)
		const walk = this.modes.walk, doll = this.modes.dollhouse, pause = this.layerFx?.pause;
		this.guarded ??= { held: 0, released: 0, closed: 0, opened: 0, dropped: 0 };
		for (const c of this.input.controllers) {
			const rec = this.guards[c.index];
			if (!c.gesture || !Array.isArray(c.gestures) || Object.isFrozen(c.gestures)) { if (rec.wait !== null) this.guarded.opened++; rec.wait = null; rec.noTake = false; continue; } // (no bare hand now: a wait ends as let go)
			const shape = c.gesture.shape, at = shape?.pinchAt;
			const near = !!at && pts.some((p) => p.distanceTo(at) < OWNER.NEAR);
			let curled = 0;
			if (shape?.tips) for (const d of shape.tips) if (d < GESTURE.FIST_ON) curled++;
			const was = rec.wait;
			const aiming = walk?.tele?.c === c || doll?.handAim?.c === c || pause?.aim?.c === c; // (this hand really aims, as of last frame: the places' own state)
			const r = handGuard(rec, c.gestures, { near, closing: curled >= 3, aiming, blocked: !!c.gesture.blocked, moving: !!this.layerFx }, dt); // (three fingertips near their knuckles: closing, js/gestures.js)
			if (was === null && r.guard && r.guard !== 'opened') this.guarded.held++; // (every pinch it held back, and below how each ended)
			if (r.guard && r.guard !== 'held') this.guarded[r.guard]++;
			if (r.dropped) this.guarded.dropped++;
		}
	}

	/**
	 * What can claim a hand this frame (js/hand-owner.js), read once: the held
	 * tool, an open wing, the main hand's keys, the live doors and levels,
	 * the tools in the fan, the model. Every place asks the arbiter of the same
	 * picture.
	 */
	claimSnapshot() {
		const wrist = this.ui.wrist, fan = this.fan;
		const doll = this.mode === 'dollhouse' ? this.modes.dollhouse : null;
		const at = (o) => o.getWorldPosition(new THREE.Vector3());
		return {
			held: this.heldNow(),
			board: this.boardOpen,
			keys: wrist.group.visible ? { near: (p, m) => wrist.pad.near(p, m), wearer: wrist.wearer } : null,
			doors: doll?.doorsLive ? doll.doors : null,
			tools: fan?.group.visible ? fan.slots.filter((s) => !s.held).map((s) => at(s.home)) : [],
			model: doll && this.model ? doll.modelBox() : null,
		};
	}

	/** The head's yaw in the world (radians, + = turning left): the flick gesture subtracts its change. */
	viewYaw() { this.rig.updateMatrixWorld(true); return yawOfMatrix((this._viewM2 ??= new THREE.Matrix4()).copy(this.camera.matrix).premultiply(this.rig.matrixWorld)); }

	/** The viewer's horizontal right and forward axes (world, unit). */
	viewAxes() {
		this.rig.updateMatrixWorld(true);
		const yaw = yawOfMatrix((this._viewM ??= new THREE.Matrix4()).copy(this.camera.matrix).premultiply(this.rig.matrixWorld));
		const a = this._axes ??= { right: new THREE.Vector3(), forward: new THREE.Vector3() }; // (reused: callers copy what they keep)
		a.right.set(Math.cos(yaw), 0, -Math.sin(yaw));
		a.forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
		return a;
	}

	/** Turns the user by `angle` (radians, + = left) about their head. */
	turn(angle) {
		this.pause?.note('turn'); // (the turn tip is learnt: js/pause.js)
		if (this.body) this.body.yaw += angle; // (a snap turn turns the body at once: js/zones.js)
		const before = this.headWorld();
		this.rig.rotation.y += angle;
		const after = this.headWorld();
		this.rig.position.x += before.x - after.x;
		this.rig.position.z += before.z - after.z;
		this.rig.updateMatrixWorld(true);
	}

	/**
	 * Photo button: the view from your head, level, without the menu, lasers,
	 * controllers, the hand's keys or arc (the interface layer: the photo's camera
	 * leaves it out), as a JPEG (js/photo.js), kept in the page's photo roll
	 * (onPhoto).
	 */
	async capturePhoto({ eye = null, width, height, fov, level, onBlob, onResult } = {}) {
		this.photoPending = false;
		if (this.photoBusy) return;
		this.photoBusy = true;
		// (Drawn at once; only reading the image back waits.) From your head, or the
		// street camera's lens (eye: its world matrix; 3:2, its field of view).
		this.markInterface();
		this.rig.updateMatrixWorld(true);
		this.portals.hide(); // (the photo shows the walls whole: a portal is the viewer's peek; drawn before takePhoto's first wait)
		let job;
		try { job = takePhoto(this.renderer, this.scene, eye ?? this.camera.matrixWorld.clone(), { near: XR_NEAR, far: XR_FAR, width, height, fov, level }); } finally { this.portals.show(); }
		let error = null, kept = null;
		try {
			const blob = await job;
			onBlob?.(blob);
			if (this.onPhoto) {
				kept = await this.onPhoto(blob, photoName());
				if (!kept) throw new Error('The photo could not be kept');
			} else {
				saveFile(blob, photoName());
			}
		} catch (e) {
			console.warn('Photo failed', e);
			error = e;
		}
		this.photoBusy = false;
		onResult?.(error, kept); // (the camera's print says what became of it: build 247's C3)
		this.ui.showPhotoResult(error);
	}

	// -----------------------------------------------------------------------
	// Each frame
	// -----------------------------------------------------------------------

	update(dt) {
		this.frameNo = (this.frameNo ?? 0) + 1; // (this frame's number: what is measured once a frame, yieldKeys)
		if (!this.session || !this.model) return;
		if (this.player) { dt = this.player.step(dt); if (this.player.done) this.player = null; } // (development: a recording in the headset's place, js/record.js)
		if (!this.headLive) this.headLive = this.takeHead(); // (Enter VR's first frame: the head is this session's before anything reads it)
		this.recorder?.capture(dt); // (development: this frame's input, before anything reads it)
		if (this.hidden) { this.rules?.covered(); return; } // (Meta's menu covers the app: nothing reads input behind it; the rulebook checks nothing of ours is drawn)
		this.frameDt = dt;
		this.input.update(this.camera.matrix); // (also clears every controller's claims; the head pose tells a frozen hand: build 215's A1, A2)
		this.input.readGestures(dt, this.headWorld(), this.viewYaw()); // bare hands: the teleport gesture, the closed hand (C0.4)
		this.guardPinches(dt); // (a pinch beside a waiting tool aims only once held 0.25 s, never on the way to a closed hand: ladder rule 5)
		for (const v of this.handViews) v.near = false; // (a key or the board near a fingertip lights it up again this frame)
		this.ui.showHandsNote(); // bare hands: "Pick up your controllers" (their pinches are never read)
		this.stepPresence(dt); // (strict presence: who is seen and live this frame, js/presence.js; every pad and hit test reads it: live(id), P3)
		const tools = !isOff('tools'); // (?off=tools: no fan, no held tools: js/dev.js)
		if (tools) this.tools.claim(); // a held tool's buttons are its own, before the menu and the mode
		this.ui.claimGrips(); // (the open card owns the grips: a grip closes it, spent; the ladder's rung 2, before the fan's 5)
		if (tools) this.fan.claim(); // (a squeeze on a tool in the fan takes it: never the model)
		if (this.pendingRecentre && this.mode === 'dollhouse') {
			const head = this.viewerMatrix();
			if (head) {
				this.pendingRecentre = false;
				this.modes.dollhouse.measureLift(head); // the tall view, from where the head really is
				this.modes.dollhouse.recentre(head.clone().premultiply(this.rig.matrix));
				const card = this.ui.menu;
				if (card?.placed?.plinth && !this.handSwitch.busy) this.ui.placeWing(card, this.ui.wingSide(), head); // (Settings open: back to its place beside the plinth, which moved; the stale-input checks, S7. A switch on its way follows the plinth itself)
			}
		}
		this.claims = this.claimSnapshot(); // (what can claim a hand, read once this frame: js/hand-owner.js)
		const moving = !!this.layerFx;
		this.pause.update(dt); // a move between places (the modes wait)
		this.arrival.update(dt); // (the room's name on arrival inside: the place's)
		if (moving && this.mode === 'dollhouse') this.modes.dollhouse.dropStale(); // (the mode waits in a move: what a hand pointed at goes with that hand when it leaves, §12.1; the fuzz, 7(g))
		if (moving && this.mode === 'dollhouse' && this.veil.opaque()) this.modes.dollhouse.catchUpDoors(); // (unseen under the veil: the doors in their place before it clears, never gliding into view)
		if (!moving) this.modes[this.mode]?.update(dt);
		if (!isOff('portal')) this.portals.update(this, dt); // the wall portal: after the mode, so a jump this frame shuts it (?off=portal)
		for (const v of this.handViews) v.update(dt, { passthrough: !this.vrView });
		this.readout?.update();
		this.frameStats?.update(dt);
		this.updateAreas(dt); // left, centre, right: where each hand is (js/zones.js)
		this.handSwitch.update(dt); // (the main-hand switch, if one is on its way: the card, the keys, where the tools fly; before the fan)
		if (tools) {
			this.fan.update(dt); // the tool fan: home or waiting at the edge, touch, take, swap, put back (milestone C)
			this.tools.update(dt);
			this.toolHint.update(dt); // (after the tools: the held tool's mode and its first use this frame)
		}
		this.input.updateModels(dt, this.tools.held?.c ?? null, this.tools.buttons()); // the real controllers: buttons moving, faded while holding a tool
		this.tweens.update(dt);
		this.haptics.update(dt);
		this.sound.update(dt);
		if (this.photoPending) this.capturePhoto();
		this.reporter?.update(dt); // (development: both thumbsticks held, §16.3b)
		if (this.reporter?.pending) this.reporter.capture(); // (this frame, everything moved: js/report.js)
		this.ui.runPhotoFx(dt);
		this.rules?.update(dt); // (the rulebook watching: what each hand did this frame, against its rules)
		this.devLog?.update(); // (last: what changed this frame)
	}
}

/** The longest frame time the headset takes in one step (s): a stall counts as this much, never more. */
export const FRAME_MAX = 0.1;
/** A frame's time as the headset takes it: never backwards (0), never more than FRAME_MAX; NaN as 0. */
export function frameStep(dt) { return dt > 0 ? Math.min(dt, FRAME_MAX) : 0; }

const _fwd = new THREE.Vector3();
/** Yaw of a matrix's forward (-Z) direction. */
function yawOfMatrix(m) {
	_fwd.set(0, 0, -1).transformDirection(m);
	return Math.atan2(-_fwd.x, -_fwd.z);
}
