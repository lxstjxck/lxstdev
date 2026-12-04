import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { path } from './shared.mjs';

export async function startContactFixture(origin) {
  const child = spawn(process.env.LXST_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-m', 'server.contact.tests.browser_fixture', origin], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(child, 'close');
  exited.catch(() => {});
  try {
    const port = await Promise.race([
      once(child.stdout, 'data').then(([chunk]) => Number(String(chunk).trim())),
      exited.then(([code]) => { throw new Error('Contact fixture exited: ' + code); }),
    ]);
    assert.ok(port > 0 && port <= 65535, 'Contact fixture did not report a port');
    return {
      endpoint: 'http://127.0.0.1:' + port + '/api/contact',
      async close() { child.stdin.end(); await exited; },
    };
  } catch (error) {
    child.stdin.end();
    throw error;
  }
}

async function connect(page, fixture) {
  const sent = [];
  let offlineNext = false;
  let rateNext = false;
  await page.route('**/api/contact', async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    const body = request.postDataBuffer();
    sent.push(body.toString());
    if (offlineNext) {
      offlineNext = false;
      await route.abort('failed');
      return;
    }
    if (rateNext) {
      rateNext = false;
      await route.fulfill({status: 429, contentType: 'application/json', body: '{"code":"rate"}'});
      return;
    }
    const forwarded = {};
    for (const name of ['content-type', 'origin', 'referer', 'sec-fetch-site']) {
      if (headers[name]) forwarded[name] = headers[name];
    }
    const result = await fetch(fixture.endpoint, {method: request.method(), headers: forwarded, body});
    const responseHeaders = Object.fromEntries(result.headers);
    delete responseHeaders['transfer-encoding'];
    delete responseHeaders.connection;
    await route.fulfill({status: result.status, headers: responseHeaders, body: Buffer.from(await result.arrayBuffer())});
  });
  return { sent, goOfflineOnce() { offlineNext = true; }, rateOnce() { rateNext = true; } };
}

async function screen(page, origin, name) {
  await page.goto(origin + '/#contact');
  await page.waitForFunction(() => document.body.dataset.lxScreen === 'contact');
  if (name) {
    await page.evaluate(() => document.fonts.ready);
    await mkdir(path('artifacts/contact'), {recursive: true});
    await page.screenshot({path: path('artifacts/contact/' + name + '.png'), fullPage: true});
  }
  return page.locator('[data-contact-form]');
}

async function complete(form, value) {
  await form.locator('[name=name]').fill('Тест LXST');
  await form.locator('[name=contact_value]').fill(value);
  await form.locator('[name=project_types][value=website]').check();
  await form.locator('[name=project_types][value=service]').check();
  await form.locator('[name=message]').fill('Синтетическая заявка: проверить форму');
  await form.locator('[name=consent]').check();
}

async function expectText(locator, text) {
  await locator.filter({hasText: text}).waitFor();
}

export async function verifyContact(browser, origin, fixture, name) {
  const page = await browser.newPage({ viewport: {width: 1440, height: 900}, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/content security policy|violates.*directive/i.test(message.text())) errors.push(message.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
      writeText: async value => { document.documentElement.dataset.qaCopied = value; },
    }});
  });
  const transport = await connect(page, fixture);
  const form = await screen(page, origin, name === 'chromium' ? 'desktop' : null);
  const status = form.getByRole('status');
  const submit = form.getByRole('button', {name:'Отправить заявку'});
  const contact = form.locator('[name=contact_value]');
  assert.equal(await form.locator('[name=consent]').isChecked(), false);
  assert.equal(await page.locator('[data-contact-link]').getAttribute('href'), 'mailto:lxstjack@gmail.com');
  assert.equal(await page.locator('.lx-social a[href="https://t.me/lxstjack"]').count(), 1);
  await page.locator('[data-copy-email]').click();
  assert.equal(await page.locator('html').getAttribute('data-qa-copied'), 'lxstjack@gmail.com');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied'); }; });
  await page.locator('[data-copy-email]').click();
  await expectText(page.locator('[data-copy-status]'), 'Скопируйте выделенный адрес вручную');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'lxstjack@gmail.com');
  await submit.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.name), 'name');
  await complete(form, 'invalid');
  await submit.click();
  assert.equal(await contact.getAttribute('aria-invalid'), 'true');
  await form.locator('[name=contact_method][value=telegram]').check();
  await contact.fill('https://example.test/qa');
  await submit.click();
  await form.locator('[data-error=contact_value]').waitFor();
  assert.equal(await contact.inputValue(), 'https://example.test/qa');
  await contact.fill('https://t.me/lxst_test_contact');
  transport.goOfflineOnce();
  await submit.click();
  await expectText(status, 'Не удалось связаться с сервером');
  assert.equal(await form.locator('[name=name]').inputValue(), 'Тест LXST');
  transport.rateOnce();
  await submit.click();
  await expectText(status, 'Слишком много попыток');
  await submit.click();
  await expectText(status, 'Заявка принята');
  assert.equal(JSON.parse(transport.sent.at(-1)).submission_id, JSON.parse(transport.sent.at(-2)).submission_id);
  assert.ok(await submit.isDisabled());
  assert.deepEqual(errors, []);
  await page.close();

  const mobile = await browser.newPage({viewport:{width:390,height:844}, reducedMotion:'reduce', hasTouch:true});
  await connect(mobile, fixture);
  const mobileForm = await screen(mobile, origin, name === 'chromium' ? 'mobile' : null);
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.ok(await mobile.locator('#contact a[href="https://t.me/lxstjack"]').isVisible());
  await complete(mobileForm, 'mobile@example.test');
  await mobileForm.locator('[type=submit]').click();
  await expectText(mobileForm.getByRole('status'), 'Заявка принята');
  await mobile.close();

  const native = await browser.newPage({javaScriptEnabled:false, viewport:{width:390,height:844}});
  await connect(native, fixture);
  await native.goto(origin + '/#contact');
  const nativeForm = native.locator('[data-contact-form]');
  await complete(nativeForm, 'invalid');
  await Promise.all([native.waitForURL('**/api/contact'), nativeForm.locator('[type=submit]').click()]);
  await expectText(native.getByRole('heading', {level:1}), 'Проверьте заполнение формы');
  const retry = native.locator('form');
  assert.equal(await retry.locator('[name=name]').inputValue(), 'Тест LXST');
  await retry.locator('[name=contact_value]').fill('native@example.test');
  await retry.locator('[name=consent]').check();
  await retry.locator('[type=submit]').click();
  await expectText(native.getByRole('heading', {level:1}), 'Заявка принята');
  await native.close();
  console.log(name + ' contact: PASS');
}
