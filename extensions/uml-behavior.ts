export type UmlNodePosition = { x: number; y: number };
export type UmlLayout = Record<string, UmlNodePosition>;

export type UmlSequenceParticipant = { kind: "actor" | "lifeline"; name: string };
export type UmlSequenceMessageKind = "sync" | "async" | "reply" | "create" | "delete";
export type UmlSequenceMessage = { kind: UmlSequenceMessageKind; from: string; to: string; name: string };
export type UmlSequenceModel = { diagramType: "sequence"; title: string; participants: UmlSequenceParticipant[]; messages: UmlSequenceMessage[]; layout?: UmlLayout };

export type UmlUseCaseElement = { kind: "actor" | "usecase"; name: string };
export type UmlUseCaseRelationshipKind = "association" | "include" | "extend" | "generalization";
export type UmlUseCaseRelationship = { kind: UmlUseCaseRelationshipKind; source: string; target: string; name?: string };
export type UmlUseCaseModel = { diagramType: "use-case"; title: string; elements: UmlUseCaseElement[]; relationships: UmlUseCaseRelationship[]; layout?: UmlLayout };

export type UmlBehaviorModel = UmlSequenceModel | UmlUseCaseModel;

const UML_NAMESPACE = "http://www.omg.org/spec/UML/20161101";
const XMI_NAMESPACE = "http://www.omg.org/spec/XMI/20131001";
const OWN_FILE_MARKER = "<!-- OMP UML Modeler -->";
const MESSAGE_SORT: Record<UmlSequenceMessageKind, string> = { sync: "synchCall", async: "asynchCall", reply: "reply", create: "createMessage", delete: "deleteMessage" };
const SORT_MESSAGE: Record<string, UmlSequenceMessageKind> = { synchCall: "sync", asynchCall: "async", reply: "reply", createMessage: "create", deleteMessage: "delete" };
const USE_CASE_RELATIONSHIP_ORDER: Record<UmlUseCaseRelationshipKind, number> = { association: 0, include: 1, extend: 2, generalization: 3 };

export function parseBehaviorModelJson(source: string, expectedType: UmlBehaviorModel["diagramType"]): UmlBehaviorModel {
	let value: unknown;
	try { value = JSON.parse(source); } catch { throw new Error("model must be valid JSON"); }
	if (!isUmlBehaviorModel(value) || value.diagramType !== expectedType) throw new Error(`model JSON does not match the supported ${expectedType} UML model shape`);
	return canonicalizeBehaviorModel(value);
}

export function isUmlBehaviorModel(value: unknown): value is UmlBehaviorModel {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("diagramType" in value) || !("title" in value) || typeof value.diagramType !== "string" || typeof value.title !== "string") return false;
	if (value.diagramType === "sequence") return "participants" in value && "messages" in value && Array.isArray(value.participants) && Array.isArray(value.messages) && value.participants.every(isSequenceParticipant) && value.messages.every(isSequenceMessage) && optionalLayout(value);
	if (value.diagramType === "use-case") return "elements" in value && "relationships" in value && Array.isArray(value.elements) && Array.isArray(value.relationships) && value.elements.every(isUseCaseElement) && value.relationships.every(isUseCaseRelationship) && optionalLayout(value);
	return false;
}

export function validateBehaviorModel(model: UmlBehaviorModel): void {
	if (typeof model.title !== "string" || model.title.trim() === "") throw new Error("model title must be a non-empty string");
	if (model.diagramType === "sequence") return validateSequenceModel(model);
	validateUseCaseModel(model);
}

export function canonicalizeBehaviorModel(model: UmlBehaviorModel): UmlBehaviorModel {
	validateBehaviorModel(model);
	if (model.diagramType === "sequence") {
		return {
			diagramType: "sequence",
			title: model.title.trim(),
			participants: model.participants.map(participant => ({ ...participant, name: participant.name.trim() })),
			messages: model.messages.map(message => ({ ...message, from: message.from.trim(), to: message.to.trim(), name: message.name.trim() })),
			...(model.layout ? { layout: canonicalizeLayout(model.layout) } : {}),
		};
	}
	return {
		diagramType: "use-case",
		title: model.title.trim(),
		elements: [...model.elements].map(element => ({ ...element, name: element.name.trim() })).sort((left, right) => elementOrder(left.kind) - elementOrder(right.kind) || compare(left.name, right.name)),
		relationships: [...model.relationships].map(relationship => ({ ...relationship, source: relationship.source.trim(), target: relationship.target.trim(), name: relationship.name?.trim() || undefined })).sort((left, right) => USE_CASE_RELATIONSHIP_ORDER[left.kind] - USE_CASE_RELATIONSHIP_ORDER[right.kind] || compare(useCaseRelationshipKey(left), useCaseRelationshipKey(right))),
		...(model.layout ? { layout: canonicalizeLayout(model.layout) } : {}),
	};
}

export function serializeBehaviorModel(model: UmlBehaviorModel): string {
	const canonical = canonicalizeBehaviorModel(model);
	const body = canonical.diagramType === "sequence" ? serializeSequence(canonical) : serializeUseCase(canonical);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		OWN_FILE_MARKER,
		`<xmi:XMI xmi:version="2.5" xmlns:xmi="${XMI_NAMESPACE}" xmlns:uml="${UML_NAMESPACE}">`,
		`  <uml:Model xmi:id="${modelId(canonical.title)}" name="${xml(canonical.title)}">`,
		indent(body, 4),
		"  </uml:Model>",
		...(canonical.layout ? [indent(serializeLayout(canonical.layout), 2)] : []),
		"</xmi:XMI>",
		"",
	].join("\n");
}

export function parseOwnBehaviorXmi(source: string, expectedType: UmlBehaviorModel["diagramType"]): UmlBehaviorModel {
	if (!source.includes(OWN_FILE_MARKER)) throw new Error("only XMI files created by OMP UML Modeler can be opened");
	if (!source.includes(`xmlns:uml="${UML_NAMESPACE}"`)) throw new Error("XMI does not use the supported UML namespace");
	const modelMatch = /<uml:Model\b([^>]*)>([\s\S]*?)<\/uml:Model>/.exec(source);
	if (!modelMatch) throw new Error("XMI does not contain a UML model");
	const title = requiredAttr(modelMatch[1], "name");
	const body = modelMatch[2];
	const model = expectedType === "sequence" ? parseSequence(title, body, source) : parseUseCase(title, body, source);
	return canonicalizeBehaviorModel(model);
}

function validateSequenceModel(model: UmlSequenceModel): void {
	if (!Array.isArray(model.participants) || model.participants.length === 0) throw new Error("sequence diagram must contain at least one participant");
	if (!Array.isArray(model.messages)) throw new Error("sequence messages must be an array");
	const participants = namedEntries(model.participants, "sequence participant");
	for (const participant of model.participants) if (participant.kind !== "actor" && participant.kind !== "lifeline") throw new Error(`unsupported sequence participant kind "${String(participant.kind)}"`);
	for (const message of model.messages) {
		if (!Object.hasOwn(MESSAGE_SORT, message.kind)) throw new Error(`unsupported sequence message kind "${String(message.kind)}"`);
		if (typeof message.name !== "string" || message.name.trim() === "") throw new Error("sequence message needs a non-empty name");
		if (typeof message.from !== "string" || !participants.has(message.from)) throw new Error(`sequence message references unknown participant "${String(message.from)}"`);
		if (typeof message.to !== "string" || !participants.has(message.to)) throw new Error(`sequence message references unknown participant "${String(message.to)}"`);
	}
	if (model.layout !== undefined) validateLayout(model.layout, participants);
}

function validateUseCaseModel(model: UmlUseCaseModel): void {
	if (!Array.isArray(model.elements) || model.elements.length === 0) throw new Error("use-case diagram must contain at least one element");
	if (!Array.isArray(model.relationships)) throw new Error("use-case relationships must be an array");
	const elements = namedEntries(model.elements, "use-case element");
	for (const element of model.elements) if (element.kind !== "actor" && element.kind !== "usecase") throw new Error(`unsupported use-case element kind "${String(element.kind)}"`);
	const relationships = new Set<string>();
	for (const relationship of model.relationships) {
		if (!Object.hasOwn(USE_CASE_RELATIONSHIP_ORDER, relationship.kind)) throw new Error(`unsupported use-case relationship kind "${String(relationship.kind)}"`);
		const source = elements.get(relationship.source), target = elements.get(relationship.target);
		if (!source) throw new Error(`${relationship.kind} relationship references unknown element "${String(relationship.source)}"`);
		if (!target) throw new Error(`${relationship.kind} relationship references unknown element "${String(relationship.target)}"`);
		if (relationship.source === relationship.target) throw new Error("use-case relationship endpoints must be different");
		if ((relationship.kind === "include" || relationship.kind === "extend") && (source.kind !== "usecase" || target.kind !== "usecase")) throw new Error(`${relationship.kind} requires use-case endpoints`);
		if (relationship.kind === "generalization" && source.kind !== target.kind) throw new Error("generalization requires matching element kinds");
		const key = useCaseRelationshipKey(relationship);
		if (relationships.has(key)) throw new Error(`duplicate ${relationship.kind} relationship`);
		relationships.add(key);
	}
	if (model.layout !== undefined) validateLayout(model.layout, elements);
}

function namedEntries<T extends { name: string }>(entries: T[], label: string): Map<string, T> {
	const result = new Map<string, T>();
	for (const entry of entries) {
		if (typeof entry.name !== "string" || entry.name.trim() === "") throw new Error(`${label} name must be a non-empty string`);
		if (result.has(entry.name.trim())) throw new Error(`duplicate ${label} "${entry.name.trim()}"`);
		result.set(entry.name.trim(), entry);
	}
	return result;
}

function validateLayout(layout: UmlLayout, elements: Map<string, unknown>): void {
	if (layout === null || typeof layout !== "object" || Array.isArray(layout)) throw new Error("layout must be an object keyed by diagram element");
	for (const [name, position] of Object.entries(layout)) {
		if (!elements.has(name)) throw new Error(`layout references unknown element "${name}"`);
		if (position === null || typeof position !== "object" || Array.isArray(position) || !Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0) throw new Error(`layout position for "${name}" must use non-negative finite x and y coordinates`);
	}
}

function serializeSequence(model: UmlSequenceModel): string {
	const actorIds = new Map(model.participants.filter(participant => participant.kind === "actor").map(participant => [participant.name, actorId(participant.name)]));
	const participantIds = new Map(model.participants.map(participant => [participant.name, sequenceParticipantId(participant.name)]));
	const lifelineIds = new Map(model.participants.map(participant => [participant.name, lifelineId(participant.name)]));
	const actors = model.participants.filter(participant => participant.kind === "actor").map(participant => `<packagedElement xmi:type="uml:Actor" xmi:id="${actorIds.get(participant.name)}" name="${xml(participant.name)}"/>`);
	const participants = model.participants.map(participant => `<ownedAttribute xmi:type="uml:Property" xmi:id="${participantIds.get(participant.name)}" name="${xml(participant.name)}"${participant.kind === "actor" ? ` type="${actorIds.get(participant.name)}"` : ""}/>`);
	const lifelines = model.participants.map(participant => `<lifeline xmi:id="${lifelineIds.get(participant.name)}" name="${xml(participant.name)}" represents="${participantIds.get(participant.name)}"/>`);
	const messages = model.messages.flatMap((message, index) => {
		const id = sequenceMessageId(index, message);
		const send = `${id}-send`, receive = `${id}-receive`;
		return [
			`<fragment xmi:type="uml:MessageOccurrenceSpecification" xmi:id="${send}" covered="${lifelineIds.get(message.from)}" message="${id}"/>`,
			`<fragment xmi:type="uml:MessageOccurrenceSpecification" xmi:id="${receive}" covered="${lifelineIds.get(message.to)}" message="${id}"/>`,
			`<message xmi:id="${id}" name="${xml(message.name)}" messageSort="${MESSAGE_SORT[message.kind]}" sendEvent="${send}" receiveEvent="${receive}"/>`,
		];
	});
	return [...actors, `<packagedElement xmi:type="uml:Interaction" xmi:id="${interactionId(model.title)}" name="${xml(model.title)}">`, indent([...participants, ...lifelines, ...messages].join("\n"), 2), "</packagedElement>"].join("\n");
}

function serializeUseCase(model: UmlUseCaseModel): string {
	const ids = new Map(model.elements.map(element => [element.name, useCaseElementId(element.name)]));
	const inline = new Map<string, UmlUseCaseRelationship[]>();
	for (const relationship of model.relationships.filter(relationship => relationship.kind === "generalization")) {
		const entries = inline.get(relationship.source) ?? [];
		entries.push(relationship);
		inline.set(relationship.source, entries);
	}
	const elements = model.elements.map(element => {
		const type = element.kind === "actor" ? "Actor" : "UseCase";
		const body = (inline.get(element.name) ?? []).map(relationship => `<generalization xmi:id="${useCaseRelationshipId(relationship)}" general="${ids.get(relationship.target)}"/>`).join("\n");
		return body ? [`<packagedElement xmi:type="uml:${type}" xmi:id="${ids.get(element.name)}" name="${xml(element.name)}">`, indent(body, 2), "</packagedElement>"].join("\n") : `<packagedElement xmi:type="uml:${type}" xmi:id="${ids.get(element.name)}" name="${xml(element.name)}"/>`;
	});
	const relationships = model.relationships.filter(relationship => relationship.kind !== "generalization").map(relationship => {
		const id = useCaseRelationshipId(relationship), source = ids.get(relationship.source), target = ids.get(relationship.target);
		if (!source || !target) throw new Error("missing use-case relationship endpoint");
		if (relationship.kind === "association") return `<packagedElement xmi:type="uml:Association" xmi:id="${id}" memberEnd="${id}-source ${id}-target"${relationship.name ? ` name="${xml(relationship.name)}"` : ""}><ownedEnd xmi:id="${id}-source" type="${source}"/><ownedEnd xmi:id="${id}-target" type="${target}"/></packagedElement>`;
		if (relationship.kind === "include") return `<packagedElement xmi:type="uml:Include" xmi:id="${id}" includingCase="${source}" addition="${target}"/>`;
		return `<packagedElement xmi:type="uml:Extend" xmi:id="${id}" extendedCase="${target}" extension="${source}"/>`;
	});
	return [...elements, ...relationships].join("\n");
}

function parseSequence(title: string, body: string, source: string): UmlSequenceModel {
	const interaction = /<packagedElement\b([^>]*\bxmi:type="uml:Interaction"[^>]*)>([\s\S]*?)<\/packagedElement>/.exec(body);
	if (!interaction) throw new Error("XMI model contains no UML interaction");
	const actors = new Set([...body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:Actor"[^>]*)\/>/g)].map(match => requiredAttr(match[1], "xmi:id")));
	const properties = new Map<string, { name: string; actor: boolean }>();
	for (const match of interaction[2].matchAll(/<ownedAttribute\b([^>]*)\/>/g)) properties.set(requiredAttr(match[1], "xmi:id"), { name: requiredAttr(match[1], "name"), actor: actors.has(readAttr(match[1], "type") ?? "") });
	const lifelines = new Map<string, string>();
	const participants: UmlSequenceParticipant[] = [];
	for (const match of interaction[2].matchAll(/<lifeline\b([^>]*)\/>/g)) {
		const property = properties.get(requiredAttr(match[1], "represents"));
		if (!property) throw new Error("lifeline represents an unsupported participant");
		const name = requiredAttr(match[1], "name");
		lifelines.set(requiredAttr(match[1], "xmi:id"), name);
		participants.push({ kind: property.actor ? "actor" : "lifeline", name });
	}
	const occurrences = new Map<string, string>();
	for (const match of interaction[2].matchAll(/<fragment\b([^>]*\bxmi:type="uml:MessageOccurrenceSpecification"[^>]*)\/>/g)) occurrences.set(requiredAttr(match[1], "xmi:id"), requiredAttr(match[1], "covered"));
	const messages = [...interaction[2].matchAll(/<message\b([^>]*)\/>/g)].map(match => {
		const attributes = match[1], from = lifelines.get(occurrences.get(requiredAttr(attributes, "sendEvent")) ?? ""), to = lifelines.get(occurrences.get(requiredAttr(attributes, "receiveEvent")) ?? "");
		if (!from || !to) throw new Error("message references an unsupported lifeline");
		const kind = SORT_MESSAGE[readAttr(attributes, "messageSort") ?? "synchCall"];
		if (!kind) throw new Error("message uses an unsupported message sort");
		return { kind, from, to, name: requiredAttr(attributes, "name") };
	});
	return { diagramType: "sequence", title, participants, messages, ...(parseLayout(source) ? { layout: parseLayout(source) } : {}) };
}

function parseUseCase(title: string, body: string, source: string): UmlUseCaseModel {
	const entries = new Map<string, UmlUseCaseElement>();
	const inner = new Map<string, string>();
	for (const match of body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:(Actor|UseCase)"[^>]*)(?<!\/)>([\s\S]*?)<\/packagedElement>/g)) {
		const id = requiredAttr(match[1], "xmi:id");
		entries.set(id, { kind: match[2] === "Actor" ? "actor" : "usecase", name: requiredAttr(match[1], "name") });
		inner.set(id, match[3]);
	}
	for (const match of body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:(Actor|UseCase)"[^>]*)\/>/g)) {
		const id = requiredAttr(match[1], "xmi:id");
		entries.set(id, { kind: match[2] === "Actor" ? "actor" : "usecase", name: requiredAttr(match[1], "name") });
		inner.set(id, "");
	}
	if (entries.size === 0) throw new Error("XMI model contains no actors or use cases");
	const relationships: UmlUseCaseRelationship[] = [];
	for (const [id, element] of entries) for (const match of inner.get(id)?.matchAll(/<generalization\b([^>]*)\/>/g) ?? []) relationships.push({ kind: "generalization", source: element.name, target: useCaseName(entries, requiredAttr(match[1], "general")) });
	for (const match of body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:Association"[^>]*)>([\s\S]*?)<\/packagedElement>/g)) {
		const ends = [...match[2].matchAll(/<ownedEnd\b([^>]*)\/>/g)];
		if (ends.length !== 2) throw new Error("use-case association must have two ends");
		relationships.push({ kind: "association", source: useCaseName(entries, requiredAttr(ends[0][1], "type")), target: useCaseName(entries, requiredAttr(ends[1][1], "type")), name: readAttr(match[1], "name") });
	}
	for (const match of body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:Include"[^>]*)\/>/g)) relationships.push({ kind: "include", source: useCaseName(entries, requiredAttr(match[1], "includingCase")), target: useCaseName(entries, requiredAttr(match[1], "addition")) });
	for (const match of body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:Extend"[^>]*)\/>/g)) relationships.push({ kind: "extend", source: useCaseName(entries, requiredAttr(match[1], "extension")), target: useCaseName(entries, requiredAttr(match[1], "extendedCase")) });
	const layout = parseLayout(source);
	return { diagramType: "use-case", title, elements: [...entries.values()], relationships, ...(layout ? { layout } : {}) };
}

function parseLayout(source: string): UmlLayout | undefined {
	const extension = /<xmi:Extension\b([^>]*)>([\s\S]*?)<\/xmi:Extension>/.exec(source);
	if (!extension || readAttr(extension[1], "extender") !== "omp-uml-modeler") return undefined;
	const layoutMatch = /<layout\b[^>]*>([\s\S]*?)<\/layout>/.exec(extension[2]);
	if (!layoutMatch) return undefined;
	const layout: UmlLayout = {};
	for (const node of layoutMatch[1].matchAll(/<node\b([^>]*)\/>/g)) {
		const name = requiredAttr(node[1], "name");
		if (Object.hasOwn(layout, name)) throw new Error(`layout contains duplicate element "${name}"`);
		layout[name] = { x: Number(requiredAttr(node[1], "x")), y: Number(requiredAttr(node[1], "y")) };
	}
	return layout;
}

function serializeLayout(layout: UmlLayout): string {
	const nodes = Object.entries(layout).sort(([left], [right]) => compare(left, right)).map(([name, position]) => `<node name="${xml(name)}" x="${position.x}" y="${position.y}"/>`).join("\n");
	return [`<xmi:Extension extender="omp-uml-modeler">`, indent(`<layout>\n${indent(nodes, 2)}\n</layout>`, 2), "</xmi:Extension>"].join("\n");
}

function canonicalizeLayout(layout: UmlLayout): UmlLayout { return Object.fromEntries(Object.entries(layout).sort(([left], [right]) => compare(left, right)).map(([name, position]) => [name, { x: position.x, y: position.y }])); }
function isSequenceParticipant(value: unknown): value is UmlSequenceParticipant { return isNamedKind(value, ["actor", "lifeline"]); }
function isSequenceMessage(value: unknown): value is UmlSequenceMessage { return value !== null && typeof value === "object" && !Array.isArray(value) && "kind" in value && "from" in value && "to" in value && "name" in value && typeof value.kind === "string" && typeof value.from === "string" && typeof value.to === "string" && typeof value.name === "string"; }
function isUseCaseElement(value: unknown): value is UmlUseCaseElement { return isNamedKind(value, ["actor", "usecase"]); }
function isUseCaseRelationship(value: unknown): value is UmlUseCaseRelationship { return value !== null && typeof value === "object" && !Array.isArray(value) && "kind" in value && "source" in value && "target" in value && typeof value.kind === "string" && typeof value.source === "string" && typeof value.target === "string" && (!("name" in value) || value.name === undefined || typeof value.name === "string"); }
function isNamedKind(value: unknown, kinds: string[]): value is { kind: string; name: string } { return value !== null && typeof value === "object" && !Array.isArray(value) && "kind" in value && "name" in value && typeof value.kind === "string" && kinds.includes(value.kind) && typeof value.name === "string"; }
function optionalLayout(value: object): boolean { return !("layout" in value) || value.layout === undefined || value.layout !== null && typeof value.layout === "object" && !Array.isArray(value.layout) && Object.values(value.layout).every(position => position !== null && typeof position === "object" && !Array.isArray(position) && "x" in position && "y" in position && typeof position.x === "number" && typeof position.y === "number"); }
function elementOrder(kind: UmlUseCaseElement["kind"]): number { return kind === "actor" ? 0 : 1; }
function useCaseRelationshipKey(relationship: UmlUseCaseRelationship): string { return [relationship.kind, relationship.source, relationship.target, relationship.name ?? ""].join("\u0000"); }
function useCaseName(entries: Map<string, UmlUseCaseElement>, id: string): string { const entry = entries.get(id); if (!entry) throw new Error(`relationship references unsupported use-case element "${id}"`); return entry.name; }
function compare(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }
function indent(value: string, count: number): string { const prefix = " ".repeat(count); return value.split("\n").map(line => line ? prefix + line : line).join("\n"); }
function xml(value: string): string { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;"); }
function unxml(value: string): string { return value.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"); }
function readAttr(attributes: string, name: string): string | undefined { const match = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") }="([^"]*)"`).exec(attributes); return match ? unxml(match[1]) : undefined; }
function requiredAttr(attributes: string, name: string): string { const value = readAttr(attributes, name); if (value === undefined) throw new Error(`XMI element has no ${name} attribute`); return value; }
function stableId(value: string): string { return Array.from(value, character => (character.codePointAt(0) ?? 0).toString(16).padStart(6, "0")).join("-"); }
function modelId(name: string): string { return `model-${stableId(name)}`; }
function actorId(name: string): string { return `actor-${stableId(name)}`; }
function interactionId(name: string): string { return `interaction-${stableId(name)}`; }
function sequenceParticipantId(name: string): string { return `participant-${stableId(name)}`; }
function lifelineId(name: string): string { return `lifeline-${stableId(name)}`; }
function sequenceMessageId(index: number, message: UmlSequenceMessage): string { return `message-${index + 1}-${stableId(`${message.kind}\u0000${message.from}\u0000${message.to}\u0000${message.name}`)}`; }
function useCaseElementId(name: string): string { return `usecase-element-${stableId(name)}`; }
function useCaseRelationshipId(relationship: UmlUseCaseRelationship): string { return `usecase-relationship-${stableId(useCaseRelationshipKey(relationship))}`; }
