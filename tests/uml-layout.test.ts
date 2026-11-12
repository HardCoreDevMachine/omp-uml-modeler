import { expect, test } from "bun:test";
import { parseOwnUmlXmi, serializeUmlModel, type UmlModel } from "../extensions/uml-modeler";

const laidOutModel: UmlModel = {
	title: "Positioned model",
	elements: [
		{ kind: "class", name: "User", visibility: "public", attributes: [], operations: [] },
		{ kind: "interface", name: "Repository", visibility: "public", attributes: [], operations: [] },
	],
	relationships: [{ kind: "realization", source: "User", target: "Repository" }],
	layout: {
		User: { x: 640, y: 320 },
		Repository: { x: 120, y: 80 },
	},
};

test("round-trips manually positioned diagram nodes through own XMI metadata", () => {
	const xml = serializeUmlModel(laidOutModel);

	expect(xml).toContain('<xmi:Extension extender="omp-uml-modeler">');
	expect(xml).toContain('<node name="Repository" x="120" y="80"/>');
	expect(parseOwnUmlXmi(xml).layout).toEqual({
		Repository: { x: 120, y: 80 },
		User: { x: 640, y: 320 },
	});
});

test("rejects layout coordinates for unknown elements", () => {
	const invalid: UmlModel = {
		...laidOutModel,
		layout: { Missing: { x: 0, y: 0 } },
	};

	expect(() => serializeUmlModel(invalid)).toThrow('layout references unknown element "Missing"');
});
