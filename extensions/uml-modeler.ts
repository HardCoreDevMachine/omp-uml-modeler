import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { canonicalizeBehaviorModel, isUmlBehaviorModel, parseBehaviorModelJson, parseOwnBehaviorXmi, serializeBehaviorModel } from "./uml-behavior";
import type { UmlBehaviorModel } from "./uml-behavior";
import { canonicalizeActivityModel, isUmlActivityModel, parseActivityModelJson, parseOwnActivityXmi, serializeActivityModel } from "./uml-activity";
import type { UmlActivityModel } from "./uml-activity";
export { canonicalizeActivityModel, parseActivityModelJson, parseOwnActivityXmi, serializeActivityModel } from "./uml-activity";
export type { UmlActivityModel } from "./uml-activity";
export { canonicalizeBehaviorModel, parseBehaviorModelJson, parseOwnBehaviorXmi, serializeBehaviorModel, validateBehaviorModel } from "./uml-behavior";
export type { UmlSequenceActivation, UmlSequenceFrame, UmlSequenceFrameBounds, UmlSequenceFrameKind, UmlSequenceItem, UmlSequenceMessage, UmlSequenceMessageKind, UmlSequenceModel, UmlSequenceOperand, UmlSequenceParticipant, UmlUseCaseElement, UmlUseCaseModel, UmlUseCaseRelationship, UmlUseCaseRelationshipKind } from "./uml-behavior";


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
export type ErdField = { name: string; type: string; comment?: string; isPrimaryKey?: boolean; isForeignKey?: boolean; nullable?: boolean };
export type ErdEntity = { name: string; fields: ErdField[] };
export type ErdRelationshipKind = "one-to-one" | "one-to-many" | "many-to-one" | "many-to-many";
export type ErdRelationship = { kind: ErdRelationshipKind; source: string; target: string; name?: string };
export type ErdModel = { diagramType: "erd"; title: string; entities: ErdEntity[]; relationships: ErdRelationship[]; comments?: UmlComment[]; layout?: UmlLayout };

type XmlElement = { id: string; element: UmlElement; body: string };
type AnyUmlModel = UmlModel | UmlBehaviorModel | ErdModel | UmlActivityModel;
type EditorSession = { token: string; filePath: string; model: AnyUmlModel; editor: "class" | "behavior" | "erd" | "activity"; confirmed: boolean; pi: ExtensionAPI };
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

const ERD_RELATIONSHIP_ORDER: Record<ErdRelationshipKind, number> = { "one-to-one": 0, "one-to-many": 1, "many-to-one": 2, "many-to-many": 3 };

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

export function validateErdModel(model: ErdModel): void {
	if (model === null || typeof model !== "object" || Array.isArray(model)) throw new Error("ERD model must be an object");
	if (model.diagramType !== "erd") throw new Error("ERD model diagramType must be erd");
	if (typeof model.title !== "string" || model.title.trim() === "") throw new Error("ERD model title must be a non-empty string");
	if (!Array.isArray(model.entities) || model.entities.length === 0) throw new Error("ERD model must contain at least one entity");
	if (!Array.isArray(model.relationships)) throw new Error("ERD relationships must be an array");
	const entities = new Map<string, ErdEntity>();
	for (const entity of model.entities) {
		if (entity === null || typeof entity !== "object" || Array.isArray(entity) || typeof entity.name !== "string" || entity.name.trim() === "") throw new Error("ERD entity name must be a non-empty string");
		const name = entity.name.trim();
		if (entities.has(name)) throw new Error(`duplicate ERD entity "${name}"`);
		if (!Array.isArray(entity.fields)) throw new Error(`ERD entity "${name}" fields must be an array`);
		assertUnique(entity.fields.map(field => field !== null && typeof field === "object" && !Array.isArray(field) ? field.name : undefined), `field in ERD entity "${name}"`);
		for (const field of entity.fields) {
			if (field === null || typeof field !== "object" || Array.isArray(field) || typeof field.name !== "string" || field.name.trim() === "" || typeof field.type !== "string" || field.type.trim() === "") throw new Error(`field in ERD entity "${name}" needs name and type`);
			if (field.comment !== undefined && typeof field.comment !== "string") throw new Error(`field "${field.name}" comment must be a string`);
			if (field.isPrimaryKey !== undefined && typeof field.isPrimaryKey !== "boolean") throw new Error(`field "${field.name}" primary key flag must be boolean`);
			if (field.isForeignKey !== undefined && typeof field.isForeignKey !== "boolean") throw new Error(`field "${field.name}" foreign key flag must be boolean`);
			if (field.nullable !== undefined && typeof field.nullable !== "boolean") throw new Error(`field "${field.name}" nullable flag must be boolean`);
		}
		entities.set(name, entity);
	}
	const relationships = new Set<string>();
	for (const relationship of model.relationships) {
		if (relationship === null || typeof relationship !== "object" || Array.isArray(relationship)) throw new Error("ERD relationship must be an object");
		if (!Object.hasOwn(ERD_RELATIONSHIP_ORDER, relationship.kind)) throw new Error(`unsupported ERD relationship kind "${String(relationship.kind)}"`);
		if (typeof relationship.source !== "string" || typeof relationship.target !== "string") throw new Error("ERD relationship endpoints must be strings");
		if (!entities.has(relationship.source.trim())) throw new Error(`${relationship.kind} relationship references unknown entity "${relationship.source}"`);
		if (!entities.has(relationship.target.trim())) throw new Error(`${relationship.kind} relationship references unknown entity "${relationship.target}"`);
		if (relationship.source.trim() === relationship.target.trim()) throw new Error("ERD relationship endpoints must be different");
		if (relationship.name !== undefined && typeof relationship.name !== "string") throw new Error("ERD relationship name must be a string");
		const key = erdAssociationKey(relationship.source, relationship.target, relationship.name);
		if (relationships.has(key)) throw new Error("duplicate ERD relationship between the same entities");
		relationships.add(key);
	}
	const comments = validateComments(model.comments, entities);
	if (model.layout !== undefined) validateErdLayout(model.layout, entities, comments);
}

export function canonicalizeErdModel(model: ErdModel): ErdModel {
	validateErdModel(model);
	const comments = model.comments?.map(canonicalizeComment).sort((left, right) => compare(left.id, right.id));
	const canonical = {
		diagramType: "erd" as const,
		title: model.title.trim(),
		entities: model.entities.map(entity => ({ name: entity.name.trim(), fields: entity.fields.map(field => ({ name: field.name.trim(), type: field.type.trim(), ...(field.comment?.trim() ? { comment: field.comment.trim() } : {}), ...(field.isPrimaryKey ? { isPrimaryKey: true } : {}), ...(field.isForeignKey ? { isForeignKey: true } : {}), ...(field.nullable ? { nullable: true } : {}) })).sort((left, right) => compare(left.name, right.name)) })).sort((left, right) => compare(left.name, right.name)),
		relationships: model.relationships.map(relationship => ({ kind: relationship.kind, source: relationship.source.trim(), target: relationship.target.trim(), ...(relationship.name?.trim() ? { name: relationship.name.trim() } : {}) })).sort((left, right) => ERD_RELATIONSHIP_ORDER[left.kind] - ERD_RELATIONSHIP_ORDER[right.kind] || compare(erdRelationshipKey(left), erdRelationshipKey(right))),
		...(comments?.length ? { comments } : {}),
	};
	return model.layout ? { ...canonical, layout: canonicalizeErdLayout(model.layout) } : canonical;
}

export function serializeErdModel(model: ErdModel): string {
	const canonical = canonicalizeErdModel(model);
	const staticModel: UmlModel = {
		title: canonical.title,
		elements: canonical.entities.map(entity => ({ kind: "class", name: entity.name, visibility: "public", attributes: entity.fields.map(field => ({ name: field.name, type: field.type, visibility: "public", multiplicity: field.nullable ? "0..1" : "1" })), operations: [] })),
		relationships: canonical.relationships.map(relationship => ({ kind: "association", source: relationship.source, target: relationship.target, name: relationship.name, sourceMultiplicity: erdMultiplicity(relationship.kind, "source"), targetMultiplicity: erdMultiplicity(relationship.kind, "target") })),
		...(canonical.comments?.length ? { comments: canonical.comments } : {}),
		...(canonical.layout ? { layout: canonical.layout } : {}),
	};
	const metadata = [
		"  <xmi:Extension extender=\"omp-uml-modeler\">",
		"    <erd>",
		...canonical.entities.flatMap(entity => entity.fields.map(field => `      <field entity=\"${xml(entity.name)}\" name=\"${xml(field.name)}\"${field.isPrimaryKey ? ' primaryKey="true"' : ""}${field.isForeignKey ? ' foreignKey="true"' : ""}${field.comment !== undefined ? ` comment="${xml(field.comment)}"` : ""}/>`)),
		...canonical.relationships.map(relationship => `      <relationship kind=\"${relationship.kind}\" source=\"${xml(relationship.source)}\" target=\"${xml(relationship.target)}\"${relationship.name ? ` name=\"${xml(relationship.name)}\"` : ""}/>`),
		"    </erd>",
		"  </xmi:Extension>",
	].join("\n");
	return serializeUmlModel(staticModel).replace("</xmi:XMI>", `${metadata}\n</xmi:XMI>`);
}

export function parseOwnErdXmi(source: string): ErdModel {
	const metadata = /<erd>([\s\S]*?)<\/erd>/.exec(source);
	if (!metadata) throw new Error("XMI does not contain ERD metadata");
	const staticModel = parseOwnUmlXmi(source);
	const fieldFlags = new Map<string, { isPrimaryKey?: boolean; isForeignKey?: boolean; comment?: string }>();
	for (const match of metadata[1].matchAll(/<field\b([^>]*)\/>/g)) {
		const attributes = match[1], entity = requiredAttr(attributes, "entity").trim(), name = requiredAttr(attributes, "name").trim(), key = `${entity}\u0000${name}`;
		if (fieldFlags.has(key)) throw new Error(`duplicate ERD field metadata for "${entity}.${name}"`);
		const primaryKey = readAttr(attributes, "primaryKey"), foreignKey = readAttr(attributes, "foreignKey"), comment = readAttr(attributes, "comment");
		if (primaryKey !== undefined && primaryKey !== "true" && primaryKey !== "false") throw new Error(`ERD field metadata primaryKey flag for "${entity}.${name}" must be boolean`);
		if (foreignKey !== undefined && foreignKey !== "true" && foreignKey !== "false") throw new Error(`ERD field metadata foreignKey flag for "${entity}.${name}" must be boolean`);
		fieldFlags.set(key, { ...(primaryKey === "true" ? { isPrimaryKey: true } : {}), ...(foreignKey === "true" ? { isForeignKey: true } : {}), ...(comment?.trim() ? { comment } : {}) });
	}
	const relationshipKinds = new Map<string, ErdRelationshipKind>();
	for (const match of metadata[1].matchAll(/<relationship\b([^>]*)\/>/g)) {
		const attributes = match[1], kind = requiredAttr(attributes, "kind") as ErdRelationshipKind, source = requiredAttr(attributes, "source").trim(), target = requiredAttr(attributes, "target").trim(), name = readAttr(attributes, "name")?.trim() || undefined;
		if (!Object.hasOwn(ERD_RELATIONSHIP_ORDER, kind)) throw new Error(`unsupported ERD relationship kind "${kind}"`);
		const key = erdAssociationKey(source, target, name);
		if (relationshipKinds.has(key)) throw new Error(`duplicate ERD relationship metadata for "${source}" and "${target}"`);
		relationshipKinds.set(key, kind);
	}
	const entities: ErdEntity[] = staticModel.elements.map(element => {
		if (element.kind !== "class" || element.operations.length !== 0) throw new Error("ERD XMI may contain only entities and fields");
		return { name: element.name, fields: element.attributes.map(attribute => {
			const flags = fieldFlags.get(`${element.name}\u0000${attribute.name}`);
			return { name: attribute.name, type: attribute.type, ...(flags?.comment !== undefined ? { comment: flags.comment } : {}), ...(flags?.isPrimaryKey ? { isPrimaryKey: true } : {}), ...(flags?.isForeignKey ? { isForeignKey: true } : {}), ...(attribute.multiplicity === "0..1" ? { nullable: true } : {}) };
		}) };
	});
	const knownFields = new Set(entities.flatMap(entity => entity.fields.map(field => `${entity.name}\u0000${field.name}`)));
	for (const key of fieldFlags.keys()) if (!knownFields.has(key)) throw new Error(`ERD field metadata references unknown field "${key.replace("\u0000", ".")}"`);
	const relationships: ErdRelationship[] = staticModel.relationships.map(relationship => {
		if (relationship.kind !== "association") throw new Error("ERD XMI may contain only entity relationships");
		const key = erdAssociationKey(relationship.source, relationship.target, relationship.name), kind = relationshipKinds.get(key);
		if (!kind) throw new Error(`ERD relationship metadata is missing for "${relationship.source}" and "${relationship.target}"`);
		if (relationship.sourceMultiplicity !== erdMultiplicity(kind, "source") || relationship.targetMultiplicity !== erdMultiplicity(kind, "target")) throw new Error(`ERD association multiplicities do not match ${kind}`);
		return { kind, source: relationship.source, target: relationship.target, ...(relationship.name ? { name: relationship.name } : {}) };
	});
	if (relationshipKinds.size !== relationships.length) throw new Error("ERD relationship metadata does not match UML associations");
	return canonicalizeErdModel({ diagramType: "erd", title: staticModel.title, entities, relationships, ...(staticModel.comments?.length ? { comments: staticModel.comments } : {}), ...(staticModel.layout ? { layout: staticModel.layout } : {}) });
}


function parseErdModelJson(source: string): ErdModel {
	let value: unknown;
	try { value = JSON.parse(source); } catch { throw new Error("model must be valid JSON"); }
	if (!isErdModel(value)) throw new Error("model JSON does not match the supported ERD model shape");
	return canonicalizeErdModel(value);
}

function isErdModel(value: unknown): value is ErdModel {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !(("diagramType" in value) && value.diagramType === "erd") || !("title" in value) || typeof value.title !== "string" || !("entities" in value) || !Array.isArray(value.entities) || !("relationships" in value) || !Array.isArray(value.relationships) || ("comments" in value && value.comments !== undefined && (!Array.isArray(value.comments) || !value.comments.every(isUmlComment))) || ("layout" in value && value.layout !== undefined && !isUmlLayout(value.layout))) return false;
	return value.entities.every(entity => entity !== null && typeof entity === "object" && !Array.isArray(entity) && "name" in entity && typeof entity.name === "string" && "fields" in entity && Array.isArray(entity.fields) && entity.fields.every(field => field !== null && typeof field === "object" && !Array.isArray(field) && "name" in field && typeof field.name === "string" && "type" in field && typeof field.type === "string" && (!("comment" in field) || field.comment === undefined || typeof field.comment === "string") && (!("isPrimaryKey" in field) || field.isPrimaryKey === undefined || typeof field.isPrimaryKey === "boolean") && (!("isForeignKey" in field) || field.isForeignKey === undefined || typeof field.isForeignKey === "boolean") && (!("nullable" in field) || field.nullable === undefined || typeof field.nullable === "boolean"))) && value.relationships.every(relationship => relationship !== null && typeof relationship === "object" && !Array.isArray(relationship) && "kind" in relationship && typeof relationship.kind === "string" && "source" in relationship && typeof relationship.source === "string" && "target" in relationship && typeof relationship.target === "string" && (!("name" in relationship) || relationship.name === undefined || typeof relationship.name === "string"));
}

function validateErdLayout(layout: UmlLayout, entities: ReadonlyMap<string, ErdEntity>, comments: ReadonlyMap<string, UmlComment>): void {
	if (layout === null || typeof layout !== "object" || Array.isArray(layout)) throw new Error("ERD layout must be an object keyed by entity");
	const keys = new Set<string>();
	for (const [rawName, position] of Object.entries(layout)) {
		const name = erdLayoutKey(rawName);
		if (keys.has(name)) throw new Error(`duplicate ERD layout key "${name}"`);
		keys.add(name);
		const comment = name.startsWith("comment:") && comments.has(name.slice("comment:".length));
		if (!entities.has(name) && !comment) throw new Error(`ERD layout references unknown entity "${rawName}"`);
		if (position === null || typeof position !== "object" || Array.isArray(position) || !Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0) throw new Error(`ERD layout position for "${rawName}" must use non-negative finite x and y coordinates`);
	}
}

function erdLayoutKey(name: string): string {
	return name.startsWith("comment:") ? `comment:${name.slice("comment:".length).trim()}` : name.trim();
}

function canonicalizeErdLayout(layout: UmlLayout): UmlLayout {
	return Object.fromEntries(Object.entries(layout).map(([name, position]) => [erdLayoutKey(name), { x: position.x, y: position.y }]).sort(([left], [right]) => compare(left, right)));
}

function erdMultiplicity(kind: ErdRelationshipKind, endpoint: "source" | "target"): string { const many = endpoint === "source" ? kind === "many-to-one" || kind === "many-to-many" : kind === "one-to-many" || kind === "many-to-many"; return many ? "0..*" : "1"; }
function erdAssociationKey(source: string, target: string, name: string | undefined): string { return [source.trim(), target.trim(), name?.trim() ?? ""].join("\u0000"); }
function erdRelationshipKey(relationship: ErdRelationship): string { return [relationship.kind, relationship.source.trim(), relationship.target.trim(), relationship.name?.trim() ?? ""].join("\u0000"); }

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
		const comment = name.startsWith("comment:") && comments.has(name.slice("comment:".length).trim());
		if (!elements.has(name) && !comment) throw new Error(`layout references unknown element "${name}"`);
		if (position === null || typeof position !== "object" || Array.isArray(position) || !Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0) throw new Error(`layout position for "${name}" must use non-negative finite x and y coordinates`);
	}
}

function validateComments(comments: UmlComment[] | undefined, elements: ReadonlyMap<string, unknown>): Map<string, UmlComment> {
	const result = new Map<string, UmlComment>();
	if (comments === undefined) return result;
	if (!Array.isArray(comments)) throw new Error("comments must be an array");
	for (const comment of comments) {
		if (comment === null || typeof comment !== "object" || Array.isArray(comment) || typeof comment.id !== "string" || comment.id.trim() === "" || typeof comment.body !== "string" || comment.body.trim() === "") throw new Error("comment needs a non-empty id and body");
		const id = comment.id.trim();
		if (result.has(id)) throw new Error(`duplicate comment "${id}"`);
		if (comment.annotatedElements !== undefined && !Array.isArray(comment.annotatedElements)) throw new Error(`comment "${comment.id}" annotated elements must be an array`);
		const annotatedElements = comment.annotatedElements ?? [];
		assertUnique(annotatedElements, `annotated element in comment "${comment.id}"`);
		for (const name of annotatedElements) if (!elements.has(name)) throw new Error(`comment "${comment.id}" references unknown element "${name}"`);
		result.set(id, comment);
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
		const serializedId = readAttr(match[1], "xmi:id");
		return { id: serializedId ? decodeCommentId(serializedId) ?? serializedId : `comment-${index + 1}`, body: requiredAttr(match[1], "body"), ...(annotatedElements.length ? { annotatedElements } : {}) };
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
	return value !== null && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(position => position !== null && typeof position === "object" && !Array.isArray(position) && "x" in position && "y" in position && typeof position.x === "number" && typeof position.y === "number" && Number.isFinite(position.x) && Number.isFinite(position.y));
}
function assertUnique(values: unknown[], label: string): void {
	const found = new Set<string>();
	for (const value of values) {
		if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} must be a non-empty string`);
		const normalized = value.trim();
		if (found.has(normalized)) throw new Error(`duplicate ${label} "${normalized}"`);
		found.add(normalized);
	}
}
function xml(value: string): string { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;").replaceAll("\r", "&#13;").replaceAll("\n", "&#10;").replaceAll("\t", "&#9;"); }
function unxml(value: string): string { return value.replace(/&(quot|apos|lt|gt|amp|#9|#10|#13);/g, (_match, entity) => entity === "quot" ? '"' : entity === "apos" ? "'" : entity === "lt" ? "<" : entity === "gt" ? ">" : entity === "#9" ? "\t" : entity === "#10" ? "\n" : entity === "#13" ? "\r" : "&"); }
function stableId(value: string): string { return Array.from(value, character => (character.codePointAt(0) ?? 0).toString(16).padStart(6, "0")).join("-"); }
function decodeCommentId(value: string): string | undefined {
	const prefix = "comment-";
	if (!value.startsWith(prefix)) return undefined;
	const parts = value.slice(prefix.length).split("-");
	if (parts.length === 0 || parts.some(part => !/^[0-9a-f]{6}$/i.test(part))) return undefined;
	try {
		const decoded = String.fromCodePoint(...parts.map(part => Number.parseInt(part, 16)));
		return decoded || undefined;
	} catch {
		return undefined;
	}
}

function validateMultiplicity(value: string | undefined, label: string): void {
	if (value !== undefined && !/^(?:\d+|\*|\d+\.\.(?:\d+|\*))$/.test(value)) throw new Error(`${label} must use UML multiplicity syntax`);
}

function assertVisibility(value: unknown, label: string): asserts value is UmlVisibility {
	if (typeof value !== "string" || !Object.hasOwn(VISIBILITIES, value)) throw new Error(`${label} must be public, protected, private, or package`);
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

let editorHtml: string | undefined;
const EDITOR_ASSETS: Record<string, string> = {
	"app.js": "text/javascript; charset=utf-8",
	"session.js": "text/javascript; charset=utf-8",
	"export.js": "text/javascript; charset=utf-8",
	"editor.css": "text/css; charset=utf-8",
	"drag.js": "text/javascript; charset=utf-8",
	"diagrams/class.js": "text/javascript; charset=utf-8",
	"diagrams/class.css": "text/css; charset=utf-8",
	"diagrams/behavior.js": "text/javascript; charset=utf-8",
	"diagrams/behavior.css": "text/css; charset=utf-8",
	"diagrams/erd.js": "text/javascript; charset=utf-8",
	"diagrams/erd.css": "text/css; charset=utf-8",
	"diagrams/activity.js": "text/javascript; charset=utf-8",
	"diagrams/activity.css": "text/css; charset=utf-8",
};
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
		name: "uml_sequence_diagram",
		label: "UML Sequence Diagram",
		description: "Create or revise a UML sequence diagram. Writes deterministic UML 2.5 XMI and returns a local editor URL. Use it to describe ordered messages between actors and lifelines. Wait for user confirmation before treating the model as approved.",
		parameters: z.object({ model: z.string().describe("JSON-encoded UmlSequenceModel with diagramType, title, participants, and messages"), path: z.string().optional().describe("Project-relative .xmi path; defaults to docs/uml/<slug>-sequence.xmi") }),
		loadMode: "essential",
		approval: "write",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const model = parseBehaviorModelJson(params.model, "sequence");
			const filePath = resolveModelPath(ctx.cwd, params.path, `${model.title}-sequence`);
			const token = crypto.randomUUID();
			await persistModel(filePath, model, token);
			return editorToolResult(await createEditorSession(pi, filePath, model, token));
		},
	});
	pi.registerTool({
		name: "open_uml_sequence_diagram",
		label: "Open UML Sequence Diagram",
		description: "Reopen a sequence diagram previously created by uml_sequence_diagram.",
		parameters: z.object({ path: z.string().describe("Project-relative path of an existing .xmi sequence diagram created by this extension") }),
		loadMode: "discoverable",
		approval: "read",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const filePath = resolveExistingModelPath(ctx.cwd, params.path);
			const model = parseOwnBehaviorXmi(await Bun.file(filePath).text(), "sequence");
			return editorToolResult(await createEditorSession(pi, filePath, model, crypto.randomUUID()));
		},
	});
	pi.registerTool({
		name: "uml_use_case_diagram",
		label: "UML Use-Case Diagram",
		description: "Create or revise a UML use-case diagram. Writes deterministic UML 2.5 XMI and returns a local editor URL. Use it to describe actors, use cases, and their associations, includes, extensions, or generalizations. Wait for user confirmation before treating the model as approved.",
		parameters: z.object({ model: z.string().describe("JSON-encoded UmlUseCaseModel with diagramType, title, elements, and relationships"), path: z.string().optional().describe("Project-relative .xmi path; defaults to docs/uml/<slug>-use-case.xmi") }),
		loadMode: "essential",
		approval: "write",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const model = parseBehaviorModelJson(params.model, "use-case");
			const filePath = resolveModelPath(ctx.cwd, params.path, `${model.title}-use-case`);
			const token = crypto.randomUUID();
			await persistModel(filePath, model, token);
			return editorToolResult(await createEditorSession(pi, filePath, model, token));
		},
	});
	pi.registerTool({
		name: "open_uml_use_case_diagram",
		label: "Open UML Use-Case Diagram",
		description: "Reopen a use-case diagram previously created by uml_use_case_diagram.",
		parameters: z.object({ path: z.string().describe("Project-relative path of an existing .xmi use-case diagram created by this extension") }),
		loadMode: "discoverable",
		approval: "read",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const filePath = resolveExistingModelPath(ctx.cwd, params.path);
			const model = parseOwnBehaviorXmi(await Bun.file(filePath).text(), "use-case");
			return editorToolResult(await createEditorSession(pi, filePath, model, crypto.randomUUID()));
		},
	});
	pi.registerTool({
		name: "uml_activity_diagram",
		label: "UML Activity Diagram",
		description: "Create or revise a UML activity diagram with actions, decisions, control flows, and concurrent branches. Writes UML XMI and returns an editor URL. Wait for user confirmation before treating the model as approved.",
		parameters: z.object({ model: z.string().describe("JSON-encoded activity model with diagramType, title, nodes and edges"), path: z.string().optional().describe("Project-relative .xmi path; defaults to docs/uml/<slug>-activity.xmi") }),
		loadMode: "essential", approval: "write",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const model = parseActivityModelJson(params.model);
			const filePath = resolveModelPath(ctx.cwd, params.path, `${model.title}-activity`);
			const token = crypto.randomUUID();
			await persistModel(filePath, model, token);
			return editorToolResult(await createEditorSession(pi, filePath, model, token));
		},
	});
	pi.registerTool({
		name: "open_uml_activity_diagram", label: "Open UML Activity Diagram",
		description: "Reopen an activity diagram created by this extension.",
		parameters: z.object({ path: z.string().describe("Project-relative path to an activity XMI file created by this extension") }),
		loadMode: "discoverable", approval: "read",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const filePath = resolveExistingModelPath(ctx.cwd, params.path);
			const model = parseOwnActivityXmi(await Bun.file(filePath).text());
			return editorToolResult(await createEditorSession(pi, filePath, model, crypto.randomUUID()));
		},
	});
	pi.registerTool({
		name: "uml_erd_diagram",
		label: "ERD Diagram",
		description: "Create or revise an entity-relationship diagram. Supports entities, typed fields, primary and foreign keys, and one-to-one, one-to-many, many-to-one, and many-to-many relationships. Writes deterministic UML 2.5 XMI and returns a local editor URL. Wait for user confirmation before treating the model as approved.",
		parameters: z.object({ model: z.string().describe("JSON-encoded ErdModel with diagramType erd, title, entities, and relationships"), path: z.string().optional().describe("Project-relative .xmi path; defaults to docs/uml/<slug>-erd.xmi") }),
		loadMode: "essential",
		approval: "write",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const model = parseErdModelJson(params.model);
			const filePath = resolveModelPath(ctx.cwd, params.path, `${model.title}-erd`);
			const token = crypto.randomUUID();
			await persistModel(filePath, model, token);
			return editorToolResult(await createEditorSession(pi, filePath, model, token));
		},
	});
	pi.registerTool({
		name: "open_uml_erd_diagram",
		label: "Open ERD Diagram",
		description: "Reopen an entity-relationship diagram previously created by uml_erd_diagram.",
		parameters: z.object({ path: z.string().describe("Project-relative path of an existing .xmi ERD created by this extension") }),
		loadMode: "discoverable",
		approval: "read",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const filePath = resolveExistingModelPath(ctx.cwd, params.path);
			const model = parseOwnErdXmi(await Bun.file(filePath).text());
			return editorToolResult(await createEditorSession(pi, filePath, model, crypto.randomUUID()));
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
	pi.registerCommand("uml", { description: "Explain how to create UML and ERD models", handler: async (_args, ctx) => { ctx.ui.notify("Ask me to create or revise a UML class, sequence, use-case, activity, or ERD diagram; I will return a local editor link.", "info"); } });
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

async function persistModel(filePath: string, model: AnyUmlModel, token: string): Promise<void> {
	await mkdir(dirname(filePath), { recursive: true });
	const temporaryPath = `${filePath}.${token}.tmp`;
	await Bun.write(temporaryPath, isUmlBehaviorModel(model) ? serializeBehaviorModel(model) : isErdModel(model) ? serializeErdModel(model) : isUmlActivityModel(model) ? serializeActivityModel(model) : serializeUmlModel(model));
	try { await rename(temporaryPath, filePath); } catch (error) { await unlink(temporaryPath).catch(() => undefined); throw error; }
}

async function ensureEditorServer(): Promise<void> {
	if (localServer) return;
	editorHtml ??= await Bun.file(`${import.meta.dir}/editor/index.html`).text();
	localServer = Bun.serve({ hostname: "::1", port: 0, fetch: handleEditorRequest });
}

async function createEditorSession(pi: ExtensionAPI, filePath: string, model: AnyUmlModel, token: string): Promise<{ token: string; url: string; path: string }> {
	await ensureEditorServer();
	if (!localServer) throw new Error("UML editor server did not start");
	const editor = isUmlBehaviorModel(model) ? "behavior" : isErdModel(model) ? "erd" : isUmlActivityModel(model) ? "activity" : "class";
	editorSessions.set(token, { token, filePath, model, editor, confirmed: false, pi });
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
		const match = /^\/uml\/([^/]+)(?:\/(model|confirm|assets\/[^?]*))?$/.exec(url.pathname);
		if (!match) return new Response("Not found", { status: 404 });
		const session = editorSessions.get(match[1]);
		if (!session) return jsonResponse({ error: "editor session not found" }, 404);
		if (!localServer || url.hostname !== editorHost(match[1]) || url.port !== String(localServer.port)) return new Response("Not found", { status: 404 });
		if (!match[2]) return new Response(editorHtml!.replaceAll("__EDITOR_KIND__", session.editor).replaceAll("__ASSET_BASE__", `/uml/${session.token}/assets`), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'none'" } });
		if (match[2].startsWith("assets/")) {
			const asset = match[2].slice("assets/".length);
			if (request.method !== "GET" || !Object.hasOwn(EDITOR_ASSETS, asset)) return new Response("Not found", { status: 404 });
			return new Response(Bun.file(`${import.meta.dir}/editor/${asset}`), { headers: { "content-type": EDITOR_ASSETS[asset], "cache-control": "no-store", "x-content-type-options": "nosniff" } });
		}
		if (match[2] === "model" && request.method === "GET") return jsonResponse({ model: session.model, path: session.filePath, editorKind: session.editor });
		if (match[2] === "confirm" && request.method === "POST") return confirmModel(request, session);
		return new Response("Method not allowed", { status: 405 });
	} catch (error) { return jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 500); }
}

async function confirmModel(request: Request, session: EditorSession): Promise<Response> {
	if (session.confirmed) return jsonResponse({ error: "model was already confirmed" }, 409);
	if (Number(request.headers.get("content-length") ?? "0") > 2_000_000) return jsonResponse({ error: "model payload is too large" }, 413);
	const payload: unknown = await request.json();
	if (payload === null || typeof payload !== "object" || Array.isArray(payload) || !("model" in payload)) return jsonResponse({ error: "request does not contain a supported UML model" }, 400);
	const model = session.editor === "class"
		? isUmlModel(payload.model) ? canonicalizeUmlModel(payload.model) : undefined
		: session.editor === "erd"
			? isErdModel(payload.model) ? canonicalizeErdModel(payload.model) : undefined
			: session.editor === "activity"
				? isUmlActivityModel(payload.model) ? canonicalizeActivityModel(payload.model) : undefined
				: isUmlBehaviorModel(payload.model) && isUmlBehaviorModel(session.model) && payload.model.diagramType === session.model.diagramType ? canonicalizeBehaviorModel(payload.model) : undefined;
	if (!model) return jsonResponse({ error: "request does not contain the editor's supported UML model" }, 400);
	await persistModel(session.filePath, model, session.token);
	session.model = model;
	session.confirmed = true;
	session.pi.sendUserMessage(`UML-модель подтверждена и записана в ${session.filePath}. Прочитай файл как источник истины. Каноническая модель JSON: ${JSON.stringify(model)}`);
	return jsonResponse({ ok: true, path: session.filePath });
}

function jsonResponse(value: unknown, status = 200): Response { return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }
