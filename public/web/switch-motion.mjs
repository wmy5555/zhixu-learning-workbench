// Keep the content and hit targets at their final size. Only the small selection
// background moves. A second tap starts at the currently visible position.
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const running = new Map();
const ease = 'cubic-bezier(.22,1,.36,1)';

export function stopMotion(node) {
  running.get(node)?.cancel();
  running.delete(node);
}

reduced?.addEventListener('change', () => {
  if (reduced.matches) for (const node of running.keys()) stopMotion(node);
});

export function motionAllowed() {
  return !reduced?.matches && !document.hidden;
}

export function play(node, frames, duration = 180) {
  stopMotion(node);
  if (!node?.animate || !motionAllowed()) return;
  const animation = node.animate(frames, {duration, easing:ease});
  running.set(node, animation);
  animation.onfinish = animation.oncancel = () => {
    if (running.get(node) === animation) running.delete(node);
  };
}

export function selectTab(group, next, attribute = 'aria-current', animate = true) {
  const pressed = attribute === 'aria-pressed';
  const active = pressed ? 'true' : 'page';
  const previous = group.querySelector('button[' + attribute + '="' + active + '"]');
  let indicator = group.querySelector('.zx-indicator');
  if (previous === next && (indicator || !next)) return;

  let from, to, width, top;
  if (animate && previous && next && indicator && motionAllowed()) {
    from = indicator.getBoundingClientRect();
    to = next.getBoundingClientRect();
    // The compact bottom bar has a narrower marker centered on the icon.
    width = to.width - (previous.offsetWidth - indicator.offsetWidth);
    top = to.top + indicator.offsetTop + next.clientTop;
  }
  if (previous && previous !== next) {
    if (pressed) previous.setAttribute(attribute,'false');
    else previous.removeAttribute(attribute);
  }
  if (!next) {
    stopMotion(indicator);
    indicator?.remove();
    return;
  }
  if (previous !== next) next.setAttribute(attribute,active);
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'zx-indicator';
    indicator.setAttribute('aria-hidden','true');
  }
  next.append(indicator);
  if (from?.width && width > 0) {
    const dx = (from.left + from.width/2) - (to.left + to.width/2);
    const dy = from.top - top;
    play(indicator, [
      {transform:`translate(${dx}px,${dy}px) scaleX(${from.width/width})`},
      {transform:'none'},
    ], 205);
  } else if (animate && !previous) {
    play(indicator, [{opacity:0,transform:'scale(.92)'},{opacity:1,transform:'none'}],145);
  }
}

// Do not recenter a visible target under the pointer. Both scrollable bars
// are positioned containers, so the offsets are independent of page scroll.
export function revealTab(group, tab, animate = true) {
  if (!tab || group.scrollWidth <= group.clientWidth) return;
  const left = tab.offsetLeft, right = left + tab.offsetWidth;
  const start = group.scrollLeft, end = start + group.clientWidth;
  const margin = Math.min(16, Math.max(0,(group.clientWidth - tab.offsetWidth) / 2));
  if (left >= start && right <= end - margin) {
    // A previous smooth scroll may still be queued, even at scrollLeft 0.
    // Pin the current position before it carries this selection out of view.
    group.scrollLeft = start;
    return;
  }
  group.scrollTo({
    left:left < start ? left - margin : right + margin - group.clientWidth,
    behavior:animate && motionAllowed() ? 'smooth' : 'instant',
  });
}

export function watchTabResize(group) {
  let viewport = innerWidth;
  const observer = new ResizeObserver(() => {
    // Showing the story shortcut also resizes the filter bar. Its own reveal
    // already accounts for that change and may still be smoothly scrolling.
    if (viewport === innerWidth) return;
    viewport = innerWidth;
    const tab = group.querySelector('button[aria-pressed="true"],button[aria-current="page"]');
    revealTab(group,tab,false);
  });
  observer.observe(group);
  return () => observer.disconnect();
}
