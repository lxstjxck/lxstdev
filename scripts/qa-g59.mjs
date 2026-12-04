import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';
import { path, json } from './shared.mjs';
import { server, settled } from './browser.mjs';
import { verifyCursor } from './qa-cursor.mjs';

// Capture evidence in Chromium: WebKit's screenshot helper injects inline styles under strict CSP.
const output = path('artifacts/g59-typography');
await mkdir(output, { recursive: true });
const projects = await json(path('src/data/projects.json'));
const fieldPath = '/art/backgrounds/field.webp';
const hasField = existsSync(path('public' + fieldPath));
const site = await server(path('dist'), { headers: {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
}});
async function verify(page, screen) {
  await page.waitForFunction(value => document.body.dataset.lxScreen === value, screen);
  const views = await page.locator('main > section:not([hidden])').count();
  assert.equal(views, 1, 'Only the current screen should be visible');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'Horizontal overflow');
}
async function verifyField(page) {
  const size = page.viewportSize();
  const field = page.locator('[data-lx-field]');
  assert.equal(await field.evaluate(node => getComputedStyle(node).pointerEvents), 'none');
  const title = page.locator('[data-lx-panel]:not([hidden]) h2');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
  });
  const box = await title.boundingBox();
  for (const [dx, dy] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
    await page.mouse.move(dx < 0 ? 1 : size.width - 2, dy < 0 ? 1 : size.height - 2);
    await page.waitForFunction(([dx,dy]) => {
      const field = document.querySelector('[data-lx-field]');
      const [x,y] = field.style.translate.split(' ').map(parseFloat);
      return x * dx > 32 && y * dy > 32;
    }, [dx,dy]);
    const bounds = await field.boundingBox();
    assert.ok(bounds.x <= 0 && bounds.y <= 0 && bounds.x + bounds.width >= size.width && bounds.y + bounds.height >= size.height,
      'Field exposed an edge near the pointer limit');
    assert.deepEqual(await title.boundingBox(),box);
  }
  await page.locator('html').dispatchEvent('pointerleave');
  await page.waitForFunction(() => document.querySelector('[data-lx-field]').style.translate === '0px');
}

async function captureMotion(page) {
  const selector = '[data-lx-panel][data-lx-transition]';
  await page.evaluate(() => {
    document.querySelectorAll('[data-lx-select]')[1].click();
    for (const panel of document.querySelectorAll('[data-lx-panel][data-lx-transition]')) {
      for (const animation of panel.getAnimations({ subtree: true })) animation.pause();
    }
  });
  assert.equal(await page.locator(selector).count(), 2);
  assert.equal(await page.locator('[data-lx-transition=exiting]').evaluate(el => el.inert), true);
  for (const time of [0,100,200,300,450,650]) {
    const visibleTitles = await page.locator(selector).evaluateAll((panels, time) => {
      for (const panel of panels) {
        for (const animation of panel.getAnimations({ subtree: true })) animation.currentTime = time;
      }
      return panels.map(panel => Number(getComputedStyle(panel.querySelector('[data-lx-layer=title]')).opacity));
    }, time);
    if (time === 200) assert.ok(visibleTitles.every(opacity => opacity > 0 && opacity < 1));
    await page.screenshot({caret:'initial',path:path(output,'transition-'+time+'ms.png')});
  }
  await page.evaluate(() => {
    const buttons = document.querySelectorAll('[data-lx-select]');
    for (const index of [2,0,1,2,0]) buttons[index].click();
  });
  await page.waitForFunction(() => document.querySelectorAll('[data-lx-panel]:not([hidden])').length === 1 && !document.querySelector('[data-lx-panel="0"]').hidden);
}

try {
  for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
    if (process.argv[2] && process.argv[2] !== name) continue;
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: {width:1440,height:900}, reducedMotion:'no-preference' });
      const errors = [];
      let fieldRequests = 0;
      page.on('request', request => {
        if (new URL(request.url()).pathname === fieldPath) fieldRequests++;
      });
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()); });
      await page.addInitScript(() => {
        window.brandFrames = { intro: [], wordmark: [] };
        window.sceneStillAssembling = false;
        new MutationObserver(() => {
          for (const [key, selector] of [
            ['intro', '.brand-intro:not([hidden]) [data-intro-text]'],
            ['wordmark', '[data-brand-type]:not([hidden])']
          ]) {
            const text = document.querySelector(selector)?.textContent;
            if (text && window.brandFrames[key].at(-1) !== text) window.brandFrames[key].push(text);
          }
          if (window.brandFrames.intro.length && document.querySelector('.brand-intro')?.hidden) {
            window.sceneStillAssembling ||= document.querySelector('[data-lx-panel="0"] [data-lx-layer="title"]')
              ?.getAnimations().some(animation => animation.playState === 'running') ?? false;
          }
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
      });
      await page.goto(site.origin);
      await page.locator('.header-mark[data-complete]').waitFor();
      assert.equal(await page.evaluate(() => window.sceneStillAssembling), true);
      const brand = await page.evaluate(() => window.brandFrames);
      for (const frames of Object.values(brand)) {
        assert.ok(frames.some(text => text.length < 6));
        assert.equal(frames.at(-1), 'LXST / DEV');
      }
      assert.ok(await page.locator('.mark-caret').evaluate(node => node.getAnimations().some(animation => animation.animationName === 'caret-pulse')));
      await page.reload();
      await page.locator('.header-mark[data-complete]').waitFor();
      assert.deepEqual(await page.evaluate(() => window.brandFrames.intro),[]);
      await page.locator('.brand-intro').waitFor({state:'hidden'});
      await page.locator('[data-lx-controls]').waitFor();
      await verify(page,'home');
      const initialFieldRequests = fieldRequests;
      assert.equal(await page.locator('[data-lx-field]').evaluate((node, url) => {
        const image = getComputedStyle(node).backgroundImage;
        return url ? image.includes(url) : image === 'none';
      }, hasField ? fieldPath : null), true);
      assert.ok(hasField ? initialFieldRequests > 0 : initialFieldRequests === 0);
      const choices = page.locator('[data-lx-select]');
      assert.equal(await choices.count(),3);
      if (name === 'chromium') {
        await verifyField(page);
        await captureMotion(page);
      }
      await choices.nth(1).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-lx-panel]:not([hidden])').length===1 && !document.querySelector('[data-lx-panel="1"]').hidden);
      assert.equal(await choices.nth(1).getAttribute('aria-pressed'),'true');
      await choices.nth(1).press('ArrowRight');
      await page.waitForFunction(() => document.querySelectorAll('[data-lx-panel]:not([hidden])').length===1 && !document.querySelector('[data-lx-panel="2"]').hidden);
      await page.locator('[data-lx-motion]').click();
      assert.equal(await page.locator('body').getAttribute('data-lx-paused'),'');
      assert.equal(await page.locator('[data-lx-field]').evaluate(el=>getComputedStyle(el).translate),'0px');
      if (name === 'chromium') await page.screenshot({caret:'initial',path:path(output,name+'-home.png')});
      await page.locator('nav a[href="#projects"]').click();
      await verify(page,'projects');
      assert.equal(await page.locator('.project:not([hidden])').count(),projects.length);
      const filter = page.locator('[data-filter]:not([data-filter=""])').first();
      const category = await filter.getAttribute('data-filter');
      await filter.click();
      await page.waitForFunction(cat => [...document.querySelectorAll('.project:not([hidden])')].every(el=>el.dataset.category===cat),category);
      assert.equal(await page.locator('.project:not([hidden])').count(),projects.filter(p=>p.category===category).length);
      await page.locator('.project:not([hidden]) [data-gallery-button]').first().click();
      await page.locator('dialog[open]').waitFor();
      await page.locator('.gallery-stage img').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({state:'hidden'});
      await page.locator('[data-filter=""]').click();
      await page.waitForFunction(n => document.querySelectorAll('.project:not([hidden])').length===n,projects.length);
      await page.evaluate(async () => {
        const archive = document.querySelector('#projects');
        await Promise.allSettled(archive.getAnimations({subtree:true}).map(animation => animation.finished));
      });
      if (name === 'chromium') await page.screenshot({caret:'initial',path:path(output,name+'-archive.png')});
      const list = page.locator('[data-view="list"]');
      await list.click();
      assert.equal(await page.locator('.project-grid').getAttribute('data-layout'), 'list');
      if (name === 'chromium') {
        for (const project of projects) {
          const card = page.locator('#project-' + project.slug);
          const demo = new URL(await card.locator('a.project-link').getAttribute('href'));
          assert.equal(demo.protocol, 'https:');
          await card.locator('[data-gallery-button]').click();
          const dialog = page.locator('dialog[open]');
          await dialog.waitFor();
          assert.equal(await dialog.locator('h2').textContent(), await card.locator('[data-project-title]').textContent());
          for (const control of await dialog.locator('[data-gallery-image]').all()) {
            const src = await control.getAttribute('data-gallery-image');
            await control.click();
            await page.waitForFunction(src => [...document.querySelectorAll('.gallery-stage img')].some(img =>
              img.getAttribute('src') === src && img.complete && img.naturalWidth > 0), src);
          }
          await page.keyboard.press('Escape');
          await dialog.waitFor({state:'hidden'});
        }
      }
      await page.locator('nav a[href="#products"]').click();
      await verify(page,'products');
      await page.goBack();
      await verify(page,'projects');
      await page.locator('nav a[href="#contact"]').click();
      await verify(page,'contact');
      assert.equal(await page.locator('[data-contact-link]').count(),1);
      await page.evaluate(() => document.addEventListener('click', event => {
        const link = event.target.closest('a[href^="mailto:"]');
        if (link) {
          document.body.dataset.testDraft = link.href;
          event.preventDefault();
        }
      }, true));
      const form = page.locator('[data-contact-form]');
      await form.locator('input').first().fill('QA LXST');
      const email = form.locator('input[type=email]');
      const note = form.locator('textarea');
      await email.fill('invalid');
      await note.fill('Release test');
      await form.locator('[type=submit]').click();
      assert.equal(await email.evaluate(input => input.validity.typeMismatch), true);
      assert.equal(await page.locator('body').getAttribute('data-test-draft'), null);
      await email.fill('qa@example.test');
      await note.fill('   ');
      await form.locator('[type=submit]').click();
      assert.equal(await note.evaluate(input => input === document.activeElement), true);
      await note.fill('Release test');
      await form.locator('[type=submit]').click();
      const draft = new URL(await page.locator('body').getAttribute('data-test-draft'));
      assert.equal(draft.pathname, 'lxstjack@gmail.com');
      assert.match(draft.searchParams.get('body'), /qa@example\.test[\s\S]+Release test/);
      await page.locator('.header-mark').click();
      await verify(page,'home');
      assert.equal(fieldRequests, initialFieldRequests, 'Navigation re-requested the shared field');
      assert.deepEqual(errors,[]);
      await page.close();
      for (const [width, height] of [[1920,1080],[1440,900],[1280,720],[768,1024],[390,844],[320,568]]) {
        const mobile = await browser.newPage({viewport:{width,height},reducedMotion:'reduce',hasTouch: width < 500});
        await mobile.goto(site.origin);
        await mobile.locator('[data-lx-controls]').waitFor();
        await verify(mobile,'home');
        const visual = await settled(mobile);
        assert.equal(visual.broken,0);
        assert.equal(visual.overflow,false);
        const stageBox = await mobile.locator('.lx-stage').boundingBox();
        for (const [index, slug] of ['overlay','planner','archive'].entries()) {
          await mobile.locator('[data-lx-select]').nth(index).click();
          const scene = mobile.locator('[data-lx-panel]:not([hidden])');
          assert.equal(await scene.count(),1);
          assert.equal(await scene.getAttribute('data-lx-panel'),String(index));
          const heading = scene.locator('h2 span');
          const title = await heading.boundingBox();
          const lines = await heading.evaluate(node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return range.getClientRects().length;
          });
          assert.equal(lines, index === 1 ? 1 : 2, slug + ' title wrapping at ' + width);
          if (width >= 1280 || width === 390) {
            const stage = await mobile.locator('.lx-stage').boundingBox();
            assert.ok(Math.abs(stage.y - stageBox.y) < 2 && Math.abs(stage.height - stageBox.height) < 2, slug + ' moved the frame at ' + width);
            const foot = await mobile.locator('.lx-stage-foot').boundingBox();
            assert.ok(foot.y + foot.height <= height + 1, slug + ' footer outside viewport at ' + width);
          }
          assert.ok(title.x >= -1 && title.x + title.width <= width + 1, slug + ' title overflow at ' + width);
          assert.equal(await scene.locator('img,svg:not(a svg)').count(),0);
          if (width < 500) await mobile.mouse.move(width - 1, height - 1);
          assert.equal(await mobile.locator('[data-lx-field]').evaluate(el => el.style.translate), '');
          if (name === 'chromium') {
            await mobile.mouse.move(2, 2);
            await mobile.screenshot({caret:'initial', animations:'disabled', path:path(output,slug+'-'+width+'x'+height+'.png')});
          }
        }
        if (width === 320) {
          await mobile.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
          for (const button of await mobile.locator('[data-lx-select]').all()) {
            await button.click();
            assert.ok(await mobile.locator('[data-lx-panel]:not([hidden]) h2 span').evaluate(node => {
              const range = document.createRange();
              range.selectNodeContents(node);
              return [...range.getClientRects()].every(rect => rect.left >= -1 && rect.right <= innerWidth + 1);
            }), 'Text clipped at 320px / 200%');
          }
        }
        await mobile.goto(site.origin+'/#projects');
        await verify(mobile,'projects');
        if (width === 390) {
          const menu = mobile.locator('[data-nav-toggle]');
          await menu.click();
          assert.equal(await menu.getAttribute('aria-expanded'), 'true');
          await mobile.locator('nav a[href="#contact"]').click();
          await verify(mobile, 'contact');
          assert.equal(await menu.getAttribute('aria-expanded'), 'false');
        }
        await mobile.close();
      }
      if (name === 'chromium') {
        const touch = await browser.newPage({ viewport: { width:390, height:844 }, hasTouch: true, isMobile: true });
        await touch.goto(site.origin+'/#top');
        await touch.locator('[data-lx-controls]').waitFor();
        assert.equal(await touch.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
        await touch.touchscreen.tap(370, 310);
        await touch.mouse.move(380, 810);
        assert.match(await touch.locator('[data-lx-field]').evaluate(el => getComputedStyle(el).translate), /^(?:none|0px(?: 0px)?)$/);
        await touch.close();
      }
      const nojs = await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844}});
      await nojs.goto(site.origin);
      assert.equal(await nojs.locator('#projects').isVisible(),true);
      assert.equal(await nojs.locator('#products').isVisible(),true);
      assert.equal(await nojs.locator('[data-contact-link]').isVisible(),true);
      await nojs.close();
      if (name === 'chromium') await verifyCursor(browser, site.origin);
      console.log(name + ': PASS');
    } finally { await browser.close(); }
  }
} finally { site.close(); }
