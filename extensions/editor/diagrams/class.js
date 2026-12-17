import { bindSession } from "../session.js";
import { bindExport } from "../export.js";
import { createDrag } from "../drag.js";


const SVG_NS = "http://www.w3.org/2000/svg";

const relationshipLabels = {
  association: "Ассоциация",
  aggregation: "Агрегация",
  composition: "Композиция",
  generalization: "Наследование",
  realization: "Реализация",
  dependency: "Зависимость",
};

export function mount() {
  const svg = document.querySelector("#diagram");
  const edges = document.querySelector("#edges");
  const nodes = document.querySelector("#nodes");
  const palette = document.querySelector("#palette");
  const inspector = document.querySelector("#inspector");
  const status = document.querySelector("#status");
  const filePath = document.querySelector("#file-path");
  const scroll = document.querySelector("#canvas-scroll");
  const themeToggle = document.querySelector("#theme-toggle");
  const diagramName = document.querySelector("#diagram-name");

  const state = { model: null, path: "", selected: null, relationMode: null, pendingSource: null, drag: null };
  const width = 250;

  setupDiagram(svg, edges);
  setupPalette(palette);
  document.title = "UML Class Diagram";
  diagramName.textContent = "Диаграмма классов";
  bindExport({ state, show: statusMessage, background: "--base" });


  function esc(value) {
    return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
  }

  function statusMessage(message, error = false) {
    status.textContent = message;
    status.className = `visible${error ? " error" : ""}`;
    window.clearTimeout(statusMessage.timer);
    statusMessage.timer = window.setTimeout(() => { status.className = ""; }, 3500);
  }

  function svgScale() {
    return svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
  }

  function scrollToDiagramPoint(x, y, behavior, horizontalAlignment = 0, verticalAlignment = 0) {
    const scale = svgScale();
    scroll.scrollTo({ left: Math.max(0, x * scale - scroll.clientWidth * horizontalAlignment), top: Math.max(0, y * scale - scroll.clientHeight * verticalAlignment), behavior });
  }

  function elementByName(name) {
    return state.model.elements.find(item => item.name === name);
  }

  function commentById(id) {
    return (state.model.comments || []).find(comment => comment.id === id);
  }

  function commentLayoutKey(id) {
    return `comment:${id}`;
  }

  function nodeHeight(element) {
    return 57 + (element.kind === "enumeration" ? element.literals.length : element.attributes.length + element.operations.length) * 20 + 16;
  }

  function defaultPosition(index) {
    return { x: 70 + index % 5 * 350, y: 70 + Math.floor(index / 5) * 260 };
  }

  function defaultCommentPosition(index) {
    return { x: 1050 + index % 3 * 300, y: 90 + Math.floor(index / 3) * 220 };
  }

  function ensureLayout() {
    state.model.layout ||= {};
    state.model.comments ||= [];
    state.model.elements.forEach((element, index) => {
      if (!state.model.layout[element.name]) state.model.layout[element.name] = defaultPosition(index);
    });
    state.model.comments.forEach((comment, index) => {
      const key = commentLayoutKey(comment.id);
      if (!state.model.layout[key]) state.model.layout[key] = defaultCommentPosition(index);
    });
    for (const name of Object.keys(state.model.layout)) {
      if (!elementByName(name) && !(name.startsWith("comment:") && commentById(name.slice("comment:".length)))) delete state.model.layout[name];
    }
  }

  function position(name) {
    ensureLayout();
    return state.model.layout[name];
  }

  function visibilitySymbol(visibility) {
    return { public: "+", protected: "#", private: "-", package: "~" }[visibility] || "+";
  }

  function memberLines(element) {
    if (element.kind === "enumeration") return element.literals.map(item => esc(item));
    return [
      ...element.attributes.map(item => `${visibilitySymbol(item.visibility)} ${esc(item.name)}: ${esc(item.type)}${item.multiplicity ? ` [${esc(item.multiplicity)}]` : ""}`),
      ...element.operations.map(item => `${visibilitySymbol(item.visibility)} ${esc(item.name)}(${item.parameters.map(parameter => `${esc(parameter.name)}: ${esc(parameter.type)}`).join(", ")}): ${esc(item.returnType || "void")}`),
    ];
  }

  function nodeMarkup(element) {
    const p = position(element.name);
    const height = nodeHeight(element);
    const stereotype = element.kind === "class" ? "" : `&lt;&lt;${element.kind}&gt;&gt;`;
    const selected = state.selected?.type === "element" && state.selected.name === element.name ? " selected" : "";
    const lines = memberLines(element);
    return `<g class="node ${element.kind}${selected}" data-name="${esc(element.name)}" transform="translate(${p.x} ${p.y})"><rect width="${width}" height="${height}" rx="2"/><rect class="header" width="${width}" height="${stereotype ? 42 : 28}" rx="2"/><text class="stereotype" x="${width / 2}" y="15" text-anchor="middle">${stereotype}</text><text class="name" x="${width / 2}" y="${stereotype ? 34 : 19}" text-anchor="middle" font-weight="700">${esc(element.name)}</text><path d="M 0 ${stereotype ? 42 : 28} H ${width}" stroke="var(--crust)"/>${lines.map((line, index) => `<text class="member" x="10" y="${stereotype ? 60 + index * 20 : 46 + index * 20}">${line}</text>`).join("")}</g>`;
  }

  function commentLines(body) {
    return body.split(/\r?\n/).flatMap(line => line.match(/.{1,30}(?:\s|$)|.{1,30}/g) ?? [""]);
  }

  function commentHeight(comment) {
    return 48 + commentLines(comment.body).length * 18;
  }

  function commentMarkup(comment) {
    const p = position(commentLayoutKey(comment.id));
    const height = commentHeight(comment);
    const selected = state.selected?.type === "comment" && state.selected.id === comment.id ? " selected" : "";
    return `<g class="comment${selected}" data-comment-id="${esc(comment.id)}" transform="translate(${p.x} ${p.y})"><path class="paper" d="M 0 0 H 220 L 250 30 V ${height} H 0 Z"/><path class="fold" d="M 220 0 V 30 H 250"/><text x="13" y="28" font-weight="700">Комментарий</text>${commentLines(comment.body).map((line, index) => `<text x="13" y="${52 + index * 18}">${esc(line)}</text>`).join("")}</g>`;
  }

  function midpoint(source, target) {
    const a = position(source);
    const b = position(target);
    const sourceElement = elementByName(source);
    const targetElement = elementByName(target);
    return { x1: a.x + width / 2, y1: a.y + nodeHeight(sourceElement) / 2, x2: b.x + width / 2, y2: b.y + nodeHeight(targetElement) / 2 };
  }

  function annotationMarkup(comment) {
    const source = position(commentLayoutKey(comment.id));
    const sourceX = source.x + 125;
    const sourceY = source.y + commentHeight(comment) / 2;
    return (comment.annotatedElements || []).map(name => {
      const target = position(name);
      const element = elementByName(name);
      return `<line class="annotation-link" x1="${sourceX}" y1="${sourceY}" x2="${target.x + width / 2}" y2="${target.y + nodeHeight(element) / 2}"/>`;
    }).join("");
  }

  function relationshipMarkers(kind) {
    if (kind === "generalization") return 'marker-end="url(#closed-triangle)"';
    if (kind === "realization") return 'marker-end="url(#open-triangle)"';
    if (kind === "dependency") return 'marker-end="url(#open-arrow)"';
    if (kind === "aggregation") return 'marker-start="url(#open-diamond)"';
    if (kind === "composition") return 'marker-start="url(#filled-diamond)"';
    return "";
  }

  function relationshipMarkup(relationship, index) {
    const line = midpoint(relationship.source, relationship.target);
    const selected = state.selected?.type === "relationship" && state.selected.index === index;
    const dashed = relationship.kind === "realization" || relationship.kind === "dependency";
    const label = relationship.name || "";
    return `<g data-index="${index}"><line class="edge-hit" x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}"/><line class="edge${dashed ? " dashed" : ""}${selected ? " selected" : ""}" x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}" ${relationshipMarkers(relationship.kind)}/>${label ? `<text class="edge-label" x="${(line.x1 + line.x2) / 2}" y="${(line.y1 + line.y2) / 2 - 7}" text-anchor="middle">${esc(label)}</text>` : ""}${relationship.sourceMultiplicity ? `<text class="edge-label" x="${line.x1 + 10}" y="${line.y1 - 8}">${esc(relationship.sourceMultiplicity)}</text>` : ""}${relationship.targetMultiplicity ? `<text class="edge-label" x="${line.x2 + 10}" y="${line.y2 - 8}">${esc(relationship.targetMultiplicity)}</text>` : ""}</g>`;
  }

  function renderCanvas() {
    ensureLayout();
    edges.innerHTML = [...state.model.comments.map(annotationMarkup), ...state.model.relationships.map(relationshipMarkup)].join("");
    nodes.innerHTML = [...state.model.elements.map(nodeMarkup), ...state.model.comments.map(commentMarkup)].join("");
  }

  function inventoryIcon(kind) {
    return { class: "▣", interface: "◫", enumeration: "☷", comment: "✎", association: "—", aggregation: "◇", composition: "◆", generalization: "▷", realization: "⇢", dependency: "⇢" }[kind] || "•";
  }

  function inventoryButton(kind, label, data, active) {
    return `<button class="tool-button${active ? " active" : ""}" ${data} type="button"><span class="tool-icon" aria-hidden="true">${inventoryIcon(kind)}</span><span class="tool-label">${esc(label)}</span></button>`;
  }

  function panTo(layoutKey) {
    const p = position(layoutKey);
    scrollToDiagramPoint(p.x + width / 2, p.y, "auto", 0.5, 1 / 3);
  }

  function focusElement(name) {
    state.selected = { type: "element", name };
    render();
    panTo(name);
  }

  function focusComment(id) {
    state.selected = { type: "comment", id };
    render();
    panTo(commentLayoutKey(id));
  }

  function focusRelationship(index) {
    const relationship = state.model.relationships[index];
    if (!relationship) return;
    state.selected = { type: "relationship", index };
    render();
    const line = midpoint(relationship.source, relationship.target);
    scrollToDiagramPoint((line.x1 + line.x2) / 2, (line.y1 + line.y2) / 2, "auto", 0.5, 0.5);
  }

  function renderNavigation() {
    const elementList = document.querySelector("#created-elements");
    const relationshipList = document.querySelector("#created-relationships");
    const commentList = document.querySelector("#created-comments");
    if (!elementList || !relationshipList || !commentList) return;
    elementList.innerHTML = state.model.elements.length
      ? state.model.elements.map((element, index) => inventoryButton(element.kind, `${{ class: "Класс", interface: "Интерфейс", enumeration: "Перечисление" }[element.kind]} · ${element.name}`, `data-nav-element="${index}"`, state.selected?.type === "element" && state.selected.name === element.name)).join("")
      : '<p class="help">Нет элементов.</p>';
    relationshipList.innerHTML = state.model.relationships.length
      ? state.model.relationships.map((relationship, index) => inventoryButton(relationship.kind, `${relationshipLabels[relationship.kind]} · ${relationship.source} → ${relationship.target}${relationship.name ? `: ${relationship.name}` : ""}`, `data-nav-relationship="${index}"`, state.selected?.type === "relationship" && state.selected.index === index)).join("")
      : '<p class="help">Нет связей.</p>';
    commentList.innerHTML = state.model.comments.length
      ? state.model.comments.map((comment, index) => inventoryButton("comment", `Комментарий · ${comment.body.split(/\r?\n/, 1)[0] || "без текста"}`, `data-nav-comment="${index}"`, state.selected?.type === "comment" && state.selected.id === comment.id)).join("")
      : '<p class="help">Нет комментариев.</p>';
    elementList.querySelectorAll("[data-nav-element]").forEach(button => button.addEventListener("click", () => focusElement(state.model.elements[Number(button.dataset.navElement)].name)));
    relationshipList.querySelectorAll("[data-nav-relationship]").forEach(button => button.addEventListener("click", () => focusRelationship(Number(button.dataset.navRelationship))));
    commentList.querySelectorAll("[data-nav-comment]").forEach(button => button.addEventListener("click", () => focusComment(state.model.comments[Number(button.dataset.navComment)].id)));
  }

  function render() {
    if (!state.model) return;
    renderCanvas();
    renderInspector();
    renderNavigation();
  }

  function renderInspector() {
    if (!state.selected) {
      inspector.innerHTML = '<h2 class="panel-title">Свойства</h2><p class="empty">Выбери элемент, комментарий или связь. Позиции попадут в XMI только после подтверждения.</p>';
      return;
    }
    if (state.selected.type === "relationship") return renderRelationshipInspector(state.selected.index);
    if (state.selected.type === "comment") return renderCommentInspector(state.selected.id);
    renderElementInspector(state.selected.name);
  }

  function options(current, values) {
    return values.map(value => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(value)}</option>`).join("");
  }

  function labeledOptions(current, labels) {
    return Object.entries(labels).map(([value, label]) => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`).join("");
  }

  function attributeRow(attribute = {}) {
    return `<div class="member-row attribute"><label class="member-field">Доступ<select class="attribute-visibility" aria-label="Видимость атрибута">${options(attribute.visibility || "private", ["public", "protected", "private", "package"])}</select></label><label class="member-field">Имя<input class="attribute-name" value="${esc(attribute.name || "")}" placeholder="имя"></label><label class="member-field">Тип<input class="attribute-type" value="${esc(attribute.type || "")}" placeholder="тип"></label><label class="member-field">Кратность<input class="attribute-multiplicity" value="${esc(attribute.multiplicity || "")}" placeholder="0..*" title="Кратность"></label><button type="button" data-remove-member aria-label="Удалить атрибут">×</button></div>`;
  }

  function operationRow(operation = {}) {
    const parameters = (operation.parameters || []).map(parameter => `${parameter.name}: ${parameter.type}`).join(", ");
    return `<div class="member-row operation"><label class="member-field">Доступ<select class="operation-visibility" aria-label="Видимость метода">${options(operation.visibility || "public", ["public", "protected", "private", "package"])}</select></label><label class="member-field">Имя<input class="operation-name" value="${esc(operation.name || "")}" placeholder="метод"></label><label class="member-field">Параметры<input class="operation-parameters" value="${esc(parameters)}" placeholder="arg: Type" title="Параметры через запятую: name: Type"></label><label class="member-field">Результат<input class="operation-return-type" value="${esc(operation.returnType || "")}" placeholder="результат"></label><button type="button" data-remove-member aria-label="Удалить метод">×</button></div>`;
  }

  function bindElementInspector(name) {
    inspector.querySelector("#apply-element").onclick = () => applyElement(name);
    inspector.querySelector("#delete-element").onclick = () => deleteElement(name);
    inspector.querySelector("#add-attribute")?.addEventListener("click", () => appendMemberRow("attribute"));
    inspector.querySelector("#add-operation")?.addEventListener("click", () => appendMemberRow("operation"));
    inspector.querySelectorAll("[data-remove-member]").forEach(button => button.addEventListener("click", () => button.closest(".member-row").remove()));
  }

  function appendMemberRow(kind) {
    const rows = inspector.querySelector(kind === "attribute" ? "#attribute-rows" : "#operation-rows");
    rows.insertAdjacentHTML("beforeend", kind === "attribute" ? attributeRow() : operationRow());
    const row = rows.lastElementChild;
    row.querySelector(kind === "attribute" ? ".attribute-name" : ".operation-name").focus();
    row.querySelector("[data-remove-member]").addEventListener("click", () => row.remove());
  }

  function renderElementInspector(name) {
    const element = elementByName(name);
    if (!element) {
      state.selected = null;
      renderInspector();
      return;
    }
    const members = element.kind === "enumeration"
      ? `<label>Литералы — по одному на строку<textarea id="element-members" spellcheck="false">${esc(element.literals.join("\n"))}</textarea></label>`
      : `<div class="member-section"><div class="member-heading">Атрибуты <button id="add-attribute" type="button">＋ Атрибут</button></div><p class="member-hint">Имя, тип и необязательная кратность.</p><div id="attribute-rows">${element.attributes.map(attributeRow).join("")}</div></div><div class="member-section"><div class="member-heading">Методы <button id="add-operation" type="button">＋ Метод</button></div><p class="member-hint">Параметры: <code>name: Type</code>, через запятую.</p><div id="operation-rows">${element.operations.map(operationRow).join("")}</div></div>`;
    inspector.innerHTML = `<h2 class="panel-title">${esc(element.kind)}</h2><section><label>Имя<input id="element-name" value="${esc(element.name)}"></label><label>Видимость<select id="element-visibility">${options(element.visibility, ["public", "protected", "private", "package"])}</select></label>${members}<div class="inspector-actions"><button id="apply-element" type="button">Применить</button><button id="delete-element" class="danger" type="button">Удалить</button></div></section>`;
    bindElementInspector(name);
  }

  function renderCommentInspector(id) {
    const comment = commentById(id);
    if (!comment) {
      state.selected = null;
      renderInspector();
      return;
    }
    const annotated = new Set(comment.annotatedElements || []);
    const targets = state.model.elements.map(element => `<label class="comment-target"><input type="checkbox" data-comment-target value="${esc(element.name)}"${annotated.has(element.name) ? " checked" : ""}><span>${esc(element.name)}</span></label>`).join("");
    inspector.innerHTML = `<h2 class="panel-title">Комментарий</h2><section><label>Текст<textarea id="comment-body" spellcheck="true">${esc(comment.body)}</textarea></label><p class="member-hint">Необязательно: выбери элементы, к которым относится комментарий. Они будут соединены пунктиром.</p><fieldset class="comment-targets"><legend>Привязать к элементам</legend>${targets || '<span>Нет элементов.</span>'}</fieldset><div class="inspector-actions"><button id="apply-comment" type="button">Применить</button><button id="delete-comment" class="danger" type="button">Удалить</button></div></section>`;
    inspector.querySelector("#apply-comment").onclick = () => applyComment(id);
    inspector.querySelector("#delete-comment").onclick = () => deleteComment(id);
  }

  function applyComment(id) {
    const comment = commentById(id);
    const body = inspector.querySelector("#comment-body").value.trim();
    if (!body) return statusMessage("У комментария должен быть текст.", true);
    comment.body = body;
    const annotatedElements = [...inspector.querySelectorAll("[data-comment-target]:checked")].map(target => target.value);
    comment.annotatedElements = annotatedElements.length ? annotatedElements : undefined;
    render();
    statusMessage("Комментарий применён.");
  }

  function deleteComment(id) {
    state.model.comments = state.model.comments.filter(comment => comment.id !== id);
    delete state.model.layout[commentLayoutKey(id)];
    state.selected = null;
    render();
  }

  function renderRelationshipInspector(index) {
    const relationship = state.model.relationships[index];
    if (!relationship) {
      state.selected = null;
      renderInspector();
      return;
    }
    const elementNames = state.model.elements.map(item => item.name);
    inspector.innerHTML = `<h2 class="panel-title">Связь</h2><section><label>Тип<select id="relationship-kind">${labeledOptions(relationship.kind, relationshipLabels)}</select></label><label>Исходный элемент<select id="relationship-source">${options(relationship.source, elementNames)}</select></label><label>Целевой элемент<select id="relationship-target">${options(relationship.target, elementNames)}</select></label><div class="inline"><label>Кратность исходного<input id="relationship-source-multiplicity" value="${esc(relationship.sourceMultiplicity || "")}" placeholder="0..*"></label><label>Кратность целевого<input id="relationship-target-multiplicity" value="${esc(relationship.targetMultiplicity || "")}" placeholder="1"></label></div><label>Подпись<input id="relationship-name" value="${esc(relationship.name || "")}"></label><div class="inspector-actions"><button id="apply-relationship" type="button">Применить</button><button id="delete-relationship" class="danger" type="button">Удалить</button></div></section>`;
    inspector.querySelector("#apply-relationship").onclick = () => applyRelationship(index);
    inspector.querySelector("#delete-relationship").onclick = () => {
      state.model.relationships.splice(index, 1);
      state.selected = null;
      render();
    };
  }

  function collectAttributes() {
    return [...inspector.querySelectorAll("#attribute-rows .member-row")].map(row => {
      const name = row.querySelector(".attribute-name").value.trim();
      const type = row.querySelector(".attribute-type").value.trim();
      const multiplicity = row.querySelector(".attribute-multiplicity").value.trim();
      if (!name || !type) throw new Error("У каждого атрибута нужны имя и тип.");
      return { name, type, visibility: row.querySelector(".attribute-visibility").value, ...(multiplicity ? { multiplicity } : {}) };
    });
  }

  function collectParameters(value) {
    if (!value.trim()) return [];
    return value.split(",").map(part => {
      const [name, ...type] = part.trim().split(":");
      if (!name?.trim() || !type.join(":").trim()) throw new Error(`Некорректный параметр: ${part}`);
      return { name: name.trim(), type: type.join(":").trim() };
    });
  }

  function collectOperations() {
    return [...inspector.querySelectorAll("#operation-rows .member-row")].map(row => {
      const name = row.querySelector(".operation-name").value.trim();
      const returnType = row.querySelector(".operation-return-type").value.trim();
      if (!name) throw new Error("У каждого метода нужно имя.");
      return { name, visibility: row.querySelector(".operation-visibility").value, parameters: collectParameters(row.querySelector(".operation-parameters").value), ...(returnType ? { returnType } : {}) };
    });
  }

  function applyElement(oldName) {
    const element = elementByName(oldName);
    const name = inspector.querySelector("#element-name").value.trim();
    const visibility = inspector.querySelector("#element-visibility").value;
    if (!name) return statusMessage("У элемента должно быть имя.", true);
    if (name !== oldName && elementByName(name)) return statusMessage(`Элемент ${name} уже существует.`, true);
    try {
      if (element.kind === "enumeration") element.literals = inspector.querySelector("#element-members").value.split("\n").map(item => item.trim()).filter(Boolean);
      else Object.assign(element, { attributes: collectAttributes(), operations: collectOperations() });
      element.name = name;
      element.visibility = visibility;
      if (name !== oldName) {
        state.model.relationships.forEach(relationship => {
          if (relationship.source === oldName) relationship.source = name;
          if (relationship.target === oldName) relationship.target = name;
        });
        state.model.layout[name] = state.model.layout[oldName] || defaultPosition(state.model.elements.length - 1);
        delete state.model.layout[oldName];
      }
      state.selected = { type: "element", name };
      render();
      statusMessage("Свойства применены.");
    } catch (error) {
      statusMessage(error.message, true);
    }
  }

  function applyRelationship(index) {
    const updated = {
      kind: inspector.querySelector("#relationship-kind").value,
      source: inspector.querySelector("#relationship-source").value,
      target: inspector.querySelector("#relationship-target").value,
      name: inspector.querySelector("#relationship-name").value.trim() || undefined,
      sourceMultiplicity: inspector.querySelector("#relationship-source-multiplicity").value.trim() || undefined,
      targetMultiplicity: inspector.querySelector("#relationship-target-multiplicity").value.trim() || undefined,
    };
    if (!relationshipAllowed(updated)) return;
    state.model.relationships[index] = updated;
    render();
    statusMessage("Связь обновлена.");
  }

  function deleteElement(name) {
    state.model.elements = state.model.elements.filter(element => element.name !== name);
    state.model.relationships = state.model.relationships.filter(relationship => relationship.source !== name && relationship.target !== name);
    state.model.comments.forEach(comment => {
      const annotatedElements = comment.annotatedElements?.filter(element => element !== name);
      comment.annotatedElements = annotatedElements?.length ? annotatedElements : undefined;
    });
    delete state.model.layout[name];
    state.selected = null;
    render();
  }

  function relationshipAllowed(relationship) {
    const source = elementByName(relationship.source);
    const target = elementByName(relationship.target);
    if (relationship.source === relationship.target) return statusMessage("У связи должны быть разные исходный и целевой элементы.", true), false;
    if (relationship.kind === "generalization" && source.kind !== target.kind) return statusMessage("Наследование требует одинакового вида классификаторов.", true), false;
    if (relationship.kind === "realization" && (source.kind !== "class" || target.kind !== "interface")) return statusMessage("Реализация направляется от класса к интерфейсу.", true), false;
    return true;
  }

  function addElement(kind) {
    const prefix = { class: "Class", interface: "Interface", enumeration: "Enum" }[kind];
    let suffix = 1;
    while (elementByName(`${prefix}${suffix}`)) suffix++;
    const name = `${prefix}${suffix}`;
    const element = kind === "enumeration"
      ? { kind, name, visibility: "public", literals: ["value"] }
      : { kind, name, visibility: "public", attributes: [], operations: [] };
    state.model.elements.push(element);
    state.model.layout[name] = defaultPosition(state.model.elements.length - 1);
    state.selected = { type: "element", name };
    state.relationMode = null;
    updateToolState();
    focusElement(name);
  }

  function addComment() {
    let suffix = 1;
    while (commentById(`comment-${suffix}`)) suffix++;
    const id = `comment-${suffix}`;
    state.model.comments.push({ id, body: "Новый комментарий" });
    state.model.layout[commentLayoutKey(id)] = defaultCommentPosition(state.model.comments.length - 1);
    state.selected = { type: "comment", id };
    state.relationMode = null;
    updateToolState();
    focusComment(id);
  }

  function updateToolState() {
    document.querySelectorAll(".relation-tool").forEach(button => button.classList.toggle("active", button.dataset.kind === state.relationMode));
    const guide = document.querySelector("#relationship-guide");
    if (!state.relationMode) guide.textContent = "1. Выбери тип связи. 2. Кликни исходный элемент. 3. Кликни целевой элемент.";
    else if (state.pendingSource) guide.textContent = `${relationshipLabels[state.relationMode]}: исходный элемент ${state.pendingSource} выбран. Кликни целевой элемент.`;
    else guide.textContent = `${relationshipLabels[state.relationMode]}: кликни исходный элемент.`;
  }

  function selectRelationship(kind) {
    state.relationMode = state.relationMode === kind ? null : kind;
    state.pendingSource = null;
    updateToolState();
    statusMessage(state.relationMode ? `${relationshipLabels[kind]}: выбери исходный, затем целевой элемент.` : "Создание связи отменено.");
  }

  const startDrag = createDrag({ svg, state, position, onMove: (key, point) => { state.model.layout[key] = { x: Math.max(20, point.x), y: Math.max(20, point.y) }; renderCanvas(); }, onEnd: () => { render(); statusMessage("Положение изменено. Подтверди, чтобы записать XMI."); } });
  function beginDrag(event, layoutKey) { startDrag(event, layoutKey); render(); }

  function handleNodePointerDown(event, name) {
    if (event.button !== 0) return;
    if (state.relationMode) {
      if (!state.pendingSource) {
        state.pendingSource = name;
        updateToolState();
        statusMessage(`Исходный элемент ${name} выбран. Теперь кликни целевой.`);
      } else {
        const relationship = { kind: state.relationMode, source: state.pendingSource, target: name };
        if (relationshipAllowed(relationship)) {
          state.model.relationships.push(relationship);
          state.selected = { type: "relationship", index: state.model.relationships.length - 1 };
          state.pendingSource = null;
          state.relationMode = null;
          updateToolState();
          render();
          statusMessage("Связь создана. Её параметры можно поменять справа.");
        }
      }
      return;
    }
    state.selected = { type: "element", name };
    beginDrag(event, name);
  }

  function handleCommentPointerDown(event, id) {
    if (event.button !== 0) return;
    if (state.relationMode) return statusMessage("Комментарий нельзя использовать как конец связи.", true);
    state.selected = { type: "comment", id };
    beginDrag(event, commentLayoutKey(id));
  }

  svg.addEventListener("pointerdown", event => {
    const edge = event.target.closest(".edge-hit");
    if (edge) {
      state.selected = { type: "relationship", index: Number(edge.parentElement.dataset.index) };
      state.relationMode = null;
      state.pendingSource = null;
      updateToolState();
      render();
      return;
    }
    const comment = event.target.closest(".comment");
    if (comment) return handleCommentPointerDown(event, comment.dataset.commentId);
    const node = event.target.closest(".node");
    if (node) return handleNodePointerDown(event, node.dataset.name);
    if (event.target === svg || event.target.tagName === "rect") {
      state.selected = null;
      state.pendingSource = null;
      updateToolState();
      render();
    }
  });


  document.querySelectorAll(".element-tool").forEach(button => button.addEventListener("click", () => addElement(button.dataset.kind)));
  document.querySelector("#add-comment").addEventListener("click", addComment);
  document.querySelectorAll(".relation-tool").forEach(button => button.addEventListener("click", () => selectRelationship(button.dataset.kind)));
  document.addEventListener("keydown", event => {
    if (event.key !== "Delete" || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || !state.selected) return;
    event.preventDefault();
    if (state.selected.type === "element") deleteElement(state.selected.name);
    else if (state.selected.type === "comment") deleteComment(state.selected.id);
    else {
      state.model.relationships.splice(state.selected.index, 1);
      state.selected = null;
      render();
    }
  });

  // Shared header and persistence controls stay together for extraction into the common shell.
  function applyTheme(theme) {
    const isLatte = theme === "latte";
    themeToggle.hidden = false;

    document.documentElement.dataset.theme = isLatte ? "latte" : "frappe";
    themeToggle.querySelector(".button-icon").textContent = isLatte ? "☾" : "☼";
    themeToggle.querySelector(".theme-label").textContent = isLatte ? "Frappé" : "Latte";
    themeToggle.title = isLatte ? "Переключить на тёмную тему Catppuccin Frappé" : "Переключить на светлую тему Catppuccin Latte";
    themeToggle.setAttribute("aria-label", themeToggle.title);
    themeToggle.setAttribute("aria-pressed", String(isLatte));
  }


  function bindSharedControls() {
    let initialTheme = "frappe";
    try {
      initialTheme = localStorage.getItem("uml-theme") === "latte" ? "latte" : "frappe";
    } catch {}
    applyTheme(initialTheme);
    themeToggle.addEventListener("click", () => {
      const nextTheme = document.documentElement.dataset.theme === "latte" ? "frappe" : "latte";
      applyTheme(nextTheme);
      try {
        localStorage.setItem("uml-theme", nextTheme);
      } catch {}
    });
    document.querySelector("#fit").addEventListener("click", () => {
      if (!state.selected) return statusMessage("Выбери элемент или комментарий.", true);
      const layoutKey = state.selected.type === "element"
        ? state.selected.name
        : state.selected.type === "comment"
          ? commentLayoutKey(state.selected.id)
          : undefined;
      if (!layoutKey) return statusMessage("Выбери элемент или комментарий.", true);
      const p = position(layoutKey);
      scrollToDiagramPoint(p.x - 100, p.y - 100, "smooth");
    });
  }

  const load = bindSession({
    state,
    show: statusMessage,
    beforeConfirm: () => {
      if (state.model.elements.length !== 0) return true;
      statusMessage("The diagram needs at least one classifier.", true);
      return false;
    },
    onLoad: result => {
      filePath.textContent = result.path;
      filePath.title = result.path;
      ensureLayout();
      render();
    },
  });

  bindSharedControls();
  load();
}

function setupDiagram(svg, edges) {
  svg.setAttribute("viewBox", "0 0 2400 1600");
  svg.setAttribute("width", "2400");
  svg.setAttribute("height", "1600");

  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Editable UML class diagram");

  let defs = svg.querySelector("defs");
  if (!defs) {
    defs = document.createElementNS(SVG_NS, "defs");
    svg.insertBefore(defs, svg.firstChild);
  }

  let grid = defs.querySelector("#grid");
  if (!grid) {
    defs.insertAdjacentHTML("beforeend", '<pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M 20 0 L 0 0 0 20" fill="none" stroke="var(--surface0)" stroke-width="1"/></pattern>');
    grid = defs.querySelector("#grid");
  }
  grid.querySelector("path")?.setAttribute("stroke", "var(--surface0)");

  const definitions = [
    ["open-triangle", '<marker id="open-triangle" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto"><path d="M 1 1 L 11 6 L 1 11 Z" fill="var(--base)" stroke="var(--lavender)" stroke-width="1.3"/></marker>'],
    ["closed-triangle", '<marker id="closed-triangle" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto"><path d="M 1 1 L 11 6 L 1 11 Z" fill="var(--surface1)" stroke="var(--lavender)" stroke-width="1.3"/></marker>'],
    ["open-arrow", '<marker id="open-arrow" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto"><path d="M 1 1 L 11 6 L 1 11" fill="none" stroke="var(--lavender)" stroke-width="1.3"/></marker>'],
    ["open-diamond", '<marker id="open-diamond" viewBox="0 0 16 12" refX="6" refY="6" markerWidth="12" markerHeight="10" orient="auto"><path d="M 1 6 L 6 1 L 11 6 L 6 11 Z" fill="var(--base)" stroke="var(--lavender)" stroke-width="1.3"/></marker>'],
    ["filled-diamond", '<marker id="filled-diamond" viewBox="0 0 16 12" refX="6" refY="6" markerWidth="12" markerHeight="10" orient="auto"><path d="M 1 6 L 6 1 L 11 6 L 6 11 Z" fill="var(--lavender)" stroke="var(--lavender)" stroke-width="1.3"/></marker>'],
  ];
  definitions.forEach(([id, markup]) => {
    if (!defs.querySelector(`#${id}`)) defs.insertAdjacentHTML("beforeend", markup);
  });

  let background = svg.querySelector("#class-grid-background") || svg.querySelector(".grid");
  if (!background) {
    background = document.createElementNS(SVG_NS, "rect");
    svg.insertBefore(background, edges);
  }
  background.id = "class-grid-background";
  background.setAttribute("width", "2400");
  background.setAttribute("height", "1600");
  background.setAttribute("fill", "url(#grid)");
}

function setupPalette(palette) {
  palette.setAttribute("aria-label", "Инструменты диаграммы");
  palette.innerHTML = `<section class="inventory" aria-label="На диаграмме"><h2 class="panel-title">На диаграмме</h2><h3>Элементы</h3><div id="created-elements" class="inventory-list"></div><h3>Связи</h3><div id="created-relationships" class="inventory-list"></div><h3>Комментарии</h3><div id="created-comments" class="inventory-list"></div></section><div class="tool-group"><h2 class="panel-title">Элементы</h2><button class="tool-button element-tool" data-kind="class" type="button" title="Добавить класс"><span class="tool-icon">▣</span><span class="tool-label">Класс</span></button><button class="tool-button element-tool" data-kind="interface" type="button" title="Добавить интерфейс"><span class="tool-icon">◫</span><span class="tool-label">Интерфейс</span></button><button class="tool-button element-tool" data-kind="enumeration" type="button" title="Добавить перечисление"><span class="tool-icon">☷</span><span class="tool-label">Перечисление</span></button><button id="add-comment" class="tool-button" type="button" title="Добавить UML-комментарий"><span class="tool-icon">✎</span><span class="tool-label">Комментарий</span></button></div><div class="tool-group"><h2 class="panel-title">Новая связь</h2><button class="tool-button relation-tool" data-kind="association" type="button" title="Нарисовать ассоциацию"><span class="tool-icon">—</span><span class="tool-label">Ассоциация</span></button><button class="tool-button relation-tool" data-kind="aggregation" type="button" title="Нарисовать агрегацию"><span class="tool-icon">◇</span><span class="tool-label">Агрегация</span></button><button class="tool-button relation-tool" data-kind="composition" type="button" title="Нарисовать композицию"><span class="tool-icon">◆</span><span class="tool-label">Композиция</span></button><button class="tool-button relation-tool" data-kind="generalization" type="button" title="Нарисовать наследование"><span class="tool-icon">▷</span><span class="tool-label">Наследование</span></button><button class="tool-button relation-tool" data-kind="realization" type="button" title="Нарисовать реализацию"><span class="tool-icon">⇢</span><span class="tool-label">Реализация</span></button><button class="tool-button relation-tool" data-kind="dependency" type="button" title="Нарисовать зависимость"><span class="tool-icon">⇢</span><span class="tool-label">Зависимость</span></button></div><div class="tool-group"><h2 class="panel-title">Как добавить связь</h2><p id="relationship-guide">1. Выбери значок связи. 2. Кликни исходный элемент. 3. Кликни целевой элемент.</p></div><div class="tool-group"><h2 class="panel-title">Работа с диаграммой</h2><p class="help">Перетаскивай элементы и комментарии. Выбери объект, чтобы открыть свойства справа. Delete удаляет выбранное.</p></div>`;
}
