const motion = matchMedia('(prefers-reduced-motion: no-preference)');

if ('IntersectionObserver' in window) {
  const reveals = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      reveals.unobserve(entry.target);
      if (motion.matches) entry.target.setAttribute('data-revealed', '');
    }
  }, { threshold: .12 });
  document.querySelectorAll('[data-reveal]').forEach(element => {
    if (element.getBoundingClientRect().top >= innerHeight) reveals.observe(element);
  });
}

const filters = document.querySelector<HTMLElement>('#filters');
const grid = document.querySelector<HTMLElement>('.project-grid');
const cards = [...document.querySelectorAll<HTMLElement>('.project[data-category]')];
const count = document.querySelector('#visible-count');
const filterStatus = document.querySelector('#filter-status');

if (filters && grid && count && filterStatus) {
  const categoryButtons = [...filters.querySelectorAll<HTMLButtonElement>('[data-filter]')];
  const viewButtons = [...filters.querySelectorAll<HTMLButtonElement>('[data-view]')];
  const ease = 'cubic-bezier(.22, 1, .36, 1)';
  let update = 0;
  let animations: Animation[] = [];
  let activeCategory = '';

  function readUrl() {
    const params = new URLSearchParams(location.search);
    const category = params.get('category');
    activeCategory = categoryButtons.some(item => item.dataset.filter === category) ? category ?? '' : '';
    return params.get('view') === 'gallery' ? 'grid' : 'list';
  }

  function writeUrl(view: string) {
    const url = new URL(location.href);
    if (activeCategory) url.searchParams.set('category', activeCategory);
    else url.searchParams.delete('category');
    if (view === 'grid') url.searchParams.set('view', 'gallery');
    else url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
  }

  function onScreen(rect: DOMRect) {
    return rect.bottom > 0 && rect.top < innerHeight;
  }

  async function render(view: string, animate: boolean, announce: boolean) {
    if (!grid || !count || !filterStatus) return;
    const run = ++update;
    animations.forEach(animation => animation.cancel());
    animations = [];
    animate = animate && motion.matches && 'animate' in Element.prototype;
    const next = new Set(cards.filter(card => !activeCategory || card.dataset.category === activeCategory));
    const visible = cards.filter(card => !card.hidden);
    const wasVisible = new Set(visible);
    const starting = new Map(animate ? visible.map(card => [card, card.getBoundingClientRect()] as const) : []);
    categoryButtons.forEach(item => item.setAttribute('aria-pressed', String(item.dataset.filter === activeCategory)));
    viewButtons.forEach(item => item.setAttribute('aria-pressed', String(item.dataset.view === view)));
    if (animate) {
      animations = visible.filter(card => !next.has(card) && onScreen(starting.get(card)!))
        .map(card => card.animate({ opacity: [1, 0] }, { duration: 135, fill: 'forwards' }));
      if (animations.length) await Promise.allSettled(animations.map(animation => animation.finished));
      if (run !== update) return;
      animations.forEach(animation => animation.cancel());
      animations = [];
    }
    const focusedCard = document.activeElement?.closest<HTMLElement>('.project');
    if (focusedCard && !next.has(focusedCard)) {
      categoryButtons.find(item => item.dataset.filter === activeCategory)?.focus({ preventScroll: true });
    }
    grid.dataset.layout = view;
    cards.forEach(card => { card.hidden = !next.has(card); });
    count.textContent = String(next.size);
    if (announce) filterStatus.textContent = 'Проектов в выбранной категории: ' + next.size;

    if (!animate) return;
    for (const card of next) {
      const current = card.getBoundingClientRect();
      if (!onScreen(current)) continue;
      const previous = starting.get(card);
      if (!wasVisible.has(card) || !previous) {
        animations.push(card.animate({ opacity: [.15, 1], transform: ['translateY(8px)', 'none'] }, { duration: 290, easing: ease }));
        continue;
      }
      const dx = previous.left - current.left;
      const dy = previous.top - current.top;
      if (Math.abs(dx) + Math.abs(dy) > 1 && onScreen(previous)) {
        animations.push(card.animate({ transform: ['translate(' + dx + 'px, ' + dy + 'px)', 'none'] }, { duration: 380, easing: ease }));
      }
    }
  }

  function revealLinkedCard(view: string) {
    const target = cards.find(card => '#' + card.id === location.hash);
    if (!target || !activeCategory || target.dataset.category === activeCategory) return false;
    activeCategory = '';
    writeUrl(view);
    void render(view, false, false);
    target.scrollIntoView();
    return true;
  }

  filters.hidden = false;
  const initialView = readUrl();
  if (!revealLinkedCard(initialView)) void render(initialView, false, false);
  filters.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-filter], [data-view]');
    if (!button || button.getAttribute('aria-pressed') === 'true') return;
    const category = button.dataset.filter;
    if (category !== undefined) activeCategory = category;
    const view = button.dataset.view ?? viewButtons.find(item => item.getAttribute('aria-pressed') === 'true')?.dataset.view ?? 'list';
    writeUrl(view);
    void render(view, true, category !== undefined);
  });
  window.addEventListener('popstate', () => {
    const view = readUrl();
    if (!revealLinkedCard(view)) void render(view, false, true);
  });
  window.addEventListener('hashchange', () => { revealLinkedCard(readUrl()); });
  motion.addEventListener('change', () => {
    if (!motion.matches) void render(readUrl(), false, false);
  });
}

const gallery = document.querySelector<HTMLDialogElement>('#gallery');
const galleryTitle = document.querySelector('#gallery-title');
const galleryBody = gallery?.querySelector('.gallery-body');
const templates = new Map([...document.querySelectorAll<HTMLTemplateElement>('[data-project-gallery]')]
  .map(template => [template.dataset.projectGallery, template]));

if (gallery && galleryTitle && galleryBody && typeof gallery.showModal === 'function') {
  document.querySelectorAll<HTMLButtonElement>('[data-gallery-button]').forEach(button => {
    button.hidden = false;
    const fallback = button.parentElement?.querySelector<HTMLElement>('[data-project-title]');
    if (fallback) fallback.hidden = true;
  });
  let opener: HTMLElement | null = null;
  let imageRequest = 0;
  let pending: HTMLButtonElement | null = null;

  async function chooseImage(control: HTMLButtonElement) {
    if (!galleryBody || !galleryTitle) return;
    const stage = galleryBody.querySelector('.gallery-stage');
    const caption = galleryBody.querySelector('figcaption');
    const src = control.dataset.galleryImage;
    if (!stage || !caption || !src || pending === control) return;
    if (control.getAttribute('aria-pressed') === 'true' && stage.querySelector('img')?.getAttribute('src') === src) {
      imageRequest++;
      pending = null;
      stage.removeAttribute('aria-busy');
      caption.textContent = control.dataset.imageLabel || '';
      return;
    }
    const request = ++imageRequest;
    pending = control;
    stage.setAttribute('aria-busy', 'true');
    const image = new Image();
    const label = control.dataset.imageLabel || '';
    image.alt = label + ' — ' + galleryTitle.textContent;
    image.src = src;
    try {
      if (typeof image.decode === 'function') await image.decode();
      else if (!image.complete) await new Promise<void>((resolve, reject) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', reject, { once: true });
      });
      if (request !== imageRequest) return;
      if (!image.naturalWidth) throw new Error('Empty image');
      image.width = image.naturalWidth;
      image.height = image.naturalHeight;
      galleryBody.querySelectorAll('[data-gallery-image]').forEach(item => item.setAttribute('aria-pressed', String(item === control)));
      stage.replaceChildren(image);
      caption.textContent = label;
    } catch {
      if (request !== imageRequest) return;
      const message = 'Снимок не загрузился. Повторите попытку или выберите другой снимок.';
      if (!stage.querySelector('img')) {
        const error = document.createElement('p');
        error.className = 'gallery-error';
        error.textContent = message;
        stage.replaceChildren(error);
      }
      caption.textContent = message;
    } finally {
      if (request === imageRequest) {
        pending = null;
        stage.removeAttribute('aria-busy');
      }
    }
  }

  document.addEventListener('click', event => {
    const trigger = (event.target as Element).closest<HTMLElement>('[data-open-gallery]');
    if (!trigger || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || gallery.open) return;
    const slug = trigger.dataset.openGallery;
    const template = templates.get(slug);
    const card = document.getElementById('project-' + slug);
    const title = card?.querySelector('[data-project-title]')?.textContent;
    if (!template || !title) return;
    event.preventDefault();
    opener = trigger;
    galleryTitle.textContent = title;
    galleryBody.replaceChildren(template.content.cloneNode(true));
    gallery.showModal();
    gallery.scrollTop = 0;
    const first = galleryBody.querySelector<HTMLButtonElement>('[data-gallery-image]');
    if (first) void chooseImage(first);
  });
  gallery.addEventListener('click', event => {
    const control = (event.target as Element).closest<HTMLButtonElement>('[data-gallery-image]');
    if (control) void chooseImage(control);
  });
  gallery.addEventListener('keydown', event => {
    const control = (event.target as Element).closest<HTMLButtonElement>('[data-gallery-image]');
    if (!control || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const controls = [...gallery.querySelectorAll<HTMLButtonElement>('[data-gallery-image]')];
    const current = controls.indexOf(control);
    const offset = event.key === 'ArrowLeft' ? -1 : 1;
    const next = event.key === 'Home' ? controls[0] : event.key === 'End' ? controls.at(-1)
      : controls[(current + offset + controls.length) % controls.length];
    if (!next) return;
    event.preventDefault();
    next.focus();
    void chooseImage(next);
  });
  gallery.addEventListener('close', () => {
    if (gallery.open) return;
    imageRequest++;
    pending = null;
    galleryBody.replaceChildren();
    const active = document.activeElement;
    if (active === document.body || gallery.contains(active)) opener?.focus({ preventScroll: true });
    opener = null;
  });
}
