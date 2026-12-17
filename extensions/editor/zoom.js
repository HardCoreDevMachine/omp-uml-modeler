const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.1;
const FIT_PADDING = 32;

export function bindZoom() {
  const svg = document.querySelector('#diagram');
  const scroll = document.querySelector('#canvas-scroll');
  const level = document.querySelector('#zoom-level');
  const zoomOut = document.querySelector('#zoom-out');
  const zoomIn = document.querySelector('#zoom-in');
  const reset = document.querySelector('#zoom-reset');
  const fitButton = document.querySelector('#fit');
  let fitted = false;

  function viewBox() {
    return svg.viewBox.baseVal;
  }

  function currentZoom() {
    return svg.getBoundingClientRect().width / viewBox().width;
  }

  function clamp(value) {
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
  }

  function updateLevel() {
    level.textContent = `${Math.round(currentZoom() * 100)}%`;
  }

  function viewportCenter() {
    const rect = scroll.getBoundingClientRect();
    return { x: rect.left + scroll.clientLeft + scroll.clientWidth / 2, y: rect.top + scroll.clientTop + scroll.clientHeight / 2 };
  }

  function pointAt(clientX, clientY, zoom) {
    const rect = svg.getBoundingClientRect();
    const box = viewBox();
    return { x: box.x + (clientX - rect.left) / zoom, y: box.y + (clientY - rect.top) / zoom };
  }

  function resize(zoom) {
    const box = viewBox();
    svg.style.width = `${box.width * zoom}px`;
    svg.style.height = `${box.height * zoom}px`;
  }

  function center(point, clientX, clientY, zoom) {
    const rect = scroll.getBoundingClientRect();
    const box = viewBox();
    scroll.scrollLeft = (point.x - box.x) * zoom - (clientX - rect.left - scroll.clientLeft);
    scroll.scrollTop = (point.y - box.y) * zoom - (clientY - rect.top - scroll.clientTop);
  }

  function zoomAt(value, clientX, clientY) {
    const next = clamp(value);
    const current = currentZoom();
    if (Math.abs(next - current) < 0.001) return updateLevel();
    const point = pointAt(clientX, clientY, current);
    resize(next);
    center(point, clientX, clientY, next);
    fitted = false;
    updateLevel();
  }

  function zoomBy(amount) {
    const anchor = viewportCenter();
    zoomAt(Math.round((currentZoom() + amount) * 100) / 100, anchor.x, anchor.y);
  }

  function selectedBounds() {
    const boxes = [];
    svg.querySelectorAll('#nodes .selected, #edges .selected').forEach(element => {
      try {
        boxes.push(element.getBBox());
      } catch {}
    });
    if (!boxes.length) {
      const box = viewBox();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }
    const left = Math.min(...boxes.map(box => box.x));
    const top = Math.min(...boxes.map(box => box.y));
    const right = Math.max(...boxes.map(box => box.x + box.width));
    const bottom = Math.max(...boxes.map(box => box.y + box.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  function fit() {
    const bounds = selectedBounds();
    const width = Math.max(1, bounds.width);
    const height = Math.max(1, bounds.height);
    const availableWidth = Math.max(1, scroll.clientWidth - FIT_PADDING * 2);
    const availableHeight = Math.max(1, scroll.clientHeight - FIT_PADDING * 2);
    const zoom = clamp(Math.min(availableWidth / width, availableHeight / height));
    resize(zoom);
    scroll.scrollLeft = (bounds.x - viewBox().x + bounds.width / 2) * zoom - scroll.clientWidth / 2;
    scroll.scrollTop = (bounds.y - viewBox().y + bounds.height / 2) * zoom - scroll.clientHeight / 2;
    fitted = true;
    updateLevel();
  }

  zoomOut.addEventListener('click', () => zoomBy(-ZOOM_STEP));
  zoomIn.addEventListener('click', () => zoomBy(ZOOM_STEP));
  reset.addEventListener('click', () => {
    const anchor = viewportCenter();
    zoomAt(1, anchor.x, anchor.y);
  });
  fitButton.addEventListener('click', event => {
    event.stopImmediatePropagation();
    fit();
  }, true);
  scroll.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomAt(currentZoom() * Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
  }, { passive: false });
  if ('ResizeObserver' in window) new ResizeObserver(() => {
    if (fitted) fit();
  }).observe(scroll);
  updateLevel();
}
