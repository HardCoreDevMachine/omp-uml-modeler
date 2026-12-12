type ActivityNodeKind = "initial" | "action" | "decision" | "merge" | "fork" | "join" | "final";
type UmlActivityNode = { kind: ActivityNodeKind; name: string };
type UmlActivityEdge = { source: string; target: string; guard?: string };
type UmlNodePosition = { x: number; y: number };

export type UmlActivityModel = { diagramType: "activity"; title: string; nodes: UmlActivityNode[]; edges: UmlActivityEdge[]; layout?: Record<string, UmlNodePosition> };

const UML_NAMESPACE = "http://www.omg.org/spec/UML/20161101";
const XMI_NAMESPACE = "http://www.omg.org/spec/XMI/20131001";
const OWN_FILE_MARKER = "<!-- OMP UML Modeler -->";
const NODE_XMI_TYPE: Record<ActivityNodeKind, string> = {
	initial: "InitialNode",
	action: "OpaqueAction",
	decision: "DecisionNode",
	merge: "MergeNode",
	fork: "ForkNode",
	join: "JoinNode",
	final: "ActivityFinalNode",
};
const XMI_NODE_KIND: Record<string, ActivityNodeKind> = {
	InitialNode: "initial",
	OpaqueAction: "action",
	DecisionNode: "decision",
	MergeNode: "merge",
	ForkNode: "fork",
	JoinNode: "join",
	ActivityFinalNode: "final",
};
const NODE_ORDER: Record<ActivityNodeKind, number> = { initial: 0, action: 1, decision: 2, merge: 3, fork: 4, join: 5, final: 6 };

export function parseActivityModelJson(source: string): UmlActivityModel {
	let value: unknown;
	try { value = JSON.parse(source); } catch { throw new Error("model must be valid JSON"); }
	if (!isUmlActivityModel(value)) throw new Error("model JSON does not match the supported activity UML model shape");
	return canonicalizeActivityModel(value);
}

export function isUmlActivityModel(value: unknown): value is UmlActivityModel {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const candidate = value as { diagramType?: unknown; title?: unknown; nodes?: unknown; edges?: unknown; layout?: unknown };
	if (candidate.diagramType !== "activity" || typeof candidate.title !== "string" || !Array.isArray(candidate.nodes) || !candidate.nodes.every(isActivityNode) || !Array.isArray(candidate.edges) || !candidate.edges.every(isActivityEdge)) return false;
	if (candidate.layout === undefined) return true;
	if (candidate.layout === null || typeof candidate.layout !== "object" || Array.isArray(candidate.layout)) return false;
	return Object.values(candidate.layout).every(position => position !== null && typeof position === "object" && !Array.isArray(position) && "x" in position && "y" in position && typeof position.x === "number" && typeof position.y === "number");
}

export function canonicalizeActivityModel(model: UmlActivityModel): UmlActivityModel {
	validateActivityModel(model);
	return {
		diagramType: "activity",
		title: model.title.trim(),
		nodes: model.nodes.map(node => ({ kind: node.kind, name: node.name.trim() })).sort((left, right) => NODE_ORDER[left.kind] - NODE_ORDER[right.kind] || compare(left.name, right.name)),
		edges: model.edges.map(edge => ({ source: edge.source.trim(), target: edge.target.trim(), ...(edge.guard === undefined ? {} : { guard: edge.guard.trim() }) })).sort(compareEdges),
		...(model.layout === undefined ? {} : { layout: canonicalizeLayout(model.layout) }),
	};
}

export function serializeActivityModel(model: UmlActivityModel): string {
	const canonical = canonicalizeActivityModel(model);
	const layout = canonical.layout === undefined ? undefined : serializeLayout(canonical.layout);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		OWN_FILE_MARKER,
		`<xmi:XMI xmi:version="2.5" xmlns:xmi="${XMI_NAMESPACE}" xmlns:uml="${UML_NAMESPACE}">`,
		`  <uml:Model xmi:id="model-${stableId(canonical.title)}" name="${xml(canonical.title)}">`,
		indent(serializeActivity(canonical), 4),
		"  </uml:Model>",
		...(layout === undefined ? [] : [indent(layout, 2)]),
		"</xmi:XMI>",
		"",
	].join("\n");
}

export function parseOwnActivityXmi(source: string): UmlActivityModel {
	if (!source.includes(OWN_FILE_MARKER)) throw new Error("only XMI files created by OMP UML Modeler can be opened");
	if (!source.includes(`xmlns:uml="${UML_NAMESPACE}"`)) throw new Error("XMI does not use the supported UML namespace");
	const modelMatch = /<uml:Model\b([^>]*)>([\s\S]*?)<\/uml:Model>/.exec(source);
	if (!modelMatch) throw new Error("XMI does not contain a UML model");
	const activityMatch = /<packagedElement\b([^>]*\bxmi:type="uml:Activity"[^>]*)(?:\/>|>([\s\S]*?)<\/packagedElement>)/.exec(modelMatch[2]);
	if (!activityMatch) throw new Error("XMI model contains no UML activity");
	const nodeNames = new Map<string, string>();
	const nodes: UmlActivityNode[] = [];
	const activityBody = activityMatch[2] ?? "";
	for (const match of activityBody.matchAll(/<ownedNode\b([^>]*)\/>/g)) {
		const kind = XMI_NODE_KIND[requiredAttr(match[1], "xmi:type").replace("uml:", "")];
		if (!kind) throw new Error("XMI activity contains an unsupported node type");
		const id = requiredAttr(match[1], "xmi:id");
		if (nodeNames.has(id)) throw new Error(`XMI activity contains duplicate node ID "${id}"`);
		const name = requiredAttr(match[1], "name");
		nodeNames.set(id, name);
		nodes.push({ kind, name });
	}
	const edges: UmlActivityEdge[] = [];
	for (const match of activityBody.matchAll(/<edge\b([^>]*?)(?:\/>|>([\s\S]*?)<\/edge>)/g)) {
		if (requiredAttr(match[1], "xmi:type") !== "uml:ControlFlow") throw new Error("XMI activity contains an unsupported edge type");
		const source = activityNodeName(nodeNames, requiredAttr(match[1], "source"));
		const target = activityNodeName(nodeNames, requiredAttr(match[1], "target"));
		const guard = parseGuard(match[2] ?? "");
		edges.push({ source, target, ...(guard === undefined ? {} : { guard }) });
	}
	const layout = parseLayout(source);
	return canonicalizeActivityModel({ diagramType: "activity", title: requiredAttr(activityMatch[1], "name"), nodes, edges, ...(layout === undefined ? {} : { layout }) });
}

function validateActivityModel(model: UmlActivityModel): void {
	if (model === null || typeof model !== "object" || Array.isArray(model)) throw new Error("activity model must be an object");
	if (model.diagramType !== "activity") throw new Error("activity model diagramType must be activity");
	if (typeof model.title !== "string" || model.title.trim() === "") throw new Error("activity model title must be a non-empty string");
	if (!Array.isArray(model.nodes)) throw new Error("activity nodes must be an array");
	if (!Array.isArray(model.edges)) throw new Error("activity edges must be an array");
	const nodes = new Map<string, UmlActivityNode>();
	for (const node of model.nodes) {
		if (node === null || typeof node !== "object" || Array.isArray(node)) throw new Error("activity node must be an object");
		if (typeof node.kind !== "string" || !Object.hasOwn(NODE_XMI_TYPE, node.kind)) throw new Error(`unsupported activity node kind "${String(node.kind)}"`);
		if (typeof node.name !== "string" || node.name.trim() === "") throw new Error("activity node name must be a non-empty string");
		const name = node.name.trim();
		if (nodes.has(name)) throw new Error(`duplicate activity node "${name}"`);
		nodes.set(name, node);
	}
	for (const edge of model.edges) {
		if (edge === null || typeof edge !== "object" || Array.isArray(edge)) throw new Error("activity control flow must be an object");
		if (typeof edge.source !== "string" || typeof edge.target !== "string") throw new Error("activity control-flow endpoints must be strings");
		const source = edge.source.trim(), target = edge.target.trim();
		if (!nodes.has(source)) throw new Error(`activity control flow references unknown node "${edge.source}"`);
		if (!nodes.has(target)) throw new Error(`activity control flow references unknown node "${edge.target}"`);
		if (edge.guard !== undefined && typeof edge.guard !== "string") throw new Error("activity control-flow guard must be a string");
	}
	if (model.layout !== undefined) validateLayout(model.layout, nodes);
}

function serializeActivity(model: UmlActivityModel): string {
	const ids = new Map(model.nodes.map(node => [node.name, `activity-node-${stableId(node.name)}`]));
	const nodes = model.nodes.map(node => `<ownedNode xmi:type="uml:${NODE_XMI_TYPE[node.kind]}" xmi:id="${ids.get(node.name)!}" name="${xml(node.name)}"/>`);
	const edges = model.edges.map((edge, index) => serializeControlFlow(edge, index, ids));
	const body = [...nodes, ...edges].join("\n");
	return [`<packagedElement xmi:type="uml:Activity" xmi:id="activity-${stableId(model.title)}" name="${xml(model.title)}">`, ...(body ? [indent(body, 2)] : []), "</packagedElement>"].join("\n");
}

function serializeControlFlow(edge: UmlActivityEdge, index: number, ids: Map<string, string>): string {
	const id = controlFlowId(index, edge);
	const attributes = `xmi:type="uml:ControlFlow" xmi:id="${id}" source="${ids.get(edge.source)!}" target="${ids.get(edge.target)!}"`;
	if (edge.guard === undefined) return `<edge ${attributes}/>`;
	return [`<edge ${attributes}>`, `  <guard xmi:type="uml:LiteralString" xmi:id="${id}-guard" value="${xml(edge.guard)}"/>`, "</edge>"].join("\n");
}

function parseGuard(body: string): string | undefined {
	const guards = [...body.matchAll(/<guard\b([^>]*)\/>/g)];
	if (guards.length === 0) return undefined;
	if (guards.length !== 1) throw new Error("activity control flow contains multiple guards");
	if (requiredAttr(guards[0][1], "xmi:type") !== "uml:LiteralString") throw new Error("activity control flow guard must be a UML LiteralString");
	return requiredAttr(guards[0][1], "value");
}

function parseLayout(source: string): Record<string, UmlNodePosition> | undefined {
	const extension = /<xmi:Extension\b([^>]*)>([\s\S]*?)<\/xmi:Extension>/.exec(source);
	if (!extension || readAttr(extension[1], "extender") !== "omp-uml-modeler") return undefined;
	const layoutMatch = /<layout\b[^>]*>([\s\S]*?)<\/layout>/.exec(extension[2]);
	if (!layoutMatch) return undefined;
	const layout: Record<string, UmlNodePosition> = {};
	for (const node of layoutMatch[1].matchAll(/<node\b([^>]*)\/>/g)) {
		const name = requiredAttr(node[1], "name");
		if (Object.hasOwn(layout, name)) throw new Error(`layout contains duplicate node "${name}"`);
		layout[name] = { x: Number(requiredAttr(node[1], "x")), y: Number(requiredAttr(node[1], "y")) };
	}
	return layout;
}

function serializeLayout(layout: Record<string, UmlNodePosition>): string {
	const nodes = Object.entries(layout).sort(([left], [right]) => compare(left, right)).map(([name, position]) => `<node name="${xml(name)}" x="${position.x}" y="${position.y}"/>`).join("\n");
	return [`<xmi:Extension extender="omp-uml-modeler">`, indent(`<layout>\n${indent(nodes, 2)}\n</layout>`, 2), "</xmi:Extension>"].join("\n");
}

function validateLayout(layout: unknown, nodes: Map<string, UmlActivityNode>): void {
	if (layout === null || typeof layout !== "object" || Array.isArray(layout)) throw new Error("layout must be an object keyed by activity node");
	for (const [name, position] of Object.entries(layout)) {
		if (!nodes.has(name)) throw new Error(`layout references unknown activity node "${name}"`);
		if (position === null || typeof position !== "object" || Array.isArray(position) || !("x" in position) || !("y" in position) || typeof position.x !== "number" || typeof position.y !== "number" || !Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0) throw new Error(`layout position for "${name}" must use non-negative finite x and y coordinates`);
	}
}

function canonicalizeLayout(layout: Record<string, UmlNodePosition>): Record<string, UmlNodePosition> {
	return Object.fromEntries(Object.entries(layout).sort(([left], [right]) => compare(left, right)).map(([name, position]) => [name, { x: position.x, y: position.y }]));
}

function isActivityNode(value: unknown): value is UmlActivityNode {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("kind" in value) || !("name" in value)) return false;
	return typeof value.kind === "string" && Object.hasOwn(NODE_XMI_TYPE, value.kind) && typeof value.name === "string";
}

function isActivityEdge(value: unknown): value is UmlActivityEdge {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("source" in value) || !("target" in value)) return false;
	return typeof value.source === "string" && typeof value.target === "string" && (!("guard" in value) || value.guard === undefined || typeof value.guard === "string");
}


function activityNodeName(nodes: Map<string, string>, id: string): string {
	const name = nodes.get(id);
	if (name === undefined) throw new Error(`activity control flow references unsupported node "${id}"`);
	return name;
}

function compareEdges(left: UmlActivityEdge, right: UmlActivityEdge): number {
	const guardComparison = left.guard === undefined ? right.guard === undefined ? 0 : -1 : right.guard === undefined ? 1 : compare(left.guard, right.guard);
	return compare(left.source, right.source) || compare(left.target, right.target) || guardComparison;
}


function compare(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }
function indent(value: string, count: number): string { const prefix = " ".repeat(count); return value.split("\n").map(line => line ? prefix + line : line).join("\n"); }
function xml(value: string): string { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;").replaceAll("\r", "&#13;").replaceAll("\n", "&#10;").replaceAll("\t", "&#9;"); }
function unxml(value: string): string { return value.replace(/&(quot|apos|lt|gt|amp|#9|#10|#13);/g, (_match, entity) => entity === "quot" ? '"' : entity === "apos" ? "'" : entity === "lt" ? "<" : entity === "gt" ? ">" : entity === "#9" ? "\t" : entity === "#10" ? "\n" : entity === "#13" ? "\r" : "&"); }
function readAttr(attributes: string, name: string): string | undefined { const match = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") }="([^"]*)"`).exec(attributes); return match ? unxml(match[1]) : undefined; }
function requiredAttr(attributes: string, name: string): string { const value = readAttr(attributes, name); if (value === undefined) throw new Error(`XMI element has no ${name} attribute`); return value; }
function stableId(value: string): string { return Array.from(value, character => (character.codePointAt(0) ?? 0).toString(16).padStart(6, "0")).join("-"); }
function controlFlowId(index: number, edge: UmlActivityEdge): string { return `control-flow-${index + 1}-${stableId(`${edge.source}\u0000${edge.target}\u0000${edge.guard === undefined ? "absent" : `present\u0000${edge.guard}`}`)}`; }
