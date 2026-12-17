import { bindExport } from "../export.js";
import { bindSession } from "../session.js";
import { createDrag } from "../drag.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const DIAGRAM_WIDTH = 2200;
const DIAGRAM_HEIGHT = 1500;
const SEQUENCE_TOP = 170;
const MESSAGE_GAP = 62;
const FRAME_HEADER_HEIGHT = 30;
const FRAME_GUARD_HEIGHT = 22;
const EMPTY_OPERAND_HEIGHT = 36;
const FRAME_BOTTOM_PADDING = 14;
const FRAME_GAP = 18;
const MIN_FRAME_WIDTH = 180;
const MIN_FRAME_HEIGHT = 76;
const VALID_ID = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

const messageLabels = { sync: "Синхронный вызов", async: "Асинхронный вызов", reply: "Ответ", create: "Создание", delete: "Удаление" };
const frameLabels = { alt: "alt", opt: "opt", loop: "loop", par: "par" };
const relationLabels = { association: "Ассоциация", include: "«include»", extend: "«extend»", generalization: "Обобщение" };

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
	const state = {
		model: null,
		path: "",
		selected: null,
		activeOperand: null,
		relationMode: null,
		pendingSource: null,
		drag: null,
		frameDrag: null,
		resize: null,
		sequenceLayout: null,
	};

	document.title = "UML Diagram";
	scroll.setAttribute("aria-label", "Diagram canvas");
	palette.setAttribute("aria-label", "Инструменты диаграммы");
	inspector.setAttribute("aria-label", "Properties inspector");
	ensureDiagramShell();

	function svgScale() {
		return svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
	}

	function scrollToDiagramPoint(x, y, behavior, horizontalAlignment = 0, verticalAlignment = 0) {
		const scale = svgScale();
		scroll.scrollTo({ left: Math.max(0, x * scale - scroll.clientWidth * horizontalAlignment), top: Math.max(0, y * scale - scroll.clientHeight * verticalAlignment), behavior });
	}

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

	function isSequence() {
		return state.model?.diagramType === "sequence";
	}

	function isFrame(item) {
		return item && Object.hasOwn(frameLabels, item.kind) && Array.isArray(item.operands);
	}

	function isMessage(item) {
		return item && Object.hasOwn(messageLabels, item.kind) && typeof item.from === "string" && typeof item.to === "string";
	}

	function items() {
		return isSequence() ? state.model.participants : state.model.elements;
	}

	function item(name) {
		return items().find(entry => entry.name === name);
	}

	function participantNames() {
		return state.model.participants.map(participant => participant.name);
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

	function relationSource(name) {
		return state.model?.diagramType === "use-case" && state.relationMode && state.pendingSource === name ? " relation-source" : "";
	}

	function line(from, to) {
		const a = position(from);
		const b = position(to);
		return { x1: a.x + 105, y1: a.y + 42, x2: b.x + 105, y2: b.y + 42 };
	}

	function normalizeSequence() {
		if (!isSequence()) return;
		state.model.messages ||= [];
		state.model.activations ||= [];
		const used = new Set();
		let messageNumber = 1;
		let frameNumber = 1;
		let activationNumber = 1;
		const nextId = prefix => {
			let number = prefix === "message" ? messageNumber++ : prefix === "frame" ? frameNumber++ : activationNumber++;
			let id = `${prefix}-${number}`;
			while (used.has(id)) {
				number = prefix === "message" ? messageNumber++ : prefix === "frame" ? frameNumber++ : activationNumber++;
				id = `${prefix}-${number}`;
			}
			return id;
		};
		const visit = sequenceItems => {
			for (const sequenceItem of sequenceItems) {
				const prefix = isFrame(sequenceItem) ? "frame" : "message";
				if (!VALID_ID.test(sequenceItem.id || "") || used.has(sequenceItem.id)) sequenceItem.id = nextId(prefix);
				used.add(sequenceItem.id);
				if (!isFrame(sequenceItem)) continue;
				sequenceItem.covered = [...new Set((sequenceItem.covered || []).filter(name => participantNames().includes(name)))];
				sequenceItem.operands ||= defaultOperands(sequenceItem.kind);
				sequenceItem.operands.forEach(operand => {
					operand.messages ||= [];
					visit(operand.messages);
				});
				expandFrameCoverage(sequenceItem);
			}
		};
		visit(state.model.messages);
		state.model.activations = state.model.activations.filter(activation => {
			if (!VALID_ID.test(activation.id || "") || used.has(activation.id)) activation.id = nextId("activation");
			used.add(activation.id);
			return true;
		});
		pruneActivations();
		if (state.activeOperand && !operandContext(state.activeOperand.frameId, state.activeOperand.index)) state.activeOperand = null;
	}

	function allItemLocations() {
		const locations = [];
		const visit = (sequenceItems, parentFrame = null, operandIndex = null, ancestors = []) => {
			sequenceItems.forEach((sequenceItem, index) => {
				const location = { item: sequenceItem, items: sequenceItems, index, parentFrame, operandIndex, ancestors };
				locations.push(location);
				if (!isFrame(sequenceItem)) return;
				sequenceItem.operands.forEach((operand, childIndex) => visit(operand.messages, sequenceItem, childIndex, [...ancestors, sequenceItem]));
			});
		};
		visit(state.model.messages);
		return locations;
	}

	function itemLocation(id) {
		return allItemLocations().find(location => location.item.id === id);
	}

	function frameLocation(id) {
		const location = itemLocation(id);
		return location && isFrame(location.item) ? location : null;
	}

	function messageLocation(id) {
		const location = itemLocation(id);
		return location && isMessage(location.item) ? location : null;
	}

	function messageLeaves() {
		return allItemLocations().filter(location => isMessage(location.item));
	}

	function operandContext(frameId, index) {
		const location = frameLocation(frameId);
		if (!location || !location.item.operands[index]) return null;
		return {
			frame: location.item,
			frameLocation: location,
			operandIndex: index,
			items: location.item.operands[index].messages,
			ancestors: [...location.ancestors, location.item],
		};
	}

	function activeOperandContext() {
		if (state.activeOperand) {
			const context = operandContext(state.activeOperand.frameId, state.activeOperand.index);
			if (context) return context;
		}
		if (state.selected?.type === "frame") return operandContext(state.selected.value, 0);
		if (state.selected?.type === "operand") return operandContext(state.selected.frameId, state.selected.value);
		if (state.selected?.type === "message") {
			const location = messageLocation(state.selected.value);
			if (location?.parentFrame) return operandContext(location.parentFrame.id, location.operandIndex);
		}
		return null;
	}

	function usedIds() {
		return new Set([...allItemLocations().map(location => location.item.id), ...state.model.activations.map(activation => activation.id)]);
	}

	function uniqueId(prefix) {
		const used = usedIds();
		let index = 1;
		while (used.has(`${prefix}-${index}`)) index++;
		return `${prefix}-${index}`;
	}

	function distinctParticipantNames(values) {
		const requested = new Set(values);
		return participantNames().filter(name => requested.has(name));
	}

	function coverageForItem(sequenceItem) {
		if (isMessage(sequenceItem)) return [sequenceItem.from, sequenceItem.to];
		if (!isFrame(sequenceItem)) return [];
		return [...sequenceItem.covered, ...sequenceItem.operands.flatMap(operand => operand.messages.flatMap(coverageForItem))];
	}

	function expandFrameCoverage(frame, extra = []) {
		const required = [...extra, ...frame.operands.flatMap(operand => operand.messages.flatMap(coverageForItem))];
		const covered = distinctParticipantNames([...frame.covered, ...required]);
		if (covered.length) frame.covered = covered;
		else if (participantNames()[0]) frame.covered = [participantNames()[0]];
	}

	function expandAncestorCoverage(ancestors, covered) {
		for (const ancestor of ancestors) expandFrameCoverage(ancestor, covered);
	}

	function pruneActivations() {
		if (!isSequence()) return;
		const messages = new Map(messageLeaves().map(location => [location.item.id, location.item]));
		state.model.activations = state.model.activations.filter(activation => {
			const start = messages.get(activation.start);
			const end = messages.get(activation.end);
			return Boolean(start && end && participantNames().includes(activation.participant) && [start.from, start.to].includes(activation.participant) && [end.from, end.to].includes(activation.participant));
		});
	}

	function frameSpan(covered) {
		const centers = covered.map(name => position(name).x + 105);
		const leftCenter = Math.min(...centers);
		const rightCenter = Math.max(...centers);
		const x = Math.max(20, leftCenter - 78);
		const right = Math.min(DIAGRAM_WIDTH - 20, Math.max(rightCenter + 78, x + MIN_FRAME_WIDTH));
		return { x, width: right - x };
	}

	function sequenceLayout() {
		const layout = { messages: new Map(), frames: [], frameById: new Map() };
		let cursor = SEQUENCE_TOP;
		const placeItems = sequenceItems => {
			for (const sequenceItem of sequenceItems) {
				if (isMessage(sequenceItem)) {
					layout.messages.set(sequenceItem.id, { message: sequenceItem, y: cursor });
					cursor += MESSAGE_GAP;
					continue;
				}
				if (!isFrame(sequenceItem)) continue;
				const minY = cursor;
				const previous = sequenceItem.bounds;
				const top = Math.max(cursor, previous?.y ?? cursor);
				const entry = { frame: sequenceItem, x: 0, y: top, minY, width: 0, height: 0, operands: [] };
				layout.frames.push(entry);
				layout.frameById.set(sequenceItem.id, entry);
				const childStart = layout.frames.length;
				cursor = top + FRAME_HEADER_HEIGHT;
				sequenceItem.operands.forEach((operand, index) => {
					const operandTop = cursor;
					const guardY = cursor + 15;
					cursor += FRAME_GUARD_HEIGHT;
					const beforeContents = cursor;
					placeItems(operand.messages);
					if (cursor === beforeContents) cursor += EMPTY_OPERAND_HEIGHT;
					const bottom = cursor + 8;
					entry.operands.push({ index, top: operandTop, guardY, bottom, dividerY: index ? operandTop : null });
					cursor = bottom;
				});
				const naturalHeight = Math.max(MIN_FRAME_HEIGHT, cursor - top + FRAME_BOTTOM_PADDING);
				const span = frameSpan(sequenceItem.covered);
				const children = layout.frames.slice(childStart);
				const leftLimit = Math.min(span.x + 66, ...children.map(child => child.x - 12));
				entry.x = Math.max(20, Math.min(previous?.x ?? span.x, leftLimit));
				const right = Math.max(span.x + span.width, ...children.map(child => child.x + child.width + 12));
				entry.width = Math.max(right - entry.x, previous?.width || 0);
				entry.height = Math.max(naturalHeight, previous?.height || 0);
				sequenceItem.bounds = { x: entry.x, y: entry.y, width: entry.width, height: entry.height };
				cursor = top + entry.height + FRAME_GAP;
			}
		};
		placeItems(state.model.messages);
		return layout;
	}

	function participantMarkup(participant) {
		const p = position(participant.name);
		const actor = participant.kind === "actor";
		const selectedItem = selected("item", participant.name);
		if (actor) return `<g class="participant actor${selectedItem}" data-item="${esc(participant.name)}" transform="translate(${p.x} ${p.y})"><circle cx="105" cy="16" r="13"/><line x1="105" y1="29" x2="105" y2="66"/><line x1="80" y1="43" x2="130" y2="43"/><line x1="105" y1="66" x2="84" y2="90"/><line x1="105" y1="66" x2="126" y2="90"/><text class="label" x="105" y="112" text-anchor="middle">${esc(participant.name)}</text><line class="lifeline" x1="105" y1="122" x2="105" y2="1260"/></g>`;
		return `<g class="participant${selectedItem}" data-item="${esc(participant.name)}" transform="translate(${p.x} ${p.y})"><rect width="210" height="42" rx="4"/><text class="label" x="105" y="27" text-anchor="middle">${esc(participant.name)}</text><line class="lifeline" x1="105" y1="42" x2="105" y2="1260"/></g>`;
	}

	function messageMarker(kind) {
		if (kind === "sync") return 'marker-end="url(#sync-arrow)"';
		if (kind === "delete") return 'marker-end="url(#delete-marker)"';
		return 'marker-end="url(#open-arrow)"';
	}

	function sequenceMessageMarkup({ message, y }) {
		const from = position(message.from);
		const to = position(message.to);
		const selectedMessage = selected("message", message.id);
		const x1 = from.x + 105;
		const x2 = to.x + 105;
		if (message.from === message.to) {
			const path = `M${x1} ${y}h44v28h-44`;
			return `<g data-message="${esc(message.id)}"><path class="edge-hit" d="${path}"/><path class="edge ${message.kind}${selectedMessage}" d="${path}" ${messageMarker(message.kind)}/><text class="edge-label" x="${x1 + 50}" y="${y + 13}" text-anchor="start">${esc(message.name)}</text></g>`;
		}
		return `<g data-message="${esc(message.id)}"><line class="edge-hit" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"/><line class="edge ${message.kind}${selectedMessage}" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" ${messageMarker(message.kind)}/><text class="edge-label" x="${(x1 + x2) / 2}" y="${y - 8}" text-anchor="middle">${esc(message.name)}</text></g>`;
	}

	function frameMarkup(entry) {
		const { frame, x, y, width, height, operands } = entry;
		const frameSelected = selected("frame", frame.id);
		const operandMarkup = operands.map(operand => {
			const active = state.activeOperand?.frameId === frame.id && state.activeOperand.index === operand.index;
			const guard = frame.operands[operand.index].guard || (frame.kind === "par" ? `операнд ${operand.index + 1}` : "условие");
			return `${operand.dividerY ? `<line class="frame-divider" x1="${x}" y1="${operand.dividerY}" x2="${x + width}" y2="${operand.dividerY}"/>` : ""}<rect class="frame-operand-hit${active ? " active" : ""}" data-operand-frame="${esc(frame.id)}" data-operand-index="${operand.index}" x="${x + 1}" y="${operand.top}" width="${width - 2}" height="${Math.max(1, operand.bottom - operand.top)}"/><text class="frame-guard" x="${x + 12}" y="${operand.guardY}">[${esc(guard)}]</text>`;
		}).join("");
		return `<g class="sequence-frame${frameSelected}" data-frame="${esc(frame.id)}"><rect class="frame-box" x="${x}" y="${y}" width="${width}" height="${height}"/><rect class="frame-header-hit" data-frame-header="${esc(frame.id)}" x="${x}" y="${y}" width="${width}" height="${FRAME_HEADER_HEIGHT}"/><text class="frame-kind" x="${x + 10}" y="${y + 20}">${esc(frameLabels[frame.kind])}</text>${operandMarkup}<rect class="frame-resize" data-frame-resize="${esc(frame.id)}" x="${x + width - 12}" y="${y + height - 12}" width="12" height="12"/></g>`;
	}

	function activationMarkup(activation, index) {
		const start = state.sequenceLayout.messages.get(activation.start);
		const end = state.sequenceLayout.messages.get(activation.end);
		if (!start || !end) return "";
		const participant = position(activation.participant);
		const x = participant.x + 109 + (index % 3) * 5;
		const y = Math.min(start.y, end.y) - 16;
		const height = Math.abs(end.y - start.y) + 32;
		return `<g data-activation="${esc(activation.id)}"><rect class="activation-hit" x="${x - 4}" y="${y}" width="14" height="${height}"/><rect class="activation${selected("activation", activation.id)}" x="${x}" y="${y}" width="6" height="${height}" rx="1"/></g>`;
	}

	function actorMarkup(element) {
		const p = position(element.name);
		const selectedItem = selected("item", element.name);
		return `<g class="actor${selectedItem}${relationSource(element.name)}" data-item="${esc(element.name)}" transform="translate(${p.x} ${p.y})"><circle cx="55" cy="28" r="15"/><line x1="55" y1="43" x2="55" y2="90"/><line x1="25" y1="60" x2="85" y2="60"/><line x1="55" y1="90" x2="28" y2="125"/><line x1="55" y1="90" x2="82" y2="125"/><text class="label" x="55" y="150" text-anchor="middle">${esc(element.name)}</text></g>`;
	}

	function useCaseMarkup(element) {
		const p = position(element.name);
		const selectedItem = selected("item", element.name);
		return `<g class="usecase${selectedItem}${relationSource(element.name)}" data-item="${esc(element.name)}" transform="translate(${p.x} ${p.y})"><ellipse cx="120" cy="55" rx="120" ry="55"/><text class="label" x="120" y="60" text-anchor="middle">${esc(element.name)}</text></g>`;
	}

	function useCaseRelationMarkup(relation, index) {
		const value = line(relation.source, relation.target);
		const dashed = relation.kind === "include" || relation.kind === "extend";
		const marker = relation.kind === "generalization" ? 'marker-end="url(#triangle)"' : relation.kind === "include" || relation.kind === "extend" ? 'marker-end="url(#arrow)"' : "";
		const label = relation.name || (relation.kind === "include" ? "«include»" : relation.kind === "extend" ? "«extend»" : "");
		return `<g data-relation="${index}"><line class="edge-hit" x1="${value.x1}" y1="${value.y1}" x2="${value.x2}" y2="${value.y2}"/><line class="edge${dashed ? ` ${relation.kind}` : ""}${selected("relation", index)}" x1="${value.x1}" y1="${value.y1}" x2="${value.x2}" y2="${value.y2}" ${marker}/>${label ? `<text class="edge-label" x="${(value.x1 + value.x2) / 2}" y="${(value.y1 + value.y2) / 2 - 8}" text-anchor="middle">${esc(label)}</text>` : ""}</g>`;
	}

	function renderCanvas() {
		ensureLayout();
		if (isSequence()) {
			state.sequenceLayout = sequenceLayout();
			edges.innerHTML = [
				state.sequenceLayout.frames.map(frameMarkup).join(""),
				state.model.activations.map(activationMarkup).join(""),
				[...state.sequenceLayout.messages.values()].map(sequenceMessageMarkup).join(""),
			].join("");
			nodes.innerHTML = state.model.participants.map(participantMarkup).join("");
			return;
		}
		edges.innerHTML = state.model.relationships.map(useCaseRelationMarkup).join("");
		nodes.innerHTML = state.model.elements.map(element => element.kind === "actor" ? actorMarkup(element) : useCaseMarkup(element)).join("");
	}

	function render() {
		if (!state.model) return;
		if (isSequence()) normalizeSequence();
		renderCanvas();
		renderInspector();
		renderNavigation();
		if (!isSequence()) updateRelationToolState();
	}

	function options(current, values) {
		return values.map(value => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(value)}</option>`).join("");
	}

	function renderInspector() {
		if (!state.selected) {
			inspector.innerHTML = `<h2>Свойства</h2><p class="empty">${isSequence() ? "Выберите операнд фрагмента, чтобы добавить сообщение в него; без выбранного операнда новое сообщение появится на верхнем уровне." : "Выберите элемент или связь. Перетаскивайте элементы, чтобы расположить диаграмму."}</p>`;
			return;
		}
		if (state.selected.type === "item") return renderItemInspector(state.selected.value);
		if (state.selected.type === "message") return renderMessageInspector(state.selected.value);
		if (state.selected.type === "frame") return renderFrameInspector(state.selected.value);
		if (state.selected.type === "operand") return renderOperandInspector(state.selected.frameId, state.selected.value);
		if (state.selected.type === "activation") return renderActivationInspector(state.selected.value);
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
		if (isSequence()) {
			messageLeaves().forEach(({ item: message }) => {
				if (message.from === oldName) message.from = name;
				if (message.to === oldName) message.to = name;
			});
			allItemLocations().filter(location => isFrame(location.item)).forEach(({ item: frame }) => {
				frame.covered = frame.covered.map(covered => covered === oldName ? name : covered);
				expandFrameCoverage(frame);
			});
			state.model.activations.forEach(activation => {
				if (activation.participant === oldName) activation.participant = name;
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

	function flattenedFrameItems(frame) {
		return frame.operands.flatMap(operand => operand.messages);
	}

	function removeParticipantFromItems(sequenceItems, name) {
		for (let index = sequenceItems.length - 1; index >= 0; index--) {
			const sequenceItem = sequenceItems[index];
			if (isMessage(sequenceItem)) {
				if (sequenceItem.from === name || sequenceItem.to === name) sequenceItems.splice(index, 1);
				continue;
			}
			if (!isFrame(sequenceItem)) continue;
			sequenceItem.operands.forEach(operand => removeParticipantFromItems(operand.messages, name));
			sequenceItem.covered = sequenceItem.covered.filter(covered => covered !== name);
			if (!sequenceItem.covered.length) sequenceItems.splice(index, 1, ...flattenedFrameItems(sequenceItem));
			else expandFrameCoverage(sequenceItem);
		}
	}

	function deleteItem(name) {
		if (isSequence()) {
			removeParticipantFromItems(state.model.messages, name);
			state.model.participants = state.model.participants.filter(entry => entry.name !== name);
			state.model.activations = state.model.activations.filter(activation => activation.participant !== name);
			pruneActivations();
			state.activeOperand = null;
		} else {
			state.model.relationships = state.model.relationships.filter(relation => relation.source !== name && relation.target !== name);
			state.model.elements = state.model.elements.filter(entry => entry.name !== name);
		}
		delete state.model.layout[name];
		state.selected = null;
		render();
	}

	function renderMessageInspector(id) {
		const location = messageLocation(id);
		const message = location?.item;
		if (!message) return;
		const names = participantNames();
		const container = location.parentFrame ? `Фрагмент ${location.parentFrame.kind}, операнд ${location.operandIndex + 1}` : "Верхний уровень";
		inspector.innerHTML = `<h2>Сообщение</h2><p class="help">${esc(container)}</p><label>Вид<select id="message-kind">${options(message.kind, Object.keys(messageLabels))}</select></label><label>От<select id="message-from">${options(message.from, names)}</select></label><label>Кому<select id="message-to">${options(message.to, names)}</select></label><label>Текст<input id="message-name" value="${esc(message.name)}"></label><div class="actions"><button id="apply-message" type="button">Применить</button><button id="add-message-activation" type="button">＋ Активация</button><button id="delete-message" class="danger" type="button">Удалить</button></div>`;
		inspector.querySelector("#apply-message").onclick = () => {
			const name = inspector.querySelector("#message-name").value.trim();
			if (!name) return show("У сообщения должен быть текст.", true);
			message.kind = inspector.querySelector("#message-kind").value;
			message.from = inspector.querySelector("#message-from").value;
			message.to = inspector.querySelector("#message-to").value;
			message.name = name;
			expandAncestorCoverage(location.ancestors, coverageForItem(message));
			pruneActivations();
			render();
		};
		inspector.querySelector("#add-message-activation").onclick = () => addActivation(message.id);
		inspector.querySelector("#delete-message").onclick = () => {
			location.items.splice(location.index, 1);
			state.activeOperand = location.parentFrame ? { frameId: location.parentFrame.id, index: location.operandIndex } : null;
			state.selected = location.parentFrame ? { type: "operand", frameId: location.parentFrame.id, value: location.operandIndex } : null;
			pruneActivations();
			render();
		};
	}

	function defaultOperands(kind) {
		if (kind === "alt") return [{ guard: "condition", messages: [] }, { guard: "else", messages: [] }];
		if (kind === "par") return [{ guard: "", messages: [] }, { guard: "", messages: [] }];
		return [{ guard: "condition", messages: [] }];
	}

	function defaultCovered(context) {
		if (context?.frame) return [...context.frame.covered];
		if (state.selected?.type === "item" && item(state.selected.value)) return [state.selected.value];
		return participantNames().slice(0, Math.min(2, participantNames().length));
	}

	function addFrame(kind) {
		if (!participantNames().length) return show("Сначала добавьте участника.", true);
		const context = activeOperandContext();
		const frame = { id: uniqueId("frame"), kind, covered: defaultCovered(context), operands: defaultOperands(kind) };
		if (context) {
			context.items.push(frame);
			expandAncestorCoverage(context.ancestors, frame.covered);
		} else state.model.messages.push(frame);
		state.activeOperand = { frameId: frame.id, index: 0 };
		state.selected = { type: "frame", value: frame.id };
		render();
		focusFrameViewport(frame.id);
	}

	function addMessage() {
		if (!participantNames().length) return show("Сначала добавьте участника.", true);
		const context = activeOperandContext();
		const covered = context?.frame.covered || participantNames();
		const from = covered[0] || participantNames()[0];
		const to = covered[1] || from;
		const message = { id: uniqueId("message"), kind: "sync", from, to, name: "сообщение" };
		if (context) {
			context.items.push(message);
			expandAncestorCoverage(context.ancestors, coverageForItem(message));
			state.activeOperand = { frameId: context.frame.id, index: context.operandIndex };
		} else state.model.messages.push(message);
		state.selected = { type: "message", value: message.id };
		render();
		focusMessageViewport(message.id);
	}

	function selectFrame(id, focus = false) {
		const location = frameLocation(id);
		if (!location) return;
		const existing = state.activeOperand?.frameId === id ? state.activeOperand.index : 0;
		state.activeOperand = { frameId: id, index: Math.min(existing, location.item.operands.length - 1) };
		state.selected = { type: "frame", value: id };
		render();
		if (focus) focusFrameViewport(id);
	}

	function selectOperand(frameId, index, focus = false) {
		if (!operandContext(frameId, index)) return;
		state.activeOperand = { frameId, index };
		state.selected = { type: "operand", frameId, value: index };
		render();
		if (focus) focusFrameViewport(frameId);
	}

	function renderFrameInspector(id) {
		const location = frameLocation(id);
		const frame = location?.item;
		if (!frame) return;
		const bounds = state.sequenceLayout?.frameById.get(id) || frame.bounds;
		const selectedCovered = new Set(frame.covered);
		const coveredOptions = participantNames().map(name => `<option value="${esc(name)}"${selectedCovered.has(name) ? " selected" : ""}>${esc(name)}</option>`).join("");
		const operands = frame.operands.map((operand, index) => {
			const isElse = frame.kind === "alt" && index === frame.operands.length - 1;
			const removable = (frame.kind === "alt" || frame.kind === "par") && frame.operands.length > 2 && !isElse;
			return `<div class="operand-row${state.activeOperand?.frameId === id && state.activeOperand.index === index ? " active" : ""}"><button data-select-operand="${index}" type="button">Операнд ${index + 1}</button><label>Охрана<input data-operand-guard="${index}" value="${esc(isElse ? "else" : operand.guard)}"${isElse ? " readonly" : ""}></label><span class="operand-count">${operand.messages.length} элемент(ов)</span>${removable ? `<button data-delete-operand="${index}" class="danger" type="button">Удалить</button>` : ""}</div>`;
		}).join("");
		const addOperand = frame.kind === "alt" || frame.kind === "par" ? '<button id="add-operand" type="button">＋ Операнд</button>' : "";
		inspector.innerHTML = `<h2>Комбинированный фрагмент</h2><p class="help">${esc(frameLabels[frame.kind])} · сообщения добавляются в выбранный операнд.</p><label>Линии жизни<select id="frame-covered" multiple size="${Math.min(6, Math.max(2, participantNames().length))}">${coveredOptions}</select></label><label>Ширина<input id="frame-width" type="number" min="${MIN_FRAME_WIDTH}" value="${Math.round(bounds.width)}"></label><label>Высота<input id="frame-height" type="number" min="${MIN_FRAME_HEIGHT}" value="${Math.round(bounds.height)}"></label><h3>Операнды</h3><div class="operand-list">${operands}</div><div class="actions"><button id="apply-frame" type="button">Применить</button>${addOperand}<button id="delete-frame" class="danger" type="button">Удалить фрагмент</button></div>`;
		inspector.querySelectorAll("[data-select-operand]").forEach(button => button.addEventListener("click", () => selectOperand(id, Number(button.dataset.selectOperand), true)));
		inspector.querySelectorAll("[data-delete-operand]").forEach(button => button.addEventListener("click", () => deleteOperand(id, Number(button.dataset.deleteOperand))));
		inspector.querySelector("#apply-frame").onclick = () => applyFrame(id);
		if (addOperand) inspector.querySelector("#add-operand").onclick = () => insertOperand(id);
		inspector.querySelector("#delete-frame").onclick = () => deleteFrame(id);
	}

	function renderOperandInspector(frameId, index) {
		const context = operandContext(frameId, index);
		if (!context) return;
		const { frame } = context;
		const operand = frame.operands[index];
		const isElse = frame.kind === "alt" && index === frame.operands.length - 1;
		const removable = (frame.kind === "alt" || frame.kind === "par") && frame.operands.length > 2 && !isElse;
		inspector.innerHTML = `<h2>Операнд ${index + 1}</h2><p class="help">Фрагмент ${esc(frame.kind)}. Новые сообщения и вложенные фрагменты появятся здесь.</p><label>Охрана<input id="operand-guard" value="${esc(isElse ? "else" : operand.guard)}"${isElse ? " readonly" : ""}></label><p class="help">${operand.messages.length ? `Содержит ${operand.messages.length} элемент(ов).` : "Пустой операнд."}</p><div class="actions"><button id="apply-operand" type="button">Применить</button>${removable ? '<button id="delete-operand" class="danger" type="button">Удалить операнд</button>' : ""}<button id="select-frame" type="button">К фрагменту</button></div>`;
		inspector.querySelector("#apply-operand").onclick = () => {
			const guard = inspector.querySelector("#operand-guard").value.trim();
			if (!isElse && frame.kind !== "par" && !guard) return show("У операнда должно быть условие.", true);
			if (!isElse) operand.guard = guard;
			state.selected = { type: "operand", frameId, value: index };
			render();
		};
		if (removable) inspector.querySelector("#delete-operand").onclick = () => deleteOperand(frameId, index);
		inspector.querySelector("#select-frame").onclick = () => selectFrame(frameId, true);
	}

	function applyFrame(id) {
		const location = frameLocation(id);
		const frame = location?.item;
		if (!frame) return;
		const selectedCovered = [...inspector.querySelector("#frame-covered").selectedOptions].map(option => option.value);
		if (!selectedCovered.length) return show("Фрагмент должен покрывать хотя бы одну линию жизни.", true);
		const guards = [...inspector.querySelectorAll("[data-operand-guard]")].map(input => input.value.trim());
		if (frame.kind === "alt") {
			if (guards.slice(0, -1).some(guard => !guard)) return show("У каждого операнда alt перед else должно быть условие.", true);
			guards[guards.length - 1] = "else";
		}
		if ((frame.kind === "opt" || frame.kind === "loop") && !guards[0]) return show("У операнда должно быть условие.", true);
		frame.operands.forEach((operand, index) => {
			operand.guard = guards[index] || "";
		});
		frame.covered = distinctParticipantNames(selectedCovered);
		expandFrameCoverage(frame);
		expandAncestorCoverage(location.ancestors, frame.covered);
		const width = Number(inspector.querySelector("#frame-width").value);
		const height = Number(inspector.querySelector("#frame-height").value);
		if (!Number.isFinite(width) || width < MIN_FRAME_WIDTH || !Number.isFinite(height) || height < MIN_FRAME_HEIGHT) return show("Размер фрагмента должен быть положительным.", true);
		frame.bounds = { ...(frame.bounds || { x: 0, y: 0 }), width, height };
		state.selected = { type: "frame", value: id };
		render();
	}

	function insertOperand(frameId) {
		const location = frameLocation(frameId);
		const frame = location?.item;
		if (!frame || (frame.kind !== "alt" && frame.kind !== "par")) return;
		const operand = { guard: frame.kind === "alt" ? "condition" : "", messages: [] };
		const index = frame.kind === "alt" ? frame.operands.length - 1 : frame.operands.length;
		frame.operands.splice(index, 0, operand);
		state.activeOperand = { frameId, index };
		state.selected = { type: "operand", frameId, value: index };
		render();
	}

	function collectMessageIds(sequenceItems, ids = new Set()) {
		for (const sequenceItem of sequenceItems) {
			if (isMessage(sequenceItem)) ids.add(sequenceItem.id);
			else if (isFrame(sequenceItem)) sequenceItem.operands.forEach(operand => collectMessageIds(operand.messages, ids));
		}
		return ids;
	}

	function deleteOperand(frameId, index) {
		const context = operandContext(frameId, index);
		if (!context) return;
		const { frame } = context;
		const isElse = frame.kind === "alt" && index === frame.operands.length - 1;
		if (isElse || frame.operands.length <= 2) return show("Нельзя удалить обязательный операнд этого фрагмента.", true);
		const operand = frame.operands[index];
		if (operand.messages.length && !window.confirm(`Удалить операнд вместе с ${operand.messages.length} элемент(ами)?`)) return;
		const removedIds = collectMessageIds(operand.messages);
		frame.operands.splice(index, 1);
		state.model.activations = state.model.activations.filter(activation => !removedIds.has(activation.start) && !removedIds.has(activation.end));
		const nextIndex = Math.min(index, frame.operands.length - 1);
		state.activeOperand = { frameId, index: nextIndex };
		state.selected = { type: "operand", frameId, value: nextIndex };
		render();
	}

	function deleteFrame(id) {
		const location = frameLocation(id);
		if (!location) return;
		const frame = location.item;
		const promoted = flattenedFrameItems(frame);
		location.items.splice(location.index, 1, ...promoted);
		if (location.parentFrame) {
			expandAncestorCoverage([...location.ancestors, location.parentFrame], promoted.flatMap(coverageForItem));
			state.activeOperand = { frameId: location.parentFrame.id, index: location.operandIndex };
			state.selected = { type: "operand", frameId: location.parentFrame.id, value: location.operandIndex };
		} else {
			state.activeOperand = null;
			state.selected = promoted[0] ? { type: isFrame(promoted[0]) ? "frame" : "message", value: promoted[0].id } : null;
		}
		render();
		show("Фрагмент удалён; его содержимое сохранено.");
	}

	function activationById(id) {
		return state.model.activations.find(activation => activation.id === id);
	}

	function messagesTouching(participant) {
		return messageLeaves().map(location => location.item).filter(message => message.from === participant || message.to === participant);
	}

	function renderActivationInspector(id) {
		const activation = activationById(id);
		if (!activation) return;
		const candidates = messagesTouching(activation.participant);
		const messageOptions = candidates.map(message => `<option value="${esc(message.id)}"${message.id === activation.start ? " selected" : ""}>${esc(`${message.name} · ${message.from} → ${message.to}`)}</option>`).join("");
		const endOptions = candidates.map(message => `<option value="${esc(message.id)}"${message.id === activation.end ? " selected" : ""}>${esc(`${message.name} · ${message.from} → ${message.to}`)}</option>`).join("");
		inspector.innerHTML = `<h2>Полоса активации</h2><label>Линия жизни<select id="activation-participant">${options(activation.participant, participantNames())}</select></label><label>Начало<select id="activation-start">${messageOptions}</select></label><label>Конец<select id="activation-end">${endOptions}</select></label><div class="actions"><button id="apply-activation" type="button">Применить</button><button id="delete-activation" class="danger" type="button">Удалить</button></div>`;
		inspector.querySelector("#activation-participant").onchange = () => {
			const participant = inspector.querySelector("#activation-participant").value;
			const optionsForParticipant = messagesTouching(participant).map(message => `<option value="${esc(message.id)}">${esc(`${message.name} · ${message.from} → ${message.to}`)}</option>`).join("");
			inspector.querySelector("#activation-start").innerHTML = optionsForParticipant;
			inspector.querySelector("#activation-end").innerHTML = optionsForParticipant;
		};
		inspector.querySelector("#apply-activation").onclick = () => {
			const participant = inspector.querySelector("#activation-participant").value;
			const start = inspector.querySelector("#activation-start").value;
			const end = inspector.querySelector("#activation-end").value;
			const candidatesForParticipant = new Set(messagesTouching(participant).map(message => message.id));
			if (!candidatesForParticipant.has(start) || !candidatesForParticipant.has(end)) return show("Начало и конец должны касаться выбранной линии жизни.", true);
			const order = messageLeaves().map(location => location.item.id);
			if (order.indexOf(start) > order.indexOf(end)) return show("Начало активации должно быть раньше конца.", true);
			activation.participant = participant;
			activation.start = start;
			activation.end = end;
			render();
		};
		inspector.querySelector("#delete-activation").onclick = () => {
			state.model.activations = state.model.activations.filter(candidate => candidate.id !== id);
			state.selected = null;
			render();
		};
	}

	function addActivation(messageId = state.selected?.type === "message" ? state.selected.value : null) {
		const location = messageId && messageLocation(messageId);
		if (!location) return show("Сначала выберите сообщение для начала активации.", true);
		const message = location.item;
		const activation = { id: uniqueId("activation"), participant: message.to, start: message.id, end: message.id };
		state.model.activations.push(activation);
		state.selected = { type: "activation", value: activation.id };
		render();
		focusActivationViewport(activation.id);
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
		state.model.layout ||= {};
		state.model.layout[entry.name] = defaultPosition(items().length - 1);
		state.relationMode = null;
		state.pendingSource = null;
		focusItem(entry.name);
	}

	function updateRelationToolState() {
		palette.querySelectorAll("[data-relation]").forEach(button => button.classList.toggle("active", button.dataset.relation === state.relationMode));
		const guide = palette.querySelector("#relation-guide");
		if (!guide) return;
		if (!state.relationMode) guide.textContent = "Выберите тип связи, затем исходный и целевой элементы на полотне или в списке.";
		else if (state.pendingSource) guide.textContent = `${relationLabels[state.relationMode]}: исходный элемент ${state.pendingSource} выбран. Выберите целевой элемент.`;
		else guide.textContent = `${relationLabels[state.relationMode]}: выберите исходный элемент.`;
	}

	function chooseRelation(kind) {
		state.relationMode = state.relationMode === kind ? null : kind;
		state.pendingSource = null;
		updateRelationToolState();
		show(state.relationMode ? `${relationLabels[kind]}: выберите исходный и целевой элемент.` : "Создание связи отменено.");
	}

	function chooseRelationEndpoint(name) {
		if (!state.pendingSource) {
			state.pendingSource = name;
			state.selected = { type: "item", value: name };
			render();
			focusItemViewport(name);
			show(`Исходный элемент ${name} выбран. Теперь выберите целевой элемент.`);
			return;
		}
		const relation = { kind: state.relationMode, source: state.pendingSource, target: name };
		if (!relationAllowed(relation)) return;
		state.model.relationships.push(relation);
		const index = state.model.relationships.length - 1;
		state.selected = { type: "relation", value: index };
		state.relationMode = null;
		state.pendingSource = null;
		focusRelation(index);
		show("Связь создана. Измените её параметры справа при необходимости.");
	}

	function itemKindLabel(entry) {
		return entry.kind === "actor" ? "Актор" : entry.kind === "lifeline" ? "Линия жизни" : "Вариант использования";
	}

	function navIcon(kind) {
		const icon = body => `<svg class="nav-icon" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
		if (kind === "actor") return icon('<circle cx="8" cy="3.5" r="2"/><path d="M8 5.5v5M4.5 8h7M8 10.5l-3 3M8 10.5l3 3"/>');
		if (kind === "usecase") return icon('<ellipse cx="8" cy="8" rx="6.5" ry="4"/>');
		if (kind === "lifeline") return icon('<rect x="3" y="2" width="10" height="4" rx="1"/><path d="M8 6v8" stroke-dasharray="2 2"/>');
		if (Object.hasOwn(frameLabels, kind)) return icon(`<rect x="2" y="3" width="12" height="10" rx="1"/><path d="M3 6h10"/><path d="M5 9h6"/>`);
		if (kind === "activation") return icon('<rect x="6" y="2" width="4" height="12" rx="1"/>');
		if (kind === "association") return icon('<path d="M2 8h12"/>');
		if (kind === "generalization") return icon('<path d="M2 8h8M10 4l4 4-4 4z"/>');
		return icon(`<path d="M2 8h10M9 5l3 3-3 3"${kind === "include" || kind === "extend" || kind === "async" || kind === "reply" ? ' stroke-dasharray="2 2"' : ""}/>`);
	}

	function navigationRelationLabel(relation) {
		const kind = relationLabels[relation.kind];
		const name = relation.name ? `: ${relation.name}` : "";
		return `${kind} · ${relation.source} → ${relation.target}${name}`;
	}

	function sequenceNavigationItems() {
		const entries = [];
		const visit = (sequenceItems, depth = 0) => {
			sequenceItems.forEach(sequenceItem => {
				entries.push({ item: sequenceItem, depth });
				if (isFrame(sequenceItem)) sequenceItem.operands.forEach(operand => visit(operand.messages, depth + 1));
			});
		};
		visit(state.model.messages);
		return entries;
	}

	function sequenceNavigationLabel(sequenceItem, depth) {
		const prefix = depth ? `${"· ".repeat(depth)}` : "";
		if (isFrame(sequenceItem)) return `${prefix}${frameLabels[sequenceItem.kind]} · ${sequenceItem.operands.length} операнд(ов)`;
		return `${prefix}${messageLabels[sequenceItem.kind]} · ${sequenceItem.from} → ${sequenceItem.to}: ${sequenceItem.name}`;
	}

	function focusItemViewport(name) {
		const p = position(name);
		scrollToDiagramPoint(p.x + 105, p.y, "smooth", 0.5, 1 / 3);
	}

	function focusItem(name) {
		if (!item(name)) return;
		state.selected = { type: "item", value: name };
		render();
		focusItemViewport(name);
	}

	function focusMessageViewport(id) {
		const message = state.sequenceLayout?.messages.get(id);
		if (!message) return;
		const from = position(message.message.from);
		const to = position(message.message.to);
		scrollToDiagramPoint((from.x + to.x) / 2 + 105, message.y, "smooth", 0.5, 0.5);
	}

	function focusMessage(id) {
		const location = messageLocation(id);
		if (!location) return;
		state.activeOperand = location.parentFrame ? { frameId: location.parentFrame.id, index: location.operandIndex } : null;
		state.selected = { type: "message", value: id };
		render();
		focusMessageViewport(id);
	}

	function focusFrameViewport(id) {
		const frame = state.sequenceLayout?.frameById.get(id);
		if (!frame) return;
		scrollToDiagramPoint(frame.x + frame.width / 2, frame.y, "smooth", 0.5, 1 / 3);
	}

	function focusFrame(id) {
		selectFrame(id);
		focusFrameViewport(id);
	}

	function focusActivationViewport(id) {
		const activation = activationById(id);
		if (!activation) return;
		const start = state.sequenceLayout?.messages.get(activation.start);
		const end = state.sequenceLayout?.messages.get(activation.end);
		if (!start || !end) return;
		const participant = position(activation.participant);
		scrollToDiagramPoint(participant.x + 105, (start.y + end.y) / 2, "smooth", 0.5, 0.5);
	}

	function focusActivation(id) {
		if (!activationById(id)) return;
		state.selected = { type: "activation", value: id };
		render();
		focusActivationViewport(id);
	}

	function focusRelation(index) {
		const relation = state.model.relationships[index];
		if (!relation) return;
		state.selected = { type: "relation", value: index };
		render();
		const from = position(relation.source);
		const to = position(relation.target);
		scrollToDiagramPoint((from.x + to.x) / 2 + 105, (from.y + to.y) / 2, "smooth", 0.5, 0.5);
	}

	function renderNavigation() {
		const itemList = palette.querySelector("#created-items");
		const relationList = palette.querySelector("#created-relations");
		const activationList = palette.querySelector("#created-activations");
		if (!itemList || !relationList) return;
		itemList.innerHTML = items().length ? items().map((entry, index) => {
			const label = `${itemKindLabel(entry)} · ${entry.name}`;
			return `<button class="nav-item${state.selected?.type === "item" && state.selected.value === entry.name ? " active" : ""}" data-nav-item="${index}" type="button">${navIcon(entry.kind)}<span>${esc(label)}</span></button>`;
		}).join("") : '<p class="empty">Нет элементов.</p>';
		if (isSequence()) {
			const entries = sequenceNavigationItems();
			relationList.innerHTML = entries.length ? entries.map(({ item: sequenceItem, depth }) => {
				const type = isFrame(sequenceItem) ? "frame" : "message";
				const active = state.selected?.type === type && state.selected.value === sequenceItem.id;
				return `<button class="nav-item${active ? " active" : ""}" data-nav-sequence="${esc(sequenceItem.id)}" type="button">${navIcon(sequenceItem.kind)}<span>${esc(sequenceNavigationLabel(sequenceItem, depth))}</span></button>`;
			}).join("") : '<p class="empty">Нет сообщений или фрагментов.</p>';
			if (activationList) activationList.innerHTML = state.model.activations.length ? state.model.activations.map(activation => `<button class="nav-item${selected("activation", activation.id)}" data-nav-activation="${esc(activation.id)}" type="button">${navIcon("activation")}<span>${esc(`Активация · ${activation.participant}`)}</span></button>`).join("") : '<p class="empty">Нет активаций.</p>';
			relationList.querySelectorAll("[data-nav-sequence]").forEach(button => button.addEventListener("click", () => {
				const location = itemLocation(button.dataset.navSequence);
				if (!location) return;
				if (isFrame(location.item)) focusFrame(location.item.id);
				else focusMessage(location.item.id);
			}));
			activationList?.querySelectorAll("[data-nav-activation]").forEach(button => button.addEventListener("click", () => focusActivation(button.dataset.navActivation)));
		} else {
			relationList.innerHTML = state.model.relationships.length ? state.model.relationships.map((relation, index) => `<button class="nav-item${selected("relation", index)}" data-nav-relation="${index}" type="button">${navIcon(relation.kind)}<span>${esc(navigationRelationLabel(relation))}</span></button>`).join("") : '<p class="empty">Нет связей.</p>';
			relationList.querySelectorAll("[data-nav-relation]").forEach(button => button.addEventListener("click", () => focusRelation(Number(button.dataset.navRelation))));
		}
		itemList.querySelectorAll("[data-nav-item]").forEach(button => button.addEventListener("click", () => {
			const entry = items()[Number(button.dataset.navItem)];
			if (!entry) return;
			if (!isSequence() && state.relationMode) return chooseRelationEndpoint(entry.name);
			focusItem(entry.name);
		}));
	}

	function renderPalette() {
		const sequence = isSequence();
		const navigation = sequence
			? '<section class="inventory" aria-label="На диаграмме"><h2>На диаграмме</h2><h3>Участники</h3><div id="created-items" class="created-list"></div><h3>Содержимое</h3><div id="created-relations" class="created-list"></div><h3>Активации</h3><div id="created-activations" class="created-list"></div></section>'
			: '<section class="inventory" aria-label="На диаграмме"><h2>На диаграмме</h2><h3>Элементы</h3><div id="created-items" class="created-list"></div><h3>Связи</h3><div id="created-relations" class="created-list"></div></section>';
		diagramName.textContent = sequence ? "Диаграмма последовательностей" : "Диаграмма вариантов использования";
		palette.innerHTML = navigation + (sequence
			? `<div class="group"><h2>Участники</h2><button id="add-actor" type="button">＋ Актор</button><button id="add-lifeline" type="button">＋ Линия жизни</button></div><div class="group"><h2>Фрагменты</h2>${Object.entries(frameLabels).map(([kind, label]) => `<button data-add-frame="${kind}" type="button">＋ ${label}</button>`).join("")}</div><div class="group"><h2>Сообщения и активации</h2><button id="add-message" type="button">＋ Сообщение</button><button id="add-activation" type="button">＋ Активация</button></div><div class="group"><h2>Работа с диаграммой</h2><p class="help">Выберите операнд, чтобы добавить сообщение или вложенный фрагмент в него. Без выбранного операнда новое сообщение появится на верхнем уровне. Потяните маркер в нижнем правом углу фрагмента, чтобы изменить размер.</p></div>`
			: `<div class="group"><h2>Элементы</h2><button id="add-actor" type="button">＋ Актор</button><button id="add-usecase" type="button">＋ Вариант использования</button></div><div class="group"><h2>Новая связь</h2>${Object.entries(relationLabels).map(([kind, label]) => `<button data-relation="${kind}" type="button">${esc(label)}</button>`).join("")}<p id="relation-guide" class="help"></p></div><div class="group"><h2>Работа с диаграммой</h2><p class="help">Выберите связь, затем щёлкните исходный и целевой элементы на полотне или в списке. Перетаскивайте элементы для размещения.</p></div>`);
		palette.querySelector("#add-actor").onclick = () => addItem("actor");
		if (sequence) {
			palette.querySelector(".group:last-child .help").textContent += " Перетаскивайте заголовок фрагмента, чтобы переместить его.";
			palette.querySelector("#add-lifeline").onclick = () => addItem("lifeline");
			palette.querySelectorAll("[data-add-frame]").forEach(button => button.addEventListener("click", () => addFrame(button.dataset.addFrame)));
			palette.querySelector("#add-message").onclick = addMessage;
			palette.querySelector("#add-activation").onclick = () => addActivation();
		} else {
			palette.querySelector("#add-usecase").onclick = () => addItem("usecase");
			palette.querySelectorAll("[data-relation]").forEach(button => button.addEventListener("click", () => chooseRelation(button.dataset.relation)));
		}
		renderNavigation();
		if (!sequence) updateRelationToolState();
	}

	const beginDrag = createDrag({
		svg,
		state,
		position,
		onMove: (name, point) => {
			state.model.layout[name] = { x: Math.max(20, Math.min(DIAGRAM_WIDTH - 230, point.x)), y: Math.max(20, Math.min(DIAGRAM_HEIGHT - 170, point.y)) };
			renderCanvas();
		},
		onEnd: (_name, moved) => {
			if (moved) show("Положение изменено. Подтвердите, чтобы записать XMI.");
		},
		threshold: 3,
	});

	function framePointer(event) {
		return new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
	}

	function beginFrameDrag(event, id) {
		selectFrame(id);
		const entry = state.sequenceLayout?.frameById.get(id);
		if (!entry) return;
		const descendants = [];
		const collect = frame => frame.operands.forEach(operand => operand.messages.forEach(value => {
			if (isFrame(value)) {
				descendants.push({ frame: value, y: value.bounds.y });
				collect(value);
			}
		}));
		collect(entry.frame);
		state.frameDrag = { id, pointerId: event.pointerId, start: framePointer(event), x: entry.x, y: entry.y, minY: entry.minY, height: entry.height, descendants, moved: false };
		svg.setPointerCapture(event.pointerId);
		event.preventDefault();
	}

	function beginFrameResize(event, id) {
		const entry = state.sequenceLayout?.frameById.get(id);
		if (!entry || event.button !== 0) return;
		state.resize = { id, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, width: entry.width, height: entry.height };
		svg.setPointerCapture(event.pointerId);
		event.preventDefault();
		event.stopPropagation();
	}

	svg.addEventListener("pointermove", event => {
		const drag = state.frameDrag;
		if (drag && drag.pointerId === event.pointerId) {
			const point = framePointer(event);
			const dx = point.x - drag.start.x;
			const dy = point.y - drag.start.y;
			if (!drag.moved && Math.hypot(dx, dy) < 3) return;
			const frame = frameLocation(drag.id)?.item;
			if (!frame) return;
			drag.moved = true;
			const y = Math.max(drag.minY, Math.min(DIAGRAM_HEIGHT - drag.height, drag.y + dy));
			frame.bounds = { ...frame.bounds, x: Math.max(20, drag.x + dx), y };
			for (const child of drag.descendants) child.frame.bounds.y = Math.max(0, child.y + y - drag.y);
			render();
			return;
		}
		const resize = state.resize;
		if (!resize || resize.pointerId !== event.pointerId) return;
		const location = frameLocation(resize.id);
		if (!location) return;
		const scale = svgScale();
		location.item.bounds = {
			...(location.item.bounds || { x: 0, y: 0 }),
			width: Math.max(MIN_FRAME_WIDTH, resize.width + (event.clientX - resize.clientX) / scale),
			height: Math.max(MIN_FRAME_HEIGHT, resize.height + (event.clientY - resize.clientY) / scale),
		};
		render();
	});

	function endFrameResize(event) {
		const resize = state.resize;
		if (!resize || resize.pointerId !== event.pointerId) return;
		state.resize = null;
		if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
		show("Размер фрагмента изменён. Подтвердите, чтобы записать XMI.");
	}

	svg.addEventListener("pointerup", endFrameResize);
	svg.addEventListener("pointercancel", endFrameResize);
	function endFrameDrag(event) {
		const drag = state.frameDrag;
		if (!drag || drag.pointerId !== event.pointerId) return;
		state.frameDrag = null;
		if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
		if (drag.moved) show("Положение фрагмента изменено. Подтвердите, чтобы записать XMI.");
	}
	svg.addEventListener("pointerup", endFrameDrag);
	svg.addEventListener("pointercancel", endFrameDrag);

	svg.addEventListener("pointerdown", event => {
		if (!state.model || event.button !== 0) return;
		const resize = event.target.closest("[data-frame-resize]");
		if (resize) return beginFrameResize(event, resize.dataset.frameResize);
		const activation = event.target.closest("[data-activation]");
		if (activation) return focusActivation(activation.dataset.activation);
		const edge = event.target.closest(".edge-hit");
		if (edge) {
			const group = edge.parentElement;
			if (group.dataset.message !== undefined) return focusMessage(group.dataset.message);
			state.selected = { type: "relation", value: Number(group.dataset.relation) };
			state.relationMode = null;
			state.pendingSource = null;
			return render();
		}
		const operand = event.target.closest("[data-operand-frame]");
		if (operand) return selectOperand(operand.dataset.operandFrame, Number(operand.dataset.operandIndex));
		const frameHeader = event.target.closest("[data-frame-header]");
		if (frameHeader) return beginFrameDrag(event, frameHeader.dataset.frameHeader);
		const frame = event.target.closest("[data-frame]");
		if (frame) return selectFrame(frame.dataset.frame);
		const node = event.target.closest("[data-item]");
		if (node) {
			const name = node.dataset.item;
			if (!isSequence() && state.relationMode) return chooseRelationEndpoint(name);
			state.selected = { type: "item", value: name };
			beginDrag(event, name);
			return render();
		}
		state.selected = null;
		state.activeOperand = null;
		state.relationMode = null;
		state.pendingSource = null;
		render();
	});

	function bindHeaderControls() {
		fitButton.onclick = () => {
			if (!state.selected) return show("Выберите объект на диаграмме.", true);
			if (state.selected.type === "item") return focusItem(state.selected.value);
			if (state.selected.type === "message") return focusMessage(state.selected.value);
			if (state.selected.type === "frame" || state.selected.type === "operand") return focusFrame(state.selected.type === "frame" ? state.selected.value : state.selected.frameId);
			if (state.selected.type === "activation") return focusActivation(state.selected.value);
			focusRelation(state.selected.value);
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
		if (!defs.querySelector("#sync-arrow")) {
			const marker = svgElement("marker", { id: "sync-arrow", viewBox: "0 0 12 12", refX: 10, refY: 6, markerWidth: 10, markerHeight: 10, orient: "auto" });
			marker.append(svgElement("path", { d: "M1 1L11 6L1 11Z", fill: "var(--line)", stroke: "var(--line)", "stroke-width": 1.3 }));
			defs.append(marker);
		}
		if (!defs.querySelector("#open-arrow")) {
			const marker = svgElement("marker", { id: "open-arrow", viewBox: "0 0 12 12", refX: 10, refY: 6, markerWidth: 10, markerHeight: 10, orient: "auto" });
			marker.append(svgElement("path", { d: "M1 1L11 6L1 11", fill: "none", stroke: "var(--line)", "stroke-width": 1.3 }));
			defs.append(marker);
		}
		if (!defs.querySelector("#delete-marker")) {
			const marker = svgElement("marker", { id: "delete-marker", viewBox: "0 0 12 12", refX: 6, refY: 6, markerWidth: 12, markerHeight: 12, orient: "auto" });
			marker.append(svgElement("path", { d: "M2 2L10 10M10 2L2 10", fill: "none", stroke: "var(--danger)", "stroke-width": 1.6 }));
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
			if (isSequence()) normalizeSequence();
			renderPalette();
			render();
		},
	});
	load();
}
