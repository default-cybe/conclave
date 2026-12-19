// Run with Bun, installed playwright-core, Chromium and ffmpeg. No web mock or request interception.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { until } from '../packages/core/test/engine/harness';
import { surfaceHub } from '../packages/server/test/fixtures/surface-compositions';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const mode = Bun.argv[2];
assert(mode === 'media' || mode === 'ui', 'Usage: bun scripts/surface-browser.ts media|ui');
assert(Bun.which('ffmpeg'), 'Put the installed ffmpeg on PATH');
const webDir = resolve(process.env.SURFACE_WEB_DIR || 'packages/web/dist');
assert(await Bun.file(join(webDir, 'index.html')).exists(), 'Build the real web app first');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const hub = await surfaceHub(webDir);
  const { t, specs, request, owner, url } = hub;
  const store = t.engine.surfaces;
  try {
    assert.equal((await request('me', { next: { look: 'next', adaptiveUi: true } }, 'PATCH')).status, 200);
    const errors: string[] = [];
    async function open(id: string, sid: string, phone = false, theme = 'light') {
      const page = await browser.newPage({
        viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        hasTouch: phone, isMobile: phone, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block',
      });
      page.setDefaultTimeout(10000);
      page.on('pageerror', (error: Error) => errors.push(error.message));
      await page.addInitScript(({ token, origin, theme }) => {
        if (location.origin !== origin || window !== window.top) return;
        localStorage.setItem('conclave.connection', JSON.stringify({ baseUrl: origin, token }));
        localStorage.setItem('conclave.appearance', JSON.stringify({ theme }));
      }, { token: owner, origin: url, theme });
      await page.goto(`${url}/s/${id}`);
      await page.getByText(specs[sid].need!, { exact: true }).first().waitFor().catch(async (error: Error) => {
        console.error(new URL(page.url()).pathname, errors, (await page.locator('body').innerText()).slice(0, 900));
        throw error;
      });
      return page;
    }
    async function media() {
      for (const sid of ['photo', 'video']) {
        const id = await hub.session();
        const before = t.requests.length;
        const approvals = t.approvals.length;
        await hub.offer(id, specs[sid]);
        const path = 'sessions/' + id;
        assert.equal((await request(path + '/surface-offers/' + sid, { accept: true, baseRevision: store.snapshot(id).offerRevision })).status, 200);
        assert(await until(() => t.requests.length === before + 4 && !t.engine.runnerFor(id).busy));
        const state = () => store.snapshot(id).surfaces[0];
        const route = path + '/surfaces/' + sid;
        const change = sid === 'photo' ? { field: 'saturation', value: 0 } : { field: 'trim', value: [0.5, 2] };
        const write = async (body: object) => {
          const r = await request(route + '/input', { baseRevision: state().revision, ...body });
          assert.equal(r.status, 200, await r.text());
        };
        await write({ changes: [change] });
        assert.equal(t.approvals.length, approvals);
        assert.equal(state().dataModel.result, undefined);
        const revision = state().revision;
        await write({ invoke: 'apply' });
        assert.equal(t.approvals.length, approvals + 1);
        assert.match(t.approvals[approvals], sid === 'photo' ? /eq=saturation=0:contrast=1/ : /-ss 0.5 -to 2/);
        const retry = await request(route + '/input', { baseRevision: revision, invoke: 'apply' });
        assert.equal(retry.status, 409);
        assert.equal(t.approvals.length, approvals + 1);
        const result = state().dataModel.result as { asset: string };
        assert.match(result.asset, /^sfr_/);
        const page = await browser.newPage();
        await page.goto(url);
        const values = await page.evaluate(async ({ route, asset, owner, sid }) => {
          const read = async (name: string) => {
            const path = `/api/${route}/assets/${name}`;
            if ((await fetch(path)).ok) throw Error('Public media');
            const r = await fetch(path, { headers: { authorization: `Bearer ${owner}` } });
            if (!r.ok || !r.headers.get('cache-control')?.includes('no-store')) throw Error('Expected private asset');
            const blob = await r.blob();
            if (sid === 'video') {
              const video = document.createElement('video');
              video.src = URL.createObjectURL(blob);
              try {
                await new Promise<void>((resolve, reject) => {
                  video.onloadeddata = () => resolve();
                  video.onerror = () => reject(Error('Cannot decode video'));
                });
                return video.duration;
              } finally { URL.revokeObjectURL(video.src); }
            }
            const image = await createImageBitmap(blob);
            const ctx = document.createElement('canvas').getContext('2d')!;
            ctx.drawImage(image, 0, 0, 100, 100);
            const pixels = ctx.getImageData(0, 0, 100, 100).data;
            let chroma = 0;
            for (let i = 0; i < pixels.length; i += 4) chroma = Math.max(chroma, Math.abs(pixels[i] - pixels[i + 2]));
            return chroma;
          };
          return [await read('src'), await read(asset)];
        }, { route, asset: result.asset, owner, sid });
        await page.close();
        if (sid === 'photo') assert(values[0] > 100 && values[1] < 5, `Expected desaturation: ${values}`);
        else assert(values[0] > 3 && Math.abs(values[1] - 1.5) < 0.06, `Expected trimmed duration: ${values}`);
        assert.equal(t.requests.length, before + 4);
        console.log(sid, sid === 'photo' ? 'peak red-blue difference' : 'seconds', values);
      }
    }
    async function photos() {
      for (const phone of [false, true]) for (const theme of ['light', 'dark']) {
        const id = await hub.session();
        const before = t.requests.length;
        const approvals = t.approvals.length;
        await hub.offer(id, specs.photo, true);
        const page = await open(id, 'photo', phone, theme);
        const button = (name: RegExp) => page.getByRole('button', { name });
        const state = () => store.snapshot(id).surfaces[0];
        const slider = page.getByRole('slider', { name: 'Saturation', exact: true });
        await button(/^Dismiss$/).click();
        assert(await until(() => !store.snapshot(id).offers.length));
        assert.equal(state(), undefined);
        assert.equal(t.requests.length, before + 2);
        await button(/^Reopen suggestion:/).click();
        await button(/^Accept controls$/).waitFor();
        assert.equal(store.snapshot(id).accepted, undefined);
        assert.equal(t.requests.length, before + 2);
        await button(/^Dismiss$/).click();
        assert(await until(() => !store.snapshot(id).offers.length));
        await hub.offer(id, specs.photo, false, 'Show controls. ' + specs.photo.need);
        await button(/^Accept controls$/).click();
        await slider.waitFor();
        assert(await until(() => !t.engine.runnerFor(id).busy && t.requests.length === before + 6));
        const after = page.getByRole('img', { name: 'After', exact: true });
        const ready = () => page.waitForFunction(() => document.querySelector<HTMLCanvasElement>('canvas[aria-label="After"]')?.width === 512).catch(async (error: Error) => {
          console.error(errors, await page.locator('[data-kit="Compare"]').innerText());
          throw error;
        });
        await ready();
        const filter = () => after.evaluate((node: Element) => getComputedStyle(node).filter);
        const initial = await filter();
        console.log('preview ready', initial);
        await slider.fill('95');
        assert.equal(await slider.inputValue(), '95');
        await page.waitForFunction((initial: string) => {
          const preview = document.querySelector('canvas[aria-label="After"]');
          return preview && getComputedStyle(preview).filter !== initial;
        }, initial);
        assert(await until(() => state().dataModel.saturation === 95));
        assert.equal(t.approvals.length, approvals);
        assert.equal(t.requests.length, before + 6);
        await page.reload();
        await slider.waitFor();
        await ready();
        assert.equal(await slider.inputValue(), '95');
        assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (process.env.SURFACE_SHOTS) await page.screenshot({ path: join(process.env.SURFACE_SHOTS, `${phone ? 'phone' : 'desktop'}-${theme}.png`) });
        const apply = button(/^Apply$/);
        await apply.scrollIntoViewIfNeeded();
        const colors = () => apply.evaluate((el: HTMLElement) => {
          const style = getComputedStyle(el);
          return [style.color, style.backgroundColor];
        });
        await page.mouse.move(1, 1);
        const idle = await colors();
        await apply.hover();
        assert(await apply.evaluate((el: HTMLElement) => el.matches(':hover')));
        assert.deepEqual(await colors(), idle, 'Keep the primary color pair on hover');
        if (process.env.SURFACE_SHOTS) await page.screenshot({ path: join(process.env.SURFACE_SHOTS, `${phone ? 'phone' : 'desktop'}-${theme}-apply.png`) });
        const jump = button(/^Jump to latest$/);
        if (await jump.isVisible()) {
          const log = await page.getByRole('log', { name: 'Transcript' }).boundingBox();
          assert((await jump.boundingBox()).y >= log.y + log.height, 'Navigation overlaps controls');
        }
        await apply.click();
        assert(await until(() => !!state().dataModel.result));
        assert.equal(t.approvals.length, approvals + 1);
        assert.match(t.approvals[approvals], /eq=saturation=0.95/);
        const download = page.getByRole('link', { name: 'Download result.png' });
        await download.waitFor();
        await page.reload();
        await download.waitFor();
        assert.match(await download.getAttribute('href'), /^blob:/);
        const reset = button(/^Reset Saturation$/);
        assert(await reset.isEnabled());
        await reset.click();
        assert(await until(() => state().dataModel.saturation === 100));
        await page.getByText(/saturation: 95 · contrast: 100/).waitFor();
        const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
        assert.equal(file.suggestedFilename(), 'photo-result.png');
        assert.deepEqual(await Bun.file(await file.path()).bytes(), new Uint8Array((await store.asset(id,'photo',state().exports!.result!.asset)).bytes));
        if (process.env.SURFACE_SHOTS) await page.screenshot({ path: join(process.env.SURFACE_SHOTS, `${phone ? 'phone' : 'desktop'}-${theme}-export.png`) });
        const name = `Snow ${theme} ${phone ? 'phone' : 'desktop'}`;
        await page.getByRole('region', { name: specs.photo.title }).getByRole('button', { name: 'Pin', exact: true }).click();
        const review = page.getByRole('dialog', { name: 'Pin controls' });
        assert.match(await review.innerText(), /without asking again until you unpin/);
        await review.getByLabel('Template name').fill(name);
        await review.getByLabel('color.label').fill('Color intensity');
        if (process.env.SURFACE_SHOTS) await page.screenshot({ path: join(process.env.SURFACE_SHOTS, `${phone ? 'phone' : 'desktop'}-${theme}-pin.png`) });
        await review.getByText('Full saved structure').click();
        const preview = JSON.parse(await review.locator('pre').innerText());
        assert.deepEqual(preview.spec.dataModel, {});
        assert(!preview.spec.runs && !preview.spec.assets);
        await review.getByRole('button', { name: 'Save and pin' }).click();
        assert(await until(() => store.templates().some(t => t.name === name && t.pinned)));
        const template = store.templates().find(t => t.name === name)!;
        assert.deepEqual(template.spec, preview.spec);
        assert.equal(template.spec.components?.find(c => c.id === 'color')?.label, 'Color intensity');
        assert.equal(state().spec.components?.find(c => c.id === 'color')?.label, 'Saturation');
        await page.getByText(/^Saved controls \(/).click();
        const row = page.getByTitle(name, { exact: true }).locator('..');
        await row.getByRole('button', { name: 'Reuse' }).click();
        await page.waitForFunction((id: string) => Array.from(document.querySelectorAll('textarea, [contenteditable]')).some(el =>
          (el instanceof HTMLTextAreaElement ? el.value : el.textContent)?.includes(id)), template.id);
        await row.getByRole('button', { name: 'Unpin' }).click();
        assert(await until(() => store.templates().some(t => t.id === template.id && !t.pinned)));
        assert.equal(t.requests.length, before + 6);
        await page.close();
        console.log(phone ? 'phone' : 'desktop', theme, 'dismiss, accept, preview, commit, restore, Apply, pin, reuse, unpin', idle);
      }
    }
    async function reviewRegressions() {
      const id = await hub.session();
      const state = () => store.snapshot(id);
      await hub.offer(id, { ...specs.glossary, fields: {} });
      const page = await open(id, 'glossary', true, 'dark');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Accept controls').click();
      await button('Cancel request').waitFor();
      assert(await until(() => !!state().accepted && !t.engine.runnerFor(id).busy));
      await page.reload();
      await button('Cancel request').click();
      assert(await until(() => !state().accepted));
      const glossary = structuredClone(specs.glossary);
      glossary.fields.term = { type:'string', maxLength: 20000, writable:true };
      await hub.offer(id, glossary, false, 'Show controls. ' + specs.glossary.need);
      await button('Accept controls').click();
      await page.getByText('Visible controls', { exact: true }).click();
      await page.getByRole('checkbox', {name:'Translation'}).click();
      assert(await until(() => state().surfaces[0]?.layout?.hidden?.includes('edit') === true));
      await page.getByRole('textbox', { name:'Translation' }).waitFor({state:'hidden'});
      const before = t.requests.length;
      const prompt = page.waitForEvent('dialog');
      const click = button('Apply').click();
      const review = await prompt;
      assert.match(review.message(), /including hidden controls/);
      assert.match(review.message(), /"term": "Nieve"/);
      await review.dismiss();
      await click;
      assert.equal(t.requests.length,before);
      await page.getByRole('checkbox', { name:'Translation' }).click();
      const translation = page.getByRole('textbox', { name:'Translation' });
      await translation.fill('<'.repeat(700));
      assert(await until(() => state().surfaces[0].dataModel.term === '<'.repeat(700)));
      await button('Apply').click();
      await page.getByText(/Shorten these values/).waitFor();
      assert.equal(t.requests.length,before);
      const term = 'x'.repeat(556) + 'PRINT ONLY AFTER REVIEW';
      await translation.fill(term);
      assert(await until(() => state().surfaces[0].dataModel.term === term));
      await page.reload();
      assert.equal(await translation.inputValue(),term);
      hub.reply('Received the submitted translation.');
      const confirm = page.waitForEvent('dialog');
      const apply = button('Apply').click();
      const dialog = await confirm;
      assert(dialog.message().includes(term));
      await dialog.accept();
      await apply;
      assert(await until(() => t.requests.length === before + 1 && !t.engine.runnerFor(id).busy));
      const blocks = JSON.parse(t.requests.at(-1)!).messages.at(-1).content;
      const note = blocks.find((b: {text?: string}) => b.text?.includes('owner pressed apply')).text;
      assert.deepEqual(JSON.parse(note.split('<untrusted_surface>')[1].split('</untrusted_surface>')[0]), { term, language:'es' });
      await page.close();
      console.log('Invalid creation cancelled after reload; hidden submit reviewed and declined; oversized blocked; full submit verified', term.length);

      const photo = await hub.session();
      await hub.offer(photo, specs.photo);
      const editor = await open(photo, 'photo');
      await editor.getByRole('button', { name:'Accept controls' }).click();
      const slider = editor.getByRole('slider', { name: 'Saturation', exact:true });
      await slider.waitFor();
      await slider.scrollIntoViewIfNeeded();
      const box = await slider.boundingBox();
      const snapshot = () => store.snapshot(photo).surfaces[0]!;
      for (const gesture of ['drag','debounce']) {
        const baseRevision = snapshot().revision;
        if (gesture === 'drag') {
          await editor.mouse.move(box.x + box.width * .25, box.y + box.height / 2);
          await editor.mouse.down();
        } else {
          await editor.clock.install();
          await editor.clock.pauseAt(new Date(Date.now() + 1000));
          await slider.press('ArrowRight');
        }
        assert.notEqual(await slider.inputValue(), '100');
        store.layout(photo,'photo',{baseRevision,labels:{contrast:gesture}});
        const changed = editor.getByRole('slider',{name:gesture,exact:true});
        if (gesture === 'debounce') {
          // Allow socket delivery before advancing past the shell refresh (80 ms), not the commit (150 ms).
          await editor.evaluate(() => fetch(location.href, { method:'HEAD' }).then(() => undefined));
          await editor.clock.runFor(100);
        }
        await changed.waitFor();
        if (gesture === 'drag') await editor.mouse.up();
        else await editor.clock.resume();
        await editor.getByText(/Controls changed\. Review/).waitFor();
        assert.equal(snapshot().dataModel.saturation,100);
        assert.equal(snapshot().revision,baseRevision + 1);
        await editor.getByRole('button',{name:'Refresh controls'}).click();
      }
      await editor.close();
      console.log('Concurrent edits rejected during drag and debounce');
    }
    async function otherCompositions() {
      for (const sid of ['video', 'board', 'build', 'budget', 'glossary']) {
        const id = await hub.session();
        const before = t.requests.length;
        await hub.offer(id, specs[sid]);
        const page = await open(id, sid);
        await page.getByRole('button', { name: 'Accept controls' }).click();
        if (sid === 'board') await page.getByRole('button', { name: /Open controls: Evidence review/ }).click();
        const model = () => store.snapshot(id).surfaces[0].dataModel;
        if (sid === 'video') {
          const video = page.locator('[data-kit="Video"] video');
          await video.waitFor();
          await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('[data-kit="Video"] video')?.duration ?? 0) > 3);
          const start = page.getByRole('slider', { name: 'Keep interval Start' });
          await start.fill('0.1');
          assert.equal(await start.inputValue(), '0.1');
          assert(await until(() => (model().trim as number[])[0] === 0.1));
          console.log('video trim', model().trim, await video.evaluate((el: HTMLVideoElement) => el.currentTime));
          // Metadata can arrive while Suspense still holds the player off-DOM.
          await page.locator('[data-kit="Video"]').getByText('0.10 – 3.00 s', { exact: true }).waitFor();
          await page.waitForFunction(() => {
            const el = document.querySelector<HTMLVideoElement>('[data-kit="Video"] video');
            return el && el.paused && !el.seeking && el.currentTime === 0.1;
          });
          await video.evaluate((el: HTMLVideoElement) => el.play());
          await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('[data-kit="Video"] video')?.currentTime ?? 0) > 0.1);
          await video.evaluate((el: HTMLVideoElement) => el.pause());
        } else if (sid === 'board') {
          const board = page.locator('[data-kit="Board"]');
          await board.getByText('Filename review', { exact: true }).waitFor();
          const lane = board.getByRole('combobox', { name: 'Lane' });
          if (await lane.isVisible()) await lane.selectOption('open');
          await board.getByText('Missing trace', { exact: true }).waitFor();
          await page.locator('[data-kit="Graph"]').waitFor();
          await page.getByRole('switch', { name: /Show proposed chain/ }).click();
          await page.locator('[data-kit="Graph"]').waitFor({ state: 'hidden' });
          assert(await until(() => model().chain === false));
        } else if (sid === 'build') {
          await page.locator('[data-kit="Progress"]').waitFor();
          await page.getByRole('switch', { name: /Pause log/ }).click();
          assert(await until(() => model().paused === true));
        } else if (sid === 'budget') {
          await page.locator('[data-kit="Chart"]').waitFor();
          const amount = page.getByRole('spinbutton', { name: /Monthly target/ });
          await amount.fill('525');
          await amount.blur();
          await page.locator('[data-kit="Metric"]').getByText(/525/).first().waitFor();
          assert(await until(() => model().target === 525));
        } else {
          await page.getByRole('textbox', { name: /Translation/ }).fill('Neige');
          await page.locator('[data-kit="Text"]').getByText('Neige').waitFor();
          assert(await until(() => model().term === 'Neige'));
        }
        assert.equal(t.requests.length, before + 4);
        await page.close();
        console.log(sid, 'render and live edit');
      }
    }
    if (mode === 'media') await media();
    else {
      await reviewRegressions();
      await otherCompositions();
      await photos();
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(t.rejected, []);
  } finally { await hub.close(); }
} finally { await browser.close(); }
