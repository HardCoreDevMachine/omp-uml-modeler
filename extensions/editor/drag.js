export function createDrag({ svg, state, position, onMove, onEnd, threshold = 0 }) {
  svg.addEventListener('pointermove', event => {
    const drag = state.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.clientX, dy = event.clientY - drag.clientY;
    if (!drag.moved && Math.hypot(dx, dy) < threshold) return;
    const zoom = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
    drag.moved = true;
    onMove(drag.item, { x: drag.x + dx / zoom, y: drag.y + dy / zoom });
  });
  function end(event) {
    const drag = state.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    state.drag = null;
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    onEnd(drag.item, drag.moved);
  }
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  return (event, item) => {
    const point = position(item);
    state.drag = { item, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: point.x, y: point.y, moved: false };
    svg.setPointerCapture(event.pointerId);
  };
}
