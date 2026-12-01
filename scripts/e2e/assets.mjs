// The asset pipeline in a real browser (lab/assets.html): the files that ship
// in public/assets. The example dance scheme, the characters (Jack and Luc are
// plain meshes that get a skeleton on load), retargeting dances onto them, the
// band's songs with their sidecar metadata, and discovery of files dropped
// into public/assets while the dev server runs.
//
//   node scripts/e2e/assets.mjs
//
//   --no-watch   skip the dev-server discovery check (it writes a probe file into public/assets/music)
//
// Screenshots land in .e2e/assets/
import { createServer } from 'vite';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { ROOT, createChecks, frames, imageStats, openPage, shot, startServer, waitForApp } from './harness.mjs';

const args = process.argv.slice(2);
const checks = createChecks();

/** A mono 16-bit WAV click track: a kick on every beat and a quieter tick on the off-beats. */
function clickTrackWav(bpm, seconds, sampleRate = 22050) {
  const samples = new Float32Array(Math.floor(seconds * sampleRate));
  const beat = (60 / bpm) * sampleRate;
  for (let b = 0; b * beat < samples.length; b += 0.5) {
    const start = Math.round(b * beat);
    const onBeat = Number.isInteger(b);
    const length = Math.floor(sampleRate * (onBeat ? 0.12 : 0.03));
    for (let i = 0; i < length && start + i < samples.length; i++) {
      const t = i / sampleRate;
      const envelope = Math.exp(-t * (onBeat ? 30 : 150));
      // Deterministic pseudo-noise for the tick, a falling sine for the kick.
      const tone = onBeat ? Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-t * 40)) * t) : ((((start + i) * 1103515245 + 12345) >>> 8) % 2000) / 1000 - 1;
      samples[start + i] += envelope * tone * (onBeat ? 0.9 : 0.25);
    }
  }
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buffer;
}

const catalogue = (page) => page.evaluate(() => globalThis.__thunes.lab.catalogue());
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Plays a dance on a character in the page and checks that it loads, moves and stays sane. */
async function checkPlays(page, label, characterId, danceId) {
  let probe;
  try {
    probe = await page.evaluate(([c, d]) => globalThis.__thunes.lab.probe(c, d, 12), [characterId, danceId]);
  } catch (error) {
    checks.ok(false, `${label}: the retargeted clip loads`, String(error).split('\n')[0]);
    return null;
  }
  checks.ok(probe.duration > 0.2, `${label}: the retargeted clip loads (${probe.duration.toFixed(2)} s)`);
  const first = probe.frames[0];
  const travel = (name) => Math.max(...probe.frames.map((frame) => distance(frame[name], first[name])));
  const moved = { hands: Math.max(travel('LeftHand'), travel('RightHand')), feet: Math.max(travel('LeftFoot'), travel('RightFoot')), hips: travel('Hips') };
  checks.ok(moved.hands > 0.05 * probe.height, `${label}: the hands move`, JSON.stringify(moved));
  const finite = probe.frames.every((frame) => Object.values(frame).every((p) => p && p.every(Number.isFinite)));
  checks.ok(finite, `${label}: every landmark is finite`);
  const heads = probe.frames.map((frame) => frame.Head[1] / probe.height);
  const hips = probe.frames.map((frame) => frame.Hips[1] / probe.height);
  const lowFoot = probe.frames.map((frame) => Math.min(frame.LeftFoot[1], frame.RightFoot[1]) / probe.height);
  checks.ok(hips.every((y) => y > 0.25 && y < 0.8), `${label}: the hips stay at a sane height`, hips.map((y) => y.toFixed(2)).join(' '));
  checks.ok(heads.every((y) => y > 0.5 && y < 1.15), `${label}: the head stays up`, heads.map((y) => y.toFixed(2)).join(' '));
  checks.ok(lowFoot.every((y) => y > -0.06 && y < 0.25), `${label}: the lower foot stays near the floor`, lowFoot.map((y) => y.toFixed(3)).join(' '));
  const drift = Math.max(...probe.frames.map((frame) => Math.hypot(frame.Hips[0], frame.Hips[2])));
  checks.ok(drift < 1.5 * probe.height, `${label}: the dancer stays near its spot`, drift.toFixed(2));
  return probe;
}

async function libraryChecks(page) {
  const start = await catalogue(page);

  // — Dances —
  checks.ok(start.dances.some((d) => d.id === 'library:example-side-sway'), 'the example scheme in public/assets/dances is a library dance');
  const example = await checkPlays(page, 'example scheme on the mannequin', 'builtin:mannequin', 'library:example-side-sway');
  if (example) checks.ok(true, 'the example scheme compiles and plays');

  // — Characters: Jack and Luc ship as plain meshes and are given a skeleton when they load —
  const library = start.characters.filter((d) => d.source === 'library');
  checks.ok(
    JSON.stringify(library.map((d) => [d.id, d.name])) === JSON.stringify([['library:jack', 'Jack'], ['library:luc', 'Luc']]),
    'Jack and Luc are library characters, named by their sidecars',
    JSON.stringify(library),
  );
  for (const id of ['library:jack', 'library:luc']) {
    for (const danceId of ['builtin:groove', 'builtin:hands-up', 'builtin:star-jumps', 'library:example-side-sway']) {
      const probe = await checkPlays(page, `${danceId} on ${id}`, id, danceId);
      if (!probe) continue;
      // Auto-rigged: standing upright in rest, head on top, hands apart at the ends of the arms, left on the left.
      const rest = probe.rest;
      checks.ok(
        rest.Head && rest.Hips && rest.LeftHand && rest.RightHand && rest.Head[1] > rest.Hips[1] && rest.Hips[1] > 0.3 * probe.height && rest.LeftHand[0] - rest.RightHand[0] > 0.5 * probe.height,
        `${id}: the fitted skeleton stands upright with the arms out (rest pose)`,
        JSON.stringify(rest),
      );
    }
  }
  const rows = [
    { characterId: 'library:jack', danceId: 'builtin:groove' },
    { characterId: 'library:jack', danceId: 'builtin:star-jumps' },
    { characterId: 'library:luc', danceId: 'builtin:hands-up' },
    { characterId: 'library:luc', danceId: 'builtin:disco-point' },
  ];
  await page.evaluate((r) => globalThis.__thunes.lab.sheet(r, [0.15, 0.45, 0.75]), rows);
  await frames(page, 3);
  // Rendered twice: the characters' textures are still uploading on the first pass.
  await page.evaluate((r) => globalThis.__thunes.lab.sheet(r, [0.15, 0.45, 0.75]), rows);
  await frames(page, 2);
  const file = await shot(page.locator('#view'), 'assets/sheet');
  const stats = await imageStats(page, await page.locator('#view').screenshot());
  checks.ok(stats.stddev > 6 && stats.distinctColors > 150, 'the contact sheet of Jack and Luc renders', JSON.stringify(stats));
  console.log(`  screenshot: ${file}`);

  // — Songs: the band's two albums, described by their sidecars —
  const band = start.songs.filter((d) => d.source === 'library');
  const defs = await page.evaluate(() => globalThis.__thunes.registry.listSongs().filter((d) => d.source === 'library'));
  const albums = [...new Set(defs.map((d) => d.category))].sort();
  checks.ok(band.length === 32 && JSON.stringify(albums) === JSON.stringify(["It's a par 3", 'Practice']), `the library holds the band's two albums (${band.length} songs)`, albums.join(', '));
  checks.ok(
    defs.every((d) => d.artist === 'The Thunes' && d.bpm >= 80 && d.bpm < 160 && d.duration > 20 && Number.isInteger(d.year) && /^\/assets\/music\/.+\.mp3$/.test(d.url)),
    'every song has an artist, a tempo, a length, a year and an MP3',
    JSON.stringify(defs.find((d) => !(d.bpm >= 80 && d.bpm < 160 && d.duration > 20))),
  );
  checks.ok(defs.some((d) => d.id === 'library:practice-06-trog' && d.title === 'Trog'), 'ids come from the album folder and file name (library:practice-06-trog)');
  const played = await page.evaluate(() => globalThis.__thunes.lab.engineTempo('library:practice-06-trog', false));
  const trog = defs.find((d) => d.id === 'library:practice-06-trog');
  checks.ok(played.status === 'playing' && played.bpm === trog?.bpm && played.stored === null, `a song plays through the audio engine at its sidecar tempo (${played.bpm} bpm), with no detection`, JSON.stringify(played));
}

/** Dev-server discovery: a file dropped into public/assets appears after an automatic reload, and disappears again. */
async function discoveryChecks() {
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  const cacheDir = path.join(ROOT, 'node_modules', '.vite-e2e', `assets-watch-${process.pid}`);
  const probeFile = path.join(ROOT, 'public', 'assets', 'music', `zz-e2e-probe-${process.pid}.wav`);
  const probeId = `library:zz-e2e-probe-${process.pid}`;
  const server = await createServer({ root: ROOT, cacheDir, logLevel: 'error', clearScreen: false, server: { port, host: '127.0.0.1', strictPort: true } });
  let session;
  try {
    await server.listen();
    session = await openPage({ viewport: { width: 900, height: 600 } });
    const { page } = session;
    await page.goto(`http://127.0.0.1:${port}/lab/assets.html`);
    await waitForApp(page);
    const listed = async () => {
      try {
        return await page.evaluate((id) => Boolean(globalThis.__thunes?.ready) && globalThis.__thunes.lab.catalogue().songs.some((d) => d.id === id), probeId);
      } catch {
        return null; // navigating
      }
    };
    const until = async (expected, timeout = 15000) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if ((await listed()) === expected) return true;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      return false;
    };
    checks.ok((await listed()) === false, 'discovery: the probe song is not listed yet');
    await page.evaluate(() => (globalThis.__probeMark = true));
    fs.writeFileSync(probeFile, clickTrackWav(120, 0.5, 8000));
    checks.ok(await until(true), 'discovery: a file added to public/assets/music appears');
    checks.ok((await page.evaluate(() => globalThis.__probeMark)) === undefined, 'discovery: the page was reloaded');
    const def = await page.evaluate((id) => globalThis.__thunes.registry.getSong(id), probeId);
    checks.ok(def && def.source === 'library' && /\/assets\/music\/zz-e2e-probe-/.test(def.url ?? ''), `discovery: the song is a library song (${def?.title}, ${def?.url})`);
    fs.rmSync(probeFile, { force: true });
    checks.ok(await until(false), 'discovery: removing the file removes the song');
  } finally {
    fs.rmSync(probeFile, { force: true });
    await session?.close();
    await server.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
}

const server = await startServer();
const session = await openPage({ viewport: { width: 1500, height: 1000 } });
try {
  const url = `${server.url}/lab/assets.html`;
  await session.page.goto(url);
  await waitForApp(session.page);
  await libraryChecks(session.page);
  checks.ok(session.problems.length === 0, 'no console errors or failed requests', session.problems.join(' | '));
} catch (error) {
  checks.ok(false, 'the library checks run to the end', error?.stack ?? String(error));
  if (session.problems.length > 0) console.log(session.problems.join('\n'));
} finally {
  await session.close();
  await server.close();
}

if (!args.includes('--no-watch')) {
  try {
    await discoveryChecks();
  } catch (error) {
    checks.ok(false, 'the discovery checks run to the end', error?.stack ?? String(error));
  }
}

process.exit(checks.summary() ? 0 : 1);
