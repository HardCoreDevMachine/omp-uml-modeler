import { expect, test } from "bun:test";
import {
	canonicalizeActivityModel,
	isUmlActivityModel,
	parseActivityModelJson,
	parseOwnActivityXmi,
	serializeActivityModel,
	type UmlActivityModel,
} from "../extensions/uml-activity";

const activityModel: UmlActivityModel = {
	diagramType: "activity",
	title: `Fulfil & "approve" <order> 'flow'`,
	nodes: [
		{ kind: "initial", name: "Start" },
		{ kind: "action", name: `Review <order> & "quote" 'apostrophe'` },
		{ kind: "decision", name: "Approved?" },
		{ kind: "fork", name: "Parallel work" },
		{ kind: "action", name: "Charge card" },
		{ kind: "action", name: "Reserve inventory" },
		{ kind: "join", name: "Both complete" },
		{ kind: "merge", name: "Complete" },
		{ kind: "final", name: "Done" },
	],
	edges: [
		{ source: "Start", target: `Review <order> & "quote" 'apostrophe'` },
		{ source: `Review <order> & "quote" 'apostrophe'`, target: "Approved?" },
		{ source: "Approved?", target: "Parallel work", guard: `yes & <ready> "now" 'safe'` },
		{ source: "Approved?", target: "Complete", guard: "no" },
		{ source: "Parallel work", target: "Charge card" },
		{ source: "Parallel work", target: "Reserve inventory" },
		{ source: "Charge card", target: "Both complete" },
		{ source: "Reserve inventory", target: "Both complete" },
		{ source: "Both complete", target: "Complete" },
		{ source: "Complete", target: "Done" },
	],
	layout: {
		Start: { x: 80, y: 40 },
		[`Review <order> & "quote" 'apostrophe'`]: { x: 80, y: 150 },
		"Approved?": { x: 80, y: 270 },
		"Parallel work": { x: 80, y: 390 },
		"Charge card": { x: 300, y: 500 },
		"Reserve inventory": { x: 80, y: 500 },
		"Both complete": { x: 190, y: 620 },
		Complete: { x: 80, y: 740 },
		Done: { x: 80, y: 850 },
	},
};

test("round-trips all UML activity node types, control-flow guards, positions, and escaped text", () => {
	const xml = serializeActivityModel(activityModel);

	for (const type of ["InitialNode", "OpaqueAction", "DecisionNode", "MergeNode", "ForkNode", "JoinNode", "ActivityFinalNode"]) expect(xml).toContain(`xmi:type="uml:${type}"`);
	expect(xml).toContain('xmi:type="uml:ControlFlow"');
	expect(xml).toContain('name="Fulfil &amp; &quot;approve&quot; &lt;order&gt; &apos;flow&apos;"');
	expect(xml).toContain('value="yes &amp; &lt;ready&gt; &quot;now&quot; &apos;safe&apos;"');
	expect(xml).toContain('<node name="Start" x="80" y="40"/>');
	expect(parseOwnActivityXmi(xml)).toEqual(canonicalizeActivityModel(activityModel));
});

test("preserves an unguarded flow immediately before a guarded flow", () => {
	const model: UmlActivityModel = { diagramType: "activity", title: "Flow", nodes: [{ kind: "initial", name: "A" }, { kind: "decision", name: "B" }, { kind: "final", name: "C" }], edges: [{ source: "A", target: "B" }, { source: "B", target: "C", guard: "yes" }] };
	expect(parseOwnActivityXmi(serializeActivityModel(model))).toEqual(canonicalizeActivityModel(model));
});

test("canonicalizes activity models deterministically and round-trips empty arrays", () => {
	const reordered: UmlActivityModel = {
		...activityModel,
		nodes: [...activityModel.nodes].reverse(),
		edges: [...activityModel.edges].reverse(),
		layout: Object.fromEntries(Object.entries(activityModel.layout!).reverse()),
	};
	const empty: UmlActivityModel = { diagramType: "activity", title: "Empty activity", nodes: [], edges: [], layout: {} };

	expect(serializeActivityModel(reordered)).toBe(serializeActivityModel(activityModel));
	expect(parseActivityModelJson(JSON.stringify(empty))).toEqual(empty);
	expect(parseOwnActivityXmi(serializeActivityModel(empty))).toEqual(empty);
});

test("rejects invalid activity JSON, node kinds, guards, endpoints, and positions", () => {
	const wrongDiagram = { ...activityModel, diagramType: "sequence" };
	const invalidKind = { ...activityModel, nodes: [{ kind: "object", name: "Object node" }] };
	const invalidGuard = { ...activityModel, edges: [{ source: "Start", target: "Done", guard: 42 }] };

	expect(isUmlActivityModel(activityModel)).toBeTrue();
	expect(isUmlActivityModel(wrongDiagram)).toBeFalse();
	expect(isUmlActivityModel(invalidKind)).toBeFalse();
	expect(() => parseActivityModelJson("not JSON")).toThrow("model must be valid JSON");
	expect(() => parseActivityModelJson(JSON.stringify(wrongDiagram))).toThrow("supported activity UML model shape");
	expect(() => parseActivityModelJson(JSON.stringify(invalidKind))).toThrow("supported activity UML model shape");
	expect(() => parseActivityModelJson(JSON.stringify(invalidGuard))).toThrow("supported activity UML model shape");
	expect(() => canonicalizeActivityModel({ ...activityModel, nodes: [activityModel.nodes[0], { ...activityModel.nodes[0] }] })).toThrow('duplicate activity node "Start"');
	expect(() => canonicalizeActivityModel({ ...activityModel, edges: [{ source: "Start", target: "Missing" }] })).toThrow('activity control flow references unknown node "Missing"');
	expect(() => canonicalizeActivityModel({ ...activityModel, layout: { ...activityModel.layout, Start: { x: -1, y: 40 } } })).toThrow("non-negative finite x and y coordinates");
});

test("rejects an OMP XMI document for another UML diagram type", () => {
	const wrongDiagram = serializeActivityModel(activityModel).replace('xmi:type="uml:Activity"', 'xmi:type="uml:Class"');

	expect(() => parseOwnActivityXmi(wrongDiagram)).toThrow("XMI model contains no UML activity");
});
