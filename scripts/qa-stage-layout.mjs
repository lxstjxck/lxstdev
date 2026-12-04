import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';
import { server } from './browser.mjs';
import { path, save } from './shared.mjs';

const output = path('artifacts/stage-layout-fix');
const baseline = process.argv.includes('--baseline');
const viewports = [[1894, 900], [1920, 1080], [1440, 900], [1280, 720], [390, 844], [320, 568]];
const directions = [0, 1, 2, 0, 2, 1, 0];
const boxes = ['.lx-stage', '.lx-strip', '.lx-stage-foot', '.footer'];
const fields = ['x', 'y', 'width', 'height', 'bottom', 'right'];
await mkdir(output, { recursive: true });
const site = await server(baseline ? path(output, 'baseline-dist') : path('dist'), { headers: {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
} });

async function open(page) {
  await page.goto(site.origin);
  await page.locator('[data-lx-controls]').waitFor();
  await page.waitForFunction(() => document.body.dataset.lxScreen === 'home' && document.querySelector('.brand-intro').hidden);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(document.querySelector('[data-lx-stage]').getAnimations({ subtree: true }).map(animation => animation.finished));
  });
  assert.equal(await page.locator('[data-lx-stage]').getByRole('heading', { name: 'LXST Overlay', exact: true }).count(), 1);
}

async function sample(page, index, action, { animated = true, allowDrift = baseline } = {}) {
  const result = await page.evaluate(async ({ index, action, animated, boxes, fields }) => {
    const root = document.querySelector('[data-lx-stage]');
    const frame = root.querySelector('.lx-stage-frame');
    const elements = [...boxes.map(selector => document.querySelector(selector)), ...(frame ? [frame] : [])];
    const rects = () => elements.map(element => {
      const rect = element.getBoundingClientRect();
      return Object.fromEntries(fields.map(field => [field, rect[field]]));
    });
    const buttons = [...root.querySelectorAll('[data-lx-select]')];
    const before = rects();
    const frames = [];
    let sawTransition = false;
    let frameTransformed = false;
    let done = false;
    const end = performance.now() + 4000;
    const measure = async () => {
      while (!done && performance.now() < end) {
        await new Promise(requestAnimationFrame);
        frames.push(rects());
        sawTransition ||= Boolean(root.querySelector('[data-lx-transition]'));
        frameTransformed ||= frame ? getComputedStyle(frame).transform !== 'none' || frame.getAnimations().length > 0 : false;
      }
    };
    const recording = measure();
    if (action === 'keyboard') {
      // Playwright sends the native key while the frame sampler is running.
      window.stageLayoutSampling = true;
    } else {
      buttons[index].click();
      if (action === 'rapid') {
        await new Promise(requestAnimationFrame);
        buttons[(index + 1) % buttons.length].click();
        await new Promise(requestAnimationFrame);
        buttons[(index + 2) % buttons.length].click();
        await new Promise(requestAnimationFrame);
        buttons[index].click();
      }
      if (action === 'pause') {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        document.querySelector('[data-lx-motion]').click();
      }
    }
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      if (buttons[index].getAttribute('aria-pressed') === 'true' && !root.querySelector('[data-lx-transition]')) break;
    }
    await new Promise(requestAnimationFrame);
    done = true;
    await recording;
    const after = rects();
    const max = before.map((rect, i) => Math.max(...[...frames, after].flatMap(frame =>
      fields.map(field => Math.abs(frame[i][field] - rect[field]))
    )));
    const panels = [...root.querySelectorAll('[data-lx-panel]')];
    return { animated, sawTransition, frameTransformed, max, before, after, frames: frames.length,
      active: panels.filter(panel => !panel.hidden && !panel.inert && panel.getAttribute('aria-hidden') !== 'true')
        .map(panel => Number(panel.dataset.lxPanel)),
      inactive: panels.filter(panel => panel.hidden && panel.inert && panel.getAttribute('aria-hidden') === 'true').length,
      settled: !root.querySelector('[data-lx-transition]'), still: root.getAnimations({ subtree: true })
        .every(animation => !animation.effect.target.closest('[data-lx-panel]'))
    };
  }, { index, action, animated, boxes, fields });
  assert.deepEqual(result.active, [index]);
  assert.equal(result.inactive, 2);
  assert.ok(result.settled && result.still, 'Scene did not settle');
  assert.equal(result.sawTransition, animated, action);
  assert.ok(!result.frameTransformed, 'Frame itself was animated');
  if (!allowDrift) {
    assert.equal(result.max.length, boxes.length + 1, 'Missing stationary frame');
    assert.ok(result.max.every(delta => delta <= 1), `${action} to ${index}, drift: ${result.max}`);
  }
  return result;
}

async function verifyText(page, index) {
  const outside = await page.locator(`[data-lx-panel="${index}"]`).evaluate(panel => {
    const stage = panel.parentElement.getBoundingClientRect();
    const strip = document.querySelector('.lx-strip').getBoundingClientRect();
    const within = (node, box) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].filter(rect => rect.left < box.left - 1 || rect.right > box.right + 1 ||
        rect.top < box.top - 1 || rect.bottom > box.bottom + 1)
        .map(rect => ({ element: node.className || node.tagName, text: node.textContent.trim(), rect: rect.toJSON(), box: box.toJSON() }));
    };
    return [
      ...[...panel.querySelectorAll('.lx-tech-label, .lx-tech-list li, h2 span, .lx-description, .lx-open')].flatMap(node => within(node, stage)),
      ...[...document.querySelectorAll('.lx-choice')].flatMap(node => within(node, strip))
    ];
  });
  assert.deepEqual(outside, [], 'Text outside its container');
}

async function runCase(browser, name, width, height, textScale) {
  const id = `${name}-${width}x${height}-${textScale}`;
  const video = name === 'chromium' && width === 1894 && textScale === 100;
  const context = await browser.newContext({
    viewport: { width, height }, hasTouch: width < 500,
    isMobile: name !== 'firefox' && width < 500,
    ...(video && { recordVideo: { dir: path(output, 'video'), size: { width, height } } })
  });
  const page = await context.newPage();
  try {
    await open(page);
    if (textScale === 200) {
      await page.evaluate(() => {
        // Text-only scaling leaves the viewport and media queries unchanged across engines.
        const nodes = [...document.querySelectorAll('.lx-tech, .lx-panel h2, .lx-description, .lx-open, .lx-choice, .lx-stage-foot')];
        const sizes = nodes.map(node => parseFloat(getComputedStyle(node).fontSize));
        nodes.forEach((node, i) => { node.style.fontSize = 2 * sizes[i] + 'px'; });
      });
    }
    if (!baseline) await verifyText(page, 0);
    const transitions = [];
    for (const [step, index] of directions.slice(1).entries()) {
      transitions.push({ from: directions[step], to: index, ...await sample(page, index, 'select') });
      if (!baseline) await verifyText(page, index);
      if (name === 'chromium' && step < 3 && (video || width === 320)) {
        const label = baseline ? 'before' : 'after';
        await page.locator('[data-lx-stage]').screenshot({ path: path(output, `${label}-${width}x${height}-${textScale}-scene-${index}.png`) });
      }
    }
    if (baseline) return { id, transitions };
    const scenarios = { rapid: await sample(page, 2, 'rapid') };
    const buttons = page.locator('[data-lx-select]');
    // Measure navigation within the strip after bringing it into view at 200%.
    await page.locator('.lx-strip').scrollIntoViewIfNeeded();
    await buttons.nth(2).evaluate(button => button.focus({ preventScroll: true }));
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    for (const [key, index] of [['ArrowRight', 0], ['End', 2], ['ArrowLeft', 1], ['Home', 0]]) {
      await page.evaluate(() => { window.stageLayoutSampling = false; });
      const recording = sample(page, index, 'keyboard');
      await page.waitForFunction(() => window.stageLayoutSampling);
      await page.keyboard.press(key);
      scenarios[key] = await recording;
      assert.equal(await buttons.nth(index).evaluate(button => document.activeElement === button), true);
    }
    scenarios.pause = await sample(page, 1, 'pause');
    assert.equal(await page.locator('[data-lx-motion]').getAttribute('aria-pressed'), 'true');
    scenarios.paused = await sample(page, 2, 'select', { animated: false });
    await page.locator('[data-lx-motion]').dispatchEvent('click');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('[data-lx-motion]').waitFor({ state: 'hidden' });
    scenarios.reduced = await sample(page, 0, 'select', { animated: false });
    if (width < 500) {
      await buttons.nth(1).tap();
      await verifyText(page, 1);
      assert.equal(await buttons.nth(1).getAttribute('aria-pressed'), 'true');
    }
    return { id, transitions, scenarios };
  } finally {
    await context.close();
    if (video) {
      const recording = page.video();
      const destination = path(output, baseline ? 'before-1894x900.webm' : 'after-1894x900.webm');
      await recording.saveAs(destination);
      await recording.delete();
    }
  }
}

async function runEngine(name, engine) {
  const browser = await engine.launch();
  const results = [];
  try {
    for (const [width, height] of baseline ? viewports.slice(0, 1) : viewports) {
      for (const scale of baseline ? [100] : [100, 200]) {
        const result = await runCase(browser, name, width, height, scale).catch(error => {
          throw new Error(`${name} ${width}×${height} / ${scale}%`, { cause: error });
        });
        results.push(result);
        console.log('PASS', result.id);
      }
    }
    if (!baseline) {
      const staticPage = await browser.newPage({ javaScriptEnabled: false });
      await staticPage.goto(site.origin);
      await staticPage.locator('[data-lx-stage]').getByRole('heading', { name: 'LXST Overlay', exact: true }).waitFor();
      assert.equal(await staticPage.locator('.lx-strip').isVisible(), false);
      assert.equal(await staticPage.locator('[data-lx-panel="1"]').isVisible(), false);
      assert.ok(await staticPage.locator('[data-lx-panel="0"] .lx-open').isVisible());
      await staticPage.close();
    }
  } finally {
    await browser.close();
  }
  return results;
}

try {
  const engines = baseline ? { chromium } : { chromium, firefox, webkit };
  const results = await Promise.allSettled(Object.entries(engines).map(([name, engine]) => runEngine(name, engine)));
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'Stage layout checks failed');
  const report = results.flatMap(result => result.value);
  if (baseline) assert.ok(report[0].transitions.some(result => result.max.some(delta => delta > 1)), 'Baseline did not reproduce layout shift');
  await save(path(output, baseline ? 'before.json' : 'after.json'), report);
} finally {
  site.close();
}
