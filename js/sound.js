// Sound effects synthesised with Web Audio (SPEC.md phase 17, "Feel"): no
// recordings to download or licence. One sound per meaning, everywhere: a
// light tick, the meter's beep, the camera's mechanical shutter, the marker's
// soft squeak, and a whoosh when a tool flies back to the fan.
//
// A recipe is plain data (so it can be checked in Node): layers of a tone or
// of filtered noise, each with a volume envelope [[seconds, level], ...]
// that starts and ends at 0. schedule() plays a recipe on any audio context,
// live or offline (the emulated-headset test renders them offline).
//
// The Quest Browser only lets a page make sound after a tap or click, so
// unlock() is called inside the click on Enter VR. To save the headset's
// battery the context pauses after a few quiet seconds (unless the ambience
// plays) and wakes on the next effect, and it is suspended when the session
// ends. Levels (the Sound setting, from milestone B):
// off, effects, or effects and the ambience (milestone H plays the ambience
// into the `ambience` bus).

export const LEVELS = ['off', 'effects', 'all'];
const IDLE = 3; // seconds without a sound before the audio context pauses
/**
 * The user's D4 (build 345; the Designer's three kinds): feedback is an answer (to something you did: a press, a take, a
 * point placed, a jump: always), a state (what is true now: always, silent) or a notice (something that happens as you move,
 * with no press). A notice plays at most once per meaning every NOTICE_GAP seconds (they said 1-2 s): the first at once,
 * others inside the gap dropped, never queued; one gap covers its sound, vibration and flash together. Its meanings:
 */
export const NOTICE_GAP = 1.5;
export const NOTICES = [
	'arc-place', // the teleport arc's ring took a named place (js/xr-walk.js)
	'touch', // a fingertip or tip met a key or a card cell: the tick, the light vibration, the soft sound as it leaves (js/keys.js, js/xr-ui.js)
	'touch-off', // it met a key that is switched off: the deny (js/keys.js)
	'tool-touch', // the taking hand's tip met a resting tool: the tick (js/tool-fan.js)
	'tool-on', // a held tool crossed into use mode: the soft tick (js/xr-tools.js)
];

export const RECIPES = {
	// A light tick: touching a tool, a menu-like click.
	tick: { layers: [{ tone: 'triangle', hz: 1800, env: [[0, 0], [0.002, 0.3], [0.025, 0]] }] },
	// The laser meter's beep.
	beep: { layers: [{ tone: 'sine', hz: 2900, env: [[0, 0], [0.005, 0.22], [0.07, 0.22], [0.09, 0]] }] }, // (0.32 until build 326's D8: "slightly quieter")
	// A mechanical shutter: a sharp click with a little body, then the second curtain.
	shutter: { layers: [
		{ noise: true, band: 2500, q: 1.2, env: [[0, 0], [0.001, 0.45], [0.02, 0]] },
		{ tone: 'sine', hz: [180, 90], env: [[0, 0], [0.002, 0.25], [0.05, 0]] },
		{ at: 0.06, noise: true, band: 3500, q: 1.5, env: [[0, 0], [0.001, 0.3], [0.025, 0]] },
	] },
	// A report kept (development, js/report.js): a quiet click like a small camera's, never a flash.
	report: { layers: [
		{ noise: true, band: 2500, q: 1.2, env: [[0, 0], [0.001, 0.15], [0.02, 0]] },
		{ tone: 'sine', hz: [180, 90], env: [[0, 0], [0.002, 0.08], [0.04, 0]] },
	] },
	// A felt tip on a surface: soft, high, short.
	squeak: { layers: [
		{ noise: true, band: [1800, 2600], q: 4, env: [[0, 0], [0.02, 0.15], [0.1, 0.12], [0.14, 0]] },
		{ tone: 'triangle', hz: [1100, 1300], env: [[0, 0], [0.02, 0.04], [0.12, 0.03], [0.14, 0]] },
	] },
	// Air moving past: a tool flying back.
	whoosh: { layers: [{ noise: true, band: [400, 1800], q: 0.8, env: [[0, 0], [0.12, 0.35], [0.3, 0]] }] },
	// The main-hand switch (build 326's D8: the whoosh was harsh): a slow, soft breath of wind, a low airy body with a faint high
	// air over it, about 8 dB under the whoosh, no sharp start.
	drift: { layers: [
		{ noise: true, band: [300, 650], q: 0.5, env: [[0, 0], [0.7, 0.13], [1.1, 0.10], [1.8, 0]] },
		{ at: 0.15, noise: true, band: [1400, 1900], q: 0.6, env: [[0, 0], [0.6, 0.035], [1.0, 0.025], [1.6, 0]] },
	] },
	// The tools arrive in a place (build 326's D11a): a small, woody "here we are", a low rounded two-note lift with a breath of
	// air under it, no click and no high edge; the quietest event sound (peak about 0.07), done in about 0.26 s.
	arrive: { layers: [
		{ tone: 'sine', hz: [440, 560], env: [[0, 0], [0.015, 0.07], [0.09, 0.035], [0.22, 0]] },
		{ at: 0.06, tone: 'sine', hz: 660, env: [[0, 0], [0.015, 0.05], [0.08, 0.02], [0.2, 0]] },
		{ noise: true, band: [500, 900], q: 0.7, env: [[0, 0], [0.03, 0.03], [0.15, 0]] },
	] },
	// Milestone C0 (SPEC.md, "C0. Hands and touch"): touch keys, the menus, moving.
	// A key clicks: a short dry click with a little body.
	press: { layers: [
		{ noise: true, band: 3000, q: 1.5, env: [[0, 0], [0.001, 0.35], [0.015, 0]] },
		{ tone: 'sine', hz: 220, env: [[0, 0], [0.002, 0.25], [0.03, 0]] },
	] },
	// A key springs back: the same, quieter and higher.
	release: { layers: [{ noise: true, band: 4000, q: 1.5, env: [[0, 0], [0.001, 0.14], [0.015, 0]] }] },
	// No: a disabled key, a teleport onto red. A low dull knock.
	deny: { layers: [{ tone: 'sine', hz: 140, env: [[0, 0], [0.004, 0.4], [0.06, 0]] }] },
	// A menu or the board opens: two soft rising notes; closes: falling.
	open: { layers: [
		{ tone: 'triangle', hz: 660, env: [[0, 0], [0.005, 0.18], [0.04, 0]] },
		{ at: 0.045, tone: 'triangle', hz: 880, env: [[0, 0], [0.005, 0.18], [0.04, 0]] },
	] },
	close: { layers: [
		{ tone: 'triangle', hz: 880, env: [[0, 0], [0.005, 0.15], [0.04, 0]] },
		{ at: 0.045, tone: 'triangle', hz: 660, env: [[0, 0], [0.005, 0.15], [0.04, 0]] },
	] },
	// Grabbing the model or the space: soft low noise.
	grab: { layers: [{ noise: true, band: [300, 800], q: 0.9, env: [[0, 0], [0.01, 0.25], [0.05, 0]] }] },
	// The model lands on the plinth, or the zoom settles on a scale: a wooden knock.
	settle: { layers: [
		{ tone: 'sine', hz: 500, env: [[0, 0], [0.002, 0.3], [0.07, 0]] },
		{ noise: true, band: 1200, q: 2, env: [[0, 0], [0.001, 0.12], [0.02, 0]] },
	] },
	// The teleport arc appears: a soft rising blip.
	aim: { layers: [{ tone: 'sine', hz: [500, 900], env: [[0, 0], [0.01, 0.15], [0.06, 0]] }] },
	// Going one layer deeper (stepping inside), and back up (to the scale model): a soft falling whoosh, and rising.
	// Stepping inside is a welcome: a soft magic chime (the user's decision after build 120,
	// replacing a noisy falling breath), a rising major arpeggio of bell-like sines that rings
	// on through the slow growth (1.3 s) and the fade, the last note with a faint octave shimmer.
	dive: { layers: [
		{ tone: 'sine', hz: 1047, env: [[0, 0], [0.012, 0.15], [0.25, 0.06], [0.9, 0]] }, // C6
		{ at: 0.17, tone: 'sine', hz: 1319, env: [[0, 0], [0.012, 0.14], [0.25, 0.06], [0.9, 0]] }, // E6
		{ at: 0.34, tone: 'sine', hz: 1568, env: [[0, 0], [0.012, 0.14], [0.25, 0.06], [0.95, 0]] }, // G6
		{ at: 0.55, tone: 'sine', hz: 2093, env: [[0, 0], [0.015, 0.16], [0.35, 0.07], [1.1, 0]] }, // C7, ringing on
		{ at: 0.55, tone: 'sine', hz: 4186, env: [[0, 0], [0.02, 0.04], [0.3, 0.015], [0.8, 0]] }, // its shimmer
	] },
	surface: { layers: [{ noise: true, band: [400, 1800], q: 0.8, env: [[0, 0], [0.08, 0.3], [0.3, 0]] }] },
	// A teleport or stepping inside: soft air, shorter and lower than whoosh.
	// The wall portal opening: an airy swell with no pitch (draft, until the Graphic Designer's recipe).
	portal: { layers: [{ noise: true, band: [250, 800], q: 0.7, env: [[0, 0], [0.2, 0.16], [0.25, 0]] }] },
	step: { layers: [{ noise: true, band: [300, 1100], q: 0.8, env: [[0, 0], [0.07, 0.3], [0.18, 0]] }] },
};

/** A layer's envelope level at `t` seconds from its start (linear between points; 0 outside). */
export function envelopeAt(env, t) {
	if (t <= env[0][0] || t >= env[env.length - 1][0]) return 0;
	for (let i = 1; i < env.length; i++) {
		const [t1, v1] = env[i];
		if (t <= t1) {
			const [t0, v0] = env[i - 1];
			return v0 + (v1 - v0) * (t - t0) / Math.max(1e-9, t1 - t0);
		}
	}
	return 0;
}

/** How long a recipe sounds, in seconds. */
export function recipeLength(recipe) {
	return Math.max(...recipe.layers.map((l) => (l.at ?? 0) + l.env[l.env.length - 1][0]));
}

const noiseBuffers = new WeakMap(); // one second of white noise per audio context

function noiseBuffer(ctx) {
	let b = noiseBuffers.get(ctx);
	if (b) return b;
	b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
	const data = b.getChannelData(0);
	let x = 12345; // seeded, so every sound is the same every time
	for (let i = 0; i < data.length; i++) {
		x = (x * 1664525 + 1013904223) >>> 0;
		data[i] = x / 2147483648 - 1;
	}
	noiseBuffers.set(ctx, b);
	return b;
}

/** Sets a frequency: a number, or [from, to] swept over `len` seconds. */
function setFrequency(param, hz, t0, len) {
	if (Array.isArray(hz)) {
		param.setValueAtTime(hz[0], t0);
		param.exponentialRampToValueAtTime(hz[1], t0 + len);
	} else {
		param.setValueAtTime(hz, t0);
	}
}

/** Plays `recipe` on audio context `ctx` into node `dest`, starting at `when` (context time), at `gain`. */
export function schedule(ctx, recipe, dest, when = ctx.currentTime, gain = 1) {
	for (const layer of recipe.layers) {
		const t0 = when + (layer.at ?? 0);
		const len = layer.env[layer.env.length - 1][0];
		let source, out;
		if (layer.noise) {
			source = ctx.createBufferSource();
			source.buffer = noiseBuffer(ctx);
			source.loop = true;
			out = source;
			if (layer.band) {
				const filter = ctx.createBiquadFilter();
				filter.type = 'bandpass';
				filter.Q.value = layer.q ?? 1;
				setFrequency(filter.frequency, layer.band, t0, len);
				source.connect(filter);
				out = filter;
			}
		} else {
			source = ctx.createOscillator();
			source.type = layer.tone ?? 'sine';
			setFrequency(source.frequency, layer.hz, t0, len);
			out = source;
		}
		const env = ctx.createGain();
		env.gain.setValueAtTime(0, t0);
		for (const [t, v] of layer.env) env.gain.linearRampToValueAtTime(v * gain, t0 + t);
		out.connect(env).connect(dest);
		source.onended = () => env.disconnect();
		source.start(t0);
		source.stop(t0 + len + 0.01);
	}
}

export class Sound {
	constructor() {
		this.ctx = null; // made on the first unlock(), inside a click
		this.level = 'all';
		this.master = this.effects = this.ambience = null;
		this.ambient = false; // the ambience is playing (milestone H): never pause
		this.quiet = 0; // seconds since the last effect
		this.clock = 0; // seconds of frames (the repeat rule's clock: once())
		this.lastBy = {}; // when each meaning last sounded (once())
		this.paused = false; // suspended (or being suspended) by us
	}

	/** Call inside a click or tap (Enter VR): makes or resumes the audio context. */
	unlock() {
		const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
		if (!Ctx) return;
		if (!this.ctx) {
			try { this.ctx = new Ctx(); } catch { return; }
			this.master = this.ctx.createGain();
			this.master.connect(this.ctx.destination);
			this.effects = this.ctx.createGain();
			this.ambience = this.ctx.createGain();
			this.effects.connect(this.master);
			this.ambience.connect(this.master);
			this.setLevel(this.level);
		}
		this.wake();
	}

	/** Once a frame: pauses the audio context after IDLE quiet seconds. */
	update(dt) {
		this.clock += dt;
		if (!this.ctx || this.paused || this.ambient) return;
		this.quiet += dt;
		if (this.quiet > IDLE) this.suspend();
	}

	/** The session ends (js/xr.js handleEnd): the sound suspended. */
	end() { this.suspend(); }

	/** Pauses all sound (quiet for a while, or the session ended): saves the headset's battery. */
	suspend() {
		if (!this.ctx || this.paused) return;
		this.paused = true;
		this.ctx.suspend?.().catch(() => {});
	}

	/** Resumes the audio context (after a pause, or a pause still under way). */
	wake() {
		this.quiet = 0;
		this.paused = false;
		this.ctx?.resume?.().catch(() => {});
	}

	/** off | effects | all (effects and ambience). */
	setLevel(level) {
		this.level = LEVELS.includes(level) ? level : 'all';
		if (!this.ctx) return;
		this.effects.gain.value = this.level === 'off' ? 0 : 1;
		this.ambience.gain.value = this.level === 'all' ? 1 : 0;
	}

	/** Plays a named effect now (silently does nothing before unlock, or with sound off). */
	/** Plays effect `name` at gain; pan (-1 left .. +1 right) places it between the ears (the Settings card's side, build 247's B9). */
	/**
	 * A notice of `meaning` (NOTICES) may play now: true at most once per NOTICE_GAP per meaning, on the frame clock (it pauses
	 * under Meta's menu). Its caller plays the sound and the vibration only when it is true.
	 */
	notice(meaning) {
		if (!NOTICES.includes(meaning)) throw new Error(`not a notice: ${meaning}`);
		if (this.clock - (this.lastBy[meaning] ?? -Infinity) < NOTICE_GAP) return false;
		this.lastBy[meaning] = this.clock;
		return true;
	}

	play(name, gain = 1, pan = 0) {
		const recipe = RECIPES[name];
		if (!recipe || !this.ctx || this.level === 'off' || this.ctx.state === 'closed') return;
		// A paused context wakes (allowed once the page has had a click); the
		// sound starts as soon as it runs.
		if (this.paused || this.ctx.state !== 'running') this.wake();
		else this.quiet = 0;
		let dest = this.effects;
		if (pan && this.ctx.createStereoPanner) {
			dest = this.ctx.createStereoPanner();
			dest.pan.value = Math.max(-1, Math.min(1, pan));
			dest.connect(this.effects);
			const len = Math.max(...recipe.layers.map((l) => (l.at ?? 0) + l.env[l.env.length - 1][0]));
			setTimeout(() => dest.disconnect(), (len + 0.5) * 1000); // (let go once the sound is over)
		}
		schedule(this.ctx, recipe, dest, this.ctx.currentTime, gain);
	}
}
