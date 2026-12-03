export {};

const header = document.querySelector<HTMLElement>('.site-shell');
const nav = header?.querySelector<HTMLElement>('.site-navigation');
const toggle = header?.querySelector<HTMLButtonElement>('[data-nav-toggle]');
const progress = header?.querySelector<HTMLElement>('.reading-progress span');
const topLink = header?.querySelector<HTMLAnchorElement>('.header-top');
const root = document.documentElement;
const narrow = matchMedia('(max-width: 34rem)');
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const mouse = matchMedia('(any-hover: hover) and (any-pointer: fine)');
const lifetime = new AbortController();
const { signal } = lifetime;

if (header && nav && toggle && progress && topLink) {
  const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
  const sections = [...document.querySelectorAll<HTMLElement>('main > section[id]')];
  let headerSize = 0;
  let navFrame = 0;
  let anchorTimer = 0;
  let anchorTarget = "";
  let currentLink: HTMLAnchorElement | undefined;

  function setMenu(open: boolean, returnFocus = false) {
    if (!nav || !toggle) return;
    if (returnFocus && nav.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    toggle.setAttribute('aria-expanded', String(open));
    nav.inert = narrow.matches && !open;
    nav.toggleAttribute('data-open', open);
  }

  function updateScroll() {
    navFrame = 0;
    if (!header || !progress || !topLink) return;
    header.toggleAttribute('data-scrolled', scrollY > 14);
    const total = root.scrollHeight - innerHeight;
    progress.style.transform = 'scaleX(' + (total > 0 ? Math.min(1, Math.max(0, scrollY / total)) : 0) + ')';
    if (scrollY > innerHeight || document.activeElement === topLink) topLink.removeAttribute('data-away');
    else topLink.setAttribute('data-away', '');
    const readingLine = headerSize + Math.min(180, innerHeight * .24);
    const screen = document.body.dataset.lxScreen;
    let active = screen && screen !== 'home' ? screen : '';
    for (const section of screen ? [] : sections) {
      if (section.getBoundingClientRect().top > readingLine) break;
      active = section.id === 'featured' ? 'projects' : section.id;
    }
    const next = links.find(link => link.hash === '#' + active);
    if (next !== currentLink) {
      currentLink?.removeAttribute('aria-current');
      next?.setAttribute('aria-current', 'location');
      currentLink = next;
    }
  }

  function scheduleScroll() {
    if (!navFrame) navFrame = requestAnimationFrame(updateScroll);
  }

  function measure() {
    headerSize = header?.getBoundingClientRect().height ?? 0;
    root.style.setProperty('--header-offset', headerSize + 'px');
    scheduleScroll();
  }

  function clearAnchorMotion() {
    root.removeAttribute('data-anchor-motion');
    anchorTarget = '';
    clearTimeout(anchorTimer);
  }

  header.setAttribute('data-header-ready', '');
  toggle.hidden = false;
  topLink.hidden = false;
  setMenu(false);
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(header);
  observer.observe(document.body);
  narrow.addEventListener('change', () => { setMenu(false, narrow.matches); measure(); }, { signal });
  motion.addEventListener('change', clearAnchorMotion, { signal });
  toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'), { signal });
  header.addEventListener('focusout', scheduleScroll, { signal });
  document.addEventListener('pointerdown', event => {
    if (narrow.matches && !header.contains(event.target as Node)) setMenu(false);
  }, { signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && narrow.matches && toggle.getAttribute('aria-expanded') === 'true') {
      event.preventDefault();
      toggle.focus({ preventScroll: true });
      setMenu(false);
    }
    if (['Escape', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) clearAnchorMotion();
  }, { signal });
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || link.classList.contains('skip') || link.hasAttribute('data-open-gallery')) return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    if (root.hasAttribute('data-lx-view-switch')) clearAnchorMotion();
    else if (motion.matches) {
      clearTimeout(anchorTimer);
      anchorTarget = link.hash;
      root.setAttribute('data-anchor-motion', '');
      anchorTimer = window.setTimeout(clearAnchorMotion, 1100);
    }
    if (target === root) header.querySelector<HTMLElement>('.wordmark')?.focus({ preventScroll: true });
    else if (!target.hidden) target.focus({ preventScroll: true });
    if (narrow.matches) setMenu(false);
  }, { signal });
  document.addEventListener('scrollend', clearAnchorMotion, { signal });
  window.addEventListener('popstate', () => { if (location.hash !== anchorTarget) clearAnchorMotion(); }, { signal });
  window.addEventListener('scroll', scheduleScroll, { passive: true, signal });
  window.addEventListener('resize', scheduleScroll, { passive: true, signal });
  window.addEventListener('pageshow', scheduleScroll, { signal });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) observer.disconnect();
    cancelAnimationFrame(navFrame);
    navFrame = 0;
    clearAnchorMotion();
  }, { signal });
}

let wheelFrame = 0;
let wheelStart = 0;
let wheelFrom = 0;
let wheelTo = 0;
let written = 0;

function stopWheel() {
  cancelAnimationFrame(wheelFrame);
  wheelFrame = 0;
}

function wheelStep(now: number) {
  if (Math.abs(scrollY - written) > 2 || document.querySelector('dialog[open]')) return stopWheel();
  const fraction = Math.min(1, (now - wheelStart) / 190);
  const position = wheelFrom + (wheelTo - wheelFrom) * (1 - (1 - fraction) ** 3);
  window.scrollTo({ top: position, behavior: 'instant' });
  written = scrollY;
  if (fraction < 1) wheelFrame = requestAnimationFrame(wheelStep);
  else wheelFrame = 0;
}

function smoothWheel(event: WheelEvent) {
  const mode = event.deltaMode;
  const { deltaX, deltaY } = event;
  // Pixel pulses that resemble a trackpad gesture keep the browser's own momentum.
  const discrete = mode === WheelEvent.DOM_DELTA_LINE || (Number.isInteger(deltaY) && Math.abs(deltaY) >= 70 && deltaY % 10 === 0);
  if (!event.cancelable || event.defaultPrevented || !discrete || deltaX || event.deltaZ || event.ctrlKey || event.altKey ||
      event.shiftKey || event.metaKey || root.hasAttribute('data-anchor-motion') || document.querySelector('dialog[open]')) {
    stopWheel();
    return;
  }
  for (const node of event.composedPath()) {
    if (node === document.body || node === root) break;
    if (node instanceof HTMLElement && (node.isContentEditable || node.matches('select, input[type="number"], dialog') ||
      (node.scrollHeight > node.clientHeight && /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)))) return stopWheel();
  }
  const max = root.scrollHeight - innerHeight;
  const delta = Math.sign(deltaY) * Math.min(innerHeight * .65, Math.abs(deltaY) * (mode === 1 ? 34 : 1));
  const carried = wheelFrame && Math.sign(wheelTo - scrollY) === Math.sign(delta) ? wheelTo : scrollY;
  const target = Math.min(max, Math.max(0, carried + delta));
  if (Math.abs(target - scrollY) < 1) return;
  event.preventDefault();
  stopWheel();
  written = wheelFrom = scrollY;
  wheelTo = target;
  wheelStart = performance.now();
  wheelFrame = requestAnimationFrame(wheelStep);
}

function syncWheel() {
  window.removeEventListener('wheel', smoothWheel);
  stopWheel();
  if (motion.matches && mouse.matches) window.addEventListener('wheel', smoothWheel, { passive: false, signal });
}

const magnet = document.querySelector<HTMLElement>('[data-magnet]');
const magnetSurface = magnet?.querySelector<HTMLElement>('.magnet-surface');
if (magnet && magnetSurface) {
  let magnetFrame = 0;
  let x = 0;
  let y = 0;
  const clearMagnet = () => {
    cancelAnimationFrame(magnetFrame);
    magnetFrame = 0;
    magnetSurface.style.removeProperty('--magnet-x');
    magnetSurface.style.removeProperty('--magnet-y');
  };
  magnet.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !motion.matches || !mouse.matches) return;
    const bounds = magnet.getBoundingClientRect();
    const relativeX = (event.clientX - bounds.left) / bounds.width - .5;
    const relativeY = (event.clientY - bounds.top) / bounds.height - .5;
    x = Math.max(-8, Math.min(8, relativeX * 16));
    y = Math.max(-6, Math.min(6, relativeY * 12));
    if (magnetFrame) return;
    magnetFrame = requestAnimationFrame(() => {
      magnetFrame = 0;
      magnetSurface.style.setProperty('--magnet-x', x + 'px');
      magnetSurface.style.setProperty('--magnet-y', y + 'px');
    });
  }, { signal });
  for (const event of ['pointerleave', 'pointercancel', 'pointerdown', 'blur']) {
    magnet.addEventListener(event, clearMagnet, { signal });
  }
  motion.addEventListener('change', clearMagnet, { signal });
  window.addEventListener('pagehide', clearMagnet, { signal });
}

syncWheel();
motion.addEventListener('change', syncWheel, { signal });
mouse.addEventListener('change', syncWheel, { signal });
for (const name of ['keydown', 'pointerdown', 'touchstart', 'hashchange', 'popstate']) {
  window.addEventListener(name, stopWheel, { passive: true, capture: true, signal });
}
window.addEventListener('pagehide', event => {
  stopWheel();
  if (!event.persisted) lifetime.abort();
}, { signal });
