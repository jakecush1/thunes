// Panels check: music drawer (the band's albums and the synth tracks), scene
// drawer (places and skies, camera loop), save / My scenes / share dialogs,
// against the real app at desktop (1440×900) and phone (390×844, reduced motion) sizes.
// Usage: node scripts/e2e/ui-panels.mjs [--preview]
import { createChecks, frames, openPage, shot, startServer, waitForApp } from './harness.mjs';

const mode = process.argv.includes('--preview') ? 'preview' : 'dev';
const server = await startServer({ mode });
const checks = createChecks();

const state = (page) => page.evaluate(() => __thunes.store.getState());
const settle = (page, ms = 450) => page.waitForTimeout(ms);
const visible = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]');
  }, selector);
const inViewport = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.width > 0;
  }, selector);
const toastTexts = (page) => page.evaluate(() => [...document.querySelectorAll('.toast .toast__text')].map((t) => t.textContent));

async function enter(page) {
  await page.click('.splash__enter');
  await page.waitForFunction(() => __thunes.store.getState().ui.entered === true);
  await frames(page, 3);
}

async function waitPlaying(page, songId, timeout = 15000) {
  return page
    .waitForFunction(
      (id) => {
        const s = __thunes.audio.status;
        return s.state === 'playing' && s.songId === id;
      },
      songId,
      { timeout },
    )
    .then(() => true)
    .catch(() => false);
}

/** Brings the tab that lists a track to the front (the band's songs and the synth tracks are on separate tabs). */
const showTrack = (page, songId) =>
  page.evaluate((id) => {
    const panel = document.querySelector(`.drawer.music .track[data-song="${id}"]`)?.closest('.tabpanel');
    if (panel && !panel.classList.contains('is-active')) document.getElementById(panel.getAttribute('aria-labelledby'))?.click();
  }, songId);

/** The music drawer's tabs, the album headings and the tracks that can be seen. */
const musicLists = (page) =>
  page.evaluate(() => {
    const shown = (el) => el.getClientRects().length > 0;
    return {
      tabs: [...document.querySelectorAll('.drawer.music .tab')].map((tab) => ({ label: tab.firstChild.textContent, count: Number(tab.querySelector('b')?.textContent), selected: tab.getAttribute('aria-selected') === 'true' })),
      albums: [...document.querySelectorAll('.drawer.music .music__album')].filter(shown).map((album) => album.firstElementChild.textContent),
      tracks: [...document.querySelectorAll('.drawer.music .track')].filter(shown).map((track) => track.dataset.song),
    };
  });

/** Drags a file over the window and drops it. Files cannot be added in the browser any more: nothing may react. */
const dropFile = (page) =>
  page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['RIFF'], 'tiny-beat.wav', { type: 'audio/wav' }));
    const target = document.querySelector('.stage-host canvas') ?? document.body;
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }));
    return document.querySelectorAll('.uploads, .dropzone, input[type="file"]').length;
  });

/** Press Tab until `selector` has focus (max `limit` presses). */
async function tabTo(page, selector, limit = 60, shift = false) {
  const seen = [];
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press(shift ? 'Shift+Tab' : 'Tab');
    const info = await page.evaluate((sel) => {
      const el = document.activeElement;
      return { hit: el?.matches(sel) ?? false, name: el ? `${el.tagName}.${el.className?.baseVal ?? el.className}[${el.getAttribute('aria-label') ?? ''}]` : 'none' };
    }, selector);
    if (info.hit) return true;
    seen.push(info.name);
  }
  console.log('    tab walk:', [...new Set(seen)].slice(0, 25).join(' | '));
  return false;
}

// ─────────────────────────────────────────────────────────────── Desktop ──
async function desktop() {
  console.log('\n— desktop 1440×900');
  const session = await openPage({ viewport: { width: 1440, height: 900 } });
  const { page, context } = session;
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url });
  try {
    await page.goto(server.url);
    await waitForApp(page);
    await enter(page);

    // ── Music drawer ──
    const songs = await page.evaluate(() => __thunes.registry.listSongs().map((s) => s.id));
    const bandSongs = await page.evaluate(() => __thunes.registry.listSongs().filter((s) => s.source === 'library').map((s) => s.id));
    const synthSongs = await page.evaluate(() => __thunes.registry.listSongs().filter((s) => s.source === 'builtin').map((s) => s.id));
    const initialSong = (await state(page)).audio.songId;
    checks.ok(bandSongs.includes(initialSong), 'the starter scene plays one of the band\'s songs', initialSong);
    checks.ok(await waitPlaying(page, initialSong, 30000), 'starter song plays after Enter', initialSong);
    checks.ok(
      /Now playing/.test(await page.textContent('.drawer.music .pill__meta')),
      'music pill says "Now playing"',
      await page.textContent('.drawer.music .pill__meta'),
    );
    await page.waitForTimeout(400);
    checks.ok(await page.evaluate(() => document.querySelector('.drawer.music .pill .levels')?.classList.contains('is-live')), 'pill level bars run live while playing');
    const levelVar = await page.evaluate(() => [...document.querySelectorAll('.drawer.music .pill .levels i')].map((i) => i.style.getPropertyValue('--lv')));
    checks.ok(levelVar.some((v) => v !== ''), 'level bars are driven by audio levels', levelVar.join(','));
    await page.click('.drawer.music .pill__main');
    await settle(page);
    checks.ok(await visible(page, '.drawer.music .panel'), 'music drawer expands');
    const rows = await page.$$eval('.drawer.music .track', (els) => els.map((e) => e.dataset.song));
    checks.ok(rows.length === songs.length + 1 && rows.at(-1) === 'none', 'track list: every song plus "No music"', rows.join(','));
    checks.ok(
      await page.evaluate((id) => document.querySelector(`.track[data-song="${id}"]`)?.getAttribute('aria-current') === 'true', initialSong),
      'current song is marked',
    );
    // Two tabs: the band's recordings by album (newest first), and the synth tracks.
    let lists = await musicLists(page);
    checks.ok(
      lists.tabs.length === 2 && lists.tabs[0].label === 'The Thunes' && lists.tabs[0].count === bandSongs.length && lists.tabs[1].label === 'Synth' && lists.tabs[1].count === synthSongs.length,
      'music has a tab for the band and one for the synth tracks, with counts',
      JSON.stringify(lists.tabs),
    );
    checks.ok(lists.tabs[0].selected, "the band's tab is in front while one of their songs plays");
    checks.ok(JSON.stringify(lists.albums) === JSON.stringify(['Practice', "It's a par 3"]), 'albums are listed newest first', JSON.stringify(lists.albums));
    checks.ok(
      lists.tracks.length === bandSongs.length + 1 && lists.tracks[0] === 'library:practice-01-karate' && lists.tracks.at(-1) === 'none' && !lists.tracks.some((id) => synthSongs.includes(id)),
      "the band's tab lists their tracks in album order, and no synth track",
      lists.tracks.slice(0, 3).join(','),
    );
    const karate = await page.evaluate(() => {
      const row = document.querySelector('.drawer.music .track[data-song="library:practice-01-karate"]');
      return { title: row.querySelector('.track__title').textContent, bpm: row.querySelector('.track__bpm').textContent, time: row.querySelector('.track__time').textContent };
    });
    checks.ok(karate.title === 'Karate' && Number(karate.bpm) > 60 && /^\d:\d\d$/.test(karate.time), 'a track row shows title, tempo and length', JSON.stringify(karate));
    checks.ok(/bandcamp\.com/.test(await page.getAttribute('.drawer.music .music__credit a', 'href')), "the band's tab links to their Bandcamp");
    await page.click('.drawer.music .tab:has-text("Synth")');
    lists = await musicLists(page);
    checks.ok(lists.tabs[1].selected && JSON.stringify(lists.tracks) === JSON.stringify([...synthSongs, 'none']) && lists.albums.length === 0, 'the Synth tab lists the built-in tracks', lists.tracks.join(','));
    await shot(page, 'ui-panels/desktop-music-synth');
    const other = synthSongs[0];
    await page.click(`.track[data-song="${other}"]`);
    checks.ok((await state(page)).audio.songId === other, 'choosing a song sets audio.songId');
    checks.ok(await waitPlaying(page, other), 'audio status reaches playing for the new song');
    checks.ok(
      (await page.textContent('.drawer.music .panel__title')) === (await page.evaluate((id) => __thunes.registry.getSong(id).title, other)),
      'drawer title follows the song',
    );

    await page.click('.drawer.music .music__volume .btn--icon');
    checks.ok((await state(page)).audio.muted === true, 'volume-row mute button mutes');
    checks.ok(/Muted/.test(await page.textContent('.drawer.music .pill__meta')), 'pill says muted');
    await page.click('.drawer.music .music__volume .btn--icon');
    checks.ok((await state(page)).audio.muted === false, 'volume-row mute button unmutes');
    const vol0 = (await state(page)).audio.volume;
    await page.focus('.drawer.music .music__volume input[type="range"]');
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft');
    const vol1 = (await state(page)).audio.volume;
    checks.ok(Math.abs(vol0 - 0.1 - vol1) < 0.005, 'volume slider lowers volume by keyboard', `${vol0} → ${vol1}`);
    checks.ok((await page.textContent('.drawer.music .music__volume .slider-row__value')) === `${Math.round(vol1 * 100)}%`, 'volume readout in percent');
    await page.click('.drawer.music .music__sync');
    checks.ok((await state(page)).audio.beatSync === false, 'beat-sync toggle turns sync off');
    await page.click('.drawer.music .music__sync');
    checks.ok((await state(page)).audio.beatSync === true, 'beat-sync toggle turns sync on');
    await page.click('.track[data-song="none"]');
    checks.ok((await state(page)).audio.songId === null, '"No music" sets songId null');
    await page.waitForFunction(() => __thunes.audio.status.state === 'idle', null, { timeout: 5000 }).catch(() => {});
    checks.ok((await page.evaluate(() => __thunes.audio.status.state)) === 'idle', 'audio goes idle with no music');
    checks.ok((await page.textContent('.drawer.music .pill__title')) === 'No music', 'pill shows "No music"');
    // A song chosen from outside the drawer (a loaded scene) brings its tab forward.
    await page.evaluate((id) => __thunes.store.updateAudio({ songId: id }), bandSongs[0]);
    checks.ok((await musicLists(page)).tabs[0].selected, "choosing one of the band's songs from outside brings their tab forward");
    await page.click(`.track[data-song="${initialSong}"]`);
    checks.ok(await waitPlaying(page, initialSong), 'switching back plays again');
    await settle(page, 300);
    await shot(page, 'ui-panels/desktop-music');

    // ── Files cannot be added in the browser ──
    const reacting = await dropFile(page);
    await page.waitForTimeout(300);
    checks.ok(
      reacting === 0 && (await page.evaluate(() => __thunes.registry.listSongs().length)) === songs.length && (await toastTexts(page)).length === 0,
      'dropping a file on the page does nothing: no overlay, no dropzone, no new song',
      `${reacting} ${await toastTexts(page)}`,
    );
    checks.ok(!/add your own|upload/i.test(await page.textContent('.drawer.music .panel')), 'the music drawer does not offer to add your own music');

    // ── Share ──
    await page.click('button[aria-label="Share scene"]');
    await page.waitForFunction(() => document.querySelector('.share-dialog input')?.value.startsWith('http'));
    const shareUrl = await page.inputValue('.share-dialog input');
    checks.ok(shareUrl.includes('#s='), 'share link carries the scene', shareUrl.slice(0, 80));
    checks.ok(
      (await page.textContent('.share-dialog__length')).startsWith(`${shareUrl.length.toLocaleString('en-US')} characters`),
      'share dialog shows the link length',
    );
    await page.click('.share-dialog__copy');
    await page.waitForTimeout(200);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    checks.ok(clip === shareUrl, 'Copy puts the link on the clipboard');
    await shot(page, 'ui-panels/desktop-share');
    await page.keyboard.press('Escape');
    checks.ok(!(await visible(page, '.share-dialog')), 'Escape closes the share dialog');

    // ── Scene drawer ──
    await page.click('.drawer.scene .pill__main');
    await settle(page);
    checks.ok(await visible(page, '.drawer.scene .panel') && !(await visible(page, '.drawer.music .panel')), 'scene drawer opens and closes the music drawer');
    const sceneDrawer = await page.evaluate(() => ({
      sections: [...document.querySelectorAll('.drawer.scene .section__title')].map((t) => t.textContent),
      groups: [...document.querySelectorAll('.drawer.scene .scene__group')].map((g) => g.textContent),
      swatches: [...document.querySelectorAll('.drawer.scene .swatch input[type="radio"]')].map((i) => i.value),
      colourInputs: document.querySelectorAll('.drawer.scene input[type="color"]').length,
    }));
    checks.ok(JSON.stringify(sceneDrawer.sections) === JSON.stringify(['Backdrop', 'Camera loop']), 'the scene drawer has the backdrop and the camera loop, nothing else', sceneDrawer.sections.join(','));
    checks.ok(JSON.stringify(sceneDrawer.groups) === JSON.stringify(['Places', 'Skies']) && sceneDrawer.swatches.length === 8 && sceneDrawer.colourInputs === 0, 'backdrops: four places and four skies, no gradients, solids or custom colour', sceneDrawer.swatches.join(','));
    await page.click('.drawer.scene label.swatch:has(input[value="polar"])');
    checks.ok((await state(page)).scene.background === 'polar', 'backdrop swatch sets the background');
    checks.ok(/Polar Glow/.test(await page.textContent('.drawer.scene .pill__meta')), 'pill summary names the backdrop');
    let scene = (await state(page)).scene;

    // A place: once the places are preloaded it is on screen in the same step, and the camera moves to its view.
    await page.waitForFunction(() => __thunes.stage.debug().backdrop.placesReady.length === 4, null, { timeout: 90000 }).catch(() => {});
    checks.ok((await page.evaluate(() => __thunes.stage.debug().backdrop.placesReady.length)) === 4, 'the four places are preloaded in the background');
    await page.click('.drawer.scene label.swatch:has(input[value="ocean"])');
    const ocean = await page.evaluate(() => ({ backdrop: __thunes.stage.debug().backdrop, floor: __thunes.stage.context.scene.getObjectByName('floor').visible }));
    checks.ok(ocean.backdrop.shown === 'ocean' && ocean.floor === false, 'a preloaded place is shown the moment it is chosen', JSON.stringify(ocean));
    await page.evaluate(() => __thunes.stage.backdropReady());
    await frames(page, 2);
    checks.ok((await state(page)).camera.position[2] > 20, 'choosing the ocean moves the camera to its side-on view', JSON.stringify((await state(page)).camera));
    checks.ok((await page.textContent('.drawer.scene .section__note')) === 'Ocean', 'the backdrop note names the place', await page.textContent('.drawer.scene .section__note'));
    await shot(page, 'ui-panels/desktop-scene-ocean');
    await page.click('.drawer.scene label.swatch:has(input[value="deepfield"])');
    await page.evaluate(() => __thunes.stage.backdropReady());
    await frames(page, 2);
    checks.ok(Math.abs((await state(page)).camera.position[2] - 7.5) < 1e-6 && (await page.evaluate(() => __thunes.stage.context.scene.getObjectByName('floor').visible)), 'leaving it returns the camera and the dance floor', JSON.stringify((await state(page)).camera));

    // Camera loop
    await page.click('.drawer.scene .scene__orbit');
    checks.ok((await state(page)).scene.cameraLoop === true, 'camera loop toggle on');
    const cam0 = await page.evaluate(() => __thunes.stage.getCameraPose().position);
    await page.waitForTimeout(600);
    const cam1 = await page.evaluate(() => __thunes.stage.getCameraPose().position);
    checks.ok(cam0.some((v, i) => Math.abs(v - cam1[i]) > 1e-3), 'camera orbits while the loop is on', `${cam0} → ${cam1}`);
    await page.focus('.drawer.scene .slider-row:has(label:text-is("Distance")) input');
    await page.keyboard.press('ArrowRight');
    checks.ok(Math.abs((await state(page)).scene.cameraLoopDistance - 8.1) < 1e-6, 'camera loop distance slider');
    await settle(page, 200);
    await shot(page, 'ui-panels/desktop-scene');
    await page.click('.drawer.scene .scene__orbit');
    checks.ok((await state(page)).scene.cameraLoop === false, 'camera loop toggle off');
    await page.click('.drawer.scene .scene__reset');
    scene = (await state(page)).scene;
    checks.ok(scene.background === 'lastlight' && scene.cameraLoopDistance === 8, 'Reset restores scene defaults', JSON.stringify(scene));
    await page.click('.toast .btn:text-is("Undo")');
    checks.ok((await state(page)).scene.background === 'deepfield', 'Undo after reset brings the settings back');

    // ── Save / My scenes ──
    await page.keyboard.press('Escape');
    await page.click('button[aria-label="Save scene"]');
    await page.waitForSelector('.save-dialog:not([hidden])');
    const covers = await page.$$eval('.save-dialog__img', (imgs) => imgs.map((i) => ({ src: i.src, w: i.naturalWidth, h: i.naturalHeight })));
    checks.ok(covers.length === 3 && covers.every((c) => c.src.startsWith('data:image/jpeg')), 'save dialog offers three JPEG covers');
    checks.ok(covers.every((c) => c.src.length < 200_000 && c.w === 400 && c.h === 225), 'covers are 400×225 and under 200 kB', covers.map((c) => `${c.w}x${c.h}:${c.src.length}`).join(' '));
    checks.ok(new Set(covers.map((c) => c.src)).size === 3, 'the three covers differ');
    checks.ok(await page.evaluate(() => document.activeElement?.closest('.save-dialog') !== null), 'focus is in the save dialog');
    await page.fill('.save-dialog input[type="text"]', '');
    checks.ok(await page.evaluate(() => document.querySelector('.save-dialog__save').disabled), 'Save is disabled with an empty name');
    await page.fill('.save-dialog input[type="text"]', 'E2E party');
    await page.click('.save-dialog__cover:nth-child(2)');
    await shot(page, 'ui-panels/desktop-save');
    await page.click('.save-dialog__save');
    const saved = await page.evaluate(() => __thunes.library.list());
    checks.ok(saved.length >= 1 && saved[0].title === 'E2E party', 'scene saved to the library');
    checks.ok(saved[0]?.thumbnail === covers[1].src, 'the chosen cover is saved');
    checks.ok((await state(page)).title === 'E2E party', 'store title updated');
    checks.ok(!(await visible(page, '.save-dialog')), 'save dialog closes');

    // Quota error is reported readably.
    await page.evaluate(() => {
      window.__realSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function () {
        const e = new Error('quota');
        e.name = 'QuotaExceededError';
        throw e;
      };
    });
    await page.click('button[aria-label="Save scene"]');
    await page.click('.save-dialog__save');
    const err = await page.textContent('.save-dialog__error');
    checks.ok(/Not enough browser storage/.test(err) && (await visible(page, '.save-dialog__error')), 'storage errors are shown readably', err);
    await page.evaluate(() => {
      Storage.prototype.setItem = window.__realSetItem;
    });
    await page.keyboard.press('Escape');

    await page.click('button[aria-label="My scenes"]');
    await page.waitForSelector('.library-dialog:not([hidden])');
    checks.ok((await page.textContent('.library-dialog__grid')).includes('E2E party'), 'My scenes lists the saved scene');
    checks.ok(/just now/.test(await page.textContent('.library-dialog__grid .card__meta')), 'relative date shown');
    await settle(page);
    await shot(page, 'ui-panels/desktop-library');
    await page.keyboard.press('Escape');

    // Reload: still there; open it.
    await page.reload();
    await waitForApp(page);
    await enter(page);
    await page.evaluate(() => __thunes.store.updateScene({ background: 'daydream' }));
    await page.click('button[aria-label="My scenes"]');
    await page.waitForSelector('.library-dialog:not([hidden])');
    checks.ok((await page.textContent('.library-dialog__grid')).includes('E2E party'), 'saved scene survives a reload');
    await page.click('.library-dialog__card');
    await page.waitForSelector('.modal--confirm:not([hidden])');
    checks.ok(/Open/.test(await page.textContent('.modal--confirm .modal__title')), 'opening asks first when the stage has dancers');
    await page.click('.modal--confirm .btn--primary');
    const loaded = await state(page);
    checks.ok(loaded.title === 'E2E party' && loaded.scene.background === 'deepfield', 'opening loads the saved scene');
    // Delete
    await page.click('button[aria-label="My scenes"]');
    await page.waitForSelector('.library-dialog:not([hidden])');
    await page.hover('.library-dialog__item');
    await page.click('.library-dialog__delete');
    await page.click('.modal--confirm .btn--danger');
    await page.waitForTimeout(100);
    checks.ok((await page.evaluate(() => __thunes.library.list().length)) === 0, 'delete removes the saved scene');
    checks.ok(await visible(page, '.library-dialog__empty'), 'empty state shown');
    await shot(page, 'ui-panels/desktop-library-empty');
    await page.click('.library-dialog .btn:has-text("Start a fresh stage")');
    await page.click('.modal--confirm .btn--danger');
    checks.ok((await state(page)).dancers.length === 0, '"Start a fresh stage" clears the dancers');
    await page.evaluate(() => __thunes.store.undo());

    // ── Share round trip, with a place as the backdrop ──
    await page.evaluate(() => __thunes.store.updateScene({ background: 'city' }));
    await page.click('button[aria-label="Share scene"]');
    await page.waitForFunction(() => document.querySelector('.share-dialog input')?.value.startsWith('http'));
    const url2 = await page.inputValue('.share-dialog input');
    const original = await page.evaluate(() => __thunes.store.getDocument());
    await page.keyboard.press('Escape');
    const other2 = await context.newPage();
    const problems2 = [];
    other2.on('console', (m) => m.type() === 'error' && problems2.push(m.text()));
    other2.on('pageerror', (e) => problems2.push(e.message));
    await other2.goto(url2);
    await waitForApp(other2);
    const opened = await other2.evaluate(() => __thunes.store.getDocument());
    const norm = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'number' ? Math.round(x * 1e4) / 1e4 : x));
    const diff = Object.keys(original).filter((k) => norm(original[k]) !== norm(opened[k]));
    checks.ok(diff.length === 0, 'share link opens the same document', diff.map((k) => `${k}: ${JSON.stringify(original[k])} vs ${JSON.stringify(opened[k])}`).join(' ; '));
    await other2.click('.splash__enter');
    await other2.waitForFunction(() => __thunes.store.getState().ui.entered);
    const sharedBackdrop = await other2.evaluate(async () => {
      await __thunes.stage.backdropReady();
      return __thunes.stage.debug().backdrop;
    });
    checks.ok(sharedBackdrop.shown === 'city', 'the shared page shows the place', JSON.stringify(sharedBackdrop));
    await other2.waitForTimeout(300);
    await shot(other2, 'ui-panels/desktop-shared');
    checks.ok(problems2.length === 0, 'no console errors on the shared page', problems2.join(' | '));
    await other2.close();
    await page.evaluate(() => __thunes.store.updateScene({ background: 'deepfield' }));

    // ── Keyboard only ──
    await page.evaluate(() => document.activeElement?.blur());
    checks.ok(await tabTo(page, '.drawer.music .pill__main'), 'Tab reaches the music pill');
    await page.keyboard.press('Enter');
    checks.ok(await visible(page, '.drawer.music .panel'), 'Enter opens the music drawer');
    const target = (await musicLists(page)).tracks.find((id) => id !== initialSong && id !== 'none');
    checks.ok(await tabTo(page, `.track[data-song="${target}"]`), 'Tab reaches a track');
    await page.keyboard.press('Enter');
    checks.ok((await state(page)).audio.songId === target, 'Enter on a track picks it');
    await page.keyboard.press('Escape');
    checks.ok(!(await visible(page, '.drawer.music .panel')), 'Escape closes the music drawer');
    checks.ok(await page.evaluate(() => document.activeElement?.matches('.drawer.music .pill__main')), 'focus returns to the pill');
    await page.click('.drawer.music .music__mute');
    checks.ok((await state(page)).audio.muted === true, 'pill mute button mutes');
    await page.click('.drawer.music .music__mute');
    checks.ok((await state(page)).audio.muted === false, 'pill mute button unmutes');
    await page.focus('.drawer.music .pill__main');
    checks.ok(await tabTo(page, '.drawer.scene .pill__main', 60, true), 'Shift+Tab reaches the scene pill');
    await page.keyboard.press('Enter');
    checks.ok(await tabTo(page, '.drawer.scene .swatch-grid input[type="radio"]'), 'Tab reaches the backdrop swatches');
    const bg0 = (await state(page)).scene.background;
    await page.keyboard.press('ArrowRight');
    checks.ok((await state(page)).scene.background !== bg0, 'arrow keys change the backdrop', `${bg0} → ${(await state(page)).scene.background}`);
    await page.keyboard.press('Escape');
    // Save dialog by keyboard.
    checks.ok(await tabTo(page, 'button[aria-label="Save scene"]', 80), 'Tab reaches Save');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.save-dialog:not([hidden])');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Keyboard scene');
    await page.keyboard.press('Enter');
    checks.ok((await page.evaluate(() => __thunes.library.list()[0]?.title)) === 'Keyboard scene', 'save by keyboard (type a name, Enter)');
    await page.evaluate(() => __thunes.library.remove(__thunes.library.list()[0].id));

    // Error state: a song that cannot be decoded.
    await page.evaluate(() => __thunes.registry.register({ songs: [{ id: 'library:broken', source: 'library', title: 'Broken Tape', url: 'data:audio/mpeg;base64,AAAAAAAA' }] }));
    await page.click('.drawer.music .pill__main');
    await showTrack(page, 'library:broken');
    await page.click('.track[data-song="library:broken"]');
    const failed = await page
      .waitForFunction(() => __thunes.audio.status.state === 'error', null, { timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    checks.ok(failed && (await visible(page, '.track.is-error')) && /could not play/.test(await page.textContent('.music__status')), 'unplayable song shows an error state', await page.textContent('.music__status'));
    await shot(page, 'ui-panels/desktop-music-error');
    await page.click(`.track[data-song="${initialSong}"]`);
    checks.ok(await waitPlaying(page, initialSong) && !(await visible(page, '.music__status')), 'picking another song clears the error');

    checks.ok(session.problems.length === 0, 'no console errors (desktop)', session.problems.join(' | '));
  } finally {
    await session.close();
  }
}

// ───────────────────────────────────────────────────────────────── Phone ──
async function phone() {
  console.log('\n— phone 390×844 (reduced motion)');
  const session = await openPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const { page } = session;
  try {
    await page.goto(server.url);
    await waitForApp(page);
    await enter(page);
    const songId = (await state(page)).audio.songId;
    checks.ok(await waitPlaying(page, songId, 30000), 'phone: song plays');
    checks.ok(
      await page.evaluate(() => !document.querySelector('.drawer.music .pill .levels')?.classList.contains('is-live')),
      'phone: level bars stay still with reduced motion',
    );
    checks.ok(await visible(page, '.drawer.music .pill__main') && (await visible(page, '.drawer.scene .pill__main')), 'phone: both pills visible');
    await page.click('.drawer.music .pill__main');
    await settle(page);
    checks.ok(await inViewport(page, '.drawer.music .panel'), 'phone: music sheet fits the screen');
    const other = await page.evaluate((id) => __thunes.registry.listSongs().find((s) => s.id !== id).id, songId);
    await showTrack(page, other);
    await page.click(`.track[data-song="${other}"]`);
    checks.ok(await waitPlaying(page, other), 'phone: picking a track plays it');
    await shot(page, 'ui-panels/phone-music');
    await page.click('.drawer.scene .pill__main').catch(async () => {
      await page.keyboard.press('Escape');
      await page.click('.drawer.scene .pill__main');
    });
    await settle(page);
    checks.ok(await inViewport(page, '.drawer.scene .panel') && !(await visible(page, '.drawer.music .panel')), 'phone: scene sheet replaces the music sheet');
    await page.click('.drawer.scene label.swatch:has(input[value="daydream"])');
    checks.ok((await state(page)).scene.background === 'daydream', 'phone: backdrop swatch');
    await shot(page, 'ui-panels/phone-scene');
    await page.keyboard.press('Escape');
    await page.evaluate(() => __thunes.store.updateUi({}));
    // Save and share dialogs fit.
    await page.evaluate(() => document.querySelector('.toolbar') && null);
    await page.evaluate(() => {
      // Open through the UI context the shell exposes via the toolbar buttons.
      document.querySelector('button[aria-label="Save scene"]').click();
    });
    await page.waitForSelector('.save-dialog:not([hidden])');
    await settle(page);
    checks.ok(await inViewport(page, '.save-dialog .modal__dialog'), 'phone: save dialog fits');
    await shot(page, 'ui-panels/phone-save');
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.querySelector('button[aria-label="Share scene"]').click());
    await page.waitForFunction(() => document.querySelector('.share-dialog input')?.value.startsWith('http'));
    checks.ok(await inViewport(page, '.share-dialog .modal__dialog'), 'phone: share dialog fits');
    await shot(page, 'ui-panels/phone-share');
    checks.ok(session.problems.length === 0, 'no console errors (phone)', session.problems.join(' | '));
  } finally {
    await session.close();
  }
}

try {
  await desktop();
  await phone();
} catch (error) {
  checks.ok(false, 'script crashed', error.stack || String(error));
} finally {
  await server.close();
}
process.exit(checks.summary() ? 0 : 1);
