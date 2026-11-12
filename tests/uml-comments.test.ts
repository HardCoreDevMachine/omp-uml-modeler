import { expect, test } from "bun:test";
import { parseOwnUmlXmi, serializeUmlModel, type UmlModel } from "../extensions/uml-modeler";

const modelWithComment: UmlModel = {
	title: "Commented model",
	elements: [{ kind: "class", name: "Order", visibility: "public", attributes: [], operations: [] }],
	relationships: [],
	comments: [{ id: "comment-1", body: "Created after payment", annotatedElements: ["Order"] }],
	layout: {
		Order: { x: 80, y: 80 },
		"comment:comment-1": { x: 420, y: 110 },
	},
};

test("round-trips a positioned UML comment and its annotated element through own XMI", () => {
	const xml = serializeUmlModel(modelWithComment);

	expect(xml).toContain('<ownedComment xmi:id="comment-');
	expect(xml).toContain('body="Created after payment"');
	expect(xml).toContain('<annotatedElement xmi:idref="element-');
	expect(parseOwnUmlXmi(xml)).toEqual({
		...modelWithComment,
		comments: [{ id: "comment-1", body: "Created after payment", annotatedElements: ["Order"] }],
	});
});

test("rejects comments attached to an unknown classifier", () => {
	const invalid: UmlModel = {
		...modelWithComment,
		comments: [{ id: "comment-1", body: "Orphan", annotatedElements: ["Missing"] }],
	};

	expect(() => serializeUmlModel(invalid)).toThrow('comment "comment-1" references unknown element "Missing"');
});
