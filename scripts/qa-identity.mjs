import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';
import { server, settled } from './browser.mjs';
import { path } from './shared.mjs';

const out = path('artifacts/ux-refinement/after');
await mkdir(out, { recursive:true });
const site = await server(path('dist'), { headers: {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
} });
const report = {};
const identity = 'LXST / DEV';
const email = 'lxstjack@gmail.com';

function collect(page, errors) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => { if (response.status() >= 400) errors.push('HTTP ' + response.status() + ' ' + new URL(response.url()).pathname); });
}

async function desktop(browser, engine) {
  const visual = engine === 'chromium';
  const context = await browser.newContext({
    viewport:{width:1440,height:900}, serviceWorkers:'block', reducedMotion:'no-preference',
    ...(visual ? { recordVideo:{dir:out,size:{width:1152,height:720}} } : {})
  });
  const errors = [];
  let video;
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    collect(page, errors);
    video = page.video();
    await page.addInitScript(() => {
      window.brandStages = { intro: [], wordmark: [] };
      new MutationObserver(() => {
        for (const [label, selector] of [['intro', '[data-intro-text]'], ['wordmark', '[data-brand-type]']]) {
          const text = document.querySelector(selector);
          const phase = label === 'intro' ? text?.closest('.brand-intro') : text;
          if (text?.textContent && !phase.hidden && window.brandStages[label].at(-1) !== text.textContent) {
            window.brandStages[label].push(text.textContent);
          }
        }
      }).observe(document, { subtree:true, attributes:true, attributeFilter:['hidden'], childList:true });
      document.addEventListener('click', event => {
        const link = event.target.closest('a');
        if (link?.protocol === 'mailto:') {
          event.preventDefault();
          window.lastMail = link.href;
        }
      }, true);
    });
    await page.goto(site.origin, {waitUntil:'domcontentloaded'});
    await page.waitForFunction(value => window.brandStages.intro.includes(value), identity);
    if (visual) await page.screenshot({path:path(out,'intro.png')});
    await page.waitForFunction(value => window.brandStages.wordmark.includes(value), identity);
    await page.locator('.brand-intro').waitFor({state:'hidden'});
    await page.locator('.header-mark[data-complete]').waitFor();
    assert.ok((await page.evaluate(() => window.brandStages.intro)).some(text => text.length < 6));
    assert.equal(await page.locator('.mark-final').innerText(), identity);
    assert.ok(await page.locator('.mark-caret').evaluate(node => node.getAnimations().some(animation => animation.animationName === 'caret-pulse')));
    assert.equal(await page.locator('[data-contact-link]').getAttribute('href'), 'mailto:' + email);
    if (visual) {
      await page.screenshot({path:path(out,'desktop-hero.png')});
      const desk = await page.locator('[data-workspace]').boundingBox();
      await page.mouse.move(desk.x+desk.width*.79,desk.y+desk.height*.29,{steps:18});
      await page.waitForFunction(() => parseFloat(document.querySelector('[data-workspace]').style.getPropertyValue('--desk-x')) > 2);
      await page.waitForTimeout(500);
    }

    const cta = page.getByRole('link',{name:'Обсудить проект'});
    await cta.focus();
    assert.equal(await cta.evaluate(node => node.matches(':focus-visible')),true);
    const ctaBox = await cta.boundingBox();
    await page.mouse.move(ctaBox.x + ctaBox.width/2, ctaBox.y + ctaBox.height/2);
    await page.mouse.down();
    assert.equal(await cta.evaluate(node => node.matches(':active')),true);
    await page.mouse.up();
    await page.waitForURL('**/#contact');
    const form = page.locator('[data-contact-form]');
    await form.waitFor();
    const [name,reply,note] = ['Имя','Ваш email','О проекте'].map(label => form.getByLabel(label,{exact:true}));
    await name.fill('Тестовый посетитель');
    await reply.fill('посетитель');
    await note.fill('Нужен сайт & каталог.');
    assert.equal(await reply.evaluate(input=>input.validity.typeMismatch),true);
    const send = form.getByRole('button',{name:'Открыть черновик'});
    await send.click();
    assert.equal(await page.evaluate(()=>window.lastMail??null),null);
    await reply.fill('visitor@example.test');
    await note.fill('    ');
    await send.click();
    await form.getByRole('status').getByText(/Заполните все поля/).waitFor();
    assert.ok(await note.evaluate(input=>input===document.activeElement));
    await note.fill('Нужен сайт & каталог.');
    if (visual) await page.locator('#contact .contact-inner').screenshot({path:path(out,'contact.png')});
    await send.click();
    await form.getByRole('status').getByText(/Черновик готов/).waitFor();
    const draft = new URL(await page.evaluate(()=>window.lastMail));
    assert.equal(draft.pathname,email);
    assert.equal(draft.searchParams.get('subject'),'Проект для LXST Dev');
    assert.match(draft.searchParams.get('body'), /visitor@example\.test[\s\S]+Нужен сайт & каталог\./);
    assert.equal(await note.inputValue(),'Нужен сайт & каталог.');

    await page.locator('.site-navigation [href="#projects"]').click();
    const filter = page.getByRole('button',{name:'Автомобильный бизнес',exact:true});
    await filter.click();
    await page.waitForFunction(()=>document.querySelectorAll('.project:not([hidden])').length===2);
    assert.equal(await page.getByRole('link',{name:/Открыть проект/}).count(),2);
    const trigger=page.locator('.project:visible .project-trigger').first();
    await trigger.focus();
    await page.keyboard.press('Enter');
    const gallery=page.getByRole('dialog');
    await gallery.getByRole('link',{name:'Открыть проект'}).waitFor();
    await gallery.getByRole('button',{name:'Мобильная версия'}).click();
    await page.waitForFunction(()=>document.querySelector('#gallery img:not(.gallery-outgoing)')?.naturalWidth===390);
    if (visual) await page.screenshot({path:path(out,'gallery.png')});
    await page.keyboard.press('Escape');
    await gallery.waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.activeElement.matches('.project-trigger'));
    assert.equal(await filter.getAttribute('aria-pressed'),'true');
    assert.deepEqual(errors,[]);
    await page.goto(site.origin);
    await page.locator('.header-mark[data-complete]').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.brandStages.intro),[]);
    if (visual) {
      const state=await settled(page);
      assert.ok(!state.overflow&&!state.broken);
      await page.screenshot({path:path(out,'desktop-full.png'),fullPage:true});
    }
  } finally { await context.close(); }
  if (video) await video.saveAs(path(out,'interactions.webm'));
}

async function narrow(browser, engine) {
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:engine!=='firefox',reducedMotion:'reduce'});
  const errors=[];
  try {
    const page=await ctx.newPage();
    page.setDefaultTimeout(7500);
    collect(page,errors);
    await page.goto(site.origin);
    const menu=page.getByRole('button',{name:'Меню'});
    await menu.waitFor();
    assert.equal(await page.locator('.brand-intro').isVisible(),false);
    assert.equal(await page.locator('.mark-final').innerText(),identity);
    assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
    const layout=await settled(page);
    assert.ok(!layout.overflow&&!layout.broken);
    if (engine==='chromium') {
      await page.screenshot({path:path(out,'mobile-hero.png')});
      await page.screenshot({path:path(out,'mobile-full.png'),fullPage:true});
    }
    await menu.tap();
    assert.equal(await menu.getAttribute('aria-expanded'),'true');
    await page.getByRole('link',{name:'Связаться'}).tap();
    await page.waitForURL('**/#contact');
    assert.equal(await menu.getAttribute('aria-expanded'),'false');
    assert.ok(await page.getByRole('link',{name:email}).isVisible());
    assert.deepEqual(errors,[]);
  } finally { await ctx.close(); }
  const staticContext=await browser.newContext({javaScriptEnabled:false,viewport:{width:390,height:844}});
  try {
    const page=await staticContext.newPage();
    await page.goto(site.origin+'/#contact');
    assert.equal(await page.getByRole('link',{name:email}).getAttribute('href'),'mailto:'+email);
    assert.equal(await page.locator('[data-contact-form]').isVisible(),false);
    assert.equal(await page.locator('.brand-intro').isVisible(),false);
    assert.equal(await page.locator('.project:visible').count(),17);
  } finally { await staticContext.close(); }
}
try {
  for (const engine of [chromium,firefox,webkit]) {
    const name=engine.name();
    if (process.argv[2]&&process.argv[2]!==name) continue;
    if (!existsSync(engine.executablePath())) { report[name]={status:'NOT TESTED',reason:'Engine unavailable'}; continue; }
    let browser;
    try {
      browser=await engine.launch();
      await desktop(browser,name);
      await narrow(browser,name);
      report[name]={status:'PASS'};
    } catch (error) {
      report[name]={status:'FAIL',error:error.stack};
    } finally { await browser?.close(); }
    console.log(name,report[name]);
  }
} finally {
  site.close();
  await writeFile(path(out,'../identity-qa.json'),JSON.stringify(report,null,2));
}
if (Object.values(report).some(row=>row.status==='FAIL')) process.exitCode=1;
