import { bindSession } from '../session.js';
import { bindExport } from '../export.js';
import { createDrag } from '../drag.js';

const DIAGRAM_WIDTH = 2400;
const DIAGRAM_HEIGHT = 1600;
const DEFAULT_ENTITY_WIDTH = 260;
const MIN_ENTITY_WIDTH = 160;
const MIN_ENTITY_HEIGHT = 76;
const ENTITY_TITLE_FONT = '700 14px ui-sans-serif, system-ui, sans-serif';
const ENTITY_FIELD_FONT = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
const ENTITY_COMMENT_FONT = '10px ui-sans-serif, system-ui, sans-serif';
const GROUP_PADDING = 20;
const GROUP_LABEL_HEIGHT = 18;
const GROUP_LABEL_FONT = '600 12px ui-sans-serif, system-ui, sans-serif';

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
  dom.svg.setAttribute('viewBox', `0 0 ${DIAGRAM_WIDTH} ${DIAGRAM_HEIGHT}`);
  dom.svg.setAttribute('width', String(DIAGRAM_WIDTH));
  dom.svg.setAttribute('height', String(DIAGRAM_HEIGHT));
  dom.svg.setAttribute('aria-label', 'Editable entity relationship diagram');
  ensureDiagramDefs(dom.svg, dom.edges);
  renderPalette(dom.palette);

  const state = { model: null, path: '', selected: null, relationMode: null, pendingSource: null, drag: null, resize: null, entityLayouts: new Map() };
  const relationLabels = { 'one-to-one': '1:1', 'one-to-many': '1:N', 'many-to-one': 'N:1', 'many-to-many': 'N:M' };
  const entityList = requiredElement('#entity-list');
  const relationshipList = requiredElement('#relationship-list');
  const commentList = requiredElement('#comment-list');
  const groupList = requiredElement('#group-list');

  function esc(value) {
    return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
  }

  function message(value, error = false) {
    dom.status.textContent = value;
    dom.status.className = `visible${error ? ' error' : ''}`;
    window.clearTimeout(message.timer);
    message.timer = window.setTimeout(() => { dom.status.className = ''; }, 3500);
  }

  function svgScale() {
    return dom.svg.getBoundingClientRect().width / dom.svg.viewBox.baseVal.width;
  }

  function scrollToDiagramPoint(x, y, behavior, horizontalAlignment = 0, verticalAlignment = 0) {
    const scale = svgScale();
    dom.scroll.scrollTo({ left: Math.max(0, x * scale - dom.scroll.clientWidth * horizontalAlignment), top: Math.max(0, y * scale - dom.scroll.clientHeight * verticalAlignment), behavior });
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

  function groupByName(name) {
    return state.model.groups.find(value => value.name === name);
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
    state.model.groups ||= [];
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

  const measureContext = document.createElement('canvas').getContext('2d');

  function textLines(value, width = 28) {
    const result = [];
    String(value ?? '').split(/\r?\n/).forEach(line => {
      if (!line) result.push('');
      else for (let start = 0; start < line.length; start += width) result.push(line.slice(start, start + width));
    });
    return result.length ? result : [''];
  }

  function textWidth(value, font, fallbackCharacterWidth) {
    if (!measureContext) return [...value].length * fallbackCharacterWidth;
    measureContext.font = font;
    return measureContext.measureText(value).width;
  }

  function wrapText(value, width, font, fallbackCharacterWidth) {
    const lines = [];
    for (const sourceLine of String(value ?? '').split(/\r?\n/)) {
      const words = sourceLine.trim().split(/\s+/).filter(Boolean);
      if (!words.length) {
        lines.push('');
        continue;
      }
      let line = '';
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && textWidth(candidate, font, fallbackCharacterWidth) > width) {
          lines.push(line);
          line = '';
        }
        if (textWidth(word, font, fallbackCharacterWidth) <= width) {
          line = line ? `${line} ${word}` : word;
          continue;
        }
        for (const character of word) {
          if (line && textWidth(`${line}${character}`, font, fallbackCharacterWidth) > width) {
            lines.push(line);
            line = '';
          }
          line += character;
        }
      }
      if (line) lines.push(line);
    }
    return lines.length ? lines : [''];
  }

  function positiveDimension(value) {
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }

  function entityLayout(value) {
    const cached = state.entityLayouts.get(value);
    if (cached) return cached;
    const configuredWidth = positiveDimension(value.size?.width);
    const configuredHeight = positiveDimension(value.size?.height);
    const width = Math.max(MIN_ENTITY_WIDTH, configuredWidth ?? DEFAULT_ENTITY_WIDTH);
    const titleLines = wrapText(value.name, Math.max(1, width - 24), ENTITY_TITLE_FONT, 9);
    const headerHeight = Math.max(44, titleLines.length * 17 + 20);
    const descriptionLines = value.description ? wrapText(value.description, Math.max(1, width - 24), ENTITY_COMMENT_FONT, 5.5) : [];
    const descriptionHeight = descriptionLines.length ? descriptionLines.length * 15 + 8 : 0;
    const fieldTextWidth = Math.max(1, width - 69);
    const commentTextWidth = Math.max(1, fieldTextWidth - textWidth('✎ ', ENTITY_COMMENT_FONT, 5.5));
    const fields = value.fields.map(field => {
      const fieldLines = wrapText(`${field.name}: ${field.type}${field.nullable ? '?' : ''}`, fieldTextWidth, ENTITY_FIELD_FONT, 7.25);
      const commentLines = field.comment ? wrapText(field.comment, commentTextWidth, ENTITY_COMMENT_FONT, 5.5) : [];
      return { field, fieldLines, commentLines, height: fieldLines.length * 15 + commentLines.length * 15 + 9 };
    });
    const contentHeight = Math.max(MIN_ENTITY_HEIGHT, headerHeight + descriptionHeight + 10 + fields.reduce((height, field) => height + field.height, 0));
    const minimumHeight = configuredHeight ? Math.max(MIN_ENTITY_HEIGHT, configuredHeight) : undefined;
    const layout = {
      width,
      height: Math.max(contentHeight, minimumHeight ?? 0),
      contentHeight,
      headerHeight,
      titleLines,
      descriptionLines,
      descriptionHeight,
      fields,
      minimumHeight,
    };
    state.entityLayouts.set(value, layout);
    return layout;
  }

  function groupBounds(value) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    let count = 0;
    for (const name of value.members) {
      const member = entity(name);
      if (!member) continue;
      const point = position(name);
      const layout = entityLayout(member);
      left = Math.min(left, point.x);
      top = Math.min(top, point.y);
      right = Math.max(right, point.x + layout.width);
      bottom = Math.max(bottom, point.y + layout.height);
      count++;
    }
    if (!count) return null;
    return {
      x: left - GROUP_PADDING,
      y: top - GROUP_PADDING,
      width: right - left + GROUP_PADDING * 2,
      height: bottom - top + GROUP_PADDING * 2,
    };
  }

  function center(name) {
    const value = entity(name);
    const point = position(name);
    const layout = entityLayout(value);
    return { x: point.x + layout.width / 2, y: point.y + layout.height / 2 };
  }

  function boundary(name, from, to) {
    const layout = entityLayout(entity(name));
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (!dx && !dy) return from;
    const scale = Math.min(dx ? layout.width / 2 / Math.abs(dx) : Infinity, dy ? layout.height / 2 / Math.abs(dy) : Infinity);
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
    const layout = entityLayout(value);
    const selected = state.selected?.type === 'entity' && state.selected.value === value.name;
    let y = layout.headerHeight + layout.descriptionHeight + 21;
    const accessible = [value.name, ...(value.description ? [value.description] : [])];
    const fields = layout.fields.map(entry => {
      const { field, fieldLines, commentLines } = entry;
      const fieldY = y;
      const description = `${field.name}: ${field.type}${field.nullable ? '?' : ''}${field.comment ? `. Комментарий: ${field.comment}` : ''}`;
      accessible.push(description);
      y += entry.height;
      return `<g class="field-entry" role="group" aria-label="${esc(description)}"><title>${esc(description)}</title><text class="field-key key" x="12" y="${fieldY}">${field.isPrimaryKey ? 'PK' : ''}</text><text class="field-key foreign" x="${field.isPrimaryKey ? 32 : 12}" y="${fieldY}">${field.isForeignKey ? 'FK' : ''}</text>${fieldLines.map((line, index) => `<text class="field" x="57" y="${fieldY + index * 15}">${esc(line)}</text>`).join('')}${commentLines.map((line, index) => `<text class="field-comment" x="57" y="${fieldY + fieldLines.length * 15 + 1 + index * 15}">✎ ${esc(line)}</text>`).join('')}</g>`;
    }).join('');
    const titleY = (layout.headerHeight - (layout.titleLines.length - 1) * 17) / 2 + 5;
    return `<g class="entity${selected ? ' selected' : ''}" data-entity="${esc(value.name)}" transform="translate(${point.x} ${point.y})" role="group" tabindex="0" aria-label="${esc(accessible.join('. '))}"><title>${esc(value.name)}</title><rect width="${layout.width}" height="${layout.height}" rx="5"/><rect class="entity-header" width="${layout.width}" height="${layout.headerHeight}" rx="5"/>${layout.titleLines.map((line, index) => `<text class="name" x="${layout.width / 2}" y="${titleY + index * 17}" text-anchor="middle">${esc(line)}</text>`).join('')}${layout.descriptionLines.map((line, index) => `<text class="field-comment" x="12" y="${layout.headerHeight + 17 + index * 15}">${esc(line)}</text>`).join('')}${fields}<rect class="entity-resize-hit" data-entity-resize="${esc(value.name)}" aria-hidden="true" x="${layout.width - 2}" y="${layout.height - 2}" width="24" height="24"/><path class="entity-resize" aria-hidden="true" d="M ${layout.width - 2} ${layout.height + 22} H ${layout.width + 22} V ${layout.height - 2} Z"/></g>`;
  }

  function groupMarkup(value) {
    const bounds = groupBounds(value);
    if (!bounds) return '';
    const selected = state.selected?.type === 'group' && state.selected.value === value.name;
    const labelWidth = Math.max(54, textWidth(value.name, GROUP_LABEL_FONT, 7) + 14);
    const label = `Группа ${value.name}. Участников: ${value.members.length}.`;
    return `<g class="entity-group${selected ? ' selected' : ''}" data-group="${esc(value.name)}" role="group" tabindex="0" aria-label="${esc(label)}"><title>${esc(label)}</title><rect class="group-boundary" x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" rx="9"/><rect class="group-label-background" x="${bounds.x + 8}" y="${bounds.y + 2}" width="${labelWidth}" height="${GROUP_LABEL_HEIGHT}" rx="4"/><text class="group-label" x="${bounds.x + 15}" y="${bounds.y + 16}">${esc(value.name)}</text></g>`;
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
      if (!entity(name)) return '';
      const target = boundary(name, center(name), { x: sourceX, y: sourceY });
      return `<line class="annotation-link" x1="${sourceX}" y1="${sourceY}" x2="${target.x}" y2="${target.y}"/>`;
    }).join('');
  }

  function renderCanvas() {
    state.entityLayouts.clear();
    ensureLayout();
    dom.edges.innerHTML = [...state.model.groups.map(groupMarkup), ...state.model.comments.map(annotationMarkup), ...state.model.relationships.map(relationshipMarkup)].join('');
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
    groupList.innerHTML = state.model.groups.length
      ? state.model.groups.map((value, index) => inventoryButton('▧', `${value.name} · ${value.members.length}`, `data-nav-group="${index}"`, state.selected?.type === 'group' && state.selected.value === value.name)).join('')
      : '<p class="empty">Нет групп.</p>';

    entityList.querySelectorAll('[data-nav-entity]').forEach(button => {
      button.onclick = () => focusEntity(state.model.entities[Number(button.dataset.navEntity)].name);
    });
    relationshipList.querySelectorAll('[data-nav-relationship]').forEach(button => {
      button.onclick = () => focusRelationship(Number(button.dataset.navRelationship));
    });
    commentList.querySelectorAll('[data-nav-comment]').forEach(button => {
      button.onclick = () => focusComment(state.model.comments[Number(button.dataset.navComment)].id);
    });
    groupList.querySelectorAll('[data-nav-group]').forEach(button => {
      button.onclick = () => focusGroup(state.model.groups[Number(button.dataset.navGroup)].name);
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
      dom.inspector.innerHTML = '<h2>Свойства</h2><p class="empty">Выберите сущность, комментарий, группу или связь. Новая сущность получает поле id UUID.</p>';
      return;
    }
    if (state.selected.type === 'entity') return renderEntityInspector(state.selected.value);
    if (state.selected.type === 'comment') return renderCommentInspector(state.selected.id);
    if (state.selected.type === 'group') return renderGroupInspector(state.selected.value);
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
    const layout = entityLayout(value);
    const minimumHeight = layout.minimumHeight ?? layout.height;
    dom.inspector.innerHTML = `<h2>Сущность</h2><label>Имя<input id="entity-name" value="${esc(value.name)}"></label><label>Описание<textarea id="entity-description">${esc(value.description || '')}</textarea></label><label>Ширина<input id="entity-width" type="number" min="${MIN_ENTITY_WIDTH}" step="any" value="${esc(layout.width)}" aria-describedby="entity-size-help"></label><label>Минимальная высота<input id="entity-height" type="number" min="${MIN_ENTITY_HEIGHT}" step="any" value="${esc(minimumHeight)}" aria-describedby="entity-size-help"></label><p id="entity-size-help" class="help">Потяните маркер внизу справа или задайте ширину и минимальную высоту числом. Высота увеличится, если содержимое не помещается.</p><section><label>Поля</label><div id="field-list">${value.fields.map(fieldRow).join('')}</div><button id="add-field" type="button">＋ Поле</button></section><div class="actions"><button id="apply-entity" type="button">Применить</button><button id="delete-entity" class="danger" type="button">Удалить</button></div>`;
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

  function renderGroupInspector(name) {
    const value = groupByName(name);
    if (!value) {
      state.selected = null;
      return renderInspector();
    }
    const members = new Set(value.members);
    const targets = state.model.entities.map(entity => `<label class="group-member"><input type="checkbox" data-group-member value="${esc(entity.name)}"${members.has(entity.name) ? ' checked' : ''}><span>${esc(entity.name)}</span></label>`).join('');
    dom.inspector.innerHTML = `<h2>Группа</h2><label>Имя<input id="group-name" value="${esc(value.name)}"></label><fieldset class="group-members"><legend>Участники</legend>${targets || '<p class="empty">Нет сущностей.</p>'}</fieldset><p class="help">Перетаскивайте рамку группы, чтобы переместить всех участников. Когда рамка в фокусе, используйте стрелки.</p><div class="actions"><button id="apply-group" type="button">Применить</button><button id="delete-group" class="danger" type="button">Удалить</button></div>`;
    dom.inspector.querySelector('#apply-group').onclick = () => applyGroup(name);
    dom.inspector.querySelector('#delete-group').onclick = () => deleteGroup(name);
  }

  function applyGroup(oldName) {
    const value = groupByName(oldName);
    const name = dom.inspector.querySelector('#group-name').value.trim();
    if (!value) return;
    if (!name) return message('У группы должно быть имя.', true);
    if (name !== oldName && groupByName(name)) return message(`Группа ${name} уже существует.`, true);
    value.name = name;
    value.members = [...dom.inspector.querySelectorAll('[data-group-member]:checked')].map(member => member.value);
    state.selected = { type: 'group', value: name };
    render();
    message('Группа применена.');
  }

  function deleteGroup(name) {
    state.model.groups = state.model.groups.filter(value => value.name !== name);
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
    const layout = entityLayout(value);
    const width = Number(dom.inspector.querySelector('#entity-width').value);
    const minimumHeight = Number(dom.inspector.querySelector('#entity-height').value);
    if (!Number.isFinite(width) || width < MIN_ENTITY_WIDTH || !Number.isFinite(minimumHeight) || minimumHeight < MIN_ENTITY_HEIGHT) return message(`Ширина должна быть не меньше ${MIN_ENTITY_WIDTH}, а минимальная высота — не меньше ${MIN_ENTITY_HEIGHT}.`, true);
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
    const sizeChanged = width !== layout.width || minimumHeight !== (layout.minimumHeight ?? layout.height);
    value.name = name;
    value.fields = fields;
    value.description = dom.inspector.querySelector('#entity-description').value.trim() || undefined;
    if (value.size || sizeChanged) value.size = { width, height: minimumHeight };
    if (name !== oldName) {
      state.model.relationships.forEach(relation => {
        if (relation.source === oldName) relation.source = name;
        if (relation.target === oldName) relation.target = name;
      });
      state.model.comments.forEach(comment => {
        if (comment.annotatedElements) comment.annotatedElements = comment.annotatedElements.map(target => target === oldName ? name : target);
      });
      state.model.groups.forEach(group => {
        const memberIndex = group.members.indexOf(oldName);
        if (memberIndex >= 0) group.members[memberIndex] = name;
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
    state.model.groups.forEach(group => {
      group.members = group.members.filter(value => value !== name);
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

  function addGroup() {
    let index = 1;
    while (groupByName(`Группа ${index}`)) index++;
    const value = { name: `Группа ${index}`, members: [] };
    state.model.groups.push(value);
    state.selected = { type: 'group', value: value.name };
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
    scrollToDiagramPoint(point.x - 90, point.y - 90, 'smooth');
  }

  function panToGroup(name) {
    const bounds = groupBounds(groupByName(name));
    if (!bounds) return;
    scrollToDiagramPoint(bounds.x + bounds.width / 2 - 90, bounds.y + bounds.height / 2 - 90, 'smooth');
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

  function focusGroup(name) {
    if (!groupByName(name)) return;
    clearRelationMode();
    state.selected = { type: 'group', value: name };
    render();
    panToGroup(name);
    focusSelectedNode();
  }

  function focusRelationship(index) {
    const relation = state.model.relationships[index];
    if (!relation) return;
    clearRelationMode();
    state.selected = { type: 'relationship', value: index };
    render();
    const source = center(relation.source);
    const target = center(relation.target);
    scrollToDiagramPoint((source.x + target.x) / 2 - 90, (source.y + target.y) / 2 - 90, 'smooth');
  }

  function focusSelectedNode() {
    const selected = [...dom.svg.querySelectorAll('[data-entity], [data-comment-id], [data-group]')].find(node => (
      state.selected?.type === 'entity' && node.dataset.entity === state.selected.value
    ) || (
      state.selected?.type === 'comment' && node.dataset.commentId === state.selected.id
    ) || (
      state.selected?.type === 'group' && node.dataset.group === state.selected.value
    ));
    selected?.focus({ preventScroll: true });
  }

  function svgPoint(event) {
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(dom.svg.getScreenCTM().inverse());
  }

  function constrainedPosition(layoutKey, point) {
    const value = entity(layoutKey);
    if (!value) return { x: Math.max(20, point.x), y: Math.max(20, point.y) };
    const layout = entityLayout(value);
    return {
      x: Math.max(20, Math.min(Math.max(20, DIAGRAM_WIDTH - layout.width - 24), point.x)),
      y: Math.max(20, Math.min(Math.max(20, DIAGRAM_HEIGHT - layout.height - 24), point.y)),
    };
  }

  function moveNode(layoutKey, point) {
    state.model.layout[layoutKey] = constrainedPosition(layoutKey, point);
  }

  function moveGroup(name, point) {
    const value = groupByName(name);
    const bounds = value && groupBounds(value);
    if (!bounds) return;
    let minX = -Infinity, maxX = Infinity, minY = -Infinity, maxY = Infinity;
    for (const memberName of value.members) {
      const member = entity(memberName);
      if (!member) continue;
      const memberPoint = position(memberName);
      const layout = entityLayout(member);
      minX = Math.max(minX, 20 - memberPoint.x);
      maxX = Math.min(maxX, DIAGRAM_WIDTH - layout.width - 24 - memberPoint.x);
      minY = Math.max(minY, 20 - memberPoint.y);
      maxY = Math.min(maxY, DIAGRAM_HEIGHT - layout.height - 24 - memberPoint.y);
    }
    const dx = Math.max(minX, Math.min(maxX, point.x - bounds.x));
    const dy = Math.max(minY, Math.min(maxY, point.y - bounds.y));
    for (const memberName of value.members) {
      const member = entity(memberName);
      if (!member) continue;
      const memberPoint = position(memberName);
      state.model.layout[memberName] = { x: memberPoint.x + dx, y: memberPoint.y + dy };
    }
  }

  function dragPosition(item) {
    if (typeof item === 'object' && item.type === 'group') {
      const bounds = groupBounds(groupByName(item.name));
      return bounds ? { x: bounds.x, y: bounds.y } : { x: 0, y: 0 };
    }
    return position(item);
  }

  function beginEntityResize(event, name) {
    const value = entity(name);
    if (!value || event.button !== 0) return;
    const layout = entityLayout(value);
    state.selected = { type: 'entity', value: name };
    clearRelationMode();
    state.resize = { name, pointerId: event.pointerId, point: svgPoint(event), width: layout.width, height: layout.height, minimumHeight: layout.minimumHeight ?? layout.height, moved: false };
    dom.svg.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
    render();
  }

  function resizeEntity(event) {
    const resize = state.resize;
    if (!resize || resize.pointerId !== event.pointerId) return;
    const value = entity(resize.name);
    if (!value) return;
    const point = svgPoint(event);
    if (point.x === resize.point.x && point.y === resize.point.y) return;
    resize.moved = true;
    const heightChange = point.y - resize.point.y;
    value.size = {
      width: Math.max(MIN_ENTITY_WIDTH, resize.width + point.x - resize.point.x),
      height: heightChange ? Math.max(MIN_ENTITY_HEIGHT, resize.height + heightChange) : resize.minimumHeight,
    };
    state.entityLayouts.clear();
    moveNode(value.name, position(value.name));
    renderCanvas();
  }

  function endEntityResize(event) {
    const resize = state.resize;
    if (!resize || resize.pointerId !== event.pointerId) return;
    state.resize = null;
    if (dom.svg.hasPointerCapture(event.pointerId)) dom.svg.releasePointerCapture(event.pointerId);
    render();
    if (resize.moved) message('Размер сущности изменён. Подтвердите, чтобы записать XMI.');
  }

  const startDrag = createDrag({ svg: dom.svg, state, position: dragPosition, threshold: 3, onMove: (item, point) => {
    if (typeof item === 'object' && item.type === 'group') moveGroup(item.name, point);
    else moveNode(item, point);
    renderCanvas();
  }, onEnd: (_item, moved) => { if (moved) { render(); message('Положение изменено. Подтвердите, чтобы записать XMI.'); } } });
  function beginDrag(event, layoutKey) { if (event.button !== undefined && event.button !== 0) return; startDrag(event, layoutKey); }
  function beginGroupDrag(event, name) { if (event.button !== undefined && event.button !== 0) return; startDrag(event, { type: 'group', name }); }

  dom.svg.addEventListener('pointermove', resizeEntity);
  dom.svg.addEventListener('pointerup', endEntityResize);
  dom.svg.addEventListener('pointercancel', endEntityResize);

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

  function handleGroupPointerDown(event, name) {
    if (event.button !== undefined && event.button !== 0) return;
    if (state.relationMode) return message('Группу нельзя использовать как конец связи.', true);
    if (!groupBounds(groupByName(name))) return;
    state.selected = { type: 'group', value: name };
    beginGroupDrag(event, name);
    render();
    focusSelectedNode();
  }

  function deleteSelection() {
    if (!state.selected) return;
    if (state.selected.type === 'entity') deleteEntity(state.selected.value);
    else if (state.selected.type === 'comment') deleteComment(state.selected.id);
    else if (state.selected.type === 'group') deleteGroup(state.selected.value);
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
  dom.palette.querySelector('#add-group').onclick = addGroup;

  dom.svg.addEventListener('pointerdown', event => {
    if (event.button !== undefined && event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const resize = target.closest('[data-entity-resize]');
    if (resize) return beginEntityResize(event, resize.dataset.entityResize);
    const edge = target.closest('.edge-hit');
    if (edge) {
      state.selected = { type: 'relationship', value: Number(edge.parentElement.dataset.relationship) };
      clearRelationMode();
      render();
      return;
    }
    const comment = target.closest('[data-comment-id]');
    if (comment) return handleCommentPointerDown(event, comment.dataset.commentId);
    const group = target.closest('[data-group]');
    if (group) return handleGroupPointerDown(event, group.dataset.group);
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
    const node = target.closest('[data-comment-id],[data-entity],[data-group]');
    if (node && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      state.selected = node.dataset.commentId
        ? { type: 'comment', id: node.dataset.commentId }
        : node.dataset.entity
          ? { type: 'entity', value: node.dataset.entity }
          : { type: 'group', value: node.dataset.group };
      render();
      focusSelectedNode();
      return;
    }
    if (!node || !state.selected || !['entity', 'comment', 'group'].includes(state.selected.type) || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const layoutKey = state.selected.type === 'entity' ? state.selected.value : state.selected.type === 'comment' ? commentLayoutKey(state.selected.id) : null;
    const point = layoutKey ? position(layoutKey) : groupBounds(groupByName(state.selected.value));
    if (!point) return;
    const step = 20;
    let { x, y } = point;
    if (event.key === 'ArrowLeft') x -= step;
    if (event.key === 'ArrowRight') x += step;
    if (event.key === 'ArrowUp') y -= step;
    if (event.key === 'ArrowDown') y += step;
    if (layoutKey) moveNode(layoutKey, { x, y });
    else moveGroup(state.selected.value, { x, y });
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
    focusGroup,
    focusRelationship,
  });
  bindExport({ state, show: message, background: '--bg' });
  const load = bindSession({
    state,
    show: message,
    onLoad: () => {
      state.model.comments ||= [];
      state.model.groups ||= [];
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
    const grid = createSvgElement('rect', { class: 'grid', width: String(DIAGRAM_WIDTH), height: String(DIAGRAM_HEIGHT), fill: 'url(#grid)' });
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
      <h3>Группы</h3><div id="group-list" class="inventory-list"></div>
    </section>
    <section class="group"><h2>Сущности</h2><button id="add-entity" class="tool" type="button"><span aria-hidden="true">▣</span>Добавить сущность</button></section>
    <section class="group"><h2>Группы</h2><button id="add-group" class="tool" type="button"><span aria-hidden="true">▧</span>Добавить группу</button></section>
    <section class="group"><h2>Комментарии</h2><button id="add-comment" class="tool" type="button"><span aria-hidden="true">✎</span>Добавить комментарий</button></section>
    <section class="group">
      <h2>Новая связь</h2>
      <button class="tool relation-tool" data-relation="one-to-one" type="button"></button>
      <button class="tool relation-tool" data-relation="one-to-many" type="button"></button>
      <button class="tool relation-tool" data-relation="many-to-one" type="button"></button>
      <button class="tool relation-tool" data-relation="many-to-many" type="button"></button>
    </section>
    <section class="group"><h2>Как добавить связь</h2><p class="help">Выберите тип связи, затем исходную и целевую сущности. 1:N читается слева направо — от исходной сущности к целевой.</p></section>
    <section class="group"><h2>Работа с диаграммой</h2><p class="help">Перетаскивайте сущности, комментарии и рамки групп. Потяните маркер внизу справа, чтобы изменить размер сущности, или используйте числовые поля в свойствах. Стрелки перемещают выбранную сущность, комментарий или группу. Delete удаляет выбранное.</p></section>
  `;
}

function bindFitControl({ dom, state, message, focusEntity, focusComment, focusGroup, focusRelationship }) {
  dom.fitButton.addEventListener('click', () => {
    if (!state.selected) return message('Выберите сущность, комментарий, группу или связь.', true);
    if (state.selected.type === 'entity') return focusEntity(state.selected.value);
    if (state.selected.type === 'comment') return focusComment(state.selected.id);
    if (state.selected.type === 'group') return focusGroup(state.selected.value);
    focusRelationship(state.selected.value);
  });
}

