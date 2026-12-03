const field = document.querySelector<HTMLElement>('[data-lx-field]');
const fine = matchMedia('(hover: hover) and (pointer: fine)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

if (field) {
  const max = parseFloat(getComputedStyle(field).getPropertyValue('--field-travel'));
  let x = 0, y = 0, targetX = 0, targetY = 0;
  let frame = 0;
  let previousTime = 0;

  function available() {
    return fine.matches && !reduced.matches && !document.hidden && !document.body.hasAttribute('data-lx-paused');
  }

  function paint() {
    field?.style.setProperty('translate', `${x.toFixed(2)}px ${y.toFixed(2)}px`);
  }

  function tick(time: number) {
    frame = 0;
    const elapsed = previousTime ? Math.min(time - previousTime, 50) : 16;
    previousTime = time;
    const blend = 1 - Math.exp(-elapsed / 96);
    x += (targetX - x) * blend;
    y += (targetY - y) * blend;

    if (Math.hypot(targetX - x, targetY - y) < .15) {
      x = targetX;
      y = targetY;
      previousTime = 0;
    } else {
      frame = requestAnimationFrame(tick);
    }
    paint();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function reset() {
    targetX = targetY = 0;
    if (available()) {
      if (x || y || frame) schedule();
    } else {
      cancelAnimationFrame(frame);
      frame = previousTime = x = y = 0;
      paint();
    }
  }

  window.addEventListener('pointermove', event => {
    if (!available() || event.pointerType !== 'mouse') return;
    targetX = (2 * event.clientX / innerWidth - 1) * max;
    targetY = (2 * event.clientY / innerHeight - 1) * max;
    if (Math.hypot(targetX - x, targetY - y) >= .15) schedule();
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', reset);
  window.addEventListener('blur', reset);
  window.addEventListener('resize', reset);
  document.addEventListener('visibilitychange', reset);
  fine.addEventListener('change', reset);
  reduced.addEventListener('change', reset);
  new MutationObserver(reset).observe(document.body, { attributeFilter: ['data-lx-paused'] });
}
