import umlModelerExtension from "../extensions/uml-modeler";
import { expect, test } from "bun:test";
import {
	canonicalizeBehaviorModel,
	parseBehaviorModelJson,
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
		{ id: "message-submit", kind: "sync", from: "Customer", to: "Web app", name: "submit credentials" },
		{ id: "message-verify", kind: "async", from: "Web app", to: "Identity service", name: "verify" },
		{ id: "message-verified", kind: "reply", from: "Identity service", to: "Web app", name: "verified" },
		{ id: "message-create", kind: "create", from: "Web app", to: "Identity service", name: "create session" },
		{ id: "message-delete", kind: "delete", from: "Web app", to: "Identity service", name: "end session" },
	],
	activations: [{ id: "activation-web", participant: "Web app", start: "message-submit", end: "message-verified" }],
	layout: {
		Customer: { x: 80, y: 60 },
		"Web app": { x: 440, y: 60 },
		"Identity service": { x: 820, y: 60 },
	},
};

const framedSequenceModel: UmlSequenceModel = {
	diagramType: "sequence",
	title: "Place order",
	participants: [
		{ kind: "actor", name: "Customer" },
		{ kind: "lifeline", name: "Order service" },
		{ kind: "lifeline", name: "Payment service" },
	],
	messages: [
		{
			id: "frame-alt",
			kind: "alt",
			covered: ["Customer", "Order service", "Payment service"],
			bounds: { x: 70, y: 150, width: 930, height: 480 },
			operands: [
				{
					guard: "payment accepted",
					messages: [
						{ id: "message-submit", kind: "sync", from: "Customer", to: "Order service", name: "place order" },
						{
							id: "frame-loop",
							kind: "loop",
							covered: ["Order service", "Payment service"],
							bounds: { x: 390, y: 240, width: 570, height: 180 },
							operands: [{ guard: "each payment attempt", messages: [
								{ id: "message-authorize", kind: "sync", from: "Order service", to: "Payment service", name: "authorize" },
								{ id: "message-authorized", kind: "reply", from: "Payment service", to: "Order service", name: "authorized" },
							] }],
						},
					],
				},
				{
					guard: "else",
					messages: [{
						id: "frame-opt",
						kind: "opt",
						covered: ["Customer", "Order service"],
						bounds: { x: 70, y: 450, width: 560, height: 130 },
						operands: [{ guard: "show retry option", messages: [
							{ id: "message-reject", kind: "reply", from: "Order service", to: "Customer", name: "payment declined" },
						] }],
					}],
				},
			],
		},
		{
			id: "frame-par",
			kind: "par",
			covered: ["Customer", "Order service", "Payment service"],
			bounds: { x: 70, y: 660, width: 930, height: 220 },
			operands: [
				{ guard: "", messages: [{ id: "message-notify", kind: "async", from: "Order service", to: "Customer", name: "notify customer" }] },
				{ guard: "", messages: [{ id: "message-audit", kind: "async", from: "Order service", to: "Payment service", name: "record audit" }] },
			],
		},
	],
	activations: [{ id: "activation-order", participant: "Order service", start: "message-submit", end: "message-authorized" }],
	layout: {
		Customer: { x: 80, y: 60 },
		"Order service": { x: 440, y: 60 },
		"Payment service": { x: 820, y: 60 },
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

test("serializes and parses all supported sequence messages and activation specifications", () => {
	const xml = serializeBehaviorModel(sequenceModel);

	expect(xml).toContain('xmi:type="uml:Interaction"');
	expect(xml).toContain('xmi:type="uml:Actor"');
	expect(xml).toContain('messageSort="synchCall"');
	expect(xml).toContain('messageSort="asynchCall"');
	expect(xml).toContain('messageSort="reply"');
	expect(xml).toContain('messageSort="createMessage"');
	expect(xml).toContain('messageSort="deleteMessage"');
	expect(xml).toContain('xmi:type="uml:BehaviorExecutionSpecification"');
	expect(parseOwnBehaviorXmi(xml, "sequence")).toEqual(canonicalizeBehaviorModel(sequenceModel));
});

test("round-trips nested alt, opt, loop, and par frames with bounds", () => {
	const xml = serializeBehaviorModel(framedSequenceModel);

	for (const kind of ["alt", "opt", "loop", "par"]) expect(xml).toContain(`interactionOperator="${kind}"`);
	expect(xml).toContain('xmi:type="uml:InteractionOperand"');
	expect(xml).toContain('<sequence>');
	const parsed = parseOwnBehaviorXmi(xml, "sequence");
	expect(parsed).toEqual(canonicalizeBehaviorModel(framedSequenceModel));
	expect(serializeBehaviorModel(parsed)).toBe(xml);
});

test("allows frame-first empty operands", () => {
	const frameFirst: UmlSequenceModel = {
		diagramType: "sequence",
		title: "Choose path",
		participants: [{ kind: "actor", name: "User" }, { kind: "lifeline", name: "Service" }],
		messages: [
			{ id: "frame-alt", kind: "alt", covered: ["User", "Service"], operands: [{ guard: "available", messages: [] }, { guard: "else", messages: [] }] },
			{ id: "frame-opt", kind: "opt", covered: ["User", "Service"], operands: [{ guard: "remember choice", messages: [] }] },
			{ id: "frame-loop", kind: "loop", covered: ["User", "Service"], operands: [{ guard: "each attempt", messages: [] }] },
			{ id: "frame-par", kind: "par", covered: ["User", "Service"], operands: [{ guard: "", messages: [] }, { guard: "", messages: [] }] },
		],
		activations: [],
	};

	expect(parseOwnBehaviorXmi(serializeBehaviorModel(frameFirst), "sequence")).toEqual(canonicalizeBehaviorModel(frameFirst));
});

test("normalizes flat legacy JSON and XMI without ids or activations", () => {
	const legacyJson = {
		diagramType: "sequence",
		title: "Legacy",
		participants: [{ kind: "actor", name: "User" }, { kind: "lifeline", name: "Service" }],
		messages: [{ kind: "sync", from: "User", to: "Service", name: "request" }],
	};
	const normalized = parseBehaviorModelJson(JSON.stringify(legacyJson), "sequence");
	expect(normalized).toEqual({
		diagramType: "sequence",
		title: "Legacy",
		participants: legacyJson.participants,
		messages: [{ id: "message-1", kind: "sync", from: "User", to: "Service", name: "request" }],
		activations: [],
	});

	const legacyXmi = `<?xml version="1.0" encoding="UTF-8"?>
<!-- OMP UML Modeler -->
<xmi:XMI xmi:version="2.5" xmlns:xmi="http://www.omg.org/spec/XMI/20131001" xmlns:uml="http://www.omg.org/spec/UML/20161101">
  <uml:Model xmi:id="model-legacy" name="Legacy">
    <packagedElement xmi:type="uml:Actor" xmi:id="actor-user" name="User"/>
    <packagedElement xmi:type="uml:Interaction" xmi:id="interaction-legacy" name="Legacy">
      <ownedAttribute xmi:type="uml:Property" xmi:id="participant-user" name="User" type="actor-user"/>
      <ownedAttribute xmi:type="uml:Property" xmi:id="participant-service" name="Service"/>
      <lifeline xmi:id="lifeline-user" name="User" represents="participant-user"/>
      <lifeline xmi:id="lifeline-service" name="Service" represents="participant-service"/>
      <fragment xmi:type="uml:MessageOccurrenceSpecification" xmi:id="message-request-send" covered="lifeline-user" message="message-request"/>
      <fragment xmi:type="uml:MessageOccurrenceSpecification" xmi:id="message-request-receive" covered="lifeline-service" message="message-request"/>
      <message xmi:id="message-request" name="request" messageSort="synchCall" sendEvent="message-request-send" receiveEvent="message-request-receive"/>
    </packagedElement>
  </uml:Model>
</xmi:XMI>
`;
	expect(parseOwnBehaviorXmi(legacyXmi, "sequence")).toEqual(normalized);
});

test("validates frame bounds, coverage, and activation order", () => {
	const invalidBounds: UmlSequenceModel = {
		diagramType: "sequence",
		title: "Invalid frame",
		participants: [{ kind: "lifeline", name: "A" }, { kind: "lifeline", name: "B" }],
		messages: [{ id: "frame-1", kind: "opt", covered: ["A", "B"], bounds: { x: 0, y: 0, width: 0, height: 30 }, operands: [{ guard: "condition", messages: [] }] }],
		activations: [],
	};
	expect(() => validateBehaviorModel(invalidBounds)).toThrow("sequence frame bounds must use non-negative finite x and y with positive finite width and height");

	const invalidCoverage: UmlSequenceModel = {
		...invalidBounds,
		messages: [{ id: "frame-1", kind: "opt", covered: ["A"], bounds: { x: 0, y: 0, width: 30, height: 30 }, operands: [{ guard: "condition", messages: [{ id: "message-1", kind: "sync", from: "A", to: "B", name: "call" }] }] }],
	};
	expect(() => validateBehaviorModel(invalidCoverage)).toThrow("sequence frame coverage must include every nested message endpoint");

	const invalidActivation: UmlSequenceModel = {
		diagramType: "sequence",
		title: "Invalid activation",
		participants: [{ kind: "lifeline", name: "A" }, { kind: "lifeline", name: "B" }],
		messages: [
			{ id: "message-1", kind: "sync", from: "A", to: "B", name: "call" },
			{ id: "message-2", kind: "reply", from: "B", to: "A", name: "reply" },
		],
		activations: [{ id: "activation-1", participant: "B", start: "message-2", end: "message-1" }],
	};
	expect(() => validateBehaviorModel(invalidActivation)).toThrow("sequence activation must end after it starts");
});

test("rejects sequence messages with an unknown participant", () => {
	const invalid: UmlSequenceModel = {
		...sequenceModel,
		messages: [{ id: "message-invalid", kind: "sync", from: "Customer", to: "Missing", name: "submit credentials" }],
		activations: [],
	};

	expect(() => validateBehaviorModel(invalid)).toThrow('sequence message references unknown participant "Missing"');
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
