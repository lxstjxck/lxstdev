import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { load } from 'cheerio';
import { zipSync, unzipSync } from 'fflate';
import { server, settled } from './browser.mjs';
import { json, path, save, sha, stamp, walk } from './shared.mjs';

const projects = await json(path('src/data/projects.json'));
const continuation = process.argv.includes('--continuation');
const typographyMotion = process.argv.includes('--typography-motion');
const changeEvidence = continuation ? await json(path('private/continuation-pagey.json')) : {};
const galleries = continuation ? projects.filter(project => changeEvidence[project.slug]?.status === 'PASS') : projects;
assert.ok(projects.length > 0, 'Портфолио пусто');
assert.equal(new Set(projects.map(item => item.slug)).size, projects.length);
assert.equal(new Set(projects.map(item => item.url)).size, projects.length);
const identity = process.argv.includes('--identity');
const output = path(typographyMotion ? 'artifacts/typography-motion-qa/portfolio' : identity ? 'artifacts/ux-refinement/suite' : 'artifacts/portfolio');
const base = path('dist');
const report = { checkedAt: stamp(), projects: projects.length, viewports: [], galleries: [], links: [] };
await mkdir(output, { recursive: true });
const html = await readFile(path(base, 'index.html'), 'utf8');
const $ = load(html);
assert.equal($('script:not([src])').length, 0, 'Nginx CSP требует внешний JS');
assert.equal($('style, [style]').length, 0, 'Nginx CSP требует внешний CSS');
const textSurface = [
  $('body').text(),
  ...$('img[alt],[aria-label],[title],meta[name=description]').toArray().flatMap(
    element => ['alt','aria-label','title','content'].map(attribute => $(element).attr(attribute) ?? '')
  )
].join(' ').toLocaleLowerCase('ru');
for (const project of projects) assert.ok(!textSurface.includes(project.name.toLocaleLowerCase('ru')), 'Публичный текст содержит название исходного проекта');
for (const project of projects) assert.equal($('.project[data-category] a').toArray().filter(link => $(link).attr('href') === project.portfolioUrl).length, 1);
const staticFiles = (await walk(base)).filter(file => !file.endsWith('/.gitkeep'));
assert.ok(!staticFiles.some(file => /(?:^|\/)(?:private|artifacts|\.env)/i.test(file)), 'Приватный файл в dist');
assert.ok(!/PAGEY_API_TOKEN|BEGIN (?:OPENSSH |RSA )?PRIVATE KEY|Github_Projects|pageySiteId|private\/projects/i.test(html), 'Приватные данные в HTML');
assert.ok(!staticFiles.some(file => /operator\.local|\.sqlite3(?:$|-)|(?:^|\/)(app|smtp)\.env/i.test(file)), 'Закрытая конфигурация в dist');
const operator = await json(path('src/data/operator.local.json'));
for (const page of ['policy', 'consent']) {
  const legalHtml = await readFile(path(base, 'contact-' + page, 'index.html'), 'utf8');
  const $legal = load(legalHtml);
  const details = $legal('[data-operator-private]').map((_, node) => $legal(node).text()).get();
  assert.equal(details.length, 2);
  if (operator) {
    assert.ok(details[0] === operator[page + 'Name'] && details[1] === operator[page + 'Location'], 'Реквизиты не совпадают');
  } else {
    assert.ok(details[0].includes('[ФИО ОПЕРАТОРА]') && details[1].includes('[АДРЕС ОПЕРАТОРА]'), 'Нет реквизитов черновика');
    assert.equal($legal('meta[name=robots]').attr('content'), 'noindex, nofollow');
  }
}
for (const file of staticFiles.filter(file => /\.(?:html|css|js|json)$/i.test(file))) {
  const content = await readFile(path(base, file), 'utf8');
  assert.ok(!/SMTP_PASSWORD|CONTACT_HMAC_SECRET|BEGIN (?:OPENSSH |RSA )?PRIVATE KEY/.test(content), 'Секрет в сборке');
  if (operator && !/^contact-(?:policy|consent)\/index\.html$/.test(file)) {
    assert.ok(Object.values(operator).every(value => !content.includes(value)), 'Реквизиты за пределами правовых страниц');
  }
}
const bytes = (await Promise.all(staticFiles.map(file => stat(path(base, file))))).reduce((sum, info) => sum + info.size, 0);
assert.ok(bytes <= 60_000_000, 'Сборка превышает 60 МБ');
const galleryAssets = new Set(projects.flatMap(project => project.images.gallery.map(image => image.src)));
const site = await server(base);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
const failures = [];
const traffic = new Set();
const axes = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
context.on('page', tab => tab.on('pageerror', error => failures.push(error.message)));
context.on('response', response => {
  const url = new URL(response.url());
  traffic.add(url.pathname);
  if (response.status() >= 400 && !url.pathname.endsWith('/favicon.ico')) failures.push(url.pathname + ' ' + response.status());
});
await context.route('**/*', route => {
  if (new URL(route.request().url()).origin === site.origin) return route.continue();
  failures.push('Внешний запрос во время проверки портфолио: ' + new URL(route.request().url()).hostname);
  return route.abort();
});
const page = await context.newPage();

async function axe(target) {
  await page.addScriptTag({ path: axes });
  const result = await page.evaluate(async () => (await window.axe.run({
    runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa'] }
  })).violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) })));
  assert.deepEqual(result, [], 'axe ' + target + ': ' + JSON.stringify(result));
}

try {
  for (const width of (continuation ? [1440,390,320] : [1920,1440,1280,1024,768,390,360,320])) {
    await page.setViewportSize({ width, height: ({ 1920:1080, 1440:900, 1280:800, 768:1024, 320:720 })[width] ?? (width >= 768 ? 900 : 844) });
    await page.goto(site.origin, { waitUntil: 'load' });
    const state = await settled(page);
    assert.ok(!state.overflow && !state.broken, 'Переполнение или битый ресурс при ' + width);
    report.viewports.push(width);
    if (width === 1440) {
      await page.screenshot({ path: path(output, 'desktop.png') });
      await page.screenshot({ path: path(output, 'desktop-full.png'), fullPage: true });
      await axe('desktop');
    }
    if (width === 390) {
      await page.screenshot({ path: path(output, 'mobile-full.png'), fullPage: true });
      await axe('mobile');
    }
  }
  assert.ok([...galleryAssets].every(url => !traffic.has(url)), 'Полный снимок загружается до открытия галереи');
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, '320px / 200%');
  report.text200 = 'PASS';
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto(site.origin, { waitUntil: 'load' });
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').getAttribute('href'), '#main');
  for (const link of await page.locator('header nav a').all()) {
    const href = await link.getAttribute('href');
    assert.equal(await page.locator(href).count(), 1);
    await link.click();
    await page.locator(href).waitFor();
    await axe(href);
    assert.equal(new URL(page.url()).hash, href);
  }
  await page.locator('header nav a[href="#projects"]').click();
  await page.locator('#projects').waitFor();
  assert.equal(await page.locator('.project:visible').count(), projects.length);
  for (const button of await page.locator('[data-filter]').all()) {
    await button.click();
    const category = await button.getAttribute('data-filter');
    const expected = category ? projects.filter(p => p.category === category).length : projects.length;
    assert.equal(await page.locator('.project:visible').count(), expected);
    assert.equal(await page.locator('#visible-count').textContent(), String(expected));
  }
  await page.locator('[data-filter=""]').click();
  for (const [index, project] of (typographyMotion ? [] : galleries).entries()) {
    const trigger = page.locator('.project [data-open-gallery="' + project.slug + '"]');
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('heading', { level: 2 }).textContent(), await page.locator('#project-' + project.slug + ' [data-project-title]').textContent());
    assert.equal(await page.locator(':focus').textContent(), 'Закрыть');
    for (const control of await dialog.locator('[data-gallery-image]').all()) {
      await control.click();
      const src = await control.getAttribute('data-gallery-image');
      await page.waitForFunction(url => {
        const image = document.querySelector('#gallery img');
        return image?.getAttribute('src') === url && image.complete && image.naturalWidth > 0;
      }, src);
      assert.equal(await control.getAttribute('aria-pressed'), 'true');
    }
    if (index === 0) {
      await dialog.locator('[data-gallery-image]').first().click();
      await page.screenshot({ path: path(output, 'gallery-desktop.png') });
      await axe('gallery');
      await page.setViewportSize({ width: 390, height: 844 });
      await dialog.locator('[data-gallery-image]').filter({ hasText: 'Мобильная версия' }).click();
      await page.waitForFunction(() => {
        const image = document.querySelector('#gallery img');
        return image?.complete && image.naturalWidth === 390;
      });
      await page.screenshot({ path: path(output, 'gallery-mobile.png') });
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await page.keyboard.press('Escape');
    assert.equal(await dialog.count(), 0);
    assert.equal(await trigger.evaluate(element => document.activeElement === element), true, 'Возврат фокуса');
    const link = new URL(project.portfolioUrl);
    const clean = new URL(project.url);
    assert.equal(clean.search, '');
    assert.equal(link.origin, clean.origin);
    assert.equal(link.pathname, clean.pathname);
    assert.deepEqual(Object.fromEntries(link.searchParams), {
      utm_source: 'lxst_dev', utm_medium: 'portfolio', utm_campaign: project.slug, utm_content: 'project_card'
    });
    report.galleries.push(project.slug);
    report.links.push(project.url);
  }
  assert.deepEqual(failures, []);
  const noJs = await browser.newContext({ javaScriptEnabled: false });
  try {
    const plain = await noJs.newPage();
    await plain.goto(site.origin);
    assert.equal(await plain.locator('.project:visible').count(), projects.length);
    assert.equal(await plain.locator('.project a[data-clean-url]').count(), projects.length);
  } finally { await noJs.close(); }
} finally {
  await browser.close();
  site.close();
}

if (typographyMotion) {
  await save(path(output, 'portfolio-qa.json'), { ...report, status: 'PASS', bytes });
  console.log('PASS', { projects: projects.length, viewports: report.viewports.length, galleries: 'skipped', bytes });
} else {
  const entries = Object.fromEntries(await Promise.all(staticFiles.map(async file => [file, new Uint8Array(await readFile(path(base, file)))])));
  const archive = zipSync(entries, { level: 6 });
  const restored = unzipSync(archive);
  assert.equal(Object.keys(restored).length, Object.keys(entries).length);
  for (const [file, data] of Object.entries(entries)) assert.equal(sha(restored[file]), sha(data));
  await writeFile(path('artifacts/lxst-dev-g59.zip'), archive);
  await save(path(identity ? 'artifacts/ux-refinement/portfolio-qa.json' : 'artifacts/portfolio-qa.json'), { ...report, status: 'PASS', bytes, archiveBytes: archive.length, archiveSha256: sha(archive) });
  console.log('PASS', { projects: projects.length, viewports: report.viewports.length, galleries: report.galleries.length, bytes, archive: archive.length });
}
