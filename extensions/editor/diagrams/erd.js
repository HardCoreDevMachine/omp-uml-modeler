import { bindSession } from '../session.js';
import { bindExport } from '../export.js';
import { createDrag } from '../drag.js';

let mounted = false;

export async function mount() {
  if (mounted) return;

  const dom = {
    svg: requiredElement('#diagram'),
    edges: requiredElement('#edges'),
    nodes: requiredElement('#nodes'),
    palette: requiredElement('#palette'),
    inspector: requiredElement('#inspector'),
    scroll: requiredElement('#canvas-scroll'),
    status: requiredElement('#status'),
    fitButton: requiredElement('#fit'),
    diagramName: requiredElement('#diagram-name'),
    filePath: requiredElement('#file-path'),
  };
  mounted = true;

  document.title = 'ERD Diagram';
  dom.diagramName.textContent = 'Диаграмма сущностей и связей';
  const eyebrow = document.querySelector('.header-eyebrow');
  if (eyebrow) eyebrow.textContent = 'ERD';
  dom.palette.setAttribute('aria-label', 'Инструменты ERD');
  dom.scroll.setAttribute('aria-label', 'ERD canvas');
  dom.svg.setAttribute('viewBox', '0 0 2400 1600');
  dom.svg.setAttribute('width', '2400');
  dom.svg.setAttribute('height', '1600');
  dom.svg.setAttribute('aria-label', 'Editable entity relationship diagram');
  ensureDiagramDefs(dom.svg, dom.edges);
  renderPalette(dom.palette);

  const state = { model: null, path: '', selected: null, relationMode: null, pendingSource: null, drag: null };
  const relationLabels = { 'one-to-one': '1:1', 'one-to-many': '1:N', 'many-to-one': 'N:1', 'many-to-many': 'N:M' };
  const entityList = requiredElement('#entity-list');
  const relationshipList = requiredElement('#relationship-list');
  const commentList = requiredElement('#comment-list');

  function esc(value) {
    return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
  }

  function message(value, error = false) {
    dom.status.textContent = value;
    dom.status.className = `visible${error ? ' error' : ''}`;
    window.clearTimeout(message.timer);
    message.timer = window.setTimeout(() => { dom.status.className = ''; }, 3500);
  }

  function relationIcon(kind) {
    const source = kind === 'many-to-one' || kind === 'many-to-many' ? 'many' : 'one';
    const target = kind === 'one-to-many' || kind === 'many-to-many' ? 'many' : 'one';
    return `<svg class="relation-icon" viewBox="0 0 42 20" aria-hidden="true"><path d="M12 10H30"/><path d="${source === 'one' ? 'M9 3V17' : 'M11 10L3 3M11 10L3 17M11 10H3'}"/><path d="${target === 'one' ? 'M33 3V17' : 'M31 10L39 3M31 10L39 17M31 10H39'}"/></svg>`;
  }

  function entity(name) {
    return state.model.entities.find(value => value.name === name);
  }

  function commentById(id) {
    return (state.model.comments || []).find(value => value.id === id);
  }

  function commentLayoutKey(id) {
    return `comment:${id}`;
  }

  function defaultPosition(index) {
    return { x: 90 + (index % 5) * 340, y: 90 + Math.floor(index / 5) * 260 };
  }

  function defaultCommentPosition(index) {
    return { x: 1120 + (index % 3) * 300, y: 90 + Math.floor(index / 3) * 220 };
  }

  function ensureLayout() {
    state.model.layout ||= {};
    state.model.comments ||= [];
    state.model.entities.forEach((value, index) => { state.model.layout[value.name] ||= defaultPosition(index); });
    state.model.comments.forEach((value, index) => {
      const key = commentLayoutKey(value.id);
      state.model.layout[key] ||= defaultCommentPosition(index);
    });
    Object.keys(state.model.layout).forEach(name => {
      if (!entity(name) && !(name.startsWith('comment:') && commentById(name.slice('comment:'.length)))) delete state.model.layout[name];
    });
  }

  function position(name) {
    ensureLayout();
    return state.model.layout[name];
  }

  function textLines(value, width = 28) {
    const result = [];
    String(value ?? '').split(/\r?\n/).forEach(line => {
      if (!line) result.push('');
      else for (let start = 0; start < line.length; start += width) result.push(line.slice(start, start + width));
    });
    return result.length ? result : [''];
  }

  function fieldCommentLines(field) {
    return field.comment ? textLines(field.comment, 28) : [];
  }

  function fieldHeight(field) {
    return 24 + fieldCommentLines(field).length * 15;
  }

  function entityHeight(value) {
    return Math.max(76, 54 + value.fields.reduce((height, field) => height + fieldHeight(field), 0));
  }

  function center(name) {
    const value = entity(name);
    const point = position(name);
    return { x: point.x + 130, y: point.y + entityHeight(value) / 2 };
  }

  function boundary(name, from, to) {
    const height = entityHeight(entity(name));
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (!dx && !dy) return from;
    const scale = Math.min(dx ? 130 / Math.abs(dx) : Infinity, dy ? height / 2 / Math.abs(dy) : Infinity);
    return { x: from.x + dx * scale, y: from.y + dy * scale };
  }

  function marker(kind, endpointName) {
    const many = endpointName === 'source'
      ? kind === 'many-to-one' || kind === 'many-to-many'
      : kind === 'one-to-many' || kind === 'many-to-many';
    return many ? 'many' : 'one';
  }

  function entityMarkup(value) {
    const point = position(value.name);
    const height = entityHeight(value);
    const selected = state.selected?.type === 'entity' && state.selected.value === value.name;
    let y = 65;
    const accessible = [value.name];
    const fields = value.fields.map(field => {
      const fieldY = y;
      const lines = fieldCommentLines(field);
      const description = `${field.name}: ${field.type}${field.nullable ? '?' : ''}${field.comment ? `. Комментарий: ${field.comment}` : ''}`;
      accessible.push(description);
      y += fieldHeight(field);
      return `<g class="field-entry" role="group" aria-label="${esc(description)}"><title>${esc(description)}</title><text class="field-key key" x="12" y="${fieldY}">${field.isPrimaryKey ? 'PK' : ''}</text><text class="field-key foreign" x="${field.isPrimaryKey ? 32 : 12}" y="${fieldY}">${field.isForeignKey ? 'FK' : ''}</text><text class="field" x="57" y="${fieldY}">${esc(field.name)}: ${esc(field.type)}${field.nullable ? '?' : ''}</text>${lines.map((line, index) => `<text class="field-comment" x="57" y="${fieldY + 16 + index * 15}">✎ ${esc(line)}</text>`).join('')}</g>`;
    }).join('');
    return `<g class="entity${selected ? ' selected' : ''}" data-entity="${esc(value.name)}" transform="translate(${point.x} ${point.y})" role="group" tabindex="0" aria-label="${esc(accessible.join('. '))}"><title>${esc(value.name)}</title><rect width="260" height="${height}" rx="5"/><rect class="entity-header" width="260" height="44" rx="5"/><text class="name" x="130" y="28" text-anchor="middle">${esc(value.name)}</text>${fields}</g>`;
  }

  function relationshipMarkup(value, index) {
    const source = center(value.source);
    const target = center(value.target);
    const from = boundary(value.source, source, target);
    const to = boundary(value.target, target, source);
    const selected = state.selected?.type === 'relationship' && state.selected.value === index;
    const label = value.name || relationLabels[value.kind];
    return `<g data-relationship="${index}"><line class="edge-hit" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}"/><line class="edge${selected ? ' selected' : ''}" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" marker-start="url(#${marker(value.kind, 'source')})" marker-end="url(#${marker(value.kind, 'target')})"/><text class="edge-label" x="${(from.x + to.x) / 2}" y="${(from.y + to.y) / 2 - 9}" text-anchor="middle">${esc(label)}</text></g>`;
  }

  function commentMarkup(comment) {
    const point = position(commentLayoutKey(comment.id));
    const lines = textLines(comment.body, 30);
    const height = 48 + lines.length * 18;
    const selected = state.selected?.type === 'comment' && state.selected.id === comment.id;
    const label = `Комментарий: ${comment.body}`;
    return `<g class="comment${selected ? ' selected' : ''}" data-comment-id="${esc(comment.id)}" transform="translate(${point.x} ${point.y})" role="group" tabindex="0" aria-label="${esc(label)}"><title>${esc(label)}</title><path class="paper" d="M 0 0 H 220 L 250 30 V ${height} H 0 Z"/><path class="fold" d="M 220 0 V 30 H 250"/><text class="comment-title" x="13" y="28">Комментарий</text>${lines.map((line, index) => `<text x="13" y="${52 + index * 18}">${esc(line)}</text>`).join('')}</g>`;
  }

  function annotationMarkup(comment) {
    const source = position(commentLayoutKey(comment.id));
    const sourceX = source.x + 125;
    const sourceY = source.y + (48 + textLines(comment.body, 30).length * 18) / 2;
    return (comment.annotatedElements || []).map(name => {
      const target = entity(name);
      if (!target) return '';
      const point = position(name);
      return `<line class="annotation-link" x1="${sourceX}" y1="${sourceY}" x2="${point.x + 130}" y2="${point.y + entityHeight(target) / 2}"/>`;
    }).join('');
  }

  function renderCanvas() {
    ensureLayout();
    dom.edges.innerHTML = [...state.model.comments.map(annotationMarkup), ...state.model.relationships.map(relationshipMarkup)].join('');
    dom.nodes.innerHTML = [...state.model.entities.map(entityMarkup), ...state.model.comments.map(commentMarkup)].join('');
  }

  function inventoryButton(icon, label, data, active) {
    return `<button ${data} class="${active ? 'active' : ''}" aria-pressed="${active ? 'true' : 'false'}" type="button"><span aria-hidden="true">${icon}</span>${esc(label)}</button>`;
  }

  function renderInventory() {
    entityList.innerHTML = state.model.entities.length
      ? state.model.entities.map((value, index) => inventoryButton('▣', value.name, `data-nav-entity="${index}"`, state.selected?.type === 'entity' && state.selected.value === value.name)).join('')
      : '<p class="empty">Нет сущностей.</p>';
    relationshipList.innerHTML = state.model.relationships.length
      ? state.model.relationships.map((value, index) => inventoryButton('—', `${relationLabels[value.kind]} · ${value.source} → ${value.target}${value.name ? `: ${value.name}` : ''}`, `data-nav-relationship="${index}"`, state.selected?.type === 'relationship' && state.selected.value === index)).join('')
      : '<p class="empty">Нет связей.</p>';
    commentList.innerHTML = state.model.comments.length
      ? state.model.comments.map((value, index) => inventoryButton('✎', `Комментарий · ${String(value.body || '').split(/\r?\n/, 1)[0] || 'без текста'}`, `data-nav-comment="${index}"`, state.selected?.type === 'comment' && state.selected.id === value.id)).join('')
      : '<p class="empty">Нет комментариев.</p>';

    entityList.querySelectorAll('[data-nav-entity]').forEach(button => {
      button.onclick = () => focusEntity(state.model.entities[Number(button.dataset.navEntity)].name);
    });
    relationshipList.querySelectorAll('[data-nav-relationship]').forEach(button => {
      button.onclick = () => focusRelationship(Number(button.dataset.navRelationship));
    });
    commentList.querySelectorAll('[data-nav-comment]').forEach(button => {
      button.onclick = () => focusComment(state.model.comments[Number(button.dataset.navComment)].id);
    });
  }

  function render() {
    if (!state.model) return;
    renderCanvas();
    renderInspector();
    renderInventory();
  }

  function options(current, values) {
    return values.map(value => `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(value)}</option>`).join('');
  }

  function renderInspector() {
    if (!state.selected) {
      dom.inspector.innerHTML = '<h2>Свойства</h2><p class="empty">Выберите сущность, комментарий или связь. Новая сущность получает поле id UUID.</p>';
      return;
    }
    if (state.selected.type === 'entity') return renderEntityInspector(state.selected.value);
    if (state.selected.type === 'comment') return renderCommentInspector(state.selected.id);
    renderRelationshipInspector(state.selected.value);
  }

  function fieldRow(field = {}) {
    return `<div class="field-row" data-field><input data-field-name value="${esc(field.name || '')}" aria-label="Имя поля" placeholder="Имя"><input data-field-type value="${esc(field.type || '')}" aria-label="Тип поля" placeholder="Тип"><button data-remove-field class="danger" type="button" aria-label="Удалить поле">×</button><div class="field-flags"><label><input data-primary type="checkbox"${field.isPrimaryKey ? ' checked' : ''}>PK</label><label><input data-foreign type="checkbox"${field.isForeignKey ? ' checked' : ''}>FK</label><label><input data-nullable type="checkbox"${field.nullable ? ' checked' : ''}>Nullable</label></div><label class="field-comment-label">Комментарий поля<input data-field-comment value="${esc(field.comment || '')}" aria-label="Комментарий поля" placeholder="Необязательно"></label></div>`;
  }

  function bindFieldInspector() {
    const bindRemove = button => { button.onclick = () => button.closest('[data-field]').remove(); };
    dom.inspector.querySelectorAll('[data-remove-field]').forEach(bindRemove);
    dom.inspector.querySelector('#add-field').onclick = () => {
      const list = dom.inspector.querySelector('#field-list');
      list.insertAdjacentHTML('beforeend', fieldRow({ name: 'field', type: 'text' }));
      const row = list.lastElementChild;
      bindRemove(row.querySelector('[data-remove-field]'));
      row.querySelector('[data-field-name]').focus();
    };
  }

  function renderEntityInspector(name) {
    const value = entity(name);
    if (!value) {
      state.selected = null;
      return renderInspector();
    }
    dom.inspector.innerHTML = `<h2>Сущность</h2><label>Имя<input id="entity-name" value="${esc(value.name)}"></label><section><label>Поля</label><div id="field-list">${value.fields.map(fieldRow).join('')}</div><button id="add-field" type="button">＋ Поле</button></section><div class="actions"><button id="apply-entity" type="button">Применить</button><button id="delete-entity" class="danger" type="button">Удалить</button></div>`;
    bindFieldInspector();
    dom.inspector.querySelector('#apply-entity').onclick = () => applyEntity(name);
    dom.inspector.querySelector('#delete-entity').onclick = () => deleteEntity(name);
  }

  function renderCommentInspector(id) {
    const comment = commentById(id);
    if (!comment) {
      state.selected = null;
      return renderInspector();
    }
    const annotated = new Set(comment.annotatedElements || []);
    const targets = state.model.entities.map(value => `<label class="comment-target"><input type="checkbox" data-comment-target value="${esc(value.name)}"${annotated.has(value.name) ? ' checked' : ''}><span>${esc(value.name)}</span></label>`).join('');
    dom.inspector.innerHTML = `<h2>Комментарий</h2><label>Текст<textarea id="comment-body" aria-label="Текст комментария" spellcheck="true">${esc(comment.body)}</textarea></label><fieldset class="comment-targets"><legend>Привязать к сущностям</legend>${targets || '<p class="empty">Нет сущностей.</p>'}</fieldset><div class="actions"><button id="apply-comment" type="button">Применить</button><button id="delete-comment" class="danger" type="button">Удалить</button></div>`;
    dom.inspector.querySelector('#apply-comment').onclick = () => applyComment(id);
    dom.inspector.querySelector('#delete-comment').onclick = () => deleteComment(id);
  }

  function applyComment(id) {
    const comment = commentById(id);
    const body = dom.inspector.querySelector('#comment-body').value.trim();
    if (!comment) return;
    if (!body) return message('У комментария должен быть текст.', true);
    comment.body = body;
    const annotatedElements = [...dom.inspector.querySelectorAll('[data-comment-target]:checked')].map(target => target.value);
    comment.annotatedElements = annotatedElements.length ? annotatedElements : undefined;
    render();
    message('Комментарий применён.');
  }

  function deleteComment(id) {
    state.model.comments = state.model.comments.filter(value => value.id !== id);
    delete state.model.layout[commentLayoutKey(id)];
    state.selected = null;
    render();
  }

  function renderRelationshipInspector(index) {
    const relation = state.model.relationships[index];
    if (!relation) {
      state.selected = null;
      return renderInspector();
    }
    const names = state.model.entities.map(value => value.name);
    dom.inspector.innerHTML = `<h2>Связь</h2><label>Тип<select id="relation-kind">${options(relation.kind, Object.keys(relationLabels))}</select></label><label>От<select id="relation-source">${options(relation.source, names)}</select></label><label>Кому<select id="relation-target">${options(relation.target, names)}</select></label><label>Подпись<input id="relation-name" value="${esc(relation.name || '')}"></label><div class="actions"><button id="apply-relation" type="button">Применить</button><button id="delete-relation" class="danger" type="button">Удалить</button></div>`;
    dom.inspector.querySelector('#apply-relation').onclick = () => {
      const next = {
        kind: dom.inspector.querySelector('#relation-kind').value,
        source: dom.inspector.querySelector('#relation-source').value,
        target: dom.inspector.querySelector('#relation-target').value,
        name: dom.inspector.querySelector('#relation-name').value.trim() || undefined,
      };
      if (next.source === next.target) return message('Связь должна соединять разные сущности.', true);
      state.model.relationships[index] = next;
      render();
    };
    dom.inspector.querySelector('#delete-relation').onclick = () => {
      state.model.relationships.splice(index, 1);
      state.selected = null;
      render();
    };
  }

  function applyEntity(oldName) {
    const value = entity(oldName);
    const name = dom.inspector.querySelector('#entity-name').value.trim();
    if (!value) return;
    if (!name) return message('У сущности должно быть имя.', true);
    if (name !== oldName && entity(name)) return message(`Сущность ${name} уже существует.`, true);
    const fields = [...dom.inspector.querySelectorAll('#field-list [data-field]')].map(row => {
      const fieldName = row.querySelector('[data-field-name]').value.trim();
      const type = row.querySelector('[data-field-type]').value.trim();
      const comment = row.querySelector('[data-field-comment]').value.trim();
      return {
        name: fieldName,
        type,
        ...(row.querySelector('[data-primary]').checked ? { isPrimaryKey: true } : {}),
        ...(row.querySelector('[data-foreign]').checked ? { isForeignKey: true } : {}),
        ...(row.querySelector('[data-nullable]').checked ? { nullable: true } : {}),
        ...(comment ? { comment } : {}),
      };
    });
    if (fields.some(field => !field.name || !field.type)) return message('У каждого поля должны быть имя и тип.', true);
    if (new Set(fields.map(field => field.name)).size !== fields.length) return message('Имена полей должны быть уникальны.', true);

    const oldPosition = state.model.layout?.[oldName];
    value.name = name;
    value.fields = fields;
    if (name !== oldName) {
      state.model.relationships.forEach(relation => {
        if (relation.source === oldName) relation.source = name;
        if (relation.target === oldName) relation.target = name;
      });
      state.model.comments.forEach(comment => {
        if (comment.annotatedElements) comment.annotatedElements = comment.annotatedElements.map(target => target === oldName ? name : target);
      });
      state.model.layout ||= {};
      state.model.layout[name] = oldPosition || defaultPosition(state.model.entities.indexOf(value));
      delete state.model.layout[oldName];
      state.selected = { type: 'entity', value: name };
    }
    render();
    message('Сущность применена.');
  }

  function deleteEntity(name) {
    state.model.entities = state.model.entities.filter(value => value.name !== name);
    state.model.relationships = state.model.relationships.filter(value => value.source !== name && value.target !== name);
    state.model.comments.forEach(comment => {
      const targets = comment.annotatedElements?.filter(value => value !== name);
      comment.annotatedElements = targets?.length ? targets : undefined;
    });
    delete state.model.layout[name];
    state.selected = null;
    render();
  }

  function addEntity() {
    let index = 1;
    while (entity(`Entity${index}`)) index++;
    const value = { name: `Entity${index}`, fields: [{ name: 'id', type: 'UUID', isPrimaryKey: true }] };
    state.model.entities.push(value);
    ensureLayout();
    state.model.layout[value.name] = defaultPosition(state.model.entities.length - 1);
    state.selected = { type: 'entity', value: value.name };
    clearRelationMode();
    render();
  }

  function addComment() {
    let index = 1;
    while (commentById(`comment-${index}`)) index++;
    const id = `comment-${index}`;
    state.model.comments.push({ id, body: 'Новый комментарий' });
    ensureLayout();
    state.model.layout[commentLayoutKey(id)] = defaultCommentPosition(state.model.comments.length - 1);
    state.selected = { type: 'comment', id };
    clearRelationMode();
    render();
  }

  function updateRelationTools() {
    dom.palette.querySelectorAll('[data-relation]').forEach(button => {
      button.classList.toggle('active', button.dataset.relation === state.relationMode);
    });
  }

  function clearRelationMode() {
    state.relationMode = null;
    state.pendingSource = null;
    updateRelationTools();
  }

  function chooseRelation(kind) {
    state.relationMode = state.relationMode === kind ? null : kind;
    state.pendingSource = null;
    updateRelationTools();
    message(state.relationMode ? `${relationLabels[kind]}: выберите исходную и целевую сущности.` : 'Создание связи отменено.');
  }

  function panTo(layoutKey) {
    const point = position(layoutKey);
    dom.scroll.scrollTo({ left: Math.max(0, point.x - 90), top: Math.max(0, point.y - 90), behavior: 'smooth' });
  }

  function focusEntity(name) {
    if (!entity(name)) return;
    clearRelationMode();
    state.selected = { type: 'entity', value: name };
    render();
    panTo(name);
  }

  function focusComment(id) {
    if (!commentById(id)) return;
    clearRelationMode();
    state.selected = { type: 'comment', id };
    render();
    panTo(commentLayoutKey(id));
  }

  function focusRelationship(index) {
    const relation = state.model.relationships[index];
    if (!relation) return;
    clearRelationMode();
    state.selected = { type: 'relationship', value: index };
    render();
    const source = center(relation.source);
    const target = center(relation.target);
    dom.scroll.scrollTo({ left: Math.max(0, (source.x + target.x) / 2 - 90), top: Math.max(0, (source.y + target.y) / 2 - 90), behavior: 'smooth' });
  }

  function focusSelectedNode() {
    const selected = [...dom.nodes.querySelectorAll('[data-entity], [data-comment-id]')].find(node => (
      state.selected?.type === 'entity' && node.dataset.entity === state.selected.value
    ) || (
      state.selected?.type === 'comment' && node.dataset.commentId === state.selected.id
    ));
    selected?.focus({ preventScroll: true });
  }

  const startDrag = createDrag({ svg: dom.svg, state, position, threshold: 3, onMove: (key, point) => { state.model.layout[key] = { x: Math.max(20, point.x), y: Math.max(20, point.y) }; renderCanvas(); }, onEnd: (_key, moved) => { if (moved) { render(); message('Положение изменено. Подтвердите, чтобы записать XMI.'); } } });
  function beginDrag(event, layoutKey) { if (event.button !== undefined && event.button !== 0) return; startDrag(event, layoutKey); }

  function handleNodePointerDown(event, name) {
    if (event.button !== undefined && event.button !== 0) return;
    if (state.relationMode) {
      if (!state.pendingSource) {
        state.pendingSource = name;
        return message(`Исходная сущность ${name} выбрана.`);
      }
      if (state.pendingSource === name) return message('Выберите другую целевую сущность.', true);
      state.model.relationships.push({ kind: state.relationMode, source: state.pendingSource, target: name });
      state.selected = { type: 'relationship', value: state.model.relationships.length - 1 };
      clearRelationMode();
      return render();
    }
    state.selected = { type: 'entity', value: name };
    beginDrag(event, name);
    render();
  }

  function handleCommentPointerDown(event, id) {
    if (event.button !== undefined && event.button !== 0) return;
    if (state.relationMode) return message('Комментарий нельзя использовать как конец связи.', true);
    state.selected = { type: 'comment', id };
    beginDrag(event, commentLayoutKey(id));
    render();
  }

  function deleteSelection() {
    if (!state.selected) return;
    if (state.selected.type === 'entity') deleteEntity(state.selected.value);
    else if (state.selected.type === 'comment') deleteComment(state.selected.id);
    else {
      state.model.relationships.splice(state.selected.value, 1);
      state.selected = null;
      render();
    }
  }

  dom.palette.querySelectorAll('[data-relation]').forEach(button => {
    const kind = button.dataset.relation;
    button.innerHTML = `${relationIcon(kind)}${relationLabels[kind]}`;
    button.onclick = () => chooseRelation(kind);
  });
  dom.palette.querySelector('#add-entity').onclick = addEntity;
  dom.palette.querySelector('#add-comment').onclick = addComment;

  dom.svg.addEventListener('pointerdown', event => {
    if (event.button !== undefined && event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const edge = target.closest('.edge-hit');
    if (edge) {
      state.selected = { type: 'relationship', value: Number(edge.parentElement.dataset.relationship) };
      clearRelationMode();
      render();
      return;
    }
    const comment = target.closest('[data-comment-id]');
    if (comment) return handleCommentPointerDown(event, comment.dataset.commentId);
    const node = target.closest('[data-entity]');
    if (node) return handleNodePointerDown(event, node.dataset.entity);
    if (target === dom.svg || target.closest('.grid')) {
      state.selected = null;
      clearRelationMode();
      render();
    }
  });


  document.addEventListener('keydown', event => {
    const target = event.target instanceof Element ? event.target : null;
    const editing = target?.matches('input,select,textarea,button');
    if (event.key === 'Delete' && !editing && state.selected) {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (editing || !target || !dom.svg.contains(target)) return;
    const node = target.closest('[data-comment-id],[data-entity]');
    if (node && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      state.selected = node.dataset.commentId
        ? { type: 'comment', id: node.dataset.commentId }
        : { type: 'entity', value: node.dataset.entity };
      render();
      focusSelectedNode();
      return;
    }
    if (!node || !state.selected || !['entity', 'comment'].includes(state.selected.type) || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const layoutKey = state.selected.type === 'entity' ? state.selected.value : commentLayoutKey(state.selected.id);
    const point = position(layoutKey);
    const step = 20;
    let { x, y } = point;
    if (event.key === 'ArrowLeft') x -= step;
    if (event.key === 'ArrowRight') x += step;
    if (event.key === 'ArrowUp') y -= step;
    if (event.key === 'ArrowDown') y += step;
    state.model.layout[layoutKey] = { x: Math.max(20, x), y: Math.max(20, y) };
    event.preventDefault();
    renderCanvas();
    focusSelectedNode();
    message('Положение изменено. Подтвердите, чтобы записать XMI.');
  });

  // Shared session wiring owns title, loading, and confirmation.
  bindFitControl({
    dom,
    state,
    message,
    focusEntity,
    focusComment,
    focusRelationship,
  });
  bindExport({ state, show: message, background: '--bg' });
  const load = bindSession({
    state,
    show: message,
    onLoad: () => {
      state.model.comments ||= [];
      dom.filePath.textContent = state.path;
      dom.filePath.title = state.path;
      ensureLayout();
      render();
    },
  });
  await load();
}

function requiredElement(selector) {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Отсутствует элемент оболочки редактора: ${selector}`);
  return element;
}

function createSvgElement(name, attributes) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
  return element;
}

function ensureDiagramDefs(svg, edges) {
  let defs = svg.querySelector('defs');
  if (!defs) {
    defs = createSvgElement('defs', {});
    svg.insertBefore(defs, svg.firstChild);
  }
  if (!defs.querySelector('#grid')) {
    const pattern = createSvgElement('pattern', { id: 'grid', width: '20', height: '20', patternUnits: 'userSpaceOnUse' });
    pattern.append(createSvgElement('path', { d: 'M20 0H0V20', fill: 'none', stroke: 'var(--surface)', 'stroke-width': '1' }));
    defs.append(pattern);
  }
  if (!svg.querySelector('.grid')) {
    const grid = createSvgElement('rect', { class: 'grid', width: '2400', height: '1600', fill: 'url(#grid)' });
    svg.insertBefore(grid, edges);
  }
  ensureMarker(defs, 'one', { viewBox: '0 0 12 12', refX: '11', refY: '6', markerWidth: '10', markerHeight: '10', orient: 'auto-start-reverse' }, 'M5 1V11');
  ensureMarker(defs, 'many', { viewBox: '0 0 12 12', refX: '11', refY: '6', markerWidth: '12', markerHeight: '12', orient: 'auto-start-reverse' }, 'M2 6L10 1M2 6L10 11M2 6H10');
}

function ensureMarker(defs, id, attributes, pathData) {
  if (defs.querySelector(`#${id}`)) return;
  const marker = createSvgElement('marker', { id, ...attributes });
  marker.append(createSvgElement('path', { d: pathData }));
  defs.append(marker);
}

function renderPalette(palette) {
  palette.innerHTML = `
    <section class="inventory" aria-label="На диаграмме">
      <h2>На диаграмме</h2>
      <h3>Сущности</h3><div id="entity-list" class="inventory-list"></div>
      <h3>Связи</h3><div id="relationship-list" class="inventory-list"></div>
      <h3>Комментарии</h3><div id="comment-list" class="inventory-list"></div>
    </section>
    <section class="group"><h2>Сущности</h2><button id="add-entity" class="tool" type="button"><span aria-hidden="true">▣</span>Добавить сущность</button></section>
    <section class="group"><h2>Комментарии</h2><button id="add-comment" class="tool" type="button"><span aria-hidden="true">✎</span>Добавить комментарий</button></section>
    <section class="group">
      <h2>Новая связь</h2>
      <button class="tool relation-tool" data-relation="one-to-one" type="button"></button>
      <button class="tool relation-tool" data-relation="one-to-many" type="button"></button>
      <button class="tool relation-tool" data-relation="many-to-one" type="button"></button>
      <button class="tool relation-tool" data-relation="many-to-many" type="button"></button>
    </section>
    <section class="group"><h2>Как добавить связь</h2><p class="help">Выберите тип связи, затем исходную и целевую сущности. 1:N читается слева направо — от исходной сущности к целевой.</p></section>
    <section class="group"><h2>Работа с диаграммой</h2><p class="help">Перетаскивайте сущности и комментарии. Выберите объект, чтобы изменить его справа. Delete удаляет выбранное.</p></section>
  `;
}

function bindFitControl({ dom, state, message, focusEntity, focusComment, focusRelationship }) {
  dom.fitButton.addEventListener('click', () => {
    if (!state.selected) return message('Выберите сущность, комментарий или связь.', true);
    if (state.selected.type === 'entity') return focusEntity(state.selected.value);
    if (state.selected.type === 'comment') return focusComment(state.selected.id);
    focusRelationship(state.selected.value);
  });
}

