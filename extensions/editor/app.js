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
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  document.querySelector('#inspector').textContent = `Не удалось открыть редактор: ${message}`;
  document.querySelector('#status').textContent = message;
}
