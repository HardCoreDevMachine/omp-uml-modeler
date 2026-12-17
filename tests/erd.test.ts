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

test("round-trips entity descriptions with and without explicit size", () => {
	const described: ErdModel = { ...model, entities: model.entities.map((entity, index) => ({ ...entity, ...(index < 2 ? { description: `Entity ${index} & <details>\nsecond line` } : {}), ...(index === 0 ? { size: { width: 320, height: 140 } } : {}) })) };
	const xml = serializeErdModel(described);
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(described));
	expect(() => validateErdModel({ ...described, entities: [{ ...described.entities[0], description: 12 } as never] })).toThrow();
});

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

const sizedModel: ErdModel = {
	...model,
	entities: model.entities.map(entity => entity.name === "Customer" ? { ...entity, size: { width: 360, height: 220 } } : entity),
};

const groupedModel: ErdModel = {
	...model,
	entities: model.entities.map(entity => entity.name === "Customer" ? { ...entity, size: { width: 360, height: 220 }, description: "Customer & <details>" } : entity.name === "Order" ? { ...entity, description: "Orders by customers" } : entity),
	groups: [
		{ name: `Checkout & <orders> "quoted" 'single'`, members: ["Order", "Customer"] },
		{ name: "Catalog", members: ["Product"] },
		{ name: "Empty", members: [] },
	],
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

test("round-trips optional entity sizes through ERD metadata", () => {
	const xml = serializeErdModel(sizedModel);

	expect(xml).toContain('<entity name="Customer" width="360" height="220"/>');
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(sizedModel));
});
test("round-trips ERD groups with entity sizes and descriptions", () => {
	const xml = serializeErdModel(groupedModel);

	expect(xml).toContain('<group name="Checkout &amp; &lt;orders&gt; &quot;quoted&quot; &apos;single&apos;">');
	expect(xml).toContain('<member entity="Customer"/>');
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(groupedModel));
});

test("round-trips empty ERD groups", () => {
	const emptyGroupModel: ErdModel = { ...model, groups: [{ name: "Unassigned", members: [] }] };
	const xml = serializeErdModel(emptyGroupModel);

	expect(xml).toContain('<group name="Unassigned"/>');
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(emptyGroupModel));
});


test("opens legacy ERD XMI without group or entity size metadata", () => {
	const xml = serializeErdModel(model);

	expect(xml).not.toContain("<entity ");
	expect(xml).not.toContain("<group ");
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(model));
});

test("round-trips field comments and standalone comments with IDs, text, and layout", () => {
	const xml = serializeErdModel(commentedModel);

	expect(xml).toContain('<ownedComment xmi:id="comment-');
	expect(xml).toContain('comment="Customer&apos;s &lt;email&gt; &amp; &quot;quoted&quot;; literal &amp;amp;"');
	expect(parseOwnErdXmi(xml)).toEqual(canonicalizeErdModel(commentedModel));
});

test("validates ERD group names and members", () => {
	const duplicateGroups: ErdModel = { ...model, groups: [{ name: "Domain", members: [] }, { name: " Domain ", members: [] }] };
	const duplicateMembers: ErdModel = { ...model, groups: [{ name: "Domain", members: ["Customer", " Customer "] }] };
	const missingMember: ErdModel = { ...model, groups: [{ name: "Domain", members: ["Missing"] }] };
	const emptyName: ErdModel = { ...model, groups: [{ name: " ", members: [] }] };

	expect(() => validateErdModel(duplicateGroups)).toThrow('duplicate ERD group "Domain"');
	expect(() => validateErdModel(duplicateMembers)).toThrow('duplicate member in ERD group "Domain"');
	expect(() => validateErdModel(missingMember)).toThrow('ERD group "Domain" references unknown entity "Missing"');
	expect(() => validateErdModel(emptyName)).toThrow("ERD group name must be a non-empty string");
});

test("rejects invalid ERD group metadata", () => {
	const xml = serializeErdModel(groupedModel);
	const unknownMember = xml.replace('<member entity="Customer"/>', '<member entity="Missing"/>');
	const duplicateGroup = xml.replace("</erd>", '      <group name="Catalog"/>\n    </erd>');
	const duplicateMember = xml.replace('<member entity="Customer"/>', '<member entity="Customer"/>\n        <member entity="Customer"/>');

	expect(() => parseOwnErdXmi(unknownMember)).toThrow('references unknown entity "Missing"');
	expect(() => parseOwnErdXmi(duplicateGroup)).toThrow('duplicate ERD group metadata for "Catalog"');
	expect(() => parseOwnErdXmi(duplicateMember)).toThrow('duplicate ERD group member metadata');
});

test("validates positive finite optional entity sizes", () => {
	const zeroWidth: ErdModel = {
		...model,
		entities: model.entities.map(entity => entity.name === "Customer" ? { ...entity, size: { width: 0, height: 220 } } : entity),
	};
	const infiniteHeight: ErdModel = {
		...model,
		entities: model.entities.map(entity => entity.name === "Customer" ? { ...entity, size: { width: 360, height: Infinity } } : entity),
	};

	expect(() => validateErdModel(zeroWidth)).toThrow('ERD entity "Customer" size must use positive finite width and height');
	expect(() => validateErdModel(infiniteHeight)).toThrow('ERD entity "Customer" size must use positive finite width and height');
});

test("rejects invalid, duplicate, and orphaned entity size metadata", () => {
	const xml = serializeErdModel(sizedModel);
	const duplicate = xml.replace("</erd>", '      <entity name="Customer" width="360" height="220"/>\n    </erd>');
	const orphan = xml.replace('<entity name="Customer"', '<entity name="Missing"');

	expect(() => parseOwnErdXmi(xml.replace('width="360"', 'width="0"'))).toThrow('ERD entity metadata for "Customer" must use positive finite width and height');
	expect(() => parseOwnErdXmi(duplicate)).toThrow('duplicate ERD entity metadata for "Customer"');
	expect(() => parseOwnErdXmi(orphan)).toThrow('ERD entity metadata references unknown entity "Missing"');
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
	const malformedComment = JSON.stringify({ ...model, entities: [{ ...model.entities[0], fields: [{ ...model.entities[0].fields[0], comment: 42 }] }] });
	const malformedSize = JSON.stringify({ ...model, entities: model.entities.map(entity => entity.name === "Customer" ? { ...entity, size: { width: "360", height: 220 } } : entity) });
	const malformedGroups = JSON.stringify({ ...model, groups: [{ name: "Domain", members: ["Customer", 42] }] });
	await expect(tool!.execute!("id", { model: malformedComment }, undefined, undefined, undefined)).rejects.toThrow("supported ERD model shape");
	await expect(tool!.execute!("id", { model: malformedSize }, undefined, undefined, undefined)).rejects.toThrow("supported ERD model shape");
	await expect(tool!.execute!("id", { model: malformedGroups }, undefined, undefined, undefined)).rejects.toThrow("supported ERD model shape");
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
