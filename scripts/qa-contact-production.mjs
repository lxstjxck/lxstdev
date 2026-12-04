import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { verifyCursor } from './qa-cursor.mjs';
import { json, path } from './shared.mjs';

const origin = 'https://dev.lxst.online';
const output = path('artifacts/contact-production');
const operator = await json(path('src/data/operator.local.json'));
assert.ok(operator, 'Для сверки релиза требуется локальная конфигурация оператора');
await mkdir(output, {recursive: true});
const browser = await chromium.launch();
const errors = [];

async function newPage(options) {
  const page = await browser.newPage(options);
  page.on('pageerror', () => errors.push('pageerror'));
  page.on('console', message => {
    if (message.type() === 'error' || /content security policy|violates.*directive/i.test(message.text())) {
      errors.push('console');
    }
  });
  page.on('response', response => {
    if (response.status() >= 400) errors.push('response');
  });
  return page;
}

async function capture(page, name, fullPage = false) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations()
      .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
      .map(animation => animation.finished));
  });
  await page.screenshot({
    path: path(output, name + '.png'), fullPage,
    mask: [page.locator('[data-operator-private]')], maskColor: '#242424',
  });
}

async function go(page, suffix = '/') {
  const response = await page.goto(origin + suffix);
  assert.equal(new URL(page.url()).origin, origin);
  if (!response) return; // A hash change keeps the original response and its CSP.
  assert.equal(response.status(), 200);
  const csp = response.headers()['content-security-policy'];
  assert.ok(csp, 'Нет CSP');
  for (const directive of [
    "default-src 'self'", "style-src 'self'", "script-src 'self'", "img-src 'self' data:",
    "font-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
  ]) {
    assert.ok(csp.split(';').map(value => value.trim()).includes(directive));
  }
}

async function contact(page, view) {
  await go(page, '/#contact');
  if (view !== 'no-js-mobile') {
    await page.waitForFunction(() => document.body.dataset.lxScreen === 'contact' &&
      document.querySelector('[data-header-ready]'));
  }
  const form = page.locator('[data-contact-form]');
  await form.waitFor();
  assert.equal(await form.locator('.contact-question').count(), 8);
  assert.ok(await form.locator('button[type=submit]').isDisabled());
  const notice = form.locator('#contact-availability');
  assert.ok(await notice.isVisible());
  assert.equal(await notice.getByRole('link', {name:'Telegram'}).getAttribute('href'), 'https://t.me/lxstjack');
  assert.equal(await notice.getByRole('link', {name:'электронной почте'}).getAttribute('href'), 'mailto:lxstjack@gmail.com');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await capture(page, 'contact-' + view, true);
}

try {
  const desktop = await newPage({viewport:{width:1440,height:900}, permissions:['clipboard-read','clipboard-write']});
  await go(desktop);
  const field = desktop.locator('[data-lx-field]');
  assert.ok(await field.evaluate(node => getComputedStyle(node).backgroundImage.includes('/art/backgrounds/field.webp')));
  await desktop.mouse.move(1100, 620, {steps: 10});
  await desktop.waitForFunction(() => {
    const node = document.querySelector('[data-lx-field]');
    return node.style.translate !== '' && !/^0px(?: 0px)?$/.test(node.style.translate);
  });
  await desktop.locator('[data-lx-motion]').click();
  await desktop.waitForFunction(() => getComputedStyle(document.querySelector('[data-lx-field]')).translate === '0px');
  await desktop.locator('[data-lx-motion]').click();
  for (const [index, scene] of ['overlay', 'planner', 'archive'].entries()) {
    const select = desktop.locator('[data-lx-select]').nth(index);
    await select.click();
    assert.equal(await select.getAttribute('aria-pressed'), 'true');
    await desktop.waitForFunction(index => {
      const visible = [...document.querySelectorAll('[data-lx-panel]:not([hidden])')];
      return visible.length === 1 && visible[0].dataset.lxPanel === String(index);
    }, index);
    await capture(desktop, 'scene-' + scene);
  }
  assert.deepEqual(await desktop.locator('.lx-social a').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))),
    ['https://t.me/lxstjack', 'https://github.com/lxstjxck', 'mailto:lxstjack@gmail.com']);
  await go(desktop, '/#projects');
  await desktop.waitForFunction(() => document.body.dataset.lxScreen === 'projects');
  assert.equal(await desktop.locator('#project-grid .project').count(), 17);
  await capture(desktop, 'projects-desktop');
  await contact(desktop, 'desktop');
  await desktop.locator('[data-copy-email]').click();
  assert.equal(await desktop.evaluate(() => navigator.clipboard.readText()), 'lxstjack@gmail.com');

  const mobile = await newPage({viewport:{width:390,height:844}, hasTouch:true, isMobile:true});
  await contact(mobile, 'mobile');
  for (const [view, page] of [['desktop', desktop], ['mobile', mobile]]) {
    for (const name of ['policy', 'consent']) {
      await go(page, '/contact-' + name + '/');
      assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex, nofollow');
      assert.ok(await page.locator('[data-operator-private]').evaluateAll((nodes, expected) =>
        nodes.length === expected.length && nodes.every((node, index) => node.textContent === expected[index]),
      [operator[name + 'Name'], operator[name + 'Location']]), 'Реквизиты релиза не совпадают');
      assert.equal(await page.getByRole('link', {name:'К контактной форме'}).getAttribute('href'), '/#contact');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await capture(page, 'contact-' + name + '-' + view, true);
    }
  }
  const native = await newPage({viewport:{width:390,height:844}, javaScriptEnabled:false});
  await contact(native, 'no-js-mobile');
  await verifyCursor(browser, origin, path(output, 'cursor'));
  assert.equal(errors.length, 0, 'Ошибка ответа, CSP или консоли');
  console.log('Production browser QA: PASS');
} finally {
  await browser.close();
}
