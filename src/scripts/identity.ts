const preference = matchMedia('(prefers-reduced-motion: no-preference)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const brand = 'LXST / DEV';
const intro = document.querySelector<HTMLElement>('.brand-intro');
const introType = intro?.querySelector<HTMLElement>('[data-intro-text]');
const mark = document.querySelector<HTMLElement>('.header-mark');
const markType = mark?.querySelector<HTMLElement>('[data-brand-type]');

if (intro && introType && mark && markType && preference.matches && !location.hash && !document.hidden) {
  const historyReturn = performance.getEntriesByType('navigation')
    .some(entry => (entry as PerformanceNavigationTiming).type === 'back_forward');
  let showIntro = false;
  try {
    showIntro = !historyReturn && performance.now() < 850 && !sessionStorage.getItem('lxst-brand-intro');
    if (showIntro) sessionStorage.setItem('lxst-brand-intro', '1');
  } catch { /* The header can still animate when storage is disabled. */ }

  if (!historyReturn) {
    const controller = new AbortController();
    const { signal } = controller;
    const began = performance.now();
    const markStart = showIntro ? 580 : 0;
    let frame = 0;
    let settled = false;
    function finish(blink = true) {
      if (settled || !intro || !mark || !markType) return;
      settled = true;
      cancelAnimationFrame(frame);
      intro.hidden = true;
      markType.hidden = true;
      mark.removeAttribute('data-writing');
      if (blink && preference.matches) mark.setAttribute('data-complete', '');
      controller.abort();
    }
    function write(element: HTMLElement, progress: number) {
      const length = progress > 0 ? Math.min(brand.length, Math.max(1, Math.floor(progress * (brand.length + 1)))) : 0;
      if (element.textContent !== brand.slice(0, length)) element.textContent = brand.slice(0, length);
    }
    function tick(now: number) {
      if (!intro || !introType || !mark || !markType) return finish(false);
      const elapsed = now - began;
      if (showIntro && elapsed < 845) write(introType, elapsed / 445);
      if (showIntro && elapsed >= 845) intro.hidden = true;
      if (elapsed >= markStart && !markType.textContent) markType.textContent = brand[0];
      else if (elapsed < markStart + 440) write(markType, (elapsed - markStart) / 440);
      else {
        write(markType, 1);
        frame = requestAnimationFrame(() => finish());
        return;
      }
      frame = requestAnimationFrame(tick);
    }
    introType.textContent = showIntro ? brand[0] : '';
    intro.hidden = !showIntro;
    markType.hidden = false;
    markType.textContent = '';
    mark.setAttribute('data-writing', '');
    preference.addEventListener('change', () => finish(false), { signal });
    window.addEventListener('pagehide', () => finish(false), { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) finish(false); }, { signal });
    window.addEventListener('pointerdown', () => finish(false), { signal, capture: true, passive: true });
    window.addEventListener('keydown', () => finish(false), { signal, capture: true });
    frame = requestAnimationFrame(tick);
  }
}

document.body.setAttribute('data-brand-ready', '');
document.dispatchEvent(new Event('lxst:brand-ready'));

const workspace = document.querySelector<HTMLElement>('[data-workspace]');
if (workspace) {
  let frame = 0;
  let x = 0;
  let y = 0;
  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    workspace?.style.removeProperty('--desk-x');
    workspace?.style.removeProperty('--desk-y');
  }
  workspace.addEventListener('pointermove', event => {
    if (!finePointer.matches || !preference.matches || event.pointerType !== 'mouse') return;
    const { left, top, width, height } = workspace.getBoundingClientRect();
    x = ((event.clientX - left) / width - .5) * 16;
    y = ((event.clientY - top) / height - .5) * 12;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      workspace.style.setProperty('--desk-x', x + 'px');
      workspace.style.setProperty('--desk-y', y + 'px');
    });
  }, { passive: true });
  workspace.addEventListener('pointerleave', reset);
  workspace.addEventListener('pointercancel', reset);
  preference.addEventListener('change', reset);
  finePointer.addEventListener('change', reset);
  window.addEventListener('pagehide', reset);
}

export {};
