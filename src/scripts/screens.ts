// Progressive hash navigation: keep the original anchors and all static content.
export {};
const main = document.querySelector<HTMLElement>('#main');
const root = document.documentElement;
if (main) {
  const views = [...main.querySelectorAll<HTMLElement>(':scope > section')]
    .filter(section => section.hasAttribute('data-lx-stage') || ['projects','products','services','contact'].includes(section.id));
  const home = views.find(view => view.hasAttribute('data-lx-stage'));
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let active: HTMLElement | undefined;
  let animation: Animation | undefined;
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
    animation?.cancel();
    active = next;
    views.forEach(view => { view.hidden = view !== next; view.inert = view !== next; });
    document.body.dataset.lxScreen = next === home ? 'home' : next.id;
    root.removeAttribute('data-anchor-motion');
    if (animate) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (motion.matches && !document.body.hasAttribute('data-lx-paused') && 'animate' in next) {
        animation = next.animate(
          [{ opacity: .25, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
          { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' }
        );
      }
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
  motion.addEventListener('change', () => { if (!motion.matches) animation?.cancel(); });
  window.addEventListener('pagehide', () => animation?.cancel());
}
