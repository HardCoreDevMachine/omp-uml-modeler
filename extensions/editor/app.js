import { bindZoom } from './zoom.js';

const app = document.querySelector('#app');
const panels = ['palette', 'inspector'].map(name => ({
  name,
  container: document.querySelector(`#${name}-container`),
  toggle: document.querySelector(`#toggle-${name}`),
  width: document.querySelector(`#${name}-width`),
}));
let narrow = false;
function setPanelOpen(panel, open) {
  panel.container.hidden = !open;
  panel.toggle.setAttribute('aria-expanded', String(open));
}
function layoutPanels() {
  const isNarrow = app.clientWidth < 640;
  if (isNarrow && !narrow) panels.forEach(panel => setPanelOpen(panel, false));
  narrow = isNarrow;
  const available = Math.max(0, app.clientWidth - 100);
  const requested = panels.map(panel => panel.container.hidden ? 0 : Number(panel.width.value));
  const total = requested[0] + requested[1];
  const factor = total > available ? available / total : 1;
  panels.forEach((panel, index) => app.style.setProperty(`--${panel.name}-width`, `${requested[index] * factor}px`));
}
for (const panel of panels) {
  panel.toggle.addEventListener('click', () => {
    const open = panel.container.hidden;
    if (open && narrow) panels.forEach(other => { if (other !== panel) setPanelOpen(other, false); });
    setPanelOpen(panel, open);
    layoutPanels();
  });
  panel.width.addEventListener('input', layoutPanels);
}
new ResizeObserver(layoutPanels).observe(app);
layoutPanels();

const kind = document.documentElement.dataset.editor;
const modules = {
  class: ['diagrams/class.css', 'diagrams/class.js'],
  behavior: ['diagrams/behavior.css', 'diagrams/behavior.js'],
  erd: ['diagrams/erd.css', 'diagrams/erd.js'],
  activity: ['diagrams/activity.css', 'diagrams/activity.js'],
};

try {
  const [css, script] = modules[kind];
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL(css, import.meta.url).href;
  await new Promise((resolve, reject) => {
    stylesheet.onload = resolve;
    stylesheet.onerror = () => reject(new Error('Не удалось загрузить стили редактора.'));
    document.head.append(stylesheet);
  });
  const diagram = await import(new URL(script, import.meta.url).href);
  await diagram.mount();
  bindZoom();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  document.querySelector('#inspector').textContent = `Не удалось открыть редактор: ${message}`;
  document.querySelector('#status').textContent = message;
}
