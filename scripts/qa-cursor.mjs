import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { path } from './shared.mjs';

export async function verifyCursor(browser, origin) {
  const output = path('artifacts/g59-cursor');
  await mkdir(output, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('response', response => { if (response.status() >= 400) problems.push(response.url()); });
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  await page.addInitScript(() => {
    window.cursorDraw = { strokes: 0, peak: 0, clears: 0 };
    const proto = CanvasRenderingContext2D.prototype;
    const methodClear = proto.clearRect;
    const methodStroke = proto.stroke;
    proto.clearRect = function (...args) {
      window.cursorDraw.strokes = 0;
      window.cursorDraw.clears++;
      return methodClear.apply(this, args);
    };
    proto.stroke = function (...args) {
      const meter = window.cursorDraw;
      meter.peak = Math.max(meter.peak, ++meter.strokes);
      return methodStroke.apply(this, args);
    };
  });

  const trail = page.locator('[data-cursor-trail]');
  const light = page.locator('[data-cursor-light]');
  const snap = label => page.screenshot({ path: path(output, label + '.png'), caret: 'initial', scale: 'css' });
  async function empty() {
    await trail.waitFor({ state: 'hidden' });
    await light.waitFor({ state: 'hidden' });
  }
  async function navigate(screen) {
    await page.locator(`header nav a[href="#${screen}"]`).click();
    await page.waitForFunction(value => document.body.dataset.lxScreen === value, screen);
    await page.evaluate(async () => { await Promise.allSettled(document.getAnimations().map(animation => animation.finished)); });
  }
  async function sweep(x1, y1, x2, y2, steps = 18) {
    await page.mouse.move(x1, y1);
    await page.mouse.move(x2, y2, { steps });
    await trail.waitFor();
  }
  try {
    await page.goto(origin + '/#top');
    await page.locator('[data-lx-controls]').waitFor();
    assert.equal(await trail.count(), 1);
    assert.equal(await trail.getAttribute('aria-hidden'), 'true');
    assert.equal(await trail.evaluate(node => getComputedStyle(node).pointerEvents), 'none');
    await empty();
    await page.mouse.move(63, 41);
    await light.waitFor();
    assert.equal(await trail.isVisible(), false);
    await snap('01-still');
    for (let x = 64; x <= 68; x++) await page.mouse.move(x, 41);
    await trail.waitFor();
    for (const [index, title, tone] of [[0,'overlay','graphite'],[1,'planner','silver'],[2,'archive','graphite']]) {
      await page.locator('[data-lx-select]').nth(index).click();
      await page.waitForFunction(index => {
        const panels = [...document.querySelectorAll('[data-lx-panel]:not([hidden])')];
        return panels.length === 1 && panels[0].dataset.lxPanel === String(index);
      }, index);
      await sweep(460, 553, 840, 413, index === 1 ? 6 : 22);
      assert.equal(await light.getAttribute('data-tone'), tone);
      await snap('scene-' + title);
    }
    await snap('02-slow-trail');
    await sweep(530, 564, 927, 394, 3);
    await snap('03-fast-trail');

    const nav = await page.locator('header nav a[href="#services"]').boundingBox();
    await sweep(nav.x + 5, nav.y + nav.height / 2, nav.x + nav.width - 6, nav.y + nav.height / 2, 7);
    assert.equal(await light.getAttribute('data-tone'), 'yellow');
    await snap('04-navigation-hover');

    await page.mouse.move(953, 532);
    await trail.waitFor({ state: 'hidden' });
    await page.mouse.click(953, 532);
    await trail.waitFor();
    await snap('05-press-print');
    await trail.waitFor({ state: 'hidden' });
    await snap('06-dissipated');
    const before = await page.evaluate(() => window.cursorDraw.clears);
    await page.evaluate(() => new Promise(resolve => {
      let frames = 0;
      function tick() { if (++frames === 8) resolve(); else requestAnimationFrame(tick); }
      requestAnimationFrame(tick);
    }));
    assert.equal(await page.evaluate(() => window.cursorDraw.clears), before, 'Idle cursor still repainting');

    await sweep(560, 485, 938, 415, 150);
    const meter = await page.evaluate(() => window.cursorDraw);
    assert.ok(meter.peak > 15 && meter.peak <= 96, JSON.stringify(meter));
    const pixels = await trail.evaluate(node => node.width * node.height);
    assert.ok(pixels <= 2_900_000);
    await page.locator('[data-lx-motion]').click();
    await empty();
    await page.mouse.move(950, 410, { steps: 10 });
    await empty();
    await snap('07-paused');
    await page.locator('[data-lx-motion]').click();

    await navigate('projects');
    await sweep(145, 420, 160, 640);
    await snap('section-projects');
    const preview = await page.locator('.project-visual').first().boundingBox();
    const center = { x: preview.x + preview.width / 2, y: preview.y + preview.height / 2 };
    assert.ok(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.project-visual, .project-trigger')), center));
    await page.mouse.move(center.x, center.y);
    await empty();
    await page.locator('[data-gallery-button]').first().click();
    await page.locator('dialog[open]').waitFor();
    await page.mouse.move(670, 380, { steps: 6 });
    await empty();
    await snap('protected-gallery');
    await page.keyboard.press('Escape');
    await navigate('products');
    await sweep(180, 400, 490, 456);
    await snap('section-products');
    await page.locator('.product-image').first().hover();
    await empty();
    await navigate('services');
    await sweep(310, 420, 960, 458);
    await snap('section-services');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await empty();
    await sweep(310, 420, 960, 458);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await empty();
    await page.mouse.move(940, 530, { steps: 10 });
    await empty();
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await navigate('contact');
    await sweep(190, 330, 510, 420);
    await snap('section-contact');
    await page.locator('[data-contact-form] input').first().hover();
    await empty();
    await page.locator('[data-contact-form] input').first().click();
    await page.keyboard.type('QA');
    assert.equal(await page.locator('[data-contact-form] input').first().inputValue(), 'QA');
    await empty();
    await sweep(235, 402, 490, 440);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await empty();
    await page.mouse.move(940, 620, { steps: 10 });
    await empty();
    await snap('08-reduced-motion');
    assert.deepEqual(problems,[]);
    const touch = await browser.newPage({ viewport: { width:390, height:844 }, hasTouch: true, isMobile: true });
    try {
      await touch.goto(origin + '/#top');
      await touch.locator('[data-lx-controls]').waitFor();
      await touch.touchscreen.tap(240, 450);
      await touch.mouse.move(290, 480, { steps: 8 });
      assert.equal(await touch.locator('[data-cursor-trail]').isVisible(), false);
      assert.equal(await touch.locator('[data-cursor-light]').isVisible(), false);
    } finally { await touch.close(); }
  } finally { await context.close(); }
}
