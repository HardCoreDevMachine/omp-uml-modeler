import { expect, test } from "bun:test";
import umlModelerExtension, {
	canonicalizeErdModel,
	parseOwnErdXmi,
	serializeErdModel,
	type ErdModel,
	validateErdModel,
} from "../extensions/uml-modeler";

const model: ErdModel = {
	diagramType: "erd",
	title: "Checkout data",
	entities: [
		{ name: "Customer", fields: [{ name: "id", type: "UUID", isPrimaryKey: true }, { name: "email", type: "text" }] },
		{ name: "Profile", fields: [{ name: "id", type: "UUID", isPrimaryKey: true, isForeignKey: true }] },
		{ name: "Order", fields: [{ name: "id", type: "UUID", isPrimaryKey: true }, { name: "customer_id", type: "UUID", isForeignKey: true }, { name: "note", type: "text", nullable: true }] },
		{ name: "Product", fields: [{ name: "id", type: "UUID", isPrimaryKey: true }] },
	],
	relationships: [
		{ kind: "one-to-one", source: "Customer", target: "Profile", name: "has" },
		{ kind: "one-to-many", source: "Customer", target: "Order", name: "places" },
		{ kind: "many-to-one", source: "Order", target: "Customer", name: "belongs to" },
		{ kind: "many-to-many", source: "Order", target: "Product", name: "contains" },
	],
	layout: { Customer: { x: 80, y: 90 }, Profile: { x: 400, y: 90 }, Order: { x: 80, y: 340 }, Product: { x: 400, y: 340 } },
};

const commentedModel: ErdModel = {
	...model,
	entities: model.entities.map(entity => ({
		...entity,
		fields: entity.fields.map(field => field.name === "email" ? { ...field, comment: `Customer's <email> & "quoted"; literal &amp;` } : field),
	})),
	comments: [
		{ id: `note<&"'`, body: "line one <&>\nline two &amp;", annotatedElements: ["Customer"] },
		{ id: "free-note", body: "Standalone <note> & \"text\"" },
	],
	layout: {
		...model.layout,
		"comment:note<&\"'": { x: 700, y: 120 },
		"comment:free-note": { x: 700, y: 300 },
	},
};


test("serializes ERD entities, keys, and all cardinality relationship kinds as UML XMI", () => {
	const xml = serializeErdModel(model);

	expect(xml).toContain('xmi:type="uml:Class"');
	expect(xml).toContain('xmi:type="uml:Association"');
	expect(xml).toContain('<erd>');
	expect(xml).toContain('primaryKey="true"');
	expect(xml).toContain('foreignKey="true"');
	expect(xml).toContain('kind="many-to-many"');
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(model));
});

test("round-trips field comments and standalone comments with IDs, text, and layout", () => {
	const xml = serializeErdModel(commentedModel);

	expect(xml).toContain('<ownedComment xmi:id="comment-');
	expect(xml).toContain('comment="Customer&apos;s &lt;email&gt; &amp; &quot;quoted&quot;; literal &amp;amp;"');
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(commentedModel));
});

test("validates ERD comment fields and comment layout targets", () => {
	const invalidField: ErdModel = {
		...model,
		entities: [{ ...model.entities[0], fields: [{ ...model.entities[0].fields[0], comment: 42 as never }] }],
	};
	const invalidLayout: ErdModel = {
		...commentedModel,
		layout: { ...commentedModel.layout, "comment:missing": { x: 10, y: 10 } },
	};

	expect(() => validateErdModel(invalidField)).toThrow('comment must be a string');
	expect(() => validateErdModel(invalidLayout)).toThrow('references unknown entity "comment:missing"');
});

test("rejects malformed optional comment fields at the ERD tool boundary", async () => {
	const registered: { name: string; execute?: (...args: unknown[]) => Promise<unknown> }[] = [];
	const schema = { describe: () => schema, optional: () => schema };
	const pi = {
		zod: { object: () => schema, string: () => schema },
		registerTool: (tool: { name: string; execute?: (...args: unknown[]) => Promise<unknown> }) => registered.push(tool),
		registerCommand: () => undefined,
	};
	umlModelerExtension(pi as never);
	const tool = registered.find(value => value.name === "uml_erd_diagram");
	expect(tool?.execute).toBeDefined();
	const malformed = JSON.stringify({ ...model, entities: [{ ...model.entities[0], fields: [{ ...model.entities[0].fields[0], comment: 42 }] }] });
	await expect(tool!.execute!("id", { model: malformed }, undefined, undefined, undefined)).rejects.toThrow("supported ERD model shape");
});

test("rejects an ERD relationship whose entity does not exist", () => {
	const invalid: ErdModel = { ...model, relationships: [{ kind: "one-to-many", source: "Customer", target: "Missing" }] };

	expect(() => validateErdModel(invalid)).toThrow('references unknown entity "Missing"');
});

test("rejects conflicting cardinalities between the same entity pair", () => {
	const invalid: ErdModel = { ...model, relationships: [{ kind: "one-to-one", source: "Customer", target: "Profile" }, { kind: "one-to-many", source: "Customer", target: "Profile" }] };

	expect(() => validateErdModel(invalid)).toThrow("duplicate ERD relationship between the same entities");
});

test("registers ERD creation and opening tools", () => {
	const tools: string[] = [];
	const schema = { describe: () => schema, optional: () => schema };
	const pi = {
		zod: { object: () => schema, string: () => schema },
		registerTool: (tool: { name: string }) => tools.push(tool.name),
		registerCommand: () => undefined,
	};

	umlModelerExtension(pi as never);
	expect(tools).toEqual(expect.arrayContaining(["uml_erd_diagram", "open_uml_erd_diagram"]));
});
