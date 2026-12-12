import { bindExport } from "../export.js";
import { bindSession } from "../session.js";
import { createDrag } from "../drag.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const DIAGRAM_WIDTH = 2200;
const DIAGRAM_HEIGHT = 1500;

export function mount() {
	const svg = document.querySelector("#diagram");
	const edges = document.querySelector("#edges");
	const nodes = document.querySelector("#nodes");
	const palette = document.querySelector("#palette");
	const inspector = document.querySelector("#inspector");
	const status = document.querySelector("#status");
	const scroll = document.querySelector("#canvas-scroll");
	const diagramName = document.querySelector("#diagram-name");
	const filePath = document.querySelector("#file-path");
	const fitButton = document.querySelector("#fit");
	const state = { model: null, path: "", selected: null, relationMode: null, pendingSource: null, drag: null };
	const messageLabels = { sync: "Синхронный вызов", async: "Асинхронный вызов", reply: "Ответ", create: "Создание", delete: "Удаление" };
	const relationLabels = { association: "Ассоциация", include: "«include»", extend: "«extend»", generalization: "Обобщение" };
	document.title = "UML Diagram";
	scroll.setAttribute("aria-label", "Diagram canvas");
	palette.setAttribute("aria-label", "Инструменты диаграммы");
	inspector.setAttribute("aria-label", "Properties inspector");

	ensureDiagramShell();

	function esc(value) {
		return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
	}

	function show(message, error = false) {
		status.textContent = message;
		status.className = `visible${error ? " error" : ""}`;
		clearTimeout(show.timer);
		show.timer = setTimeout(() => {
			status.className = "";
		}, 3500);
	}

	function items() {
		return state.model.diagramType === "sequence" ? state.model.participants : state.model.elements;
	}

	function item(name) {
		return items().find(entry => entry.name === name);
	}

	function defaultPosition(index) {
		return { x: 90 + (index % 5) * 340, y: 90 + Math.floor(index / 5) * 280 };
	}

	function ensureLayout() {
		state.model.layout ||= {};
		items().forEach((entry, index) => {
			state.model.layout[entry.name] ||= defaultPosition(index);
		});
		Object.keys(state.model.layout).forEach(name => {
			if (!item(name)) delete state.model.layout[name];
		});
	}

	function position(name) {
		ensureLayout();
		return state.model.layout[name];
	}

	function selected(type, value) {
		return state.selected?.type === type && state.selected.value === value ? " selected" : "";
	}

	function line(from, to) {
		const a = position(from);
		const b = position(to);
		return { x1: a.x + 105, y1: a.y + 42, x2: b.x + 105, y2: b.y + 42 };
	}

	function participantMarkup(participant) {
		const p = position(participant.name);
		const actor = participant.kind === "actor";
		return `<g class="participant${actor ? " actor" : ""}${selected("item", participant.name)}" data-item="${esc(participant.name)}" transform="translate(${p.x} ${p.y})"><rect width="210" height="42" rx="4"/><text class="label" x="105" y="27" text-anchor="middle">${actor ? "«actor» " : ""}${esc(participant.name)}</text><line class="lifeline" x1="105" y1="42" x2="105" y2="1260"/></g>`;
	}

	function sequenceMessageMarkup(message, index) {
		const from = position(message.from);
		const to = position(message.to);
		const y = 170 + index * 62;
		const selectedMessage = selected("message", index);
		const x1 = from.x + 105;
		const x2 = to.x + 105;
		const marker = message.kind === "reply" || message.kind === "async" || message.kind === "sync" || message.kind === "create" || message.kind === "delete" ? 'marker-end="url(#arrow)"' : "";
		return `<g data-message="${index}"><line class="edge-hit" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"/><line class="edge ${message.kind}${selectedMessage}" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" ${marker}/><text class="edge-label" x="${(x1 + x2) / 2}" y="${y - 8}" text-anchor="middle">${esc(message.name)}</text></g>`;
	}

	function actorMarkup(element) {
		const p = position(element.name);
		const selectedItem = selected("item", element.name);
		return `<g class="actor${selectedItem}" data-item="${esc(element.name)}" transform="translate(${p.x} ${p.y})"><circle cx="55" cy="28" r="15"/><line x1="55" y1="43" x2="55" y2="90"/><line x1="25" y1="60" x2="85" y2="60"/><line x1="55" y1="90" x2="28" y2="125"/><line x1="55" y1="90" x2="82" y2="125"/><text class="label" x="55" y="150" text-anchor="middle">${esc(element.name)}</text></g>`;
	}

	function useCaseMarkup(element) {
		const p = position(element.name);
		const selectedItem = selected("item", element.name);
		return `<g class="usecase${selectedItem}" data-item="${esc(element.name)}" transform="translate(${p.x} ${p.y})"><ellipse cx="120" cy="55" rx="120" ry="55"/><text class="label" x="120" y="60" text-anchor="middle">${esc(element.name)}</text></g>`;
	}

	function useCaseRelationMarkup(relation, index) {
		const value = line(relation.source, relation.target);
		const dashed = relation.kind === "include" || relation.kind === "extend";
		const marker = relation.kind === "generalization" ? 'marker-end="url(#triangle)"' : relation.kind === "include" || relation.kind === "extend" ? 'marker-end="url(#arrow)"' : "";
		const label = relation.name || (relation.kind === "include" ? "«include»" : relation.kind === "extend" ? "«extend»" : "");
		return `<g data-relation="${index}"><line class="edge-hit" x1="${value.x1}" y1="${value.y1}" x2="${value.x2}" y2="${value.y2}"/><line class="edge${dashed ? ` ${relation.kind}` : ""}${selected("relation", index) ? " selected" : ""}" x1="${value.x1}" y1="${value.y1}" x2="${value.x2}" y2="${value.y2}" ${marker}/>${label ? `<text class="edge-label" x="${(value.x1 + value.x2) / 2}" y="${(value.y1 + value.y2) / 2 - 8}" text-anchor="middle">${esc(label)}</text>` : ""}</g>`;
	}

	function renderCanvas() {
		ensureLayout();
		const sequence = state.model.diagramType === "sequence";
		edges.innerHTML = sequence ? state.model.messages.map(sequenceMessageMarkup).join("") : state.model.relationships.map(useCaseRelationMarkup).join("");
		nodes.innerHTML = sequence ? state.model.participants.map(participantMarkup).join("") : state.model.elements.map(element => element.kind === "actor" ? actorMarkup(element) : useCaseMarkup(element)).join("");
	}

	function render() {
		if (!state.model) return;
		renderCanvas();
		renderInspector();
		renderNavigation();
	}

	function options(current, values) {
		return values.map(value => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(value)}</option>`).join("");
	}

	function renderInspector() {
		if (!state.selected) {
			inspector.innerHTML = '<h2>Свойства</h2><p class="empty">Выберите элемент или связь. Перетаскивайте элементы, чтобы расположить диаграмму.</p>';
			return;
		}
		if (state.selected.type === "item") return renderItemInspector(state.selected.value);
		if (state.selected.type === "message") return renderMessageInspector(state.selected.value);
		renderRelationInspector(state.selected.value);
	}

	function renderItemInspector(name) {
		const entry = item(name);
		if (!entry) return;
		inspector.innerHTML = `<h2>${entry.kind === "usecase" ? "Вариант использования" : entry.kind === "actor" ? "Актор" : "Линия жизни"}</h2><label>Имя<input id="item-name" value="${esc(entry.name)}"></label><div class="actions"><button id="apply-item" type="button">Применить</button><button id="delete-item" class="danger" type="button">Удалить</button></div>`;
		inspector.querySelector("#apply-item").onclick = () => applyItem(name);
		inspector.querySelector("#delete-item").onclick = () => deleteItem(name);
	}

	function applyItem(oldName) {
		const entry = item(oldName);
		const name = inspector.querySelector("#item-name").value.trim();
		if (!name) return show("У элемента должно быть имя.", true);
		if (name !== oldName && item(name)) return show(`Элемент ${name} уже существует.`, true);
		entry.name = name;
		if (state.model.diagramType === "sequence") {
			state.model.messages.forEach(message => {
				if (message.from === oldName) message.from = name;
				if (message.to === oldName) message.to = name;
			});
		} else {
			state.model.relationships.forEach(relation => {
				if (relation.source === oldName) relation.source = name;
				if (relation.target === oldName) relation.target = name;
			});
		}
		state.model.layout[name] = state.model.layout[oldName];
		delete state.model.layout[oldName];
		state.selected = { type: "item", value: name };
		render();
	}

	function deleteItem(name) {
		if (state.model.diagramType === "sequence") state.model.messages = state.model.messages.filter(message => message.from !== name && message.to !== name);
		else state.model.relationships = state.model.relationships.filter(relation => relation.source !== name && relation.target !== name);
		state.model[state.model.diagramType === "sequence" ? "participants" : "elements"] = items().filter(entry => entry.name !== name);
		delete state.model.layout[name];
		state.selected = null;
		render();
	}

	function renderMessageInspector(index) {
		const message = state.model.messages[index];
		const names = state.model.participants.map(entry => entry.name);
		if (!message) return;
		inspector.innerHTML = `<h2>Сообщение</h2><label>Вид<select id="message-kind">${options(message.kind, Object.keys(messageLabels))}</select></label><label>От<select id="message-from">${options(message.from, names)}</select></label><label>Кому<select id="message-to">${options(message.to, names)}</select></label><label>Текст<input id="message-name" value="${esc(message.name)}"></label><div class="actions"><button id="apply-message" type="button">Применить</button><button id="delete-message" class="danger" type="button">Удалить</button></div>`;
		inspector.querySelector("#apply-message").onclick = () => {
			const name = inspector.querySelector("#message-name").value.trim();
			if (!name) return show("У сообщения должен быть текст.", true);
			state.model.messages[index] = {
				kind: inspector.querySelector("#message-kind").value,
				from: inspector.querySelector("#message-from").value,
				to: inspector.querySelector("#message-to").value,
				name,
			};
			render();
		};
		inspector.querySelector("#delete-message").onclick = () => {
			state.model.messages.splice(index, 1);
			state.selected = null;
			render();
		};
	}

	function renderRelationInspector(index) {
		const relation = state.model.relationships[index];
		const names = state.model.elements.map(entry => entry.name);
		if (!relation) return;
		inspector.innerHTML = `<h2>Связь</h2><label>Вид<select id="relation-kind">${options(relation.kind, Object.keys(relationLabels))}</select></label><label>От<select id="relation-source">${options(relation.source, names)}</select></label><label>Кому<select id="relation-target">${options(relation.target, names)}</select></label><label>Подпись<input id="relation-name" value="${esc(relation.name || "")}"></label><div class="actions"><button id="apply-relation" type="button">Применить</button><button id="delete-relation" class="danger" type="button">Удалить</button></div>`;
		inspector.querySelector("#apply-relation").onclick = () => {
			const updated = {
				kind: inspector.querySelector("#relation-kind").value,
				source: inspector.querySelector("#relation-source").value,
				target: inspector.querySelector("#relation-target").value,
				name: inspector.querySelector("#relation-name").value.trim() || undefined,
			};
			if (!relationAllowed(updated)) return;
			state.model.relationships[index] = updated;
			render();
		};
		inspector.querySelector("#delete-relation").onclick = () => {
			state.model.relationships.splice(index, 1);
			state.selected = null;
			render();
		};
	}

	function relationAllowed(relation) {
		const source = item(relation.source);
		const target = item(relation.target);
		if (relation.source === relation.target) {
			show("Связь не может ссылаться на тот же элемент.", true);
			return false;
		}
		if ((relation.kind === "include" || relation.kind === "extend") && (source.kind !== "usecase" || target.kind !== "usecase")) {
			show("«include» и «extend» соединяют варианты использования.", true);
			return false;
		}
		if (relation.kind === "generalization" && source.kind !== target.kind) {
			show("Обобщение требует одинаковые виды элементов.", true);
			return false;
		}
		return true;
	}

	function addItem(kind) {
		const prefix = kind === "actor" ? "Actor" : kind === "lifeline" ? "Lifeline" : "UseCase";
		let index = 1;
		while (item(`${prefix}${index}`)) index++;
		const entry = { kind, name: `${prefix}${index}` };
		items().push(entry);
		state.model.layout[entry.name] = defaultPosition(items().length - 1);
		state.selected = { type: "item", value: entry.name };
		render();
	}

	function addMessage() {
		const participants = state.model.participants;
		if (participants.length === 0) return show("Сначала добавьте участника.", true);
		const message = { kind: "sync", from: participants[0].name, to: (participants[1] || participants[0]).name, name: "сообщение" };
		state.model.messages.push(message);
		state.selected = { type: "message", value: state.model.messages.length - 1 };
		render();
	}

	function chooseRelation(kind) {
		state.relationMode = state.relationMode === kind ? null : kind;
		state.pendingSource = null;
		palette.querySelectorAll("[data-relation]").forEach(button => button.classList.toggle("active", button.dataset.relation === state.relationMode));
		show(state.relationMode ? `${relationLabels[kind]}: выберите исходный и целевой элемент.` : "Создание связи отменено.");
	}

	function itemKindLabel(entry) {
		return entry.kind === "actor" ? "Актор" : entry.kind === "lifeline" ? "Линия жизни" : "Вариант использования";
	}

	function navIcon(kind) {
		const icon = body => `<svg class="nav-icon" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
		if (kind === "actor") return icon('<circle cx="8" cy="3.5" r="2"/><path d="M8 5.5v5M4.5 8h7M8 10.5l-3 3M8 10.5l3 3"/>');
		if (kind === "usecase") return icon('<ellipse cx="8" cy="8" rx="6.5" ry="4"/>');
		if (kind === "lifeline") return icon('<rect x="3" y="2" width="10" height="4" rx="1"/><path d="M8 6v8" stroke-dasharray="2 2"/>');
		if (kind === "association") return icon('<path d="M2 8h12"/>');
		if (kind === "generalization") return icon('<path d="M2 8h8M10 4l4 4-4 4z"/>');
		return icon(`<path d="M2 8h10M9 5l3 3-3 3"${kind === "include" || kind === "extend" || kind === "async" || kind === "reply" ? ' stroke-dasharray="2 2"' : ""}/>`);
	}

	function navigationRelationLabel(relation, sequence) {
		const endpoints = sequence ? `${relation.from} → ${relation.to}` : `${relation.source} → ${relation.target}`;
		const kind = sequence ? messageLabels[relation.kind] : relationLabels[relation.kind];
		const name = relation.name ? `: ${relation.name}` : "";
		return `${kind} · ${endpoints}${name}`;
	}

	function focusItem(name) {
		state.selected = { type: "item", value: name };
		render();
		const p = position(name);
		scroll.scrollTo({ left: Math.max(0, p.x - 100), top: Math.max(0, p.y - 100), behavior: "smooth" });
	}

	function focusRelation(index) {
		const sequence = state.model.diagramType === "sequence";
		const relation = sequence ? state.model.messages[index] : state.model.relationships[index];
		if (!relation) return;
		state.selected = { type: sequence ? "message" : "relation", value: index };
		render();
		const from = position(sequence ? relation.from : relation.source);
		const to = position(sequence ? relation.to : relation.target);
		scroll.scrollTo({ left: Math.max(0, (from.x + to.x) / 2 - 100), top: Math.max(0, (from.y + to.y) / 2 - 100), behavior: "smooth" });
	}

	function renderNavigation() {
		const sequence = state.model.diagramType === "sequence";
		const itemList = palette.querySelector("#created-items");
		const relationList = palette.querySelector("#created-relations");
		if (!itemList || !relationList) return;
		itemList.innerHTML = items().length ? items().map((entry, index) => {
			const label = `${itemKindLabel(entry)} · ${entry.name}`;
			return `<button class="nav-item${state.selected?.type === "item" && state.selected.value === entry.name ? " active" : ""}" data-nav-item="${index}" type="button">${navIcon(entry.kind)}<span>${esc(label)}</span></button>`;
		}).join("") : '<p class="empty">Нет элементов.</p>';
		const relations = sequence ? state.model.messages : state.model.relationships;
		const selectedType = sequence ? "message" : "relation";
		relationList.innerHTML = relations.length ? relations.map((relation, index) => {
			const label = navigationRelationLabel(relation, sequence);
			return `<button class="nav-item${state.selected?.type === selectedType && state.selected.value === index ? " active" : ""}" data-nav-relation="${index}" type="button">${navIcon(relation.kind)}<span>${esc(label)}</span></button>`;
		}).join("") : '<p class="empty">Нет связей.</p>';
		itemList.querySelectorAll("[data-nav-item]").forEach(button => button.addEventListener("click", () => focusItem(items()[Number(button.dataset.navItem)].name)));
		relationList.querySelectorAll("[data-nav-relation]").forEach(button => button.addEventListener("click", () => focusRelation(Number(button.dataset.navRelation))));
	}

	function renderPalette() {
		const sequence = state.model.diagramType === "sequence";
		const navigation = '<section class="inventory" aria-label="На диаграмме"><h2>На диаграмме</h2><h3>Элементы</h3><div id="created-items" class="created-list"></div><h3>Связи</h3><div id="created-relations" class="created-list"></div></section>';
		diagramName.textContent = sequence ? "Диаграмма последовательностей" : "Диаграмма вариантов использования";
		palette.innerHTML = navigation + (sequence
			? `<div class="group"><h2>Участники</h2><button id="add-actor" type="button">＋ Актор</button><button id="add-lifeline" type="button">＋ Линия жизни</button></div><div class="group"><h2>Сообщения</h2><button id="add-message" type="button">＋ Сообщение</button></div><div class="group"><h2>Работа с диаграммой</h2><p class="help">Перетаскивайте участников по горизонтали. Выберите сообщение, чтобы изменить тип, отправителя, получателя или текст.</p></div>`
			: `<div class="group"><h2>Элементы</h2><button id="add-actor" type="button">＋ Актор</button><button id="add-usecase" type="button">＋ Вариант использования</button></div><div class="group"><h2>Новая связь</h2>${Object.entries(relationLabels).map(([kind, label]) => `<button data-relation="${kind}" type="button">${esc(label)}</button>`).join("")}</div><div class="group"><h2>Работа с диаграммой</h2><p class="help">Выберите связь, затем щёлкните исходный и целевой элементы. Перетаскивайте элементы для размещения.</p></div>`);
		palette.querySelector("#add-actor").onclick = () => addItem("actor");
		if (sequence) {
			palette.querySelector("#add-lifeline").onclick = () => addItem("lifeline");
			palette.querySelector("#add-message").onclick = addMessage;
		} else {
			palette.querySelector("#add-usecase").onclick = () => addItem("usecase");
			palette.querySelectorAll("[data-relation]").forEach(button => button.addEventListener("click", () => chooseRelation(button.dataset.relation)));
		}
		renderNavigation();
	}

	const beginDrag = createDrag({ svg, state, position, onMove: (name, point) => { state.model.layout[name] = { x: Math.max(20, point.x), y: Math.max(20, point.y) }; renderCanvas(); }, onEnd: () => show("Положение изменено. Подтвердите, чтобы записать XMI.") });

	svg.addEventListener("pointerdown", event => {
		const edge = event.target.closest(".edge-hit");
		if (edge) {
			const group = edge.parentElement;
			if (group.dataset.message !== undefined) state.selected = { type: "message", value: Number(group.dataset.message) };
			else state.selected = { type: "relation", value: Number(group.dataset.relation) };
			state.relationMode = null;
			state.pendingSource = null;
			return render();
		}
		const node = event.target.closest("[data-item]");
		if (node) {
			const name = node.dataset.item;
			if (state.model.diagramType === "use-case" && state.relationMode) {
				if (!state.pendingSource) {
					state.pendingSource = name;
					return show(`Исходный элемент ${name} выбран.`);
				}
				const relation = { kind: state.relationMode, source: state.pendingSource, target: name };
				if (relationAllowed(relation)) {
					state.model.relationships.push(relation);
					state.selected = { type: "relation", value: state.model.relationships.length - 1 };
					state.relationMode = null;
					state.pendingSource = null;
					render();
				}
				return;
			}
			state.selected = { type: "item", value: name };
			beginDrag(event, name);
			return render();
		}
		state.selected = null;
		render();
	});


	function bindHeaderControls() {
		fitButton.onclick = () => {
			if (state.selected?.type !== "item") return show("Выберите элемент.", true);
			const p = position(state.selected.value);
			scroll.scrollTo({ left: Math.max(0, p.x - 100), top: Math.max(0, p.y - 100), behavior: "smooth" });
		};
	}



	function svgElement(name, attributes = {}) {
		const element = document.createElementNS(SVG_NAMESPACE, name);
		for (const [attribute, value] of Object.entries(attributes)) element.setAttribute(attribute, String(value));
		return element;
	}

	function ensureDiagramShell() {
		svg.setAttribute("viewBox", `0 0 ${DIAGRAM_WIDTH} ${DIAGRAM_HEIGHT}`);
		svg.setAttribute("role", "img");
		svg.setAttribute("aria-label", "Editable UML diagram");
		let defs = svg.querySelector("defs");
		if (!defs) {
			defs = svgElement("defs");
			svg.insertBefore(defs, svg.firstChild);
		}
		if (!defs.querySelector("#grid")) {
			const pattern = svgElement("pattern", { id: "grid", width: 20, height: 20, patternUnits: "userSpaceOnUse" });
			pattern.append(svgElement("path", { d: "M20 0H0V20", fill: "none", stroke: "var(--surface)", "stroke-width": 1 }));
			defs.append(pattern);
		}
		if (!defs.querySelector("#arrow")) {
			const marker = svgElement("marker", { id: "arrow", viewBox: "0 0 12 12", refX: 10, refY: 6, markerWidth: 10, markerHeight: 10, orient: "auto" });
			marker.append(svgElement("path", { d: "M1 1L11 6L1 11", fill: "none", stroke: "var(--line)", "stroke-width": 1.3 }));
			defs.append(marker);
		}
		if (!defs.querySelector("#triangle")) {
			const marker = svgElement("marker", { id: "triangle", viewBox: "0 0 12 12", refX: 10, refY: 6, markerWidth: 10, markerHeight: 10, orient: "auto" });
			marker.append(svgElement("path", { d: "M1 1L11 6L1 11Z", fill: "var(--bg)", stroke: "var(--line)", "stroke-width": 1.3 }));
			defs.append(marker);
		}
		let grid = svg.querySelector(".grid");
		if (!grid) {
			grid = svgElement("rect", { class: "grid" });
			svg.insertBefore(grid, edges);
		}
		grid.setAttribute("width", DIAGRAM_WIDTH);
		grid.setAttribute("height", DIAGRAM_HEIGHT);
	}

	bindHeaderControls();
	bindExport({ state, show, background: "--bg" });
	const load = bindSession({
		state,
		show,
		onLoad(result) {
			filePath.textContent = result.path;
			filePath.title = result.path;
			renderPalette();
			render();
		},
	});
	load();
}
