import umlModelerExtension from "../extensions/uml-modeler";
import { expect, test } from "bun:test";
import {
	canonicalizeBehaviorModel,
	parseOwnBehaviorXmi,
	serializeBehaviorModel,
	type UmlSequenceModel,
	type UmlUseCaseModel,
	validateBehaviorModel,
} from "../extensions/uml-modeler";

const sequenceModel: UmlSequenceModel = {
	diagramType: "sequence",
	title: "Sign in",
	participants: [
		{ kind: "actor", name: "Customer" },
		{ kind: "lifeline", name: "Web app" },
		{ kind: "lifeline", name: "Identity service" },
	],
	messages: [
		{ kind: "sync", from: "Customer", to: "Web app", name: "submit credentials" },
		{ kind: "async", from: "Web app", to: "Identity service", name: "verify" },
		{ kind: "reply", from: "Identity service", to: "Web app", name: "verified" },
		{ kind: "create", from: "Web app", to: "Identity service", name: "create session" },
		{ kind: "delete", from: "Web app", to: "Identity service", name: "end session" },
	],
	layout: {
		Customer: { x: 80, y: 60 },
		"Web app": { x: 440, y: 60 },
		"Identity service": { x: 820, y: 60 },
	},
};

const useCaseModel: UmlUseCaseModel = {
	diagramType: "use-case",
	title: "Checkout",
	elements: [
		{ kind: "actor", name: "Shopper" },
		{ kind: "actor", name: "Member" },
		{ kind: "usecase", name: "Place order" },
		{ kind: "usecase", name: "Calculate discount" },
		{ kind: "usecase", name: "Offer gift wrap" },
	],
	relationships: [
		{ kind: "association", source: "Shopper", target: "Place order" },
		{ kind: "include", source: "Place order", target: "Calculate discount" },
		{ kind: "extend", source: "Offer gift wrap", target: "Place order" },
		{ kind: "generalization", source: "Member", target: "Shopper" },
	],
	layout: {
		Shopper: { x: 80, y: 150 },
		Member: { x: 80, y: 420 },
		"Place order": { x: 520, y: 150 },
		"Calculate discount": { x: 900, y: 150 },
		"Offer gift wrap": { x: 520, y: 420 },
	},
};

test("serializes and parses all supported sequence messages as UML interaction XMI", () => {
	const xml = serializeBehaviorModel(sequenceModel);

	expect(xml).toContain('xmi:type="uml:Interaction"');
	expect(xml).toContain('xmi:type="uml:Actor"');
	expect(xml).toContain('messageSort="synchCall"');
	expect(xml).toContain('messageSort="asynchCall"');
	expect(xml).toContain('messageSort="reply"');
	expect(xml).toContain('messageSort="createMessage"');
	expect(xml).toContain('messageSort="deleteMessage"');
	expect(parseOwnBehaviorXmi(xml, "sequence")).toEqual(canonicalizeBehaviorModel(sequenceModel));
});

test("serializes and parses use-case actors, use cases, and relationship kinds", () => {
	const xml = serializeBehaviorModel(useCaseModel);

	expect(xml).toContain('xmi:type="uml:Actor"');
	expect(xml).toContain('xmi:type="uml:UseCase"');
	expect(xml).toContain('xmi:type="uml:Association"');
	expect(xml).toContain('xmi:type="uml:Include"');
	expect(xml).toContain('xmi:type="uml:Extend"');
	expect(parseOwnBehaviorXmi(xml, "use-case")).toEqual(canonicalizeBehaviorModel(useCaseModel));
});

test("rejects sequence messages with an unknown participant", () => {
	const invalid: UmlSequenceModel = {
		...sequenceModel,
		messages: [{ kind: "sync", from: "Customer", to: "Missing", name: "submit credentials" }],
	};

	expect(() => validateBehaviorModel(invalid)).toThrow('sequence message references unknown participant "Missing"');
});

test("rejects use-case include relationships attached to actors", () => {
	const invalid: UmlUseCaseModel = {
		...useCaseModel,
		relationships: [{ kind: "include", source: "Shopper", target: "Place order" }],
	};

	expect(() => validateBehaviorModel(invalid)).toThrow("include requires use-case endpoints");
});

test("parses a generalized use-case element after a self-closing element", () => {
	const mixed: UmlUseCaseModel = {
		diagramType: "use-case",
		title: "Actor hierarchy",
		elements: [{ kind: "actor", name: "Base actor" }, { kind: "actor", name: "Special actor" }],
		relationships: [{ kind: "generalization", source: "Special actor", target: "Base actor" }],
	};

	expect(parseOwnBehaviorXmi(serializeBehaviorModel(mixed), "use-case")).toEqual(canonicalizeBehaviorModel(mixed));
});

test("registers sequence and use-case create and open tools", () => {
	const tools: string[] = [];
	const schema = { describe: () => schema, optional: () => schema };
	const pi = {
		zod: { object: () => schema, string: () => schema },
		registerTool: (tool: { name: string }) => tools.push(tool.name),
		registerCommand: () => undefined,
	};

	umlModelerExtension(pi as never);
	expect(tools).toEqual(expect.arrayContaining(["uml_sequence_diagram", "open_uml_sequence_diagram", "uml_use_case_diagram", "open_uml_use_case_diagram"]));
});
