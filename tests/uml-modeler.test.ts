import { expect, test } from "bun:test";
import {
	canonicalizeUmlModel,
	parseOwnUmlXmi,
	serializeUmlModel,
	validateUmlModel,
	type UmlModel,
} from "../extensions/uml-modeler";

const completeModel: UmlModel = {
	title: "Account management",
	elements: [
		{
			kind: "class",
			name: "User",
			visibility: "public",
			attributes: [{ name: "id", type: "UUID", visibility: "private", multiplicity: "1" }],
			operations: [{ name: "deactivate", visibility: "public", parameters: [], returnType: "void" }],
		},
		{ kind: "class", name: "Admin", visibility: "public", attributes: [], operations: [] },
		{ kind: "class", name: "Session", visibility: "public", attributes: [], operations: [] },
		{ kind: "class", name: "Address", visibility: "public", attributes: [], operations: [] },
		{ kind: "class", name: "UserRepository", visibility: "public", attributes: [], operations: [] },
		{ kind: "class", name: "UserService", visibility: "public", attributes: [], operations: [] },
		{ kind: "interface", name: "Repository", visibility: "public", attributes: [], operations: [] },
		{ kind: "enumeration", name: "UserStatus", visibility: "public", literals: ["active", "suspended"] },
	],
	relationships: [
		{ kind: "generalization", source: "Admin", target: "User" },
		{ kind: "realization", source: "UserRepository", target: "Repository" },
		{ kind: "association", source: "User", target: "Session", sourceMultiplicity: "1", targetMultiplicity: "0..*" },
		{ kind: "aggregation", source: "User", target: "Address", targetMultiplicity: "0..1" },
		{ kind: "composition", source: "User", target: "Address", targetMultiplicity: "1" },
		{ kind: "dependency", source: "UserService", target: "Repository" },
	],
};

test("serializes every supported static-model element as canonical UML XMI", () => {
	const xml = serializeUmlModel(completeModel);

	expect(xml).toContain('xmi:version="2.5"');
	expect(xml).toContain('xmlns:uml="http://www.omg.org/spec/UML/20161101"');
	expect(xml).not.toContain("omp-");
	expect(parseOwnUmlXmi(xml)).toEqual(canonicalizeUmlModel(completeModel));
});

test("serializes the same semantic model to identical XML despite input order", () => {
	const reordered: UmlModel = {
		...completeModel,
		elements: [...completeModel.elements].reverse(),
		relationships: [...completeModel.relationships].reverse(),
	};

	expect(serializeUmlModel(reordered)).toBe(serializeUmlModel(completeModel));
});

test("rejects relationships with a missing endpoint before an editor link is created", () => {
	const invalid: UmlModel = {
		title: "Invalid model",
		elements: [{ kind: "class", name: "User", visibility: "public", attributes: [], operations: [] }],
		relationships: [{ kind: "dependency", source: "User", target: "Missing" }],
	};

	expect(() => validateUmlModel(invalid)).toThrow('references unknown element "Missing"');
});

test("refuses an XMI document not created by this extension", () => {
	expect(() => parseOwnUmlXmi('<xmi:XMI xmi:version="2.5"/>')).toThrow("only XMI files created by OMP UML Modeler can be opened");
});
