export function bindSession({ state, show, onLoad, beforeConfirm }) {
  const endpoint = location.pathname.replace(/\/$/, '');
  const title = document.querySelector('#title');
  const confirm = document.querySelector('#confirm');

  title.addEventListener('change', () => {
    const value = title.value.trim();
    if (!value) {
      title.value = state.model.title;
      show('У диаграммы должно быть название.', true);
      return;
    }
    state.model.title = value;
  });

  confirm.addEventListener('click', async () => {
    if (!state.model || (beforeConfirm && !beforeConfirm())) return;
    confirm.disabled = true;
    try {
      const response = await fetch(`${endpoint}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: state.model }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Не удалось записать модель.');
      show(`XMI записан: ${result.path}`);
    } catch (error) {
      confirm.disabled = false;
      show(error instanceof Error ? error.message : String(error), true);
    }
  });

  return async () => {
    try {
      const response = await fetch(`${endpoint}/model`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Не удалось загрузить модель.');
      state.model = result.model;
      state.path = result.path;
      title.value = state.model.title;
      await onLoad(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      document.querySelector('#inspector').textContent = message;
      show(message, true);
    }
  };
}
