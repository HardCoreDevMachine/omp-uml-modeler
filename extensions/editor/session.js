export function bindSession({ state, show, onLoad, beforeConfirm }) {
  const endpoint = location.pathname.replace(/\/$/, '');
  const title = document.querySelector('#title');
  const confirm = document.querySelector('#confirm');
  const cancel = document.querySelector('#cancel');

  function markCancelled() {
    state.cancelled = true;
    title.disabled = true;
    confirm.disabled = true;
    cancel.hidden = false;
    cancel.disabled = true;
    cancel.textContent = 'Предложение отменено';
  }

  function markConfirmed() {
    state.confirmed = true;
    title.disabled = true;
    confirm.disabled = true;
    if (state.proposed) {
      cancel.hidden = false;
      cancel.disabled = true;
      cancel.textContent = 'Предложение подтверждено';
    }
  }

  function applyProposalState(result) {
    state.proposed = Boolean(result.proposed);
    state.cancelled = Boolean(result.cancelled);
    state.confirmed = result.state === 'confirmed';
    cancel.hidden = !state.proposed;
    cancel.disabled = false;
    cancel.textContent = 'Отменить предложение';
    confirm.disabled = false;
    title.disabled = false;
    if (state.cancelled) markCancelled();
    else if (state.confirmed) markConfirmed();
  }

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
    if (!state.model || state.cancelled || state.confirmed || (beforeConfirm && !beforeConfirm())) return;
    confirm.disabled = true;
    let result;
    try {
      const response = await fetch(`${endpoint}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: state.model, revision: state.revision }),
      });
      result = await response.json();
      if (!response.ok) {
        if (result.cancelled) markCancelled();
        if (result.confirmed) markConfirmed();
        throw new Error(result.error || 'Не удалось записать модель.');
      }
      state.revision = result.revision;
      if (result.model) {
        state.model = result.model;
        title.value = state.model.title;
      }
      markConfirmed();
      show(result.merged
        ? `XMI объединён и записан: ${result.path}. Объединённая модель: ${JSON.stringify(result.model)}`
        : `XMI записан: ${result.path}`);
    } catch (error) {
      if (!state.cancelled && !state.confirmed) confirm.disabled = false;
      show(error instanceof Error ? error.message : String(error), true);
    }
  });

  cancel.addEventListener('click', async () => {
    if (!state.proposed || state.cancelled || state.confirmed) return;
    cancel.disabled = true;
    try {
      const response = await fetch(`${endpoint}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision: state.revision }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (result.cancelled) markCancelled();
        if (result.confirmed) markConfirmed();
        throw new Error(result.error || 'Не удалось отменить предложение.');
      }
      markCancelled();
      show('Предложение отменено. XMI не изменён.');
    } catch (error) {
      if (!state.cancelled && !state.confirmed) cancel.disabled = false;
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
      state.revision = result.revision;
      applyProposalState(result);
      title.value = state.model.title;
      await onLoad(result);
      if (state.cancelled) show('Предложение отменено. XMI не изменён.', true);
      else if (state.confirmed) show('Предложение уже подтверждено.');
      else if (state.proposed) show('Предложенное обновление загружено. Проверьте его и подтвердите запись XMI.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      document.querySelector('#inspector').textContent = message;
      show(message, true);
    }
  };
}
