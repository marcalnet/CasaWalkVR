// The development switches, in one place (code audit, A4). Each is a word in
// the page address; none is in the menus or the settings, and a user never
// needs one:
//   ?test     the browser tests: window.__casawalk (the test hooks) exists,
//             and the drawing buffer is kept so screenshots can be read
//   ?hands    a card over each hand or controller (js/hand-readout.js): a bare
//             hand's teleport gesture; a controller's buttons and who owns
//             each this frame; over the main hand, its keys' state (where
//             they are, whether they make room and why, a tip within reach)
//   ?stats    fps and draw calls in the headset (js/frame-stats.js)
//   ?nomerge  skip the geometry merge (tells merge bugs from loader bugs)
//   ?nofold   merge, but keep each plain colour its own material (stage B3's fold off: tells fold bugs apart)
//   ?sw       the service worker on plain http (local testing; https always has it)
//   ?worker   OBJ models read in a worker (js/obj-worker.js): off until measured on a Quest 2
//   ?tips     a pause on every move between places, cycling through every tip, never retiring one (js/pause.js)
//   ?log      a small card low in the view: the last warnings and errors, and
//             every change of who owns a controller's button, of a hand's area
//             and of the main hand's keys (js/dev-log.js), for a voice note to
//             quote ("it said ...")
//   ?rules    the rulebook's overlay (docs/INTERACTION_RULES.md §16.1): over
//             each hand its state, area, band, shell and owner; the log card
//             (as ?log); after leaving VR the session's log on the page, with
//             Copy and Save (js/page/session-log.js)
//   ?record   each frame's input kept from Enter VR (poses, buttons, times;
//             at most 10 minutes or 20 MB), offered as a file on the page
//             after leaving VR, to replay in the emulator (js/record.js,
//             scripts/xr-replay.js; docs/INTERACTION_RULES.md §16.3)
//   With ?record or ?rules, the report capture (§16.3b, js/report.js): the
//             Report key over the main hand's keys, or both thumbsticks,
//             held 1 s, keep a report (the picture as seen, every layer;
//             the last minute of input; the rules; the log), listed on the
//             page after leaving VR, each saved as one zip
//   ?off=...  one feature (or several, comma-separated) switched off, to ask
//             "does it still happen without the other?" (OFF below):
//             tools     the tool fan and the held tools
//             portal    the wall portal
//             keysyield the main hand's keys never make room
//             tips      the pause's tips (moves are plain fades)
//             beam      the meter's beam and dot (it still measures) (build 345's E1: which part of
//             screen    the meter's screen redrawn: it stays as first drawn   the meter in use makes
//             fade      a held tool's controller faded: at full opacity     the left eye's patch?)
//   ?centre=<°> the centre's half-width, both places (30-55; js/zones.js AREAS.VIEW, the user's 50: presence.md §10)
//   ?tools=<s> the tools appear this many seconds after a move's place is lit (0-3; js/zones.js TOOLS_ARRIVE, build 326's D11)
//             jump      S12's wrong-place rule for bare hands (the emulator test places a hand in one
//                       frame, as no person can; its own S12 checks switch it back on: input.jumpOn)
// Pure: devFlags() reads any address, so it runs in Node tests.

/** The report capture's hold (s): the Report key's and the thumbsticks' (js/report.js, js/wrist-menu.js). Here, so a normal session never loads report.js. */
export const REPORT_HOLD = 1;

/** What ?off= can switch off (an unknown word is ignored). */
export const OFF = ['tools', 'portal', 'keysyield', 'tips', 'jump', 'beam', 'screen', 'fade'];

/** The switches in a page address's search part ('?hands&stats', ...). off: a Set of OFF's words. */
export function devFlags(search = '') {
	const p = new URLSearchParams(search);
	const off = new Set(p.getAll('off').flatMap((v) => v.split(',')).map((w) => w.trim().toLowerCase()).filter((w) => OFF.includes(w)));
	const t = parseFloat(p.get('tools')), tools = p.has('tools') && Number.isFinite(t) ? Math.min(3, Math.max(0, t)) : null; // (?tools=<s>: the tools' arrival delay to try, clamped 0-3 s)
	const c = parseFloat(p.get('centre')), centre = p.has('centre') && Number.isFinite(c) ? Math.min(55, Math.max(30, c)) : null; // (?centre=<°>: the centre's half-width to try, clamped 30-55°)
	return { test: p.has('test'), hands: p.has('hands'), stats: p.has('stats'), nomerge: p.has('nomerge'), nofold: p.has('nofold'), sw: p.has('sw'), worker: p.has('worker'), tips: p.has('tips'), log: p.has('log'), rules: p.has('rules'), record: p.has('record'), tools, centre, off }; // (?tipwait went with build 247's C4: nothing waits in the dark)
}

/**
 * What the page says while a recording switch is on (build 326's B7: the user
 * held both sticks and nothing showed; the switch is easy to lose from an
 * address): one short line each, and how to make a report. Empty with them off.
 */
export function devNote(flags) {
	const on = [flags.record && 'Recording on (?record)', flags.rules && 'Rules on (?rules)', flags.log && !flags.rules && 'Log on (?log)'].filter(Boolean);
	const tools = [...(flags.tools !== null && flags.tools !== undefined ? [`Tools arrive after ${flags.tools} s (?tools)`] : []), ...(flags.centre !== null && flags.centre !== undefined ? [`The centre ${flags.centre}° each side (?centre)`] : [])];
	if (!on.length) return tools;
	const report = flags.record || flags.rules ? ['In VR, hold both thumbsticks pressed in for 1 s, or the Report key over your hand, to keep a report', 'After leaving VR, they are listed under the files card'] : [];
	return [on.join(' · '), ...report, ...tools];
}

/** The switches of this page (all off outside a browser). */
export const DEV = devFlags(globalThis.location?.search ?? '');

/** True if ?off= switched feature `name` off (one of OFF). */
export const isOff = (name) => DEV.off.has(name);
