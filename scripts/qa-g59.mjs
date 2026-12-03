import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';
import { path, json } from './shared.mjs';
import { server, settled } from './browser.mjs';

// Capture evidence in Chromium: WebKit's screenshot helper injects inline styles under strict CSP.
const output = path('artifacts/g59');
await mkdir(output, { recursive: true });
const projects = await json(path('src/data/projects.json'));
const site = await server(path('dist'), { headers: {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
}});
async function verify(page, screen) {
  await page.waitForFunction(value => document.body.dataset.lxScreen === value, screen);
  const views = await page.locator('main > section:not([hidden])').count();
  assert.equal(views, 1, 'Only the current screen should be visible');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'Horizontal overflow');
}
async function captureMotion(page) {
  const selector = '[data-lx-panel][data-lx-transition]';
  const front = page.locator('.lx-foreground');
  assert.equal(await front.evaluate(node => getComputedStyle(node).pointerEvents), 'none');
  const wire = page.locator('.lx-front-wire');
  const pose = await wire.evaluate(node => getComputedStyle(node).transform);
  await page.waitForFunction(value => getComputedStyle(document.querySelector('.lx-front-wire')).transform !== value, pose);
  await page.evaluate(() => {
    document.querySelectorAll('[data-lx-select]')[1].click();
    for (const panel of document.querySelectorAll('[data-lx-panel][data-lx-transition]')) {
      for (const animation of panel.getAnimations({ subtree: true })) animation.pause();
    }
  });
  assert.equal(await page.locator(selector).count(), 2);
  assert.equal(await page.locator('[data-lx-transition=exiting]').evaluate(el => el.inert), true);
  for (const time of [0,100,200,300,450,650]) {
    const visibleArt = await page.locator(selector).evaluateAll((panels, time) => {
      for (const panel of panels) {
        for (const animation of panel.getAnimations({ subtree: true })) animation.currentTime = time;
      }
      return panels.map(panel => Number(getComputedStyle(panel.querySelector('[data-lx-layer=visual]')).opacity));
    }, time);
    if (time === 200) assert.ok(visibleArt.every(opacity => opacity > 0 && opacity < 1));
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
            window.sceneStillAssembling ||= document.querySelector('[data-lx-panel="0"] [data-lx-layer="visual"]')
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
      const choices = page.locator('[data-lx-select]');
      assert.equal(await choices.count(),3);
      if (name === 'chromium') await captureMotion(page);
      await choices.nth(1).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-lx-panel]:not([hidden])').length===1 && !document.querySelector('[data-lx-panel="1"]').hidden);
      assert.equal(await choices.nth(1).getAttribute('aria-pressed'),'true');
      await choices.nth(1).press('ArrowRight');
      await page.waitForFunction(() => document.querySelectorAll('[data-lx-panel]:not([hidden])').length===1 && !document.querySelector('[data-lx-panel="2"]').hidden);
      await page.locator('[data-lx-motion]').click();
      assert.equal(await page.locator('body').getAttribute('data-lx-paused'),'');
      assert.equal(await page.locator('.lx-cable-0').evaluate(el=>getComputedStyle(el).animationPlayState),'paused');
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
      assert.deepEqual(errors,[]);
      await page.close();
      for (const [width, height] of [[1920,1080],[1440,900],[1280,720],[768,1024],[390,844],[320,568]]) {
        const mobile = await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
        await mobile.goto(site.origin);
        await mobile.locator('[data-lx-controls]').waitFor();
        await verify(mobile,'home');
        const visual = await settled(mobile);
        assert.equal(visual.broken,0);
        assert.equal(visual.overflow,false);
        if (name === 'chromium') await mobile.screenshot({caret:'initial',path:path(output,name+'-'+width+'x'+height+'.png')});
        await mobile.locator('[data-lx-select="2"]').click();
        assert.equal(await mobile.locator('[data-lx-panel]:not([hidden])').count(),1);
        assert.equal(await mobile.locator('.lx-cable-0').evaluate(el=>getComputedStyle(el).animationName),'none');
        if (name === 'chromium') await mobile.screenshot({caret:'initial',path:path(output,name+'-archive-scene-'+width+'.png')});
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
      const nojs = await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844}});
      await nojs.goto(site.origin);
      assert.equal(await nojs.locator('#projects').isVisible(),true);
      assert.equal(await nojs.locator('#products').isVisible(),true);
      assert.equal(await nojs.locator('[data-contact-link]').isVisible(),true);
      await nojs.close();
      console.log(name + ': PASS');
    } finally { await browser.close(); }
  }
} finally { site.close(); }
