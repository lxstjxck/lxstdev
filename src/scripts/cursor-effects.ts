const cursorConfig = {
  radius: 126,
  lightResponseMs: 52,
  trailMs: 550,
  printMs: 240,
  capacity: 96,
  minThickness: .5,
  maxThickness: 2,
  sampleSpacing: 7,
  maxSampleDistance: 56,
  printMarks: 11,
  maxDpr: 1.5,
  maxPixels: 2_900_000,
  palette: { silver: '#ececea', graphite: '#242424', yellow: '#f6ee3a' }
} as const;

type Tone = keyof typeof cursorConfig.palette;
interface Point { x: number; y: number; time: number }
interface Mark {
  start: number;
  life: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  length: number;
  thickness: number;
  drift: number;
  opacity: number;
  tone: Tone;
}

const canvas = document.querySelector<HTMLCanvasElement>('[data-cursor-trail]');
const spot = document.querySelector<HTMLElement>('[data-cursor-light]');
const context = canvas?.getContext('2d');
if (canvas && spot && context) mountCursor(canvas, spot, context);

function mountCursor(canvas: HTMLCanvasElement, spot: HTMLElement, context: CanvasRenderingContext2D) {
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const gallery = document.querySelector<HTMLDialogElement>('#gallery');
  const intro = document.querySelector<HTMLElement>('.brand-intro');
  const protectedArea = 'dialog, .contact-form, input, textarea, select, [contenteditable], img, .project-visual, .project-trigger, .product-image, [data-lx-motion]';
  const interactive = '.site-navigation a, a[href], [data-lx-select]';
  const lightPanel = '.lx-panel-0, .lx-panel-2, .project-grid:not([data-layout=list]) .project';
  const marks: Mark[] = Array.from({ length: cursorConfig.capacity }, () => ({
    start: -Infinity, life: 0, x: 0, y: 0, dx: 0, dy: 0, length: 0, thickness: 0, drift: 0, opacity: 0, tone: 'silver'
  }));
  let next = 0;
  let frame = 0;
  let lastFrame = 0;
  let previous: Point | undefined;
  let target: Point | undefined;
  let lightX = 0;
  let lightY = 0;
  let width = 0;
  let height = 0;
  let dpr = 0;

  spot.style.setProperty('--cursor-radius', cursorConfig.radius + 'px');
  for (const [tone, color] of Object.entries(cursorConfig.palette)) spot.style.setProperty('--cursor-' + tone, color);

  function enabled() {
    return fine.matches && !reduced.matches && !document.hidden && document.hasFocus() &&
      !document.body.hasAttribute('data-lx-paused') && !gallery?.open && (!intro || intro.hidden);
  }

  function clear() {
    if (!target && !frame && canvas.hidden && spot.hidden) return;
    cancelAnimationFrame(frame);
    frame = lastFrame = 0;
    previous = target = undefined;
    for (const mark of marks) mark.start = -Infinity;
    if (!canvas.hidden) context.clearRect(0, 0, width, height);
    canvas.hidden = spot.hidden = true;
  }

  function sizeCanvas() {
    const nextDpr = Math.min(devicePixelRatio || 1, cursorConfig.maxDpr, Math.sqrt(cursorConfig.maxPixels / (innerWidth * innerHeight)));
    if (width === innerWidth && height === innerHeight && dpr === nextDpr) return;
    width = innerWidth;
    height = innerHeight;
    dpr = nextDpr;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  }

  function toneAt(element: Element): Tone {
    if (element.closest(interactive)) return 'yellow';
    return element.closest(lightPanel) ? 'graphite' : 'silver';
  }

  function emit(x: number, y: number, angle: number, length: number, thickness: number, time: number, tone: Tone, print = false) {
    const mark = marks[next];
    next = (next + 1) % marks.length;
    mark.start = time;
    mark.life = print ? cursorConfig.printMs : cursorConfig.trailMs;
    mark.x = x;
    mark.y = y;
    mark.dx = Math.cos(angle);
    mark.dy = Math.sin(angle);
    mark.length = length;
    mark.thickness = thickness;
    mark.tone = tone;
    mark.drift = print ? 13 + Math.random() * 8 : 0;
    mark.opacity = print ? .52 : .28 + Math.random() * .24;
  }

  function drawMarks(time: number) {
    if (canvas.hidden) return false;
    context.clearRect(0, 0, width, height);
    let active = false;
    for (const mark of marks) {
      const age = Math.max(0, (time - mark.start) / mark.life);
      if (age >= 1) continue;
      active = true;
      const x = mark.x + mark.dx * mark.drift * age;
      const y = mark.y + mark.dy * mark.drift * age;
      const dx = mark.dx * mark.length;
      const dy = mark.dy * mark.length;

      context.globalAlpha = mark.opacity * (1 - age) ** 1.6;
      context.strokeStyle = context.fillStyle = cursorConfig.palette[mark.tone];
      context.lineWidth = mark.thickness;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + dx * .51 - mark.dy, y + dy * .51 + mark.dx);
      context.moveTo(x + dx * .72, y + dy * .72);
      context.lineTo(x + dx, y + dy);
      context.stroke();
      context.fillRect(x - mark.dy * 3, y + mark.dx * 3, mark.thickness, mark.thickness);
    }
    context.globalAlpha = 1;
    canvas.hidden = !active;
    return active;
  }

  function render(time: number) {
    frame = 0;
    if (!target || !enabled()) { clear(); return; }
    const dt = lastFrame ? Math.min(time - lastFrame, 50) : 16;
    lastFrame = time;
    const ease = 1 - Math.exp(-dt / cursorConfig.lightResponseMs);
    lightX += (target.x - lightX) * ease;
    lightY += (target.y - lightY) * ease;
    const moving = Math.hypot(target.x - lightX, target.y - lightY) > .25;
    if (!moving) ({ x: lightX, y: lightY } = target);
    spot.style.translate = `${lightX.toFixed(2)}px ${lightY.toFixed(2)}px`;
    spot.hidden = false;
    if (drawMarks(time) || moving) schedule();
    else lastFrame = 0;
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }

  function pointFor(event: PointerEvent) {
    const element = event.target;
    if (event.pointerType !== 'mouse' || !enabled() || !(element instanceof Element) || element.closest(protectedArea)) {
      clear();
      return;
    }
    const point = { x: event.clientX, y: event.clientY, time: performance.now() };
    if (!target) ({ x: lightX, y: lightY } = point);
    target = point;
    spot.dataset.tone = toneAt(element);
    if (element.closest(lightPanel)) spot.setAttribute('data-light-panel', '');
    else spot.removeAttribute('data-light-panel');
    schedule();
    return point;
  }

  window.addEventListener('pointermove', event => {
    const point = pointFor(event);
    if (!point) return;
    const from = previous;
    if (!from) {
      previous = point;
      return;
    }
    const dx = point.x - from.x;
    const dy = point.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 2) return;
    previous = point;

    const speed = distance / Math.max(8, point.time - from.time);
    const angle = Math.atan2(dy, dx);
    const distanceCovered = Math.min(distance, cursorConfig.maxSampleDistance);
    const count = Math.max(1, Math.floor(distanceCovered / cursorConfig.sampleSpacing));
    let emitted = false;
    for (let i = 1; i <= count; i++) {
      const offset = (i / (count + 1)) * distanceCovered;
      const x = point.x - offset * dx / distance;
      const y = point.y - offset * dy / distance;
      const surface = document.elementFromPoint(x, y);
      if (!surface || surface.closest(protectedArea)) continue;
      emit(x, y, angle + (Math.random() - .5) * .58, 4 + Math.min(speed * 8, 15) + Math.random() * 5,
        cursorConfig.minThickness + Math.random() * (cursorConfig.maxThickness - cursorConfig.minThickness),
        point.time, toneAt(surface));
      emitted = true;
    }
    if (emitted) {
      sizeCanvas();
      canvas.hidden = false;
    }
  }, { passive: true });

  window.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const point = pointFor(event);
    if (!point) return;
    const phase = Math.random() * Math.PI;
    const tone = spot.dataset.tone as Tone;
    for (let i = 0; i < cursorConfig.printMarks; i++) {
      const angle = phase + i * Math.PI * 2 / cursorConfig.printMarks + Math.random() * .18;
      const radius = 4 + Math.random() * 7;
      emit(point.x + Math.cos(angle) * radius, point.y + Math.sin(angle) * radius, angle, 4 + Math.random() * 7,
        .6 + Math.random() * .8, point.time, tone, true);
    }
    sizeCanvas();
    canvas.hidden = false;
  }, { passive: true });

  for (const event of ['blur', 'resize', 'pagehide', 'scroll', 'hashchange', 'pointercancel']) {
    window.addEventListener(event, clear, { passive: true });
  }
  document.documentElement.addEventListener('pointerleave', clear);
  document.addEventListener('visibilitychange', clear);
  fine.addEventListener('change', clear);
  reduced.addEventListener('change', clear);
  const state = new MutationObserver(clear);
  state.observe(document.body, { attributeFilter: ['data-lx-paused'] });
  if (gallery) state.observe(gallery, { attributeFilter: ['open'] });
}
