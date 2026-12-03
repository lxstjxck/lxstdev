import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium, firefox, webkit } from 'playwright';
import { path } from './shared.mjs';
import { server, settled } from './browser.mjs';

const output = path('artifacts/motion-polish');
await mkdir(output, { recursive: true });
const website = await server(path('dist'), { headers: {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
} });
const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const report = {};
const viewport = { width: 1440, height: 900 };

async function scan(page) {
  const findings = await page.evaluate(source => {
    (0, eval)(source);
    return window.axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
      .then(result => result.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) })));
  }, axe);
  assert.deepEqual(findings, []);
}

const at = (page, selector) => page.waitForFunction(selector => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  const header = document.querySelector('.site-shell').getBoundingClientRect();
  const nearEnd = scrollY >= document.documentElement.scrollHeight - innerHeight - 3;
  return box && box.top >= header.bottom - 3 && (box.top <= header.bottom + 44 || (nearEnd && box.top < innerHeight));
}, selector, { timeout: 5000 }).catch(async error => {
  const values = await page.evaluate(selector => ({
    page: location.hash, top: document.querySelector(selector)?.getBoundingClientRect().top,
    header: document.querySelector('.site-shell').getBoundingClientRect().bottom, y: scrollY
  }), selector);
  throw new Error('Anchor ' + selector + ' ' + JSON.stringify(values), { cause: error });
});

function captureErrors(page, errors) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname);
  });
}

async function desktop(browser, engine) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'no-preference', serviceWorkers: 'block' });
  const errors = [];
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(7500);
    captureErrors(page, errors);
    await page.goto(website.origin);
    await page.locator('[data-header-ready]').waitFor();
    await page.evaluate(() => {
      window.scrollSamples = [];
      window.addEventListener('scroll', () => window.scrollSamples.push(scrollY), { passive: true });
    });
    const hero = page.locator('[data-magnet]');
    const size = await hero.boundingBox();
    await page.mouse.move(size.x + size.width * .8, size.y + size.height * .45);
    await page.waitForFunction(() => parseFloat(document.querySelector('.magnet-surface').style.getPropertyValue('--magnet-x')) > 1);
    assert.equal((await hero.boundingBox()).x, size.x);
    await page.mouse.move(900, 600);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => scrollY >= 95);
    assert.ok((await page.evaluate(() => window.scrollSamples)).some(value => value > 0 && value < 90), 'Wheel lacks intermediate positions');
    await page.waitForFunction(() => scrollY >= 99);
    await page.keyboard.press('PageDown');
    await page.waitForFunction(async () => {
      const first = scrollY;
      await new Promise(resolve => setTimeout(resolve, 120));
      return first > 420 && Math.abs(first - scrollY) <= 1;
    });
    const beforePageUp = await page.evaluate(() => scrollY);
    await page.keyboard.press('PageUp');
    await page.waitForFunction(y => scrollY < y - 350, beforePageUp);
    await page.waitForTimeout(350);
    await page.keyboard.press('End');
    await page.waitForFunction(() => scrollY >= document.documentElement.scrollHeight - innerHeight - 4);
    await page.waitForTimeout(350);
    await page.keyboard.press('Home');
    await page.waitForFunction(() => scrollY === 0);
    await page.evaluate(() => { window.scrollSamples.length = 0; });
    await hero.click();
    await at(page, '#featured');
    assert.equal(new URL(page.url()).hash, '#featured');
    assert.ok((await page.evaluate(() => window.scrollSamples)).some(value => value > 5 && value < 450), 'Anchor jumped directly');
    await page.locator('.featured .section-head a').click();
    await at(page, '#projects');
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-anchor-motion'));
    const historyPosition = await page.evaluate(() => scrollY);
    await page.locator('.site-navigation [href="#products"]').click();
    await at(page, '#products');
    assert.equal(await page.locator('.site-navigation [href="#products"]').getAttribute('aria-current'), 'location');
    await page.goBack();
    await page.waitForFunction(y => Math.abs(scrollY - y) < 45, historyPosition);
    assert.equal(new URL(page.url()).hash, '#projects');
    await page.goForward();
    await at(page, '#products');
    const productImage = page.locator('#lxst-overlay .product-details a').first();
    await productImage.click();
    const modal = page.getByRole('dialog');
    await modal.waitFor();
    assert.equal(await modal.getByRole('heading', { level: 2 }).textContent(), 'LXST Overlay');
    await modal.locator('img[src$="overlay-canvas.webp"]').waitFor();
    await modal.getByRole('button', { name: 'Редактор сцены с демонстрационными данными' }).click();
    await modal.locator('img[src$="overlay-editor.webp"]').waitFor();
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    assert.ok(await productImage.evaluate(el => document.activeElement === el));

    await page.locator('.site-navigation [href="#projects"]').click();
    await at(page, '#projects');
    await page.locator('#filters').evaluate(async element => {
      const buttons = [...element.querySelectorAll('[data-filter]')];
      const wait = () => new Promise(resolve => setTimeout(resolve, 23));
      buttons[1].click(); await wait(); buttons[2].click(); await wait(); buttons[0].click(); await wait(); buttons[1].click();
    });
    const active = page.locator('[data-filter="Автомобильный бизнес"]');
    await page.waitForFunction(() => document.querySelectorAll('.project:not([hidden])').length === 2);
    assert.equal(await active.getAttribute('aria-pressed'), 'true');
    await page.locator('[data-view="grid"]').click();
    await page.waitForFunction(() => document.querySelector('.project-grid').dataset.layout === 'grid');
    await page.waitForFunction(() => document.querySelector('.project-grid').getAnimations({ subtree: true }).length === 0);
    const launch = page.locator('.project:visible .project-trigger').first();
    await launch.focus();
    await page.keyboard.press('Enter');
    await modal.waitFor();
    await modal.getByRole('button', { name: 'Мобильная версия' }).click();
    await page.waitForFunction(() => document.querySelector('#gallery img:not(.gallery-outgoing)')?.naturalWidth === 390);
    const before = await page.evaluate(() => scrollY);
    const bounds = await modal.boundingBox();
    await page.mouse.move(bounds.x + 140, bounds.y + 410);
    await page.mouse.wheel(0, 310);
    await page.waitForFunction(() => document.querySelector('#gallery').scrollTop > 90);
    assert.equal(await page.evaluate(() => scrollY), before);
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement.matches('.project-trigger'));
    assert.equal(await active.getAttribute('aria-pressed'), 'true');

    await page.locator('.site-navigation [href="#services"]').click();
    await at(page, '#services');
    const service = page.locator('#services details').first();
    await service.locator('summary').click();
    await service.getByRole('link', { name: 'Русские бани' }).click();
    await at(page, '#project-russkie-bani-demo');
    assert.equal(await page.locator('.project:visible').count(), 17);
    await page.locator('.header-top').click();
    await page.waitForFunction(() => scrollY < 2);
    assert.equal(new URL(page.url()).hash, '#top');
    assert.deepEqual(errors, []);
    if (engine === 'chromium') await page.screenshot({ path: path(output, 'desktop.png') });
  } finally { await ctx.close(); }
}

async function mobile(browser, engine) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: engine !== 'firefox', reducedMotion: 'reduce', serviceWorkers: 'block' });
  const errors = [];
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(7500);
    captureErrors(page, errors);
    await page.goto(website.origin);
    const toggle = page.getByRole('button', { name: 'Меню' });
    await toggle.waitFor();
    const nav = page.getByRole('navigation', { name: 'Основная навигация' });
    assert.equal(await nav.isVisible(), false);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await nav.getByRole('link', { name: 'Проекты' }).focus();
    await page.keyboard.press('Escape');
    assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
    assert.equal(await nav.isVisible(), false);
    await toggle.tap();
    await nav.getByRole('link', { name: 'Разработки' }).tap();
    await at(page, '#products');
    assert.equal(await nav.isVisible(), false);
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    const product = page.locator('#desktop-planner .product-main a');
    await product.tap();
    const dialog = page.getByRole('dialog');
    await dialog.locator('img[src$="planner-desktop.webp"]').waitFor();
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.goto(website.origin);
    if (engine === 'chromium') {
      const client = await ctx.newCDPSession(page);
      await page.waitForFunction(() => scrollY === 0);
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 175, y: 690 }] });
      for (const y of [650, 605, 550, 485, 420, 350, 285, 230]) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 175, y }] });
        await page.waitForTimeout(22);
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForFunction(() => scrollY > 225);
      await client.detach();
    }
    const rendering = await settled(page);
    assert.ok(!rendering.overflow && !rendering.broken);
    if (engine === 'chromium') {
      await page.screenshot({ path: path(output, 'mobile.png') });
      await scan(page);
      await toggle.tap();
      await page.screenshot({ path: path(output, 'mobile-menu.png') });
      await scan(page);
      await toggle.tap();
      await page.locator('.project .project-trigger').first().click();
      await scan(page);
    }
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
}

try {
  for (const runtime of [chromium, firefox, webkit]) {
    const name = runtime.name();
    if (process.argv[2] && process.argv[2] !== name) continue;
    if (!existsSync(runtime.executablePath())) { report[name] = { status: 'NOT TESTED', reason: 'Engine executable unavailable' }; continue; }
    let browser;
    try {
      browser = await runtime.launch();
      await desktop(browser, name);
      await mobile(browser, name);
      report[name] = { status: 'PASS' };
    } catch (error) {
      report[name] = { status: 'FAIL', error: error.stack };
    } finally { await browser?.close(); }
    console.log(name, report[name]);
  }
} finally {
  website.close();
  await writeFile(path(output, 'motion-qa.json'), JSON.stringify(report, null, 2));
}
if (Object.values(report).some(item => item.status === 'FAIL')) process.exitCode = 1;
