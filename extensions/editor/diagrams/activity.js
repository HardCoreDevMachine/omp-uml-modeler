import { bindExport } from "../export.js";
import { bindSession } from "../session.js";
import { createDrag } from "../drag.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const DIAGRAM_WIDTH = 2200;
const DIAGRAM_HEIGHT = 1500;

export function mount() {
	const svg = document.querySelector("#diagram");
	const edgesLayer = document.querySelector("#edges");
	const nodesLayer = document.querySelector("#nodes");
	const palette = document.querySelector("#palette");
	const inspector = document.querySelector("#inspector");
	const status = document.querySelector("#status");
	const scroll = document.querySelector("#canvas-scroll");
	const diagramName = document.querySelector("#diagram-name");
	const filePath = document.querySelector("#file-path");
	const fitButton = document.querySelector("#fit");
	const nodeKinds = ["initial", "action", "decision", "merge", "fork", "join", "final"];
	const nodeLabels = { initial: "Начальный узел", action: "Действие", decision: "Решение", merge: "Слияние", fork: "Разветвление", join: "Синхронизация", final: "Конечный узел" };
	const nodePrefixes = { initial: "Initial", action: "Action", decision: "Decision", merge: "Merge", fork: "Fork", join: "Join", final: "Final" };
	const geometries = {
		initial: { width: 48, height: 48, cx: 24, cy: 24, radius: 15 },
		action: { width: 200, height: 64, cx: 100, cy: 32 },
		decision: { width: 140, height: 100, cx: 70, cy: 50, diamond: true },
		merge: { width: 140, height: 100, cx: 70, cy: 50, diamond: true },
		fork: { width: 200, height: 14, cx: 100, cy: 7 },
		join: { width: 200, height: 14, cx: 100, cy: 7 },
		final: { width: 48, height: 48, cx: 24, cy: 24, radius: 18 },
	};
	const state = { model: null, path: "", selected: null, flowMode: false, pendingSource: null, drag: null };
	document.title = "UML Activity Diagram";
	scroll.setAttribute("aria-label", "Полотно диаграммы");
	palette.setAttribute("aria-label", "Инструменты диаграммы");
	inspector.setAttribute("aria-label", "Инспектор свойств");

	ensureDiagramShell();
	diagramName.textContent = "Диаграмма активности";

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

	function nodes() {
		return state.model.nodes;
	}

	function flows() {
		return state.model.edges;
	}

	function nodeByName(name) {
		return nodes().find(node => node.name === name);
	}

	function geometry(node) {
		return geometries[node.kind] || geometries.action;
	}

	function defaultPosition(index) {
		return { x: 90 + (index % 5) * 360, y: 90 + Math.floor(index / 5) * 230 };
	}

	function ensureLayout() {
		state.model.layout ||= {};
		const known = new Set();
		nodes().forEach((node, index) => {
			known.add(node.name);
			const position = state.model.layout[node.name];
			if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) state.model.layout[node.name] = defaultPosition(index);
		});
		Object.keys(state.model.layout).forEach(name => {
			if (!known.has(name)) delete state.model.layout[name];
		});
	}

	function position(name) {
		ensureLayout();
		return state.model.layout[name];
	}

	function selectedNode(node) {
		return state.selected?.type === "node" && state.selected.node === node;
	}

	function selectedFlow(flow) {
		return state.selected?.type === "flow" && state.selected.flow === flow;
	}

	function normalizeState() {
		if (state.selected?.type === "node" && !nodes().includes(state.selected.node)) state.selected = null;
		if (state.selected?.type === "flow" && !flows().includes(state.selected.flow)) state.selected = null;
		if (state.pendingSource && !nodes().includes(state.pendingSource)) state.pendingSource = null;
		if (state.drag && !nodes().includes(state.drag.item)) state.drag = null;
	}

	function center(node) {
		const p = position(node.name);
		const size = geometry(node);
		return { x: p.x + size.cx, y: p.y + size.cy };
	}

	function boundary(node, from, dx, dy) {
		const size = geometry(node);
		if (!dx && !dy) return from;
		let scale;
		if (size.radius) scale = size.radius / Math.hypot(dx, dy);
		else if (size.diamond) scale = 1 / (Math.abs(dx) / size.cx + Math.abs(dy) / size.cy);
		else scale = Math.min(size.cx / Math.abs(dx || Number.EPSILON), size.cy / Math.abs(dy || Number.EPSILON));
		return { x: from.x + dx * scale, y: from.y + dy * scale };
	}

	function flowLine(flow) {
		const source = nodeByName(flow.source);
		const target = nodeByName(flow.target);
		if (!source || !target || source === target) return null;
		const from = center(source);
		const to = center(target);
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		return { from: boundary(source, from, dx, dy), to: boundary(target, to, -dx, -dy) };
	}

	function nodeMarkup(node) {
		const p = position(node.name);
		const selected = selectedNode(node);
		const pending = state.pendingSource === node;
		const classes = `node ${esc(node.kind)}${selected ? " selected" : ""}${pending ? " pending" : ""}`;
		const name = esc(node.name);
		if (node.kind === "initial") return `<g class="${classes}" data-node="${name}" transform="translate(${p.x} ${p.y})"><circle class="shape" cx="24" cy="24" r="15"/><text class="node-label" x="24" y="64" text-anchor="middle">${name}</text></g>`;
		if (node.kind === "final") return `<g class="${classes}" data-node="${name}" transform="translate(${p.x} ${p.y})"><circle class="shape" cx="24" cy="24" r="18"/><circle class="inner" cx="24" cy="24" r="11"/><text class="node-label" x="24" y="68" text-anchor="middle">${name}</text></g>`;
		if (node.kind === "action") return `<g class="${classes}" data-node="${name}" transform="translate(${p.x} ${p.y})"><rect class="shape" width="200" height="64" rx="16"/><text class="node-label" x="100" y="38" text-anchor="middle">${name}</text></g>`;
		if (node.kind === "decision" || node.kind === "merge") return `<g class="${classes}" data-node="${name}" transform="translate(${p.x} ${p.y})"><path class="shape" d="M70 0L140 50L70 100L0 50Z"/><text class="node-kind" x="70" y="38" text-anchor="middle">${node.kind === "decision" ? "решение" : "слияние"}</text><text class="node-label" x="70" y="59" text-anchor="middle">${name}</text></g>`;
		return `<g class="${classes}" data-node="${name}" transform="translate(${p.x} ${p.y})"><rect class="shape" width="200" height="14" rx="2"/><text class="node-label" x="100" y="37" text-anchor="middle">${name}</text></g>`;
	}

	function flowMarkup(flow, index) {
		const line = flowLine(flow);
		if (!line) return "";
		const label = typeof flow.guard === "string" && flow.guard.trim() ? `[${flow.guard.trim()}]` : "";
		const selected = selectedFlow(flow) ? " selected" : "";
		return `<g data-flow="${index}"><line class="edge-hit" x1="${line.from.x}" y1="${line.from.y}" x2="${line.to.x}" y2="${line.to.y}"/><line class="edge${selected}" x1="${line.from.x}" y1="${line.from.y}" x2="${line.to.x}" y2="${line.to.y}" marker-end="url(#arrow)"/>${label ? `<text class="edge-label" x="${(line.from.x + line.to.x) / 2}" y="${(line.from.y + line.to.y) / 2 - 8}" text-anchor="middle">${esc(label)}</text>` : ""}</g>`;
	}

	function renderCanvas() {
		ensureLayout();
		edgesLayer.innerHTML = flows().map(flowMarkup).join("");
		nodesLayer.innerHTML = nodes().map(nodeMarkup).join("");
	}

	function render() {
		if (!state.model) return;
		normalizeState();
		renderCanvas();
		renderInspector();
		renderNavigation();
	}

	function options(current, values) {
		return values.map(value => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(value)}</option>`).join("");
	}

	function labeledOptions(current, labels) {
		return Object.entries(labels).map(([value, label]) => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`).join("");
	}

	function renderInspector() {
		if (!state.selected) {
			inspector.innerHTML = '<h2>Свойства</h2><p class="empty">Выберите узел или поток управления. Перетаскивайте узлы, чтобы расположить диаграмму.</p>';
			return;
		}
		if (state.selected.type === "node") return renderNodeInspector(state.selected.node);
		renderFlowInspector(state.selected.flow);
	}

	function renderNodeInspector(node) {
		inspector.innerHTML = `<h2>${esc(nodeLabels[node.kind] || "Узел")}</h2><label>Вид<select id="node-kind">${labeledOptions(node.kind, nodeLabels)}</select></label><label>Имя<input id="node-name" value="${esc(node.name)}"></label><div class="actions"><button id="apply-node" type="button">Применить</button><button id="delete-node" class="danger" type="button">Удалить</button></div>`;
		inspector.querySelector("#apply-node").onclick = () => applyNode(node);
		inspector.querySelector("#delete-node").onclick = () => deleteNode(node);
	}

	function endpointOptions(current, other, role) {
		const values = nodes().filter(node => node.name !== other && (role === "source" ? node.kind !== "final" : node.kind !== "initial")).map(node => node.name);
		if (current && !values.includes(current)) values.unshift(current);
		return options(current, values);
	}

	function renderFlowInspector(flow) {
		const index = flows().indexOf(flow);
		if (index < 0) return;
		inspector.innerHTML = `<h2>Поток управления</h2><label>От<select id="flow-source">${endpointOptions(flow.source, flow.target, "source")}</select></label><label>Кому<select id="flow-target">${endpointOptions(flow.target, flow.source, "target")}</select></label><label>Условие (guard)<input id="flow-guard" value="${esc(flow.guard || "")}" placeholder="например, да"></label><div class="actions"><button id="apply-flow" type="button">Применить</button><button id="delete-flow" class="danger" type="button">Удалить</button></div>`;
		inspector.querySelector("#apply-flow").onclick = () => applyFlow(flow);
		inspector.querySelector("#delete-flow").onclick = () => deleteFlow(flow);
	}

	function flowIssue(flow, index, lookup = nodeByName, candidates = flows()) {
		const source = lookup(flow.source);
		const target = lookup(flow.target);
		if (!source || !target) return "Поток должен соединять существующие узлы.";
		if (source === target || flow.source === flow.target) return "Поток не может ссылаться на тот же узел.";
		if (source.kind === "final") return "Конечный узел может быть только целью потока.";
		if (target.kind === "initial") return "Начальный узел может быть только источником потока.";
		const guard = typeof flow.guard === "string" ? flow.guard.trim() : "";
		if (candidates.some((other, otherIndex) => otherIndex !== index && other.source === flow.source && other.target === flow.target && (typeof other.guard === "string" ? other.guard.trim() : "") === guard)) return "Такой поток управления уже существует.";
		return "";
	}

	function applyNode(node) {
		const name = inspector.querySelector("#node-name").value.trim();
		const kind = inspector.querySelector("#node-kind").value;
		if (!name) return show("У узла должно быть имя.", true);
		if (!nodeKinds.includes(kind)) return show("Неизвестный вид узла.", true);
		if (name !== node.name && nodeByName(name)) return show(`Узел ${name} уже существует.`, true);
		const oldName = node.name;
		const prospectiveNodes = new Map(nodes().map(entry => [entry === node ? name : entry.name, { kind: entry === node ? kind : entry.kind }]));
		const prospectiveFlows = flows().map(flow => ({ ...flow, source: flow.source === oldName ? name : flow.source, target: flow.target === oldName ? name : flow.target }));
		for (let index = 0; index < prospectiveFlows.length; index++) {
			const issue = flowIssue(prospectiveFlows[index], index, nameToNode => prospectiveNodes.get(nameToNode), prospectiveFlows);
			if (issue) return show(`Нельзя изменить узел: ${issue}`, true);
		}
		if (name !== oldName) {
			const current = state.model.layout[oldName];
			delete state.model.layout[oldName];
			state.model.layout[name] = current || defaultPosition(nodes().indexOf(node));
			flows().forEach(flow => {
				if (flow.source === oldName) flow.source = name;
				if (flow.target === oldName) flow.target = name;
			});
			node.name = name;
		}
		node.kind = kind;
		render();
	}

	function deleteNode(node) {
		const name = node.name;
		state.model.edges = flows().filter(flow => flow.source !== name && flow.target !== name);
		state.model.nodes = nodes().filter(entry => entry !== node);
		delete state.model.layout[name];
		if (state.pendingSource === node) state.pendingSource = null;
		if (state.selected?.type === "node" && state.selected.node === node) state.selected = null;
		render();
	}

	function applyFlow(flow) {
		const index = flows().indexOf(flow);
		if (index < 0) return;
		const source = inspector.querySelector("#flow-source").value;
		const target = inspector.querySelector("#flow-target").value;
		const guard = inspector.querySelector("#flow-guard").value.trim();
		const candidate = { source, target, ...(guard ? { guard } : {}) };
		const prospective = flows().map((entry, entryIndex) => entryIndex === index ? candidate : entry);
		const issue = flowIssue(candidate, index, nodeByName, prospective);
		if (issue) return show(issue, true);
		flow.source = source;
		flow.target = target;
		if (guard) flow.guard = guard;
		else delete flow.guard;
		render();
	}

	function deleteFlow(flow) {
		const index = flows().indexOf(flow);
		if (index < 0) return;
		flows().splice(index, 1);
		if (state.selected?.type === "flow" && state.selected.flow === flow) state.selected = null;
		render();
	}

	function addNode(kind) {
		const prefix = nodePrefixes[kind];
		let index = 1;
		while (nodeByName(`${prefix}${index}`)) index++;
		const node = { kind, name: `${prefix}${index}` };
		nodes().push(node);
		state.model.layout ||= {};
		state.model.layout[node.name] = defaultPosition(nodes().length - 1);
		state.flowMode = false;
		state.pendingSource = null;
		state.selected = { type: "node", node };
		focusNode(node);
	}

	function chooseFlowMode() {
		state.flowMode = !state.flowMode;
		state.pendingSource = null;
		renderNavigation();
		show(state.flowMode ? "Выберите исходный и целевой узлы потока." : "Создание потока отменено.");
	}

	function chooseFlowEndpoint(node) {
		if (!state.pendingSource) {
			if (node.kind === "final") return show("Конечный узел не может быть источником потока.", true);
			state.pendingSource = node;
			state.selected = { type: "node", node };
			render();
			return show(`Исходный узел ${node.name} выбран.`);
		}
		const flow = { source: state.pendingSource.name, target: node.name };
		const issue = flowIssue(flow, flows().length, nodeByName, [...flows(), flow]);
		if (issue) return show(issue, true);
		flows().push(flow);
		state.selected = { type: "flow", flow };
		state.flowMode = false;
		state.pendingSource = null;
		render();
	}

	function navIcon(kind) {
		const icon = body => `<svg class="nav-icon" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
		if (kind === "initial") return icon('<circle cx="8" cy="8" r="4.5" fill="currentColor"/>');
		if (kind === "action") return icon('<rect x="1.5" y="4" width="13" height="8" rx="3"/>');
		if (kind === "decision" || kind === "merge") return icon('<path d="M8 1.5L14.5 8L8 14.5L1.5 8Z"/>');
		if (kind === "fork" || kind === "join") return icon('<path d="M1.5 8h13" stroke-width="4"/>');
		if (kind === "final") return icon('<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="3" fill="currentColor"/>');
		return icon('<path d="M2 8h10M9 5l3 3-3 3"/>');
	}

	function navButton(kind, label, data, active) {
		return `<button class="nav-item${active ? " active" : ""}" ${data} type="button">${navIcon(kind)}<span>${esc(label)}</span></button>`;
	}

	function flowLabel(flow) {
		return `Поток · ${flow.source} → ${flow.target}${flow.guard ? ` [${flow.guard}]` : ""}`;
	}

	function focusNode(node) {
		state.selected = { type: "node", node };
		render();
		const p = position(node.name);
		const size = geometry(node);
		scrollToDiagramPoint(p.x + size.cx, p.y + size.cy, "auto", 0.5, 0.5);
	}

	function focusFlow(flow) {
		const line = flowLine(flow);
		if (!line) return;
		state.selected = { type: "flow", flow };
		render();
		scrollToDiagramPoint((line.from.x + line.to.x) / 2, (line.from.y + line.to.y) / 2, "auto", 0.5, 0.5);
	}

	function renderNavigation() {
		const nodeList = palette.querySelector("#created-nodes");
		const flowList = palette.querySelector("#created-flows");
		const flowButton = palette.querySelector("#add-flow");
		if (!nodeList || !flowList || !flowButton) return;
		nodeList.innerHTML = nodes().length ? nodes().map((node, index) => navButton(node.kind, `${nodeLabels[node.kind] || "Узел"} · ${node.name}`, `data-nav-node="${index}"`, selectedNode(node))).join("") : '<p class="empty">Нет узлов.</p>';
		flowList.innerHTML = flows().length ? flows().map((flow, index) => navButton("flow", flowLabel(flow), `data-nav-flow="${index}"`, selectedFlow(flow))).join("") : '<p class="empty">Нет потоков.</p>';
		flowButton.classList.toggle("active", state.flowMode);
		nodeList.querySelectorAll("[data-nav-node]").forEach(button => button.addEventListener("click", () => focusNode(nodes()[Number(button.dataset.navNode)])));
		flowList.querySelectorAll("[data-nav-flow]").forEach(button => button.addEventListener("click", () => focusFlow(flows()[Number(button.dataset.navFlow)])));
	}

	function renderPalette() {
		palette.innerHTML = `<section class="inventory" aria-label="На диаграмме"><h2>На диаграмме</h2><h3>Узлы</h3><div id="created-nodes" class="created-list"></div><h3>Потоки управления</h3><div id="created-flows" class="created-list"></div></section><div class="group"><h2>Узлы</h2>${nodeKinds.map(kind => `<button data-node-kind="${kind}" type="button">${navIcon(kind)} ${esc(nodeLabels[kind])}</button>`).join("")}</div><div class="group"><h2>Новый поток</h2><button id="add-flow" type="button">${navIcon("flow")} Поток управления</button></div><div class="group"><h2>Работа с диаграммой</h2><p class="help">Выберите поток, затем щёлкните исходный и целевой узлы. Перетаскивайте узлы для размещения.</p></div>`;
		palette.querySelectorAll("[data-node-kind]").forEach(button => button.addEventListener("click", () => addNode(button.dataset.nodeKind)));
		palette.querySelector("#add-flow").addEventListener("click", chooseFlowMode);
		renderNavigation();
	}

	const beginDrag = createDrag({ svg, state, position: node => position(node.name), onMove: (node, point) => { const size=geometry(node); state.model.layout[node.name] = { x: Math.max(20, Math.min(2180-size.width,point.x)), y: Math.max(20, Math.min(1480-size.height,point.y)) }; renderCanvas(); }, onEnd: () => show("Положение изменено. Подтвердите, чтобы записать XMI.") });

	svg.addEventListener("pointerdown", event => {
		if (!state.model) return;
		const edge = event.target.closest(".edge-hit");
		if (edge) {
			const flow = flows()[Number(edge.parentElement.dataset.flow)];
			if (flow) state.selected = { type: "flow", flow };
			state.flowMode = false;
			state.pendingSource = null;
			return render();
		}
		const element = event.target.closest("[data-node]");
		if (element) {
			const node = nodeByName(element.dataset.node);
			if (!node) return;
			if (state.flowMode) return chooseFlowEndpoint(node);
			state.selected = { type: "node", node };
			beginDrag(event, node);
			return render();
		}
		state.selected = null;
		state.flowMode = false;
		state.pendingSource = null;
		render();
	});


	document.addEventListener("keydown", event => {
		if (event.key !== "Delete" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || !state.selected) return;
		event.preventDefault();
		if (state.selected.type === "node") deleteNode(state.selected.node);
		else deleteFlow(state.selected.flow);
	});

	function bindHeaderControls() {
		fitButton.onclick = () => {
			if (state.selected?.type !== "node") return show("Выберите узел.", true);
			const p = position(state.selected.node.name);
			scrollToDiagramPoint(p.x - 100, p.y - 100, "smooth");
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
		svg.setAttribute("aria-label", "Редактируемая UML-диаграмма активности");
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
		let grid = svg.querySelector(".grid");
		if (!grid) {
			grid = svgElement("rect", { class: "grid" });
			svg.insertBefore(grid, edgesLayer);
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
			ensureLayout();
			renderPalette();
			render();
		},
	});
	load();
}
