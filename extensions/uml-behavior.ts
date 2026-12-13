export type UmlNodePosition = { x: number; y: number };
export type UmlLayout = Record<string, UmlNodePosition>;

export type UmlSequenceParticipant = { kind: "actor" | "lifeline"; name: string };
export type UmlSequenceMessageKind = "sync" | "async" | "reply" | "create" | "delete";
export type UmlSequenceFrameKind = "alt" | "opt" | "loop" | "par";
export type UmlSequenceFrameBounds = { x: number; y: number; width: number; height: number };
export type UmlSequenceMessage = { id: string; kind: UmlSequenceMessageKind; from: string; to: string; name: string };
export type UmlSequenceOperand = { guard: string; messages: UmlSequenceItem[] };
export type UmlSequenceFrame = { id: string; kind: UmlSequenceFrameKind; covered: string[]; bounds?: UmlSequenceFrameBounds; operands: UmlSequenceOperand[] };
export type UmlSequenceItem = UmlSequenceMessage | UmlSequenceFrame;
export type UmlSequenceActivation = { id: string; participant: string; start: string; end: string };
export type UmlSequenceModel = { diagramType: "sequence"; title: string; participants: UmlSequenceParticipant[]; messages: UmlSequenceItem[]; activations: UmlSequenceActivation[]; layout?: UmlLayout };

export type UmlUseCaseElement = { kind: "actor" | "usecase"; name: string };
export type UmlUseCaseRelationshipKind = "association" | "include" | "extend" | "generalization";
export type UmlUseCaseRelationship = { kind: UmlUseCaseRelationshipKind; source: string; target: string; name?: string };
export type UmlUseCaseModel = { diagramType: "use-case"; title: string; elements: UmlUseCaseElement[]; relationships: UmlUseCaseRelationship[]; layout?: UmlLayout };

export type UmlBehaviorModel = UmlSequenceModel | UmlUseCaseModel;

type XmlElement = { name: string; attributes: string; body: string; selfClosing: boolean };
type ParsedSequenceMessage = { value: UmlSequenceMessage; sendEvent: string; receiveEvent: string };
type SequenceOccurrence = { covered: string; message?: string };

const UML_NAMESPACE = "http://www.omg.org/spec/UML/20161101";
const XMI_NAMESPACE = "http://www.omg.org/spec/XMI/20131001";
const OWN_FILE_MARKER = "<!-- OMP UML Modeler -->";
const MESSAGE_SORT: Record<UmlSequenceMessageKind, string> = { sync: "synchCall", async: "asynchCall", reply: "reply", create: "createMessage", delete: "deleteMessage" };
const SORT_MESSAGE: Record<string, UmlSequenceMessageKind> = { synchCall: "sync", asynchCall: "async", reply: "reply", createMessage: "create", deleteMessage: "delete" };
const FRAME_KINDS: readonly UmlSequenceFrameKind[] = ["alt", "opt", "loop", "par"];
const SEQUENCE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const USE_CASE_RELATIONSHIP_ORDER: Record<UmlUseCaseRelationshipKind, number> = { association: 0, include: 1, extend: 2, generalization: 3 };

export function parseBehaviorModelJson(source: string, expectedType: UmlBehaviorModel["diagramType"]): UmlBehaviorModel {
	let value: unknown;
	try { value = JSON.parse(source); } catch { throw new Error("model must be valid JSON"); }
	if (!isUmlBehaviorModel(value) || value.diagramType !== expectedType) throw new Error(`model JSON does not match the supported ${expectedType} UML model shape`);
	return canonicalizeBehaviorModel(value);
}

export function isUmlBehaviorModel(value: unknown): value is UmlBehaviorModel {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("diagramType" in value) || !("title" in value) || typeof value.diagramType !== "string" || typeof value.title !== "string") return false;
	if (value.diagramType === "sequence") return "participants" in value && "messages" in value && Array.isArray(value.participants) && Array.isArray(value.messages) && value.participants.every(isSequenceParticipant) && value.messages.every(isSequenceItem) && optionalSequenceActivations(value) && optionalLayout(value);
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
	if (model.diagramType === "sequence") return canonicalizeSequenceModel(model);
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
	const extension = serializeBehaviorExtension(canonical);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		OWN_FILE_MARKER,
		`<xmi:XMI xmi:version="2.5" xmlns:xmi="${XMI_NAMESPACE}" xmlns:uml="${UML_NAMESPACE}">`,
		`  <uml:Model xmi:id="${modelId(canonical.title)}" name="${xml(canonical.title)}">`,
		indent(body, 4),
		"  </uml:Model>",
		...(extension ? [indent(extension, 2)] : []),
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
	const ids = new Set<string>();
	validateSequenceItems(model.messages, participants, ids);
	const activations = model.activations ?? [];
	if (!Array.isArray(activations)) throw new Error("sequence activations must be an array");
	for (const activation of activations) validateSequenceActivationShape(activation, ids);
	if (model.layout !== undefined) validateLayout(model.layout, participants);
	validateSequenceActivations(canonicalizeSequenceModel(model), participants);
}

function canonicalizeSequenceModel(model: UmlSequenceModel): UmlSequenceModel {
	const assignId = sequenceIdAssigner(model);
	return {
		diagramType: "sequence",
		title: model.title.trim(),
		participants: model.participants.map(participant => ({ ...participant, name: participant.name.trim() })),
		messages: canonicalizeSequenceItems(model.messages, assignId),
		activations: (model.activations ?? []).map(activation => ({ id: assignId(activation, "activation"), participant: activation.participant.trim(), start: activation.start.trim(), end: activation.end.trim() })),
		...(model.layout ? { layout: canonicalizeLayout(model.layout) } : {}),
	};
}

function validateSequenceItems(items: UmlSequenceItem[], participants: Map<string, UmlSequenceParticipant>, ids: Set<string>): void {
	for (const item of items) {
		if (item === null || typeof item !== "object" || Array.isArray(item) || !("kind" in item) || typeof item.kind !== "string") throw new Error("sequence item must be a message or frame");
		if (isSequenceFrameKind(item.kind)) validateSequenceFrame(item as UmlSequenceFrame, participants, ids);
		else validateSequenceMessage(item as UmlSequenceMessage, participants, ids);
	}
}

function validateSequenceMessage(message: UmlSequenceMessage, participants: Map<string, UmlSequenceParticipant>, ids: Set<string>): void {
	validateOptionalSequenceId(message, "sequence message", ids);
	if (!Object.hasOwn(MESSAGE_SORT, message.kind)) throw new Error(`unsupported sequence message kind "${String(message.kind)}"`);
	if (typeof message.name !== "string" || message.name.trim() === "") throw new Error("sequence message needs a non-empty name");
	if (typeof message.from !== "string" || !participants.has(message.from)) throw new Error(`sequence message references unknown participant "${String(message.from)}"`);
	if (typeof message.to !== "string" || !participants.has(message.to)) throw new Error(`sequence message references unknown participant "${String(message.to)}"`);
}

function validateSequenceFrame(frame: UmlSequenceFrame, participants: Map<string, UmlSequenceParticipant>, ids: Set<string>): void {
	validateOptionalSequenceId(frame, "sequence frame", ids);
	if (!isSequenceFrameKind(frame.kind)) throw new Error(`unsupported sequence frame kind "${String(frame.kind)}"`);
	if (!Array.isArray(frame.covered) || frame.covered.length === 0) throw new Error("sequence frame must cover at least one participant");
	const covered = new Set<string>();
	for (const name of frame.covered) {
		if (typeof name !== "string" || !participants.has(name)) throw new Error(`sequence frame references unknown participant "${String(name)}"`);
		if (covered.has(name)) throw new Error(`sequence frame covers participant "${name}" more than once`);
		covered.add(name);
	}
	if (frame.bounds !== undefined) validateSequenceFrameBounds(frame.bounds);
	if (!Array.isArray(frame.operands)) throw new Error("sequence frame operands must be an array");
	for (const operand of frame.operands) {
		if (!isSequenceOperand(operand)) throw new Error("sequence frame operand needs a guard and messages");
	}
	const guards = frame.operands.map(operand => operand.guard.trim());
	if (frame.kind === "alt") {
		if (frame.operands.length < 2) throw new Error("alt frame needs a conditional and else operand");
		const elseIndices = guards.flatMap((guard, index) => guard === "else" ? [index] : []);
		if (elseIndices.length !== 1 || elseIndices[0] !== frame.operands.length - 1) throw new Error("alt frame needs one final else operand");
		if (guards.slice(0, -1).some(guard => guard === "")) throw new Error("alt frame conditional operands need non-empty guards");
	}
	if ((frame.kind === "opt" || frame.kind === "loop") && (frame.operands.length !== 1 || guards[0] === "")) throw new Error(`${frame.kind} frame needs one non-empty guard`);
	if (frame.kind === "par" && frame.operands.length < 2) throw new Error("par frame needs at least two operands");
	for (const operand of frame.operands) validateSequenceItems(operand.messages, participants, ids);
	for (const message of flattenSequenceMessages(frame.operands.flatMap(operand => operand.messages))) {
		if (!covered.has(message.from) || !covered.has(message.to)) throw new Error("sequence frame coverage must include every nested message endpoint");
	}
}

function validateSequenceFrameBounds(bounds: UmlSequenceFrameBounds): void {
	if (bounds === null || typeof bounds !== "object" || Array.isArray(bounds) || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.x < 0 || bounds.y < 0 || bounds.width <= 0 || bounds.height <= 0) throw new Error("sequence frame bounds must use non-negative finite x and y with positive finite width and height");
}

function validateSequenceActivationShape(activation: UmlSequenceActivation, ids: Set<string>): void {
	if (activation === null || typeof activation !== "object" || Array.isArray(activation)) throw new Error("sequence activation must be an object");
	validateOptionalSequenceId(activation, "sequence activation", ids);
	if (typeof activation.participant !== "string" || typeof activation.start !== "string" || typeof activation.end !== "string") throw new Error("sequence activation needs participant, start, and end message ids");
}

function validateSequenceActivations(model: UmlSequenceModel, participants: Map<string, UmlSequenceParticipant>): void {
	const messages = flattenSequenceMessages(model.messages);
	const index = new Map(messages.map((message, position) => [message.id, position]));
	const byId = new Map(messages.map(message => [message.id, message]));
	const ids = new Set([...messages.map(message => message.id), ...flattenSequenceFrames(model.messages).map(frame => frame.id)]);
	for (const activation of model.activations) {
		if (!SEQUENCE_IDENTIFIER.test(activation.id)) throw new Error(`invalid sequence activation id "${activation.id}"`);
		if (ids.has(activation.id)) throw new Error(`duplicate sequence item id "${activation.id}"`);
		ids.add(activation.id);
		if (!participants.has(activation.participant)) throw new Error(`sequence activation references unknown participant "${activation.participant}"`);
		const start = byId.get(activation.start), end = byId.get(activation.end);
		if (!start) throw new Error(`sequence activation references unknown start message "${activation.start}"`);
		if (!end) throw new Error(`sequence activation references unknown end message "${activation.end}"`);
		if (start.from !== activation.participant && start.to !== activation.participant) throw new Error(`sequence activation start message "${activation.start}" does not touch participant "${activation.participant}"`);
		if (end.from !== activation.participant && end.to !== activation.participant) throw new Error(`sequence activation end message "${activation.end}" does not touch participant "${activation.participant}"`);
		if (index.get(activation.start)! > index.get(activation.end)!) throw new Error("sequence activation must end after it starts");
	}
}

function validateOptionalSequenceId(value: { id?: unknown }, label: string, ids: Set<string>): void {
	if (value.id === undefined) return;
	if (typeof value.id !== "string" || !SEQUENCE_IDENTIFIER.test(value.id)) throw new Error(`${label} id must match ${SEQUENCE_IDENTIFIER}`);
	if (ids.has(value.id)) throw new Error(`duplicate sequence item id "${value.id}"`);
	ids.add(value.id);
}

function canonicalizeSequenceItems(items: UmlSequenceItem[], assignId: (value: { id?: unknown }, prefix: string) => string): UmlSequenceItem[] {
	return items.map(item => {
		if (isSequenceFrame(item)) return {
			id: assignId(item, "frame"),
			kind: item.kind,
			covered: item.covered.map(name => name.trim()),
			...(item.bounds ? { bounds: { ...item.bounds } } : {}),
			operands: item.operands.map(operand => ({ guard: operand.guard.trim(), messages: canonicalizeSequenceItems(operand.messages, assignId) })),
		};
		return { id: assignId(item, "message"), kind: item.kind, from: item.from.trim(), to: item.to.trim(), name: item.name.trim() };
	});
}

function sequenceIdAssigner(model: UmlSequenceModel): (value: { id?: unknown }, prefix: string) => string {
	const used = new Set<string>();
	const reserve = (value: { id?: unknown }) => { if (typeof value.id === "string") used.add(value.id); };
	const collectItems = (items: UmlSequenceItem[]) => {
		for (const item of items) {
			reserve(item);
			if (isSequenceFrame(item)) for (const operand of item.operands) collectItems(operand.messages);
		}
	};
	collectItems(model.messages);
	for (const activation of model.activations ?? []) reserve(activation);
	const next = new Map<string, number>();
	return (value, prefix) => {
		if (typeof value.id === "string") return value.id;
		let index = next.get(prefix) ?? 1;
		while (used.has(`${prefix}-${index}`)) index++;
		const id = `${prefix}-${index}`;
		next.set(prefix, index + 1);
		used.add(id);
		return id;
	};
}

function flattenSequenceMessages(items: UmlSequenceItem[]): UmlSequenceMessage[] {
	const result: UmlSequenceMessage[] = [];
	for (const item of items) {
		if (isSequenceFrame(item)) for (const operand of item.operands) result.push(...flattenSequenceMessages(operand.messages));
		else result.push(item);
	}
	return result;
}

function flattenSequenceFrames(items: UmlSequenceItem[]): UmlSequenceFrame[] {
	const result: UmlSequenceFrame[] = [];
	for (const item of items) if (isSequenceFrame(item)) {
		result.push(item);
		for (const operand of item.operands) result.push(...flattenSequenceFrames(operand.messages));
	}
	return result;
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
	const messages = flattenSequenceMessages(model.messages);
	const messageById = new Map(messages.map(message => [message.id, message]));
	const fragments = serializeSequenceItems(model.messages, lifelineIds);
	const declarations = messages.map(message => serializeSequenceMessage(message));
	const activations = model.activations.map(activation => serializeSequenceActivation(activation, lifelineIds, messageById));
	return [...actors, `<packagedElement xmi:type="uml:Interaction" xmi:id="${interactionId(model.title)}" name="${xml(model.title)}">`, indent([...participants, ...lifelines, ...fragments, ...declarations, ...activations].join("\n"), 2), "</packagedElement>"].join("\n");
}

function serializeSequenceItems(items: UmlSequenceItem[], lifelineIds: Map<string, string>): string[] {
	return items.map(item => {
		if (isSequenceFrame(item)) {
			const operands = item.operands.map((operand, index) => {
				const operandId = sequenceOperandId(item, index);
				const content = [
					`<guard xmi:type="uml:InteractionConstraint" xmi:id="${operandId}-guard"><specification xmi:type="uml:LiteralString" xmi:id="${operandId}-guard-specification" value="${xml(operand.guard)}"/></guard>`,
					...serializeSequenceItems(operand.messages, lifelineIds),
				].join("\n");
				return `<operand xmi:type="uml:InteractionOperand" xmi:id="${operandId}">\n${indent(content, 2)}\n</operand>`;
			}).join("\n");
			const covered = item.covered.map(name => lifelineIds.get(name)!).join(" ");
			return `<fragment xmi:type="uml:CombinedFragment" xmi:id="${sequenceFrameId(item)}" interactionOperator="${item.kind}" covered="${covered}">\n${indent(operands, 2)}\n</fragment>`;
		}
		const id = sequenceMessageId(item);
		return `<fragment xmi:type="uml:MessageOccurrenceSpecification" xmi:id="${id}-send" covered="${lifelineIds.get(item.from)}" message="${id}"/>\n<fragment xmi:type="uml:MessageOccurrenceSpecification" xmi:id="${id}-receive" covered="${lifelineIds.get(item.to)}" message="${id}"/>`;
	});
}

function serializeSequenceMessage(message: UmlSequenceMessage): string {
	const id = sequenceMessageId(message);
	return `<message xmi:id="${id}" name="${xml(message.name)}" messageSort="${MESSAGE_SORT[message.kind]}" sendEvent="${id}-send" receiveEvent="${id}-receive"/>`;
}

function serializeSequenceActivation(activation: UmlSequenceActivation, lifelineIds: Map<string, string>, messages: Map<string, UmlSequenceMessage>): string {
	const start = messages.get(activation.start)!;
	const end = messages.get(activation.end)!;
	return `<fragment xmi:type="uml:BehaviorExecutionSpecification" xmi:id="${sequenceActivationId(activation)}" covered="${lifelineIds.get(activation.participant)}" start="${sequenceEventId(start, activation.participant)}" finish="${sequenceEventId(end, activation.participant)}"/>`;
}

function sequenceEventId(message: UmlSequenceMessage, participant: string): string {
	const id = sequenceMessageId(message);
	return participant === message.to ? `${id}-receive` : `${id}-send`;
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
	const modelElements = directXmlElements(body);
	const actors = new Set(modelElements.filter(element => element.name === "packagedElement" && readAttr(element.attributes, "xmi:type") === "uml:Actor").map(element => requiredAttr(element.attributes, "xmi:id")));
	const interactionElements = directXmlElements(interaction[2]);
	const properties = new Map<string, { name: string; actor: boolean }>();
	for (const element of interactionElements.filter(element => element.name === "ownedAttribute")) properties.set(requiredAttr(element.attributes, "xmi:id"), { name: requiredAttr(element.attributes, "name"), actor: actors.has(readAttr(element.attributes, "type") ?? "") });
	const lifelines = new Map<string, string>();
	const participants: UmlSequenceParticipant[] = [];
	for (const element of interactionElements.filter(element => element.name === "lifeline")) {
		const property = properties.get(requiredAttr(element.attributes, "represents"));
		if (!property) throw new Error("lifeline represents an unsupported participant");
		const name = requiredAttr(element.attributes, "name");
		lifelines.set(requiredAttr(element.attributes, "xmi:id"), name);
		participants.push({ kind: property.actor ? "actor" : "lifeline", name });
	}
	const occurrences = new Map<string, SequenceOccurrence>();
	collectSequenceOccurrences(interactionElements, occurrences);
	const messages = new Map<string, ParsedSequenceMessage>();
	for (const element of interactionElements.filter(element => element.name === "message")) {
		const attributes = element.attributes;
		const id = requiredAttr(attributes, "xmi:id");
		const sendEvent = requiredAttr(attributes, "sendEvent"), receiveEvent = requiredAttr(attributes, "receiveEvent");
		const from = lifelines.get(occurrences.get(sendEvent)?.covered ?? ""), to = lifelines.get(occurrences.get(receiveEvent)?.covered ?? "");
		if (!from || !to) throw new Error("message references an unsupported lifeline");
		const kind = SORT_MESSAGE[readAttr(attributes, "messageSort") ?? "synchCall"];
		if (!kind) throw new Error("message uses an unsupported message sort");
		if (messages.has(id)) throw new Error(`XMI contains duplicate message "${id}"`);
		const logicalId = sequenceLogicalId(id, "sequence-message-");
		messages.set(id, { value: { ...(logicalId ? { id: logicalId } : {}), kind, from, to, name: requiredAttr(attributes, "name") } as UmlSequenceMessage, sendEvent, receiveEvent });
	}
	const metadata = parseSequenceMetadata(source);
	const emitted = new Set<string>();
	const sequenceItems = parseSequenceItems(interactionElements, messages, metadata.bounds, emitted, lifelines);
	if (emitted.size !== messages.size) throw new Error("message references an unsupported interaction fragment");
	const activationMetadata = metadata.activations.length ? metadata.activations : parseSequenceActivations(interactionElements, lifelines, occurrences, messages);
	const layout = parseLayout(source);
	return { diagramType: "sequence", title, participants, messages: sequenceItems, activations: activationMetadata, ...(layout ? { layout } : {}) };
}

function collectSequenceOccurrences(elements: XmlElement[], occurrences: Map<string, SequenceOccurrence>): void {
	for (const element of elements) {
		if (element.name === "fragment" && readAttr(element.attributes, "xmi:type") === "uml:MessageOccurrenceSpecification") {
			const id = requiredAttr(element.attributes, "xmi:id");
			if (occurrences.has(id)) throw new Error(`XMI contains duplicate message occurrence "${id}"`);
			occurrences.set(id, { covered: requiredAttr(element.attributes, "covered"), message: readAttr(element.attributes, "message") });
		}
		if (!element.selfClosing) collectSequenceOccurrences(directXmlElements(element.body), occurrences);
	}
}

function parseSequenceItems(elements: XmlElement[], messages: Map<string, ParsedSequenceMessage>, bounds: Map<string, UmlSequenceFrameBounds>, emitted: Set<string>, lifelines: Map<string, string>): UmlSequenceItem[] {
	const result: UmlSequenceItem[] = [];
	for (const element of elements) {
		if (element.name !== "fragment") continue;
		const type = readAttr(element.attributes, "xmi:type");
		if (type === "uml:MessageOccurrenceSpecification") {
			const occurrenceId = requiredAttr(element.attributes, "xmi:id");
			const messageId = requiredAttr(element.attributes, "message");
			const message = messages.get(messageId);
			if (!message) throw new Error(`message occurrence references unsupported message "${messageId}"`);
			if (message.sendEvent === occurrenceId) {
				if (emitted.has(messageId)) throw new Error(`message "${messageId}" has multiple send occurrences`);
				emitted.add(messageId);
				result.push(message.value);
			}
			continue;
		}
		if (type === "uml:CombinedFragment") result.push(parseSequenceFrame(element, messages, bounds, emitted, lifelines));
	}
	return result;
}

function parseSequenceFrame(element: XmlElement, messages: Map<string, ParsedSequenceMessage>, bounds: Map<string, UmlSequenceFrameBounds>, emitted: Set<string>, lifelines: Map<string, string>): UmlSequenceFrame {
	const operator = readAttr(element.attributes, "interactionOperator");
	if (!operator || !isSequenceFrameKind(operator)) throw new Error(`XMI uses an unsupported combined-fragment operator "${String(operator)}"`);
	const rawId = requiredAttr(element.attributes, "xmi:id");
	const id = sequenceLogicalId(rawId, "sequence-frame-");
	const covered = requiredAttr(element.attributes, "covered").split(/\s+/).filter(Boolean).map(lifeline => {
		const name = lifelines.get(lifeline);
		if (!name) throw new Error("combined fragment references an unsupported lifeline");
		return name;
	});
	const operands = directXmlElements(element.body).filter(child => child.name === "operand").map(operand => parseSequenceOperand(operand, messages, bounds, emitted, lifelines));
	return {
		...(id ? { id } : {}),
		kind: operator,
		covered,
		...(id && bounds.has(id) ? { bounds: bounds.get(id)! } : {}),
		operands,
	} as UmlSequenceFrame;
}

function parseSequenceOperand(element: XmlElement, messages: Map<string, ParsedSequenceMessage>, bounds: Map<string, UmlSequenceFrameBounds>, emitted: Set<string>, lifelines: Map<string, string>): UmlSequenceOperand {
	const children = directXmlElements(element.body);
	const guard = children.find(child => child.name === "guard");
	const specification = guard ? directXmlElements(guard.body).find(child => child.name === "specification") : undefined;
	return { guard: specification ? readAttr(specification.attributes, "value") ?? "" : "", messages: parseSequenceItems(children, messages, bounds, emitted, lifelines) };
}

function parseSequenceActivations(elements: XmlElement[], lifelines: Map<string, string>, occurrences: Map<string, SequenceOccurrence>, messages: Map<string, ParsedSequenceMessage>): UmlSequenceActivation[] {
	const result: UmlSequenceActivation[] = [];
	for (const element of elements) {
		if (element.name !== "fragment" || readAttr(element.attributes, "xmi:type") !== "uml:BehaviorExecutionSpecification") continue;
		const id = sequenceLogicalId(requiredAttr(element.attributes, "xmi:id"), "sequence-activation-");
		if (!id) continue;
		const participant = lifelines.get(requiredAttr(element.attributes, "covered"));
		const startMessage = messages.get(occurrences.get(requiredAttr(element.attributes, "start"))?.message ?? "")?.value.id;
		const endMessage = messages.get(occurrences.get(requiredAttr(element.attributes, "finish"))?.message ?? "")?.value.id;
		if (!participant || !startMessage || !endMessage) throw new Error("activation references an unsupported lifeline or message");
		result.push({ id, participant, start: startMessage, end: endMessage });
	}
	return result;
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

function parseSequenceMetadata(source: string): { bounds: Map<string, UmlSequenceFrameBounds>; activations: UmlSequenceActivation[] } {
	const extension = /<xmi:Extension\b([^>]*)>([\s\S]*?)<\/xmi:Extension>/.exec(source);
	if (!extension || readAttr(extension[1], "extender") !== "omp-uml-modeler") return { bounds: new Map(), activations: [] };
	const sequence = directXmlElements(extension[2]).find(element => element.name === "sequence");
	if (!sequence) return { bounds: new Map(), activations: [] };
	const bounds = new Map<string, UmlSequenceFrameBounds>();
	const activations: UmlSequenceActivation[] = [];
	for (const element of directXmlElements(sequence.body)) {
		if (element.name === "frame") {
			const id = requiredAttr(element.attributes, "id");
			if (bounds.has(id)) throw new Error(`sequence metadata contains duplicate frame "${id}"`);
			bounds.set(id, { x: Number(requiredAttr(element.attributes, "x")), y: Number(requiredAttr(element.attributes, "y")), width: Number(requiredAttr(element.attributes, "width")), height: Number(requiredAttr(element.attributes, "height")) });
		}
		if (element.name === "activation") activations.push({ id: requiredAttr(element.attributes, "id"), participant: requiredAttr(element.attributes, "participant"), start: requiredAttr(element.attributes, "start"), end: requiredAttr(element.attributes, "end") });
	}
	return { bounds, activations };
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

function serializeBehaviorExtension(model: UmlBehaviorModel): string | undefined {
	const contents = [
		...(model.layout ? [serializeLayoutContent(model.layout)] : []),
		...(model.diagramType === "sequence" ? [serializeSequenceMetadata(model)].filter((value): value is string => value !== undefined) : []),
	];
	return contents.length ? [`<xmi:Extension extender="omp-uml-modeler">`, indent(contents.join("\n"), 2), "</xmi:Extension>"].join("\n") : undefined;
}

function serializeSequenceMetadata(model: UmlSequenceModel): string | undefined {
	const frames = flattenSequenceFrames(model.messages).filter(frame => frame.bounds !== undefined);
	if (frames.length === 0 && model.activations.length === 0) return undefined;
	const entries = [
		...frames.map(frame => `<frame id="${xml(frame.id)}" x="${frame.bounds!.x}" y="${frame.bounds!.y}" width="${frame.bounds!.width}" height="${frame.bounds!.height}"/>`),
		...model.activations.map(activation => `<activation id="${xml(activation.id)}" participant="${xml(activation.participant)}" start="${xml(activation.start)}" end="${xml(activation.end)}"/>`),
	];
	return `<sequence>\n${indent(entries.join("\n"), 2)}\n</sequence>`;
}

function serializeLayoutContent(layout: UmlLayout): string {
	const nodes = Object.entries(layout).sort(([left], [right]) => compare(left, right)).map(([name, position]) => `<node name="${xml(name)}" x="${position.x}" y="${position.y}"/>`).join("\n");
	return `<layout>\n${indent(nodes, 2)}\n</layout>`;
}

function directXmlElements(source: string): XmlElement[] {
	const result: XmlElement[] = [];
	let offset = 0;
	while (offset < source.length) {
		const start = source.indexOf("<", offset);
		if (start < 0) break;
		if (source.startsWith("<!--", start)) {
			const end = source.indexOf("-->", start + 4);
			offset = end < 0 ? source.length : end + 3;
			continue;
		}
		const opening = readXmlOpening(source, start);
		if (!opening) {
			const end = source.indexOf(">", start);
			offset = end < 0 ? source.length : end + 1;
			continue;
		}
		if (opening.selfClosing) {
			result.push({ name: opening.name, attributes: opening.attributes, body: "", selfClosing: true });
			offset = opening.end;
			continue;
		}
		const closing = findXmlClosing(source, opening.name, opening.end);
		if (!closing) throw new Error(`XMI element <${opening.name}> has no closing tag`);
		result.push({ name: opening.name, attributes: opening.attributes, body: source.slice(opening.end, closing.start), selfClosing: false });
		offset = closing.end;
	}
	return result;
}

function readXmlOpening(source: string, start: number): { name: string; attributes: string; selfClosing: boolean; end: number } | undefined {
	if (source[start + 1] === "/" || source[start + 1] === "?" || source[start + 1] === "!") return undefined;
	const end = source.indexOf(">", start);
	if (end < 0) return undefined;
	const text = source.slice(start, end + 1);
	const match = /^<([A-Za-z_][\w:.-]*)([\s\S]*?)>$/.exec(text);
	if (!match) return undefined;
	const selfClosing = /\/\s*>$/.test(text);
	return { name: match[1], attributes: selfClosing ? match[2].replace(/\/\s*$/, "") : match[2], selfClosing, end: end + 1 };
}

function findXmlClosing(source: string, name: string, offset: number): { start: number; end: number } | undefined {
	const tags = /<\/?([A-Za-z_][\w:.-]*)(?:\s[^<>]*?)?\/?>/g;
	tags.lastIndex = offset;
	let depth = 1;
	for (let match; (match = tags.exec(source));) {
		if (match[1] !== name) continue;
		const closing = match[0].startsWith("</");
		if (closing) {
			depth--;
			if (depth === 0) return { start: match.index, end: tags.lastIndex };
		} else if (!/\/\s*>$/.test(match[0])) depth++;
	}
	return undefined;
}

function canonicalizeLayout(layout: UmlLayout): UmlLayout { return Object.fromEntries(Object.entries(layout).sort(([left], [right]) => compare(left, right)).map(([name, position]) => [name, { x: position.x, y: position.y }])); }
function isSequenceParticipant(value: unknown): value is UmlSequenceParticipant { return isNamedKind(value, ["actor", "lifeline"]); }
function isSequenceMessage(value: unknown): value is UmlSequenceMessage { return value !== null && typeof value === "object" && !Array.isArray(value) && "kind" in value && "from" in value && "to" in value && "name" in value && typeof value.kind === "string" && typeof value.from === "string" && typeof value.to === "string" && typeof value.name === "string" && (!("id" in value) || value.id === undefined || typeof value.id === "string"); }
function isSequenceFrame(value: unknown): value is UmlSequenceFrame { return value !== null && typeof value === "object" && !Array.isArray(value) && "kind" in value && isSequenceFrameKind(value.kind) && "covered" in value && Array.isArray(value.covered) && value.covered.every(name => typeof name === "string") && "operands" in value && Array.isArray(value.operands) && value.operands.every(isSequenceOperand) && (!("id" in value) || value.id === undefined || typeof value.id === "string") && optionalSequenceBounds(value); }
function isSequenceOperand(value: unknown): value is UmlSequenceOperand { return value !== null && typeof value === "object" && !Array.isArray(value) && "guard" in value && typeof value.guard === "string" && "messages" in value && Array.isArray(value.messages) && value.messages.every(isSequenceItem); }
function isSequenceItem(value: unknown): value is UmlSequenceItem { return isSequenceFrame(value) || isSequenceMessage(value); }
function isSequenceFrameKind(value: string): value is UmlSequenceFrameKind { return (FRAME_KINDS as readonly string[]).includes(value); }
function optionalSequenceBounds(value: object): boolean { return !("bounds" in value) || value.bounds === undefined || value.bounds !== null && typeof value.bounds === "object" && !Array.isArray(value.bounds) && "x" in value.bounds && "y" in value.bounds && "width" in value.bounds && "height" in value.bounds && typeof value.bounds.x === "number" && typeof value.bounds.y === "number" && typeof value.bounds.width === "number" && typeof value.bounds.height === "number"; }
function optionalSequenceActivations(value: object): boolean { return !("activations" in value) || value.activations === undefined || Array.isArray(value.activations) && value.activations.every(isSequenceActivation); }
function isSequenceActivation(value: unknown): value is UmlSequenceActivation { return value !== null && typeof value === "object" && !Array.isArray(value) && "participant" in value && "start" in value && "end" in value && typeof value.participant === "string" && typeof value.start === "string" && typeof value.end === "string" && (!("id" in value) || value.id === undefined || typeof value.id === "string"); }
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
function sequenceMessageId(message: UmlSequenceMessage): string { return `sequence-message-${message.id}`; }
function sequenceFrameId(frame: UmlSequenceFrame): string { return `sequence-frame-${frame.id}`; }
function sequenceOperandId(frame: UmlSequenceFrame, index: number): string { return `${sequenceFrameId(frame)}-operand-${index + 1}`; }
function sequenceActivationId(activation: UmlSequenceActivation): string { return `sequence-activation-${activation.id}`; }
function sequenceLogicalId(id: string, prefix: string): string | undefined { const value = id.startsWith(prefix) ? id.slice(prefix.length) : undefined; return value || undefined; }
function useCaseElementId(name: string): string { return `usecase-element-${stableId(name)}`; }
function useCaseRelationshipId(relationship: UmlUseCaseRelationship): string { return `usecase-relationship-${stableId(useCaseRelationshipKey(relationship))}`; }
