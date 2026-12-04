import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { json, path } from './shared.mjs';

const options = await json(path('src/data/contact-options.json'));
const output = path('artifacts/contact-legal');
const socials = ['https://t.me/lxstjack', 'https://github.com/lxstjxck', 'mailto:lxstjack@gmail.com'];
const documents = [
  ['/contact-policy/', 'Политика конфиденциальности'],
  ['/contact-consent/', 'Согласие на обработку персональных данных'],
];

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
    await mkdir(output, {recursive: true});
    await page.screenshot({path: path(output, 'contact-' + name + '.png'), fullPage: true});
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

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/content security policy|violates.*directive/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

async function verifySocialOrder(nav, axis) {
  const links = await nav.locator('a').all();
  assert.deepEqual(await Promise.all(links.map(link => link.getAttribute('href'))), socials);
  const boxes = await Promise.all(links.map(link => link.boundingBox()));
  assert.ok(boxes[0][axis] < boxes[1][axis] && boxes[1][axis] < boxes[2][axis]);
}

async function verifyClosedForm(form) {
  const notice = form.locator('#contact-availability');
  assert.ok(await notice.isVisible());
  assert.equal(await notice.textContent(), 'Отправка заявок через форму пока недоступна. Вы можете связаться со мной напрямую в Telegram или по электронной почте.');
  assert.equal(await notice.getByRole('link', {name:'Telegram'}).getAttribute('href'), socials[0]);
  assert.equal(await notice.getByRole('link', {name:'электронной почте'}).getAttribute('href'), socials[2]);
  assert.ok(await form.locator('[type=submit]').isDisabled());
  assert.equal(await form.locator('.contact-question').count(), 8);
}

async function enableFixtureForm(form) {
  assert.equal(new URL(form.page().url()).hostname, '127.0.0.1');
  await form.evaluate(node => {
    node.removeAttribute('data-contact-closed');
    node.querySelector('button[type=submit]').disabled = false;
  });
}

async function verifyDocuments(page, origin, capture, viewport) {
  await page.goto(origin);
  const footer = page.getByRole('navigation', {name:'Правовые документы'});
  await footer.waitFor();
  for (const [url, title] of documents) {
    assert.equal(await footer.getByRole('link', {name: title, exact: true}).getAttribute('href'), url);
  }
  for (const [url, title] of documents) {
    const response = await page.goto(origin + url);
    assert.equal(response.status(), 200);
    assert.match(response.headers()['content-security-policy'], /style-src 'self'/);
    await page.getByRole('heading', {name: title, level:1, exact:true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
    const robots = page.locator('meta[name=robots]');
    if (options.documentsApproved && await page.locator('.document-draft').count() === 0) {
      assert.equal(await robots.count(), 0);
    } else {
      assert.equal(await robots.getAttribute('content'), 'noindex, nofollow');
    }
    assert.equal(await page.locator('.document-version').textContent(), 'Редакция ' + options.policyVersion);
    assert.ok(await page.locator('main h2').count() >= 4);
    assert.equal(await page.getByRole('link', {name:'К контактной форме'}).getAttribute('href'), '/#contact');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (capture) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: path(output, url.slice(1, -1) + '-' + viewport + '.png'),
        fullPage: true, mask: [page.locator('[data-operator-private]')], maskColor: '#242424',
      });
    }
  }
  await page.getByRole('link', {name:'К контактной форме'}).click();
  await page.waitForFunction(() => document.body.dataset.lxScreen === 'contact');
}

export async function verifyContact(browser, origin, fixture, name) {
  const page = await browser.newPage({ viewport: {width: 1440, height: 900}, reducedMotion: 'reduce' });
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
      writeText: async value => { document.documentElement.dataset.qaCopied = value; },
    }});
  });
  const transport = await connect(page, fixture);
  const form = await screen(page, origin, name === 'chromium' ? 'desktop' : null);
  await verifyClosedForm(form);
  const status = form.getByRole('status');
  const submit = form.getByRole('button', {name:'Отправить заявку'});
  const contact = form.locator('[name=contact_value]');
  const consent = form.getByRole('checkbox', {name:'Я даю согласие на обработку персональных данных'});
  assert.equal(await consent.isChecked(), false);
  assert.equal(await consent.getAttribute('required'), '');
  assert.equal(await form.getByRole('link', {name:'согласие на обработку персональных данных'}).getAttribute('href'), '/contact-consent/');
  assert.equal(await form.locator('[name=consent_version]').inputValue(), options.policyVersion);
  assert.equal(await form.locator('.contact-question').count(), 8);
  assert.equal(await page.locator('[data-contact-link]').getAttribute('href'), 'mailto:lxstjack@gmail.com');
  await verifySocialOrder(page.locator('.lx-social'), 'y');
  await page.locator('[data-copy-email]').click();
  assert.equal(await page.locator('html').getAttribute('data-qa-copied'), 'lxstjack@gmail.com');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied'); }; });
  await page.locator('[data-copy-email]').click();
  await expectText(page.locator('[data-copy-status]'), 'Скопируйте выделенный адрес вручную');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'lxstjack@gmail.com');
  await complete(form, 'closed@example.test');
  await form.evaluate(node => node.requestSubmit());
  assert.equal(transport.sent.length, 0);
  await form.evaluate(node => node.reset());
  await enableFixtureForm(form);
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
  await consent.uncheck();
  const before = transport.sent.length;
  await submit.click();
  assert.equal(transport.sent.length, before);
  assert.equal(await consent.evaluate(node => node.validity.valueMissing), true);
  await consent.focus();
  await page.keyboard.press('Space');
  assert.equal(await consent.isChecked(), true);
  assert.equal(await consent.evaluate(node => getComputedStyle(node).accentColor), 'rgb(246, 238, 58)');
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
  assert.equal(JSON.parse(transport.sent.at(-1)).consent_version, options.policyVersion);
  assert.ok(await submit.isDisabled());
  await verifyDocuments(page, origin, name === 'chromium', 'desktop');
  assert.deepEqual(errors, []);
  await page.close();

  const mobile = await browser.newPage({viewport:{width:390,height:844}, reducedMotion:'reduce', hasTouch:true});
  const mobileErrors = watchErrors(mobile);
  await connect(mobile, fixture);
  const mobileForm = await screen(mobile, origin, name === 'chromium' ? 'mobile' : null);
  await verifyClosedForm(mobileForm);
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await verifySocialOrder(mobile.locator('.contact-social'), 'x');
  await enableFixtureForm(mobileForm);
  await complete(mobileForm, 'mobile@example.test');
  await mobileForm.locator('[type=submit]').click();
  await expectText(mobileForm.getByRole('status'), 'Заявка принята');
  await verifyDocuments(mobile, origin, name === 'chromium', 'mobile');
  assert.deepEqual(mobileErrors, []);
  await mobile.close();

  const native = await browser.newPage({javaScriptEnabled:false, viewport:{width:390,height:844}});
  const nativeErrors = watchErrors(native);
  const nativeTransport = await connect(native, fixture);
  await native.goto(origin + '/#contact');
  const nativeForm = native.locator('[data-contact-form]');
  await verifyClosedForm(nativeForm);
  await enableFixtureForm(nativeForm);
  await complete(nativeForm, 'native@example.test');
  await nativeForm.locator('[name=consent]').uncheck();
  await nativeForm.locator('[type=submit]').click();
  assert.equal(nativeTransport.sent.length, 0);
  await nativeForm.locator('[name=contact_value]').fill('invalid');
  await nativeForm.locator('[name=consent]').check();
  await Promise.all([native.waitForURL('**/api/contact'), nativeForm.locator('[type=submit]').click()]);
  await expectText(native.getByRole('heading', {level:1}), 'Проверьте заполнение формы');
  await native.waitForLoadState('load');
  const retry = native.locator('form');
  assert.equal(await retry.locator('[name=name]').inputValue(), 'Тест LXST');
  assert.equal(await retry.locator('[name=consent]').isChecked(), false);
  assert.equal(await retry.locator('[name=consent]').evaluate(node => getComputedStyle(node).accentColor), 'rgb(246, 238, 58)');
  assert.equal(await retry.getByRole('link', {name:'согласие на обработку персональных данных'}).getAttribute('href'), '/contact-consent/');
  if (name === 'chromium') {
    await native.screenshot({path: path(output, 'contact-retry-no-js-mobile.png'), fullPage:true});
  }
  await retry.locator('[name=contact_value]').fill('native@example.test');
  await retry.locator('[name=consent]').check();
  await retry.locator('[type=submit]').click();
  await expectText(native.getByRole('heading', {level:1}), 'Заявка принята');
  assert.deepEqual(nativeErrors, []);
  await native.close();
  console.log(name + ' contact: PASS');
}
