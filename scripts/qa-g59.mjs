import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';
import { path, json } from './shared.mjs';
import { server } from './browser.mjs';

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
try {
  for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: {width:1440,height:900}, reducedMotion:'no-preference' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()); });
      await page.goto(site.origin);
      await page.locator('[data-lx-controls]').waitFor();
      await verify(page,'home');
      const choices = page.locator('[data-lx-select]');
      assert.equal(await choices.count(),3);
      await choices.nth(1).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-lx-panel]:not([hidden])').length===1 && !document.querySelector('[data-lx-panel="1"]').hidden);
      assert.equal(await choices.nth(1).getAttribute('aria-pressed'),'true');
      await choices.nth(1).press('ArrowRight');
      await page.waitForFunction(() => document.querySelectorAll('[data-lx-panel]:not([hidden])').length===1 && !document.querySelector('[data-lx-panel="2"]').hidden);
      await page.locator('[data-lx-motion]').click();
      assert.equal(await page.locator('body').getAttribute('data-lx-paused'),'');
      assert.equal(await page.locator('.lx-cable-0').evaluate(el=>getComputedStyle(el).animationPlayState),'paused');
      await page.screenshot({path:path(output,name+'-home.png')});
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
      await page.screenshot({path:path(output,name+'-archive.png')});
      await page.locator('nav a[href="#products"]').click();
      await verify(page,'products');
      await page.goBack();
      await verify(page,'projects');
      await page.locator('nav a[href="#contact"]').click();
      await verify(page,'contact');
      assert.equal(await page.locator('[data-contact-link]').count(),1);
      await page.locator('.header-mark').click();
      await verify(page,'home');
      assert.deepEqual(errors,[]);
      await page.close();
      for (const width of [320,390,768]) {
        const mobile = await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});
        await mobile.goto(site.origin);
        await mobile.locator('[data-lx-controls]').waitFor();
        await verify(mobile,'home');
        await mobile.locator('[data-lx-select="2"]').click();
        assert.equal(await mobile.locator('[data-lx-panel]:not([hidden])').count(),1);
        assert.equal(await mobile.locator('.lx-cable-0').evaluate(el=>getComputedStyle(el).animationName),'none');
        await mobile.screenshot({path:path(output,name+'-'+width+'.png')});
        await mobile.goto(site.origin+'/#projects');
        await verify(mobile,'projects');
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
} finally { await site.close(); }
