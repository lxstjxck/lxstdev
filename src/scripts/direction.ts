const preference = matchMedia('(prefers-reduced-motion: no-preference)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const intro = document.querySelector<HTMLElement>('.brand-intro');
const lettering = intro?.querySelector<HTMLElement>('[data-intro-text]');

async function playIntro() {
  if (!intro || !lettering || !preference.matches || location.hash) return;
  if (performance.getEntriesByType('navigation').some(entry => (entry as PerformanceNavigationTiming).type === 'back_forward')) return;
  try {
    if (sessionStorage.getItem('lxst-brand-intro')) return;
    sessionStorage.setItem('lxst-brand-intro', '1');
  } catch { return; }
  try {
    const { gsap } = await import('gsap/gsap-core');
    if (!preference.matches || location.hash || document.hidden) return;
    const text = 'LXST DEV.';
    const step = { value: 0, exit: 0 };
    const close = () => { intro.hidden = true; lettering.textContent = ''; };
    const timeline = gsap.timeline({ paused: true, onComplete: close });
    const abort = new AbortController();
    const stop = () => {
      timeline.kill();
      close();
      abort.abort();
    };
    timeline.to(step, {
      value: text.length, duration: .54, ease: 'steps(9)',
      onUpdate: () => {
        const length = Math.round(step.value);
        lettering.textContent = text.slice(0, length);
        intro.style.setProperty('--brand-length', String(length));
      },
    });
    timeline.to(step, {
      exit: 1, duration: .23, ease: 'power2.in',
      onUpdate: () => {
        intro.style.opacity = String(1 - step.exit);
        intro.style.transform = 'translateX(' + step.exit * 8 + 'px)';
      },
      onComplete: () => abort.abort(),
    }, '+=0.12');
    preference.addEventListener('change', stop, { signal: abort.signal });
    window.addEventListener('pagehide', stop, { signal: abort.signal });
    intro.hidden = false;
    timeline.play();
  } catch { intro.hidden = true; }
}
void playIntro();

const filters = document.querySelector<HTMLElement>('.filters');
if (filters) {
  const marker = document.createElement('span');
  marker.className = 'filter-indicator';
  marker.setAttribute('aria-hidden', 'true');
  filters.prepend(marker);
  let move: Animation | undefined;
  function sync() {
    const active = filters?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!active || !active.offsetWidth) return;
    const previous = marker.getBoundingClientRect();
    move?.cancel();
    marker.style.width = active.offsetWidth + 'px';
    marker.style.height = active.offsetHeight + 'px';
    const transform = 'translate(' + active.offsetLeft + 'px,' + active.offsetTop + 'px)';
    marker.style.transform = transform;
    const next = marker.getBoundingClientRect();
    if (previous.width && preference.matches && 'animate' in marker) {
      marker.style.transformOrigin = 'left top';
      move = marker.animate([
        { transform: transform + ' translate(' + (previous.left - next.left) + 'px,' + (previous.top - next.top) + 'px) scale(' + previous.width / next.width + ',' + previous.height / next.height + ')' },
        { transform }
      ], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
    filters?.setAttribute('data-indicator', '');
  }
  const attributes = new MutationObserver(sync);
  attributes.observe(filters, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
  const size = new ResizeObserver(sync);
  size.observe(filters);
  window.addEventListener('pagehide', event => { if (!event.persisted) { attributes.disconnect(); size.disconnect(); move?.cancel(); } });
  sync();
}

document.querySelectorAll<HTMLElement>('.project').forEach(project => {
  const visual = project.querySelector<HTMLElement>('.project-visual');
  if (!visual) return;
  project.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !finePointer.matches || !preference.matches) return;
    const rect = visual.getBoundingClientRect();
    if (event.clientY < rect.top || event.clientY > rect.bottom) return;
    visual.style.setProperty('--image-x', ((event.clientX - rect.left) / rect.width - .5) * 9 + 'px');
    visual.style.setProperty('--image-y', ((event.clientY - rect.top) / rect.height - .5) * 7 + 'px');
  }, { passive: true });
  project.addEventListener('pointerleave', () => {
    visual.style.removeProperty('--image-x');
    visual.style.removeProperty('--image-y');
  });
});
