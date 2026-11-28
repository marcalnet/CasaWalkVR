// Replays a recording (js/record.js; ?record on the page, saved after leaving
// VR) in the emulated headset, with the rulebook's invariants on
// (docs/INTERACTION_RULES.md §16.3): a glitch seen once on the headset
// becomes a run that shows it every time.
//   node scripts/xr-replay.js recording.json                (the example home)
//   node scripts/xr-replay.js recording.json path/to/home.sh3d
// The home must be the one the recording was made in (a recording holds
// poses and buttons only, never the file). The recorded remembered settings
// (main hand, units, sound, the view) are set first. It prints the
// rulebook's state changes and disagreements as the replay makes them, and
// whether they match the ones the headset saw (XR_OUT: where the replay's
// log and a picture of its last frame go; XR_PORT, XR_DEVICE as for
// scripts/xr-test.js).

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './serve.js';

const root = path.resolve(import.meta.dirname, '..');
const [file, home = 'examples/example-home.sh3d'] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/xr-replay.js recording.json [home.sh3d]'); process.exit(2); }
const rec = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
const out = path.resolve(root, process.env.XR_OUT || 'test-output');
fs.mkdirSync(out, { recursive: true });
const PORT = Number(process.env.XR_PORT) || 8131, DEVICE = process.env.XR_DEVICE || 'metaQuest2';
const server = await startServer(PORT);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-audio-output'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript({ path: path.join(root, 'node_modules/iwer/build/iwer.min.js') });
await page.addInitScript((name) => { const d = new IWER.XRDevice(IWER[name]); d.stereoEnabled = false; d.installRuntime({ forceInstall: true }); window.__device = d; }, DEVICE);
let code = 1;
try {
	await page.goto(`http://localhost:${PORT}/?test&model=${encodeURIComponent(path.relative(root, path.resolve(home)))}`);
	await page.waitForFunction(() => window.__casawalk?.ready, null, { timeout: 60000 });
	await page.evaluate(async (settings) => { const { writeSetting, SETTINGS } = await import('./js/settings.js'); for (const [n, v] of Object.entries(settings)) if (SETTINGS[n] && v !== null) writeSetting(n, v); }, rec.settings ?? {});
	await page.evaluate((r) => { const x = window.__casawalk.xr; window.__replayLog = null; x.replay(r, () => { window.__replayLog = [...x.rules.log]; }); }, rec);
	console.log(`Replaying ${rec.frames.length} frames (${rec.seconds.toFixed(1)} s) in ${home}, ${DEVICE}`);
	await page.locator('#xr-buttons button', { hasText: 'Enter VR' }).click();
	await page.waitForFunction(() => !!window.__replayLog, null, { timeout: Math.max(60000, rec.seconds * 4000), polling: 'raf' });
	const log = await page.evaluate(() => window.__replayLog);
	await page.screenshot({ path: path.join(out, 'xr-replay-last.png') });
	await page.evaluate(() => window.__casawalk.xr.end());
	fs.writeFileSync(path.join(out, 'xr-replay-log.txt'), log.join('\n'));
	for (const l of log) console.log(`  ${l}`);
	const want = rec.rules?.log ?? null, first = want ? log.findIndex((l, i) => l !== want[i]) : null;
	if (!want) { console.log('The recording has no rulebook log to compare (made without ?record).'); code = 0; }
	else if (first === -1 && log.length === want.length) { console.log(`SAME: the replay made the headset's ${want.length} state changes, at the same moments.`); code = 0; }
	else console.log(`DIFFERENT from line ${first < 0 ? Math.min(log.length, want.length) : first}: the headset saw "${want[first] ?? '(nothing more)'}", the replay "${log[first] ?? '(nothing more)'}"`);
	if (errors.length) { console.log(`page errors: ${errors.slice(0, 3).join(' | ')}`); code = 1; }
} finally {
	await browser.close();
	server.close();
}
process.exitCode = code;
