import { motionAllowed, play, stopMotion } from './switch-motion.mjs';

// Retain the eight illustrated stories and at most four spare text cards.
// Filtering keeps the same buttons and images in keyboard order.
export function createTopicGrid(grid, tile) {
  const cards = new Map();
  const compact = matchMedia('(max-width:730px)');
  let visible = [];
  function setSpan(el, height) {
    const span = 'span ' + Math.ceil((height + (compact.matches ? 16 : 24)) / 2);
    if (el.style.gridRowEnd !== span) el.style.gridRowEnd = span;
  }
  const observer = new ResizeObserver(entries => {
    for (const {target, borderBoxSize, contentRect} of entries) {
      const height = borderBoxSize?.[0]?.blockSize ?? contentRect.height;
      if (height && !target.hidden) setSpan(target,height);
    }
  });
  grid.addEventListener('error',event => {
    if (event.target.tagName === 'IMG') event.target.hidden = true;
  },true);

  function render(items, change) {
    const animate = change && motionAllowed();
    const positions = new Map();
    stopMotion(grid);
    if (animate && (change === 'hide' || change === 'undo')) {
      for (const el of visible) positions.set(el,el.getBoundingClientRect());
    }
    const keys = new Set(items.map(item => item.key));
    for (const el of visible) {
      stopMotion(el);
      if (keys.has(el.dataset.id)) continue;
      el.hidden = true;
    }
    const fresh = items.filter(item => !cards.has(item.key));
    const measure = [];
    if (fresh.length) {
      const template = document.createElement('template');
      template.innerHTML = fresh.map(tile).join('');
      // A new poster often replaces one of the same aspect ratio. Start
      // with its measured span, then let ResizeObserver correct for different
      // title wrapping before paint. Never reuse a span for a note or photo.
      const spans = new Map();
      if (change === 'shuffle') for (const el of visible) {
        const poster = el.querySelector('.zx-poster');
        if (poster) spans.set(poster.dataset.length,el.style.gridRowEnd);
      }
      for (const el of template.content.children) {
        cards.set(el.dataset.id,el);
        if (spans.size) {
          const span = spans.get(el.querySelector('.zx-poster')?.dataset.length);
          if (span) el.style.gridRowEnd = span;
        }
        observer.observe(el);
        measure.push(el);
      }
    }
    // Shuffle rotates the leading stories to the end. Working backwards
    // moves that smaller prefix and preserves DOM order for the keyboard.
    visible = items.map(item => cards.get(item.key));
    let cursor = null;
    for (let i = visible.length - 1; i >= 0; i--) {
      const el = visible[i];
      if (el.hidden) el.hidden = false;
      let before = cursor ? cursor.previousElementSibling : grid.lastElementChild;
      while (before?.hidden) before = before.previousElementSibling;
      if (before !== el) {
        if (el.isConnected && grid.moveBefore) grid.moveBefore(el,cursor);
        else grid.insertBefore(el,cursor);
      }
      cursor = el;
    }
    let spare = change === 'select' || change === 'hide' ? 0 : 4;
    for (const [id, el] of cards) {
      if (!el.hidden || el.querySelector('.zx-art') || spare-- > 0) continue;
      observer.unobserve(el);
      cards.delete(id);
      el.remove();
    }
    // Only a scroll restore or a position animation needs dimensions now.
    // Otherwise ResizeObserver gets exact sizes before paint, without forcing
    // a synchronous layout in the click handler or measuring transforms.
    if (measure.length && (!change || positions.size)) {
      const heights = measure.map(el => el.offsetHeight);
      measure.forEach((el,i) => setSpan(el,heights[i]));
    }
    grid.classList.add('arranged');
    if (!animate || !visible.length) return;
    // Filtering changes the whole set at once. A single short transition
    // avoids reading every card position or promoting one layer per image.
    if (!positions.size) {
      play(grid,[{opacity:.82,transform:'translateY(5px)'},{opacity:1,transform:'none'}],155);
      return;
    }
    const bounds = visible.map(el => el.getBoundingClientRect());
    const bottom = innerHeight;
    visible.forEach((el,i) => {
      const rect = bounds[i], before = positions.get(el);
      if (rect.bottom < 0 || rect.top > bottom) return;
      if (before) {
        const x = before.left - rect.left, y = before.top - rect.top;
        if (!x && !y) return;
        if (Math.abs(x) <= rect.width*1.2 && Math.abs(y) <= rect.height) {
          play(el,[{transform:`translate(${x}px,${y}px)`},{transform:'none'}],235);
          return;
        }
      }
      play(el,[{opacity:.72,transform:'translateY(6px)'},{opacity:1,transform:'none'}],170);
    });
  }
  return {
    render,
    get count() { return visible.length; },
    close() {
      observer.disconnect();
      stopMotion(grid);
      visible.forEach(stopMotion);
    },
  };
}
