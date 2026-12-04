// Progressive hash navigation: keep the original anchors and all static content.
export {};

interface Entrance {
  selector: string;
  from: string;
  duration: number;
  delay?: number;
  stagger?: number;
}

const entrances: Record<string, Entrance[]> = {
  projects: [
    { selector: '.section-head', from: 'translateX(-22px)', duration: 380 },
    { selector: '.catalog-tool', from: 'translateY(8px)', duration: 260, delay: 50 },
    { selector: '.card-image', from: 'translateY(20px)', duration: 320, delay: 85, stagger: 45 },
  ],
  products: [
    { selector: '.product-heading', from: 'translateX(-22px)', duration: 430 },
    { selector: '.product-intro', from: 'translateX(-24px)', duration: 460, delay: 30 },
    { selector: '.product-media', from: 'translateX(24px)', duration: 510, delay: 55 },
  ],
  services: [
    { selector: '#services-heading', from: 'translateX(-22px)', duration: 360 },
    { selector: '.service-list > article', from: 'translateX(20px)', duration: 350, delay: 65, stagger: 60 },
  ],
  contact: [
    { selector: '#contact-heading', from: 'translateX(-18px)', duration: 360 },
    { selector: '.contact-email-address, .contact-email-actions', from: 'translateY(8px)', duration: 280, delay: 40 },
    { selector: '.contact-question', from: 'translateY(10px)', duration: 260, delay: 55, stagger: 45 },
  ],
};

const main = document.querySelector<HTMLElement>('#main');
const root = document.documentElement;
if (main) {
  const views = [...main.querySelectorAll<HTMLElement>(':scope > section')]
    .filter(section => section.hasAttribute('data-lx-stage') || ['projects','products','services','contact'].includes(section.id));
  const home = views.find(view => view.hasAttribute('data-lx-stage'));
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const header = document.querySelector('.site-shell');
  const animations = new Set<Animation>();
  let active: HTMLElement | undefined;
  let frame = 0;

  function cancelEntrance() {
    cancelAnimationFrame(frame);
    for (const animation of animations) animation.cancel();
    animations.clear();
  }

  function playEntrance(view: HTMLElement) {
    if (!motion.matches || document.body.hasAttribute('data-lx-paused') || !('animate' in view)) return;
    const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
    for (const { selector, from, duration, delay = 0, stagger = 0 } of entrances[view.id] ?? []) {
      const visible = [...view.querySelectorAll<HTMLElement>(selector)].filter(element => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.bottom > headerBottom && rect.top < innerHeight;
      });
      visible.forEach((element, index) => {
        const offset = delay + index * stagger;
        if (offset + duration > 650 || element.matches('.contact-question:focus-within')) return;
        const animation = element.animate(
          [{ opacity: .15, transform: from }, { opacity: 1, transform: 'none' }],
          { duration, delay: offset, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }
        );
        animations.add(animation);
        const remove = () => animations.delete(animation);
        void animation.finished.then(remove, remove);
      });
    }
  }

  function targetFor(hash: string) {
    if (!hash || hash === '#top') return home;
    if (hash === '#main') return active || home;
    let id: string;
    try { id = decodeURIComponent(hash.slice(1)); } catch { return undefined; }
    const target = document.getElementById(id);
    return views.find(view => view === target || (target && view.contains(target)));
  }
  function show(next: HTMLElement | undefined, animate: boolean) {
    if (!next || next === active) return false;
    cancelEntrance();
    const returningHome = next === home;
    const leavingHome = active === home;
    active = next;
    views.forEach(view => { view.hidden = view !== next; view.inert = view !== next; });
    document.body.dataset.lxScreen = next === home ? 'home' : next.id;
    root.removeAttribute('data-anchor-motion');
    if (animate) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (returningHome || leavingHome) home?.dispatchEvent(new Event('lxst:home-visibility'));
      // Measure after the link's default hash scroll, including links into a product.
      if (!returningHome) frame = requestAnimationFrame(() => playEntrance(next));
    }
    return true;
  }
  show(targetFor(location.hash) || home, false);
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || link.classList.contains('skip') || link.hasAttribute('data-open-gallery')) return;
    if (show(targetFor(link.hash), true)) {
      root.setAttribute('data-lx-view-switch','');
      window.setTimeout(() => root.removeAttribute('data-lx-view-switch'), 0);
    }
  }, { capture: true });
  function onHistory() { show(targetFor(location.hash) || home, true); }
  window.addEventListener('hashchange', onHistory);
  window.addEventListener('popstate', onHistory);
  motion.addEventListener('change', () => { if (!motion.matches) cancelEntrance(); });
  new MutationObserver(() => {
    if (document.body.hasAttribute('data-lx-paused')) cancelEntrance();
  }).observe(document.body, { attributeFilter: ['data-lx-paused'] });
  main.addEventListener('focusin', event => {
    const question = (event.target as Element).closest('.contact-question');
    if (!question) return;
    for (const animation of animations) {
      if ((animation.effect as KeyframeEffect | null)?.target === question) animation.cancel();
    }
  });
  window.addEventListener('pagehide', cancelEntrance);
}
