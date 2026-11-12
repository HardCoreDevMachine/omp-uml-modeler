import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

export type UmlVisibility = "public" | "protected" | "private" | "package";
export type UmlElementKind = "class" | "interface" | "enumeration";
export type UmlRelationshipKind = "generalization" | "realization" | "association" | "aggregation" | "composition" | "dependency";
export type UmlAttribute = { name: string; type: string; visibility: UmlVisibility; multiplicity?: string; isStatic?: boolean; isReadOnly?: boolean };
export type UmlParameter = { name: string; type: string; direction?: "in" | "out" | "inout" };
export type UmlOperation = { name: string; visibility: UmlVisibility; parameters: UmlParameter[]; returnType?: string; isStatic?: boolean };
export type UmlClassifier = { kind: "class" | "interface"; name: string; visibility: UmlVisibility; attributes: UmlAttribute[]; operations: UmlOperation[] };
export type UmlEnumeration = { kind: "enumeration"; name: string; visibility: UmlVisibility; literals: string[] };
export type UmlElement = UmlClassifier | UmlEnumeration;
export type UmlRelationship = { kind: UmlRelationshipKind; source: string; target: string; name?: string; sourceMultiplicity?: string; targetMultiplicity?: string };
export type UmlComment = { id: string; body: string; annotatedElements?: string[] };
export type UmlNodePosition = { x: number; y: number };
export type UmlLayout = Record<string, UmlNodePosition>;
export type UmlModel = { title: string; elements: UmlElement[]; relationships: UmlRelationship[]; comments?: UmlComment[]; layout?: UmlLayout };

type XmlElement = { id: string; element: UmlElement; body: string };
type EditorSession = { token: string; filePath: string; model: UmlModel; confirmed: boolean; pi: ExtensionAPI };
type LocalHttpServer = Bun.Server;

const UML_NAMESPACE = "http://www.omg.org/spec/UML/20161101";
const XMI_NAMESPACE = "http://www.omg.org/spec/XMI/20131001";
const OWN_FILE_MARKER = "<!-- OMP UML Modeler -->";
const VISIBILITIES: Record<UmlVisibility, true> = { public: true, protected: true, private: true, package: true };
const RELATIONSHIP_KINDS: Record<UmlRelationshipKind, true> = {
	generalization: true,
	realization: true,
	association: true,
	aggregation: true,
	composition: true,
	dependency: true,
};
const ELEMENT_ORDER: Record<UmlElementKind, number> = { class: 0, interface: 1, enumeration: 2 };
const RELATIONSHIP_ORDER: Record<UmlRelationshipKind, number> = {
	generalization: 0,
	realization: 1,
	association: 2,
	aggregation: 3,
	composition: 4,
	dependency: 5,
};

export function validateUmlModel(model: UmlModel): void {
	if (typeof model.title !== "string" || model.title.trim() === "") throw new Error("model title must be a non-empty string");
	if (!Array.isArray(model.elements) || model.elements.length === 0) throw new Error("model must contain at least one element");
	if (!Array.isArray(model.relationships)) throw new Error("relationships must be an array");
	const elements = new Map<string, UmlElement>();
	for (const element of model.elements) {
		if (typeof element.name !== "string" || element.name.trim() === "") throw new Error("element name must be a non-empty string");
		if (elements.has(element.name)) throw new Error(`duplicate element "${element.name}"`);
		assertVisibility(element.visibility, `element "${element.name}" visibility`);
		validateElement(element);
		elements.set(element.name, element);
	}
	const relationships = new Set<string>();
	for (const relationship of model.relationships) {
		validateRelationship(relationship, elements);
		const key = relationshipKey(relationship);
		if (relationships.has(key)) throw new Error(`duplicate ${relationship.kind} relationship`);
		relationships.add(key);
	}
	const comments = validateComments(model.comments, elements);
	if (model.layout !== undefined) validateLayout(model.layout, elements, comments);
}

export function canonicalizeUmlModel(model: UmlModel): UmlModel {
	validateUmlModel(model);
	const elements = model.elements.map(canonicalizeElement).sort((a, b) => ELEMENT_ORDER[a.kind] - ELEMENT_ORDER[b.kind] || compare(a.name, b.name));
	const relationships = model.relationships.map(canonicalizeRelationship).sort((a, b) => RELATIONSHIP_ORDER[a.kind] - RELATIONSHIP_ORDER[b.kind] || compare(relationshipKey(a), relationshipKey(b)));
	const comments = model.comments?.map(canonicalizeComment).sort((a, b) => compare(a.id, b.id));
	const canonical = { title: model.title.trim(), elements, relationships, ...(comments?.length ? { comments } : {}) };
	return model.layout ? { ...canonical, layout: canonicalizeLayout(model.layout) } : canonical;
}

export function serializeUmlModel(model: UmlModel): string {
	const canonical = canonicalizeUmlModel(model);
	const ids = new Map(canonical.elements.map(element => [element.name, elementId(element.name)]));
	const primitives = primitiveTypes(canonical, ids);
	const relationships = new Map(canonical.relationships.map(relationship => [relationshipKey(relationship), relationshipId(relationship)]));
	const inline = new Map<string, UmlRelationship[]>();
	for (const relationship of canonical.relationships) {
		if (relationship.kind === "generalization" || relationship.kind === "realization") {
			const list = inline.get(relationship.source) ?? [];
			list.push(relationship);
			inline.set(relationship.source, list);
		}
	}
	const body = [
		...primitives.map(type => `<packagedElement xmi:type="uml:PrimitiveType" xmi:id="${primitiveId(type)}" name="${xml(type)}"/>`),
		...canonical.elements.map(element => serializeElement(element, ids, inline.get(element.name) ?? [], relationships)),
		...canonical.relationships.filter(relationship => relationship.kind !== "generalization" && relationship.kind !== "realization").map(relationship => serializeRelationship(relationship, ids, relationships)),
		...(canonical.comments ?? []).map(comment => serializeComment(comment, ids)),
	].join("\n");
	const layout = serializeLayout(canonical.layout);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		OWN_FILE_MARKER,
		`<xmi:XMI xmi:version="2.5" xmlns:xmi="${XMI_NAMESPACE}" xmlns:uml="${UML_NAMESPACE}">`,
		`  <uml:Model xmi:id="${modelId(canonical.title)}" name="${xml(canonical.title)}">`,
		indent(body, 4),
		"  </uml:Model>",
		...(layout ? [indent(layout, 2)] : []),
		"</xmi:XMI>",
		"",
	].join("\n");
}

export function parseOwnUmlXmi(source: string): UmlModel {
	if (!source.includes(OWN_FILE_MARKER)) throw new Error("only XMI files created by OMP UML Modeler can be opened");
	if (!source.includes(`xmlns:uml="${UML_NAMESPACE}"`)) throw new Error("XMI does not use the supported UML namespace");
	const modelMatch = /<uml:Model\b([^>]*)>([\s\S]*?)<\/uml:Model>/.exec(source);
	if (!modelMatch) throw new Error("XMI does not contain a UML model");
	const title = requiredAttr(modelMatch[1], "name");
	const body = modelMatch[2];
	const parsed = parseElements(body);
	const names = new Map<string, string>([...parsed.map(entry => [entry.id, entry.element.name]), ...parsePrimitiveTypes(body)]);
	const elements = parsed.map(entry => resolveTypes(entry.element, names));
	const relationships = [...parseInlineRelationships(parsed, names), ...parsePackagedRelationships(body, names)];
	const comments = parseComments(body, names);
	const layout = parseLayout(source);
	return canonicalizeUmlModel({ title, elements, relationships, ...(comments.length ? { comments } : {}), ...(layout ? { layout } : {}) });
}

function validateElement(element: UmlElement): void {
	if (element.kind === "enumeration") {
		if (!Array.isArray(element.literals)) throw new Error(`enumeration "${element.name}" literals must be an array`);
		assertUnique(element.literals, `enumeration "${element.name}" literal`);
		return;
	}
	if (element.kind !== "class" && element.kind !== "interface") throw new Error("unsupported element kind");
	if (!Array.isArray(element.attributes) || !Array.isArray(element.operations)) throw new Error(`classifier "${element.name}" members must be arrays`);
	assertUnique(element.attributes.map(attribute => attribute.name), `attribute in "${element.name}"`);
	for (const attribute of element.attributes) {
		if (typeof attribute.name !== "string" || attribute.name.trim() === "" || typeof attribute.type !== "string" || attribute.type.trim() === "") throw new Error(`attribute in "${element.name}" needs name and type`);
		assertVisibility(attribute.visibility, `attribute "${attribute.name}" visibility`);
		validateMultiplicity(attribute.multiplicity, `attribute "${attribute.name}" multiplicity`);
	}
	assertUnique(element.operations.map(operation => operationSignature(operation)), `operation in "${element.name}"`);
	for (const operation of element.operations) {
		if (typeof operation.name !== "string" || operation.name.trim() === "") throw new Error(`operation in "${element.name}" needs a name`);
		assertVisibility(operation.visibility, `operation "${operation.name}" visibility`);
		if (!Array.isArray(operation.parameters)) throw new Error(`operation "${operation.name}" parameters must be an array`);
		assertUnique(operation.parameters.map(parameter => parameter.name), `parameter in operation "${operation.name}"`);
		for (const parameter of operation.parameters) {
			if (typeof parameter.name !== "string" || typeof parameter.type !== "string" || parameter.name.trim() === "" || parameter.type.trim() === "") throw new Error(`parameter in operation "${operation.name}" needs name and type`);
			if (parameter.direction && !["in", "out", "inout"].includes(parameter.direction)) throw new Error(`parameter "${parameter.name}" has unsupported direction`);
		}
		if (operation.returnType !== undefined && (typeof operation.returnType !== "string" || operation.returnType.trim() === "")) throw new Error(`operation "${operation.name}" return type must be a string`);
	}
}

function validateRelationship(relationship: UmlRelationship, elements: Map<string, UmlElement>): void {
	if (!Object.hasOwn(RELATIONSHIP_KINDS, relationship.kind)) throw new Error(`unsupported relationship kind "${String(relationship.kind)}"`);
	if (typeof relationship.source !== "string" || typeof relationship.target !== "string") throw new Error("relationship endpoints must be strings");
	const source = elements.get(relationship.source);
	const target = elements.get(relationship.target);
	if (!source) throw new Error(`${relationship.kind} relationship references unknown element "${relationship.source}"`);
	if (!target) throw new Error(`${relationship.kind} relationship references unknown element "${relationship.target}"`);
	validateMultiplicity(relationship.sourceMultiplicity, `${relationship.kind} source multiplicity`);
	validateMultiplicity(relationship.targetMultiplicity, `${relationship.kind} target multiplicity`);
	if (relationship.kind === "generalization" && source.kind !== target.kind) throw new Error("generalization requires matching classifier kinds");
	if (relationship.kind === "realization" && (source.kind !== "class" || target.kind !== "interface")) throw new Error("realization requires a class source and interface target");
}

function validateLayout(layout: UmlLayout, elements: Map<string, UmlElement>, comments: Map<string, UmlComment>): void {
	if (layout === null || typeof layout !== "object" || Array.isArray(layout)) throw new Error("layout must be an object keyed by diagram item");
	for (const [name, position] of Object.entries(layout)) {
		const comment = name.startsWith("comment:") && comments.has(name.slice("comment:".length));
		if (!elements.has(name) && !comment) throw new Error(`layout references unknown element "${name}"`);
		if (position === null || typeof position !== "object" || Array.isArray(position) || !Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0) throw new Error(`layout position for "${name}" must use non-negative finite x and y coordinates`);
	}
}

function validateComments(comments: UmlComment[] | undefined, elements: Map<string, UmlElement>): Map<string, UmlComment> {
	const result = new Map<string, UmlComment>();
	if (comments === undefined) return result;
	if (!Array.isArray(comments)) throw new Error("comments must be an array");
	for (const comment of comments) {
		if (comment === null || typeof comment !== "object" || Array.isArray(comment) || typeof comment.id !== "string" || comment.id.trim() === "" || typeof comment.body !== "string" || comment.body.trim() === "") throw new Error("comment needs a non-empty id and body");
		if (result.has(comment.id)) throw new Error(`duplicate comment "${comment.id}"`);
		if (comment.annotatedElements !== undefined && !Array.isArray(comment.annotatedElements)) throw new Error(`comment "${comment.id}" annotated elements must be an array`);
		const annotatedElements = comment.annotatedElements ?? [];
		assertUnique(annotatedElements, `annotated element in comment "${comment.id}"`);
		for (const name of annotatedElements) if (!elements.has(name)) throw new Error(`comment "${comment.id}" references unknown element "${name}"`);
		result.set(comment.id, comment);
	}
	return result;
}

function canonicalizeElement(element: UmlElement): UmlElement {
	if (element.kind === "enumeration") return { kind: "enumeration", name: element.name.trim(), visibility: element.visibility, literals: [...element.literals].map(value => value.trim()).sort(compare) };
	return {
		kind: element.kind,
		name: element.name.trim(),
		visibility: element.visibility,
		attributes: [...element.attributes].map(attribute => ({ ...attribute, name: attribute.name.trim(), type: attribute.type.trim(), multiplicity: attribute.multiplicity?.trim() })).sort((a, b) => compare(a.name, b.name)),
		operations: [...element.operations].map(operation => ({ ...operation, name: operation.name.trim(), returnType: operation.returnType?.trim(), parameters: [...operation.parameters].map(parameter => ({ ...parameter, name: parameter.name.trim(), type: parameter.type.trim() })).sort((a, b) => compare(a.name, b.name)) })).sort((a, b) => compare(operationSignature(a), operationSignature(b))),
	};
}

function canonicalizeComment(comment: UmlComment): UmlComment {
	return { id: comment.id.trim(), body: comment.body.trim(), ...(comment.annotatedElements?.length ? { annotatedElements: [...comment.annotatedElements].map(name => name.trim()).sort(compare) } : {}) };
}

function canonicalizeRelationship(relationship: UmlRelationship): UmlRelationship {
	return { ...relationship, source: relationship.source.trim(), target: relationship.target.trim(), name: relationship.name?.trim() || undefined, sourceMultiplicity: relationship.sourceMultiplicity?.trim() || undefined, targetMultiplicity: relationship.targetMultiplicity?.trim() || undefined };
}

function serializeElement(element: UmlElement, ids: Map<string, string>, inline: UmlRelationship[], relationshipIds: Map<string, string>): string {
	if (element.kind === "enumeration") {
		const literals = element.literals.map(literal => `<ownedLiteral xmi:id="${literalId(element.name, literal)}" name="${xml(literal)}"/>`).join("\n");
		return [`<packagedElement xmi:type="uml:Enumeration" xmi:id="${elementId(element.name)}" name="${xml(element.name)}" visibility="${element.visibility}">`, indent(literals, 2), "</packagedElement>"].join("\n");
	}
	const members = [
		...element.attributes.map(attribute => serializeAttribute(element.name, attribute, ids)),
		...element.operations.map(operation => serializeOperation(element.name, operation, ids)),
		...inline.map(relationship => serializeInlineRelationship(relationship, ids, relationshipIds)),
	].join("\n");
	const type = element.kind === "class" ? "Class" : "Interface";
	return [`<packagedElement xmi:type="uml:${type}" xmi:id="${elementId(element.name)}" name="${xml(element.name)}" visibility="${element.visibility}">`, indent(members, 2), "</packagedElement>"].join("\n");
}

function serializeAttribute(owner: string, attribute: UmlAttribute, ids: Map<string, string>): string {
	const flags = `${attribute.isStatic ? ' isStatic="true"' : ""}${attribute.isReadOnly ? ' isReadOnly="true"' : ""}`;
	return `<ownedAttribute xmi:id="${attributeId(owner, attribute.name)}" name="${xml(attribute.name)}" visibility="${attribute.visibility}" type="${typeId(attribute.type, ids)}"${multiplicityXml(attribute.multiplicity)}${flags}/>`;
}

function serializeOperation(owner: string, operation: UmlOperation, ids: Map<string, string>): string {
	const parameters = [...operation.parameters.map(parameter => `<ownedParameter xmi:id="${parameterId(owner, operation, parameter.name)}" name="${xml(parameter.name)}" type="${typeId(parameter.type, ids)}"${parameter.direction && parameter.direction !== "in" ? ` direction="${parameter.direction}"` : ""}/>`), ...(operation.returnType ? [`<ownedParameter xmi:id="${returnId(owner, operation)}" name="return" direction="return" type="${typeId(operation.returnType, ids)}"/>`] : [])].join("\n");
	return [`<ownedOperation xmi:id="${operationId(owner, operation)}" name="${xml(operation.name)}" visibility="${operation.visibility}"${operation.isStatic ? ' isStatic="true"' : ""}>`, indent(parameters, 2), "</ownedOperation>"].join("\n");
}

function serializeInlineRelationship(relationship: UmlRelationship, ids: Map<string, string>, relationshipIds: Map<string, string>): string {
	const id = relationshipIds.get(relationshipKey(relationship));
	if (!id) throw new Error("missing relationship id");
	const target = ids.get(relationship.target);
	if (!target) throw new Error(`unknown relationship target "${relationship.target}"`);
	return relationship.kind === "generalization" ? `<generalization xmi:id="${id}" general="${target}"/>` : `<interfaceRealization xmi:id="${id}" contract="${target}"/>`;
}

function serializeRelationship(relationship: UmlRelationship, ids: Map<string, string>, relationshipIds: Map<string, string>): string {
	const id = relationshipIds.get(relationshipKey(relationship));
	const source = ids.get(relationship.source);
	const target = ids.get(relationship.target);
	if (!id || !source || !target) throw new Error("missing relationship reference");
	if (relationship.kind === "dependency") return `<packagedElement xmi:type="uml:Dependency" xmi:id="${id}" client="${source}" supplier="${target}"${relationship.name ? ` name="${xml(relationship.name)}"` : ""}/>`;
	const sourceEnd = `${id}-source`;
	const targetEnd = `${id}-target`;
	const aggregation = relationship.kind === "aggregation" ? "shared" : relationship.kind === "composition" ? "composite" : "none";
	return [
		`<packagedElement xmi:type="uml:Association" xmi:id="${id}" memberEnd="${sourceEnd} ${targetEnd}"${relationship.name ? ` name="${xml(relationship.name)}"` : ""}>`,
		`  <ownedEnd xmi:id="${sourceEnd}" type="${source}" aggregation="none"${multiplicityXml(relationship.sourceMultiplicity)}/>`,
		`  <ownedEnd xmi:id="${targetEnd}" type="${target}" aggregation="${aggregation}"${multiplicityXml(relationship.targetMultiplicity)}/>`,
		"</packagedElement>",
	].join("\n");
}

function parseElements(body: string): XmlElement[] {
	const result: XmlElement[] = [];
	const pattern = /<packagedElement\b([^>]*\bxmi:type="uml:(Class|Interface|Enumeration)"[^>]*)>([\s\S]*?)<\/packagedElement>/g;
	for (const match of body.matchAll(pattern)) {
		const attributes = match[1];
		const kind = match[2];
		const inner = match[3];
		const name = requiredAttr(attributes, "name");
		const visibility = parseVisibility(readAttr(attributes, "visibility") ?? "public");
		const element: UmlElement = kind === "Enumeration" ? { kind: "enumeration", name, visibility, literals: [...inner.matchAll(/<ownedLiteral\b([^>]*)\/>/g)].map(entry => requiredAttr(entry[1], "name")) } : { kind: kind === "Class" ? "class" : "interface", name, visibility, attributes: parseAttributes(inner), operations: parseOperations(inner) };
		result.push({ id: requiredAttr(attributes, "xmi:id"), element, body: inner });
	}
	if (result.length === 0) throw new Error("XMI model contains no supported classifiers");
	return result;
}

function parseAttributes(body: string): UmlAttribute[] {
	return [...body.matchAll(/<ownedAttribute\b([^>]*)\/>/g)].map(match => {
		const source = match[1];
		const isStatic = readAttr(source, "isStatic") === "true";
		const isReadOnly = readAttr(source, "isReadOnly") === "true";
		return { name: requiredAttr(source, "name"), type: requiredAttr(source, "type"), visibility: parseVisibility(readAttr(source, "visibility") ?? "public"), multiplicity: parseMultiplicity(source), ...(isStatic ? { isStatic } : {}), ...(isReadOnly ? { isReadOnly } : {}) };
	});
}

function parseOperations(body: string): UmlOperation[] {
	return [...body.matchAll(/<ownedOperation\b([^>]*)>([\s\S]*?)<\/ownedOperation>/g)].map(match => {
		const source = match[1];
		let returnType: string | undefined;
		const parameters: UmlParameter[] = [];
		for (const parameterMatch of match[2].matchAll(/<ownedParameter\b([^>]*)\/>/g)) {
			const parameter = parameterMatch[1];
			const type = requiredAttr(parameter, "type");
			if (readAttr(parameter, "direction") === "return") returnType = type;
			else parameters.push({ name: requiredAttr(parameter, "name"), type, direction: parseDirection(readAttr(parameter, "direction")) });
		}
		const isStatic = readAttr(source, "isStatic") === "true";
		return { name: requiredAttr(source, "name"), visibility: parseVisibility(readAttr(source, "visibility") ?? "public"), parameters, returnType, ...(isStatic ? { isStatic } : {}) };
	});
}

function parseInlineRelationships(elements: XmlElement[], names: Map<string, string>): UmlRelationship[] {
	const relationships: UmlRelationship[] = [];
	for (const entry of elements) {
		for (const match of entry.body.matchAll(/<generalization\b([^>]*)\/>/g)) relationships.push({ kind: "generalization", source: entry.element.name, target: nameForId(names, requiredAttr(match[1], "general")) });
		for (const match of entry.body.matchAll(/<interfaceRealization\b([^>]*)\/>/g)) relationships.push({ kind: "realization", source: entry.element.name, target: nameForId(names, requiredAttr(match[1], "contract")) });
	}
	return relationships;
}

function parsePackagedRelationships(body: string, names: Map<string, string>): UmlRelationship[] {
	const relationships: UmlRelationship[] = [];
	for (const match of body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:Dependency"[^>]*)\/>/g)) relationships.push({ kind: "dependency", source: nameForId(names, requiredAttr(match[1], "client")), target: nameForId(names, requiredAttr(match[1], "supplier")), name: readAttr(match[1], "name") });
	for (const match of body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:Association"[^>]*)>([\s\S]*?)<\/packagedElement>/g)) {
		const ends = [...match[2].matchAll(/<ownedEnd\b([^>]*)\/>/g)].map(entry => entry[1]);
		if (ends.length !== 2) throw new Error("association must have exactly two owned ends");
		const aggregation = readAttr(ends[1], "aggregation");
		relationships.push({ kind: aggregation === "shared" ? "aggregation" : aggregation === "composite" ? "composition" : "association", source: nameForId(names, requiredAttr(ends[0], "type")), target: nameForId(names, requiredAttr(ends[1], "type")), name: readAttr(match[1], "name"), sourceMultiplicity: parseMultiplicity(ends[0]), targetMultiplicity: parseMultiplicity(ends[1]) });
	}
	return relationships;
}

function parseComments(body: string, names: Map<string, string>): UmlComment[] {
	return [...body.matchAll(/<ownedComment\b([^>]*)>([\s\S]*?)<\/ownedComment>/g)].map((match, index) => {
		const annotatedElements = [...match[2].matchAll(/<annotatedElement\b([^>]*)\/>/g)].map(annotation => nameForId(names, requiredAttr(annotation[1], "xmi:idref")));
		return { id: `comment-${index + 1}`, body: requiredAttr(match[1], "body"), ...(annotatedElements.length ? { annotatedElements } : {}) };
	});
}

function resolveTypes(element: UmlElement, names: Map<string, string>): UmlElement {
	if (element.kind === "enumeration") return element;
	return { ...element, attributes: element.attributes.map(attribute => ({ ...attribute, type: nameForId(names, attribute.type) })), operations: element.operations.map(operation => ({ ...operation, parameters: operation.parameters.map(parameter => ({ ...parameter, type: nameForId(names, parameter.type) })), returnType: operation.returnType ? nameForId(names, operation.returnType) : undefined })) };
}

function parsePrimitiveTypes(body: string): [string, string][] {
	return [...body.matchAll(/<packagedElement\b([^>]*\bxmi:type="uml:PrimitiveType"[^>]*)\/>/g)].map(match => [requiredAttr(match[1], "xmi:id"), requiredAttr(match[1], "name")]);
}

function primitiveTypes(model: UmlModel, ids: Map<string, string>): string[] {
	const result = new Set<string>();
	for (const element of model.elements) {
		if (element.kind === "enumeration") continue;
		for (const attribute of element.attributes) if (!ids.has(attribute.type)) result.add(attribute.type);
		for (const operation of element.operations) {
			for (const parameter of operation.parameters) if (!ids.has(parameter.type)) result.add(parameter.type);
			if (operation.returnType && !ids.has(operation.returnType)) result.add(operation.returnType);
		}
	}
	return [...result].sort(compare);
}

function serializeComment(comment: UmlComment, ids: Map<string, string>): string {
	const annotations = (comment.annotatedElements ?? []).map(name => `<annotatedElement xmi:idref="${ids.get(name)}"/>`).join("\n");
	return [`<ownedComment xmi:id="${commentId(comment.id)}" body="${xml(comment.body)}">`, indent(annotations, 2), "</ownedComment>"].join("\n");
}

function serializeLayout(layout: UmlLayout | undefined): string | undefined {
	if (!layout) return undefined;
	const nodes = Object.entries(layout).map(([name, position]) => ({ name, position })).sort((left, right) => compare(left.name, right.name)).map(({ name, position }) => `<node name="${xml(name)}" x="${position.x}" y="${position.y}"/>`).join("\n");
	return [`<xmi:Extension extender="omp-uml-modeler">`, indent(`<layout>\n${indent(nodes, 2)}\n</layout>`, 2), "</xmi:Extension>"].join("\n");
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
		const x = Number(requiredAttr(node[1], "x")), y = Number(requiredAttr(node[1], "y"));
		layout[name] = { x, y };
	}
	return layout;
}

function canonicalizeLayout(layout: UmlLayout): UmlLayout {
	return Object.fromEntries(Object.entries(layout).sort(([left], [right]) => compare(left, right)).map(([name, position]) => [name, { x: position.x, y: position.y }]));
}

function parseModelJson(source: string): UmlModel {
	let value: unknown;
	try { value = JSON.parse(source); } catch { throw new Error("model must be valid JSON"); }
	if (!isUmlModel(value)) throw new Error("model JSON does not match the supported UML model shape");
	return canonicalizeUmlModel(value);
}

function isUmlModel(value: unknown): value is UmlModel {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("title" in value) || !("elements" in value) || !("relationships" in value)) return false;
	if (typeof value.title !== "string" || !Array.isArray(value.elements) || !Array.isArray(value.relationships) || ("comments" in value && value.comments !== undefined && (!Array.isArray(value.comments) || !value.comments.every(isUmlComment))) || ("layout" in value && value.layout !== undefined && !isUmlLayout(value.layout))) return false;
	return value.elements.every(isUmlElement) && value.relationships.every(isUmlRelationship);
}

function isUmlElement(value: unknown): value is UmlElement {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("kind" in value) || !("name" in value) || !("visibility" in value)) return false;
	if (typeof value.kind !== "string" || typeof value.name !== "string" || typeof value.visibility !== "string") return false;
	if (value.kind === "enumeration") return "literals" in value && Array.isArray(value.literals) && value.literals.every(item => typeof item === "string");
	if (value.kind !== "class" && value.kind !== "interface") return false;
	if (!("attributes" in value) || !("operations" in value)) return false;
	return Array.isArray(value.attributes) && value.attributes.every(isUmlAttribute) && Array.isArray(value.operations) && value.operations.every(isUmlOperation);
}

function isUmlAttribute(value: unknown): value is UmlAttribute {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("name" in value) || !("type" in value) || !("visibility" in value)) return false;
	return typeof value.name === "string" && typeof value.type === "string" && typeof value.visibility === "string" && (!("multiplicity" in value) || value.multiplicity === undefined || typeof value.multiplicity === "string");
}

function isUmlOperation(value: unknown): value is UmlOperation {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("name" in value) || !("visibility" in value) || !("parameters" in value)) return false;
	return typeof value.name === "string" && typeof value.visibility === "string" && Array.isArray(value.parameters) && value.parameters.every(isUmlParameter) && (!("returnType" in value) || value.returnType === undefined || typeof value.returnType === "string");
}

function isUmlParameter(value: unknown): value is UmlParameter {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("name" in value) || !("type" in value)) return false;
	return typeof value.name === "string" && typeof value.type === "string" && (!("direction" in value) || value.direction === undefined || typeof value.direction === "string");
}

function isUmlRelationship(value: unknown): value is UmlRelationship {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !("kind" in value) || !("source" in value) || !("target" in value)) return false;
	return typeof value.kind === "string" && typeof value.source === "string" && typeof value.target === "string";
}

function isUmlComment(value: unknown): value is UmlComment {
	return value !== null && typeof value === "object" && !Array.isArray(value) && "id" in value && "body" in value && typeof value.id === "string" && typeof value.body === "string" && (!("annotatedElements" in value) || value.annotatedElements === undefined || Array.isArray(value.annotatedElements) && value.annotatedElements.every(item => typeof item === "string"));
}

function isUmlLayout(value: unknown): value is UmlLayout {
	return value !== null && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(position => position !== null && typeof position === "object" && !Array.isArray(position) && "x" in position && "y" in position && typeof position.x === "number" && typeof position.y === "number");
}

function validateMultiplicity(value: string | undefined, label: string): void {
	if (value !== undefined && !/^(?:\d+|\*|\d+\.\.(?:\d+|\*))$/.test(value)) throw new Error(`${label} must use UML multiplicity syntax`);
}

function assertVisibility(value: unknown, label: string): asserts value is UmlVisibility {
	if (typeof value !== "string" || !Object.hasOwn(VISIBILITIES, value)) throw new Error(`${label} must be public, protected, private, or package`);
}

function assertUnique(values: string[], label: string): void {
	const found = new Set<string>();
	for (const value of values) {
		if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} must be a non-empty string`);
		if (found.has(value.trim())) throw new Error(`duplicate ${label} "${value.trim()}"`);
		found.add(value.trim());
	}
}

function parseVisibility(value: string): UmlVisibility { assertVisibility(value, "visibility"); return value; }
function parseDirection(value: string | undefined): UmlParameter["direction"] { return value === "out" || value === "inout" ? value : undefined; }
function parseMultiplicity(attributes: string): string | undefined { const lower = readAttr(attributes, "lower"), upper = readAttr(attributes, "upper"); if (!lower && !upper) return undefined; if (!upper || lower === upper) return lower ?? upper; return `${lower ?? "0"}..${upper}`; }
function multiplicityXml(value: string | undefined): string { if (!value) return ""; const parts = value === "*" ? ["0", "*"] : value.includes("..") ? value.split("..") : [value, value]; return ` lower="${parts[0]}" upper="${parts[1]}"`; }
function typeId(type: string, ids: Map<string, string>): string { return ids.get(type) ?? primitiveId(type); }
function operationSignature(operation: UmlOperation): string { return `${operation.name}(${operation.parameters.map(parameter => `${parameter.direction ?? "in"}:${parameter.type}`).join(",")})`; }
function relationshipKey(relationship: UmlRelationship): string { return [relationship.kind, relationship.source, relationship.target, relationship.name ?? "", relationship.sourceMultiplicity ?? "", relationship.targetMultiplicity ?? ""].join("\u0000"); }
function compare(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }
function indent(value: string, count: number): string { const prefix = " ".repeat(count); return value.split("\n").map(line => line ? prefix + line : line).join("\n"); }
function xml(value: string): string { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;"); }
function unxml(value: string): string { return value.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"); }
function readAttr(attributes: string, name: string): string | undefined { const match = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}="([^"]*)"`).exec(attributes); return match ? unxml(match[1]) : undefined; }
function requiredAttr(attributes: string, name: string): string { const value = readAttr(attributes, name); if (value === undefined) throw new Error(`XMI element has no ${name} attribute`); return value; }
function nameForId(names: Map<string, string>, id: string): string { const name = names.get(id); if (!name) throw new Error(`XMI relationship references unsupported element "${id}"`); return name; }
function elementId(name: string): string { return `element-${stableId(name)}`; }
function commentId(id: string): string { return `comment-${stableId(id)}`; }
function primitiveId(name: string): string { return `primitive-${stableId(name)}`; }
function modelId(name: string): string { return `model-${stableId(name)}`; }
function attributeId(owner: string, name: string): string { return `attribute-${stableId(owner)}-${stableId(name)}`; }
function operationId(owner: string, operation: UmlOperation): string { return `operation-${stableId(owner)}-${stableId(operationSignature(operation))}`; }
function parameterId(owner: string, operation: UmlOperation, name: string): string { return `parameter-${stableId(owner)}-${stableId(operationSignature(operation))}-${stableId(name)}`; }
function returnId(owner: string, operation: UmlOperation): string { return `return-${stableId(owner)}-${stableId(operationSignature(operation))}`; }
function literalId(owner: string, name: string): string { return `literal-${stableId(owner)}-${stableId(name)}`; }
function relationshipId(relationship: UmlRelationship): string { return `relationship-${stableId(relationshipKey(relationship))}`; }
function stableId(value: string): string { return Array.from(value, character => (character.codePointAt(0) ?? 0).toString(16).padStart(6, "0")).join("-"); }

let editorHtml: string | undefined;
let localServer: LocalHttpServer | undefined;
const editorSessions = new Map<string, EditorSession>();

export default function umlModelerExtension(pi: ExtensionAPI): void {
	const z = pi.zod;
	pi.registerTool({
		name: "uml_class_diagram",
		label: "UML Class Diagram",
		description: "Create or revise a UML class diagram when designing or changing several classes and their relationships. Writes deterministic UML 2.5 XMI and returns a local editor URL. Do not use for a local question about one implementation. Wait for user confirmation before treating the model as approved.",
		parameters: z.object({ model: z.string().describe("JSON-encoded UmlModel with title, elements and relationships"), path: z.string().optional().describe("Project-relative .xmi path; defaults to docs/uml/<slug>.xmi") }),
		loadMode: "essential",
		approval: "write",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const model = parseModelJson(params.model);
			const filePath = resolveModelPath(ctx.cwd, params.path, model.title);
			const token = crypto.randomUUID();
			await persistModel(filePath, model, token);
			return editorToolResult(await createEditorSession(pi, filePath, model, token));
		},
	});
	pi.registerTool({
		name: "open_uml_class_diagram",
		label: "Open UML Class Diagram",
		description: "Reopen a UML class model previously created by uml_class_diagram. It accepts only this extension's canonical XMI files and returns a local editor URL.",
		parameters: z.object({ path: z.string().describe("Project-relative path of an existing .xmi file created by this extension") }),
		loadMode: "discoverable",
		approval: "read",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const filePath = resolveExistingModelPath(ctx.cwd, params.path);
			const model = parseOwnUmlXmi(await Bun.file(filePath).text());
			return editorToolResult(await createEditorSession(pi, filePath, model, crypto.randomUUID()));
		},
	});
	pi.registerCommand("uml", { description: "Explain how to create a UML class model", handler: async (_args, ctx) => { ctx.ui.notify("Ask me to design or revise a UML class model; I will return a local editor link.", "info"); } });
}

function resolveModelPath(cwd: string, requested: string | undefined, title: string): string {
	const relativePath = requested?.trim() || `docs/uml/${slugify(title)}.xmi`;
	if (!relativePath || relativePath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(relativePath)) throw new Error("UML model path must be project-relative");
	if (!relativePath.toLowerCase().endsWith(".xmi")) throw new Error("UML model path must end with .xmi");
	const root = resolve(cwd), filePath = resolve(root, relativePath), relativePathToRoot = relative(root, filePath);
	if (relativePathToRoot.startsWith("..") || relativePathToRoot.includes(".." + sep)) throw new Error("UML model path must stay inside the project");
	return filePath;
}

function resolveExistingModelPath(cwd: string, requested: string): string {
	if (!requested?.trim()) throw new Error("an existing UML model path is required");
	return resolveModelPath(cwd, requested, "uml-model");
}
function slugify(title: string): string { return title.toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "uml-model"; }

async function persistModel(filePath: string, model: UmlModel, token: string): Promise<void> {
	await mkdir(dirname(filePath), { recursive: true });
	const temporaryPath = `${filePath}.${token}.tmp`;
	await Bun.write(temporaryPath, serializeUmlModel(model));
	try { await rename(temporaryPath, filePath); } catch (error) { await unlink(temporaryPath).catch(() => undefined); throw error; }
}

async function ensureEditorServer(): Promise<void> {
	if (localServer) return;
	editorHtml ??= await Bun.file(`${import.meta.dir}/uml-editor.html`).text();
	localServer = Bun.serve({ hostname: "::1", port: 0, fetch: handleEditorRequest });
}

async function createEditorSession(pi: ExtensionAPI, filePath: string, model: UmlModel, token: string): Promise<{ token: string; url: string; path: string }> {
	await ensureEditorServer();
	if (!localServer) throw new Error("UML editor server did not start");
	editorSessions.set(token, { token, filePath, model, confirmed: false, pi });
	return { token, url: `http://${editorHost(token)}:${localServer.port}/uml/${token}`, path: filePath };
}

function editorHost(token: string): string {
	return `uml-${token}.localhost`;
}

function editorToolResult(editor: { token: string; url: string; path: string }): { content: { type: "text"; text: string }[]; details: { url: string; path: string; token: string } } {
	return {
		content: [{ type: "text", text: `UML editor ready: ${editor.url}\nModel file: ${editor.path}\nWait for user confirmation before continuing.` }],
		details: editor,
	};
}

async function handleEditorRequest(request: Request): Promise<Response> {
	try {
		const url = new URL(request.url);
		const match = /^\/uml\/([^/]+)(?:\/(model|confirm))?$/.exec(url.pathname);
		if (!match) return new Response("Not found", { status: 404 });
		const session = editorSessions.get(match[1]);
		if (!session) return jsonResponse({ error: "editor session not found" }, 404);
		if (!localServer || url.hostname !== editorHost(match[1]) || url.port !== String(localServer.port)) return new Response("Not found", { status: 404 });
		if (!match[2]) return new Response(editorHtml, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" } });
		if (match[2] === "model" && request.method === "GET") return jsonResponse({ model: session.model, path: session.filePath });
		if (match[2] === "confirm" && request.method === "POST") return confirmModel(request, session);
		return new Response("Method not allowed", { status: 405 });
	} catch (error) { return jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 500); }
}

async function confirmModel(request: Request, session: EditorSession): Promise<Response> {
	if (session.confirmed) return jsonResponse({ error: "model was already confirmed" }, 409);
	if (Number(request.headers.get("content-length") ?? "0") > 2_000_000) return jsonResponse({ error: "model payload is too large" }, 413);
	const payload: unknown = await request.json();
	if (payload === null || typeof payload !== "object" || Array.isArray(payload) || !("model" in payload) || !isUmlModel(payload.model)) return jsonResponse({ error: "request does not contain a supported UML model" }, 400);
	const model = canonicalizeUmlModel(payload.model);
	await persistModel(session.filePath, model, session.token);
	session.model = model;
	session.confirmed = true;
	session.pi.sendUserMessage(`UML-модель подтверждена и записана в ${session.filePath}. Прочитай файл как источник истины. Каноническая модель JSON: ${JSON.stringify(model)}`);
	return jsonResponse({ ok: true, path: session.filePath });
}

function jsonResponse(value: unknown, status = 200): Response { return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }
