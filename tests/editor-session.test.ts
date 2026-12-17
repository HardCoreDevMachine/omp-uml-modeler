import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import umlModelerExtension from "../extensions/uml-modeler";

type EditorModel = { title: string; [key: string]: unknown };
type EditorResult = { details: { url: string; path: string; model: EditorModel; revision: string; proposed: boolean } };
type RegisteredTool = { execute: (...args: unknown[]) => Promise<unknown> };

function registerTools(messages: string[] = []): Map<string, RegisteredTool> {
	const tools = new Map<string, RegisteredTool>();
	const schema = { describe: () => schema, optional: () => schema };
	umlModelerExtension({ zod: { object: () => schema, string: () => schema }, registerTool: (tool: RegisteredTool & { name: string }) => tools.set(tool.name, tool), registerCommand: () => undefined, sendUserMessage: (message: string) => messages.push(message) } as never);
	return tools;
}

function requestEditor(result: EditorResult, suffix = "", init: RequestInit = {}): Promise<Response> {
	const url = new URL(result.details.url);
	return fetch(`http://[::1]:${url.port}${url.pathname}${suffix}`, { ...init, headers: { ...init.headers, host: url.host } });
}

function confirmEditor(result: EditorResult, model: unknown): Promise<Response> {
	return requestEditor(result, "/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, revision: result.details.revision }) });
}

function cancelEditor(result: EditorResult): Promise<Response> {
	return requestEditor(result, "/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ revision: result.details.revision }) });
}

test("editor serves only session assets and keeps existing create and open flows", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-editor-test-"));
	const messages: string[] = [];
	const tools = registerTools(messages);
	const model = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
	try {
		const created = await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(model), path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect(created.details.proposed).toBe(false);
		const page = await requestEditor(created);
		const pageText = await page.text();
		expect(pageText).toContain(`data-editor="activity"`);
		expect(pageText).toContain('id="cancel"');
		const loaded = await (await requestEditor(created, "/model")).json() as { model: typeof model; editorKind: string; revision: string };
		expect(loaded.editorKind).toBe("activity");
		expect(loaded.model).toEqual(model);
		expect(loaded.revision).toMatch(/^[a-f0-9]{64}$/);
		const asset = await requestEditor(created, "/assets/app.js");
		expect(asset.status).toBe(200);
		expect(asset.headers.get("content-type")).toContain("javascript");
		expect((await requestEditor(created, "/assets/unknown.js")).status).toBe(404);
		const url = new URL(created.details.url);
		expect((await fetch(`http://[::1]:${url.port}${url.pathname}/model`, { headers: { host: `localhost:${url.port}` } })).status).toBe(404);
		const updated = { ...model, title: "Edited" };
		expect((await confirmEditor(created, updated)).status).toBe(200);
		expect((await confirmEditor(created, updated)).status).toBe(409);
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toContain('name="Edited"');
		const reopened = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect(reopened.details.model).toEqual(updated);
		expect(messages).toHaveLength(1);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("proposes and confirms updates for every supported diagram type", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-proposal-types-"));
	const tools = registerTools();
	const diagrams = [
		{ create: "uml_class_diagram", open: "open_uml_class_diagram", path: "class.xmi", model: { title: "Class", elements: [{ kind: "class", name: "Account", visibility: "public", attributes: [], operations: [] }], relationships: [] } },
		{ create: "uml_sequence_diagram", open: "open_uml_sequence_diagram", path: "sequence.xmi", model: { diagramType: "sequence", title: "Sequence", participants: [{ kind: "actor", name: "User" }, { kind: "lifeline", name: "Service" }], messages: [{ id: "request", kind: "sync", from: "User", to: "Service", name: "request" }], activations: [] } },
		{ create: "uml_use_case_diagram", open: "open_uml_use_case_diagram", path: "use-case.xmi", model: { diagramType: "use-case", title: "Use case", elements: [{ kind: "actor", name: "User" }, { kind: "usecase", name: "Sign in" }], relationships: [{ kind: "association", source: "User", target: "Sign in" }] } },
		{ create: "uml_activity_diagram", open: "open_uml_activity_diagram", path: "activity.xmi", model: { diagramType: "activity", title: "Activity", nodes: [{ kind: "action", name: "Start" }], edges: [] } },
		{ create: "uml_erd_diagram", open: "open_uml_erd_diagram", path: "erd.xmi", model: { diagramType: "erd", title: "ERD", entities: [{ name: "Account", fields: [{ name: "id", type: "UUID", isPrimaryKey: true }] }], relationships: [] } },
	];
	try {
		for (const diagram of diagrams) {
			const created = await tools.get(diagram.create)!.execute("test", { model: JSON.stringify(diagram.model), path: diagram.path }, undefined, undefined, { cwd }) as EditorResult;
			const opened = await tools.get(diagram.open)!.execute("test", { path: diagram.path }, undefined, undefined, { cwd }) as EditorResult;
			const proposedModel = { ...opened.details.model, title: `${opened.details.model.title} revised` };
			const sourceBeforeProposal = await Bun.file(join(cwd, diagram.path)).text();
			const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: diagram.path, revision: opened.details.revision, model: JSON.stringify(proposedModel) }, undefined, undefined, { cwd }) as EditorResult;
			expect(created.details.path).toBe(proposal.details.path);
			expect(proposal.details.proposed).toBe(true);
			expect(await Bun.file(join(cwd, diagram.path)).text()).toBe(sourceBeforeProposal);
			const proposalModel = await (await requestEditor(proposal, "/model")).json() as { model: typeof proposedModel; proposed: boolean; revision: string };
			expect(proposalModel.proposed).toBe(true);
			expect(proposalModel.revision).toBe(opened.details.revision);
			expect(proposalModel.model).toEqual(proposedModel);
			expect((await confirmEditor(proposal, proposedModel)).status).toBe(200);
			const reopened = await tools.get(diagram.open)!.execute("test", { path: diagram.path }, undefined, undefined, { cwd }) as EditorResult;
			expect(reopened.details.model).toEqual(proposedModel);
		}
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("merges independent proposal and external edits for every supported diagram type", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-merge-types-"));
	const tools = registerTools();
	const diagrams = [
		{ create: "uml_class_diagram", open: "open_uml_class_diagram", path: "class.xmi", model: { title: "Class", elements: [{ kind: "class", name: "Account", visibility: "public", attributes: [], operations: [] }], relationships: [] }, layout: { Account: { x: 80, y: 120 } } },
		{ create: "uml_sequence_diagram", open: "open_uml_sequence_diagram", path: "sequence.xmi", model: { diagramType: "sequence", title: "Sequence", participants: [{ kind: "actor", name: "User" }, { kind: "lifeline", name: "Service" }], messages: [{ id: "request", kind: "sync", from: "User", to: "Service", name: "request" }], activations: [] }, layout: { User: { x: 80, y: 120 } } },
		{ create: "uml_use_case_diagram", open: "open_uml_use_case_diagram", path: "use-case.xmi", model: { diagramType: "use-case", title: "Use case", elements: [{ kind: "actor", name: "User" }, { kind: "usecase", name: "Sign in" }], relationships: [{ kind: "association", source: "User", target: "Sign in" }] }, layout: { User: { x: 80, y: 120 } } },
		{ create: "uml_activity_diagram", open: "open_uml_activity_diagram", path: "activity.xmi", model: { diagramType: "activity", title: "Activity", nodes: [{ kind: "action", name: "Start" }], edges: [] }, layout: { Start: { x: 80, y: 120 } } },
		{ create: "uml_erd_diagram", open: "open_uml_erd_diagram", path: "erd.xmi", model: { diagramType: "erd", title: "ERD", entities: [{ name: "Account", fields: [{ name: "id", type: "UUID", isPrimaryKey: true }] }], relationships: [] }, layout: { Account: { x: 80, y: 120 } } },
	];
	try {
		for (const diagram of diagrams) {
			await tools.get(diagram.create)!.execute("test", { model: JSON.stringify(diagram.model), path: diagram.path }, undefined, undefined, { cwd });
			const opened = await tools.get(diagram.open)!.execute("test", { path: diagram.path }, undefined, undefined, { cwd }) as EditorResult;
			const proposalModel = { ...opened.details.model, title: `${opened.details.model.title} proposal` };
			const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: diagram.path, revision: opened.details.revision, model: JSON.stringify(proposalModel) }, undefined, undefined, { cwd }) as EditorResult;
			const external = await tools.get(diagram.open)!.execute("test", { path: diagram.path }, undefined, undefined, { cwd }) as EditorResult;
			const externalModel = { ...external.details.model, layout: diagram.layout };
			expect((await confirmEditor(external, externalModel)).status).toBe(200);
			const confirmation = await confirmEditor(proposal, proposalModel);
			expect(confirmation.status).toBe(200);
			const merged = await confirmation.json() as { merged: boolean; model: EditorModel };
			expect(merged.merged).toBe(true);
			expect(merged.model).toEqual({ ...proposalModel, layout: diagram.layout });
			const reopened = await tools.get(diagram.open)!.execute("test", { path: diagram.path }, undefined, undefined, { cwd }) as EditorResult;
			expect(reopened.details.model).toEqual({ ...proposalModel, layout: diagram.layout });
		}
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("rejects conflicting scalar and deletion-versus-edit merges without writing", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-merge-conflicts-"));
	const tools = registerTools();
	try {
		const activity = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(activity), path: "flow.xmi" }, undefined, undefined, { cwd });
		const openedActivity = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const proposalModel = { ...openedActivity.details.model, title: "Draft title" };
		const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: openedActivity.details.revision, model: JSON.stringify(proposalModel) }, undefined, undefined, { cwd }) as EditorResult;
		const external = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect((await confirmEditor(external, { ...external.details.model, title: "External title" })).status).toBe(200);
		const conflict = await confirmEditor(proposal, proposalModel);
		expect(conflict.status).toBe(409);
		expect((await conflict.json() as { error: string }).error).toContain("cannot be merged safely");
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toContain('name="External title"');
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).not.toContain('name="Draft title"');

		const classes = { title: "Classes", elements: [
			{ kind: "class", name: "Account", visibility: "public", attributes: [], operations: [] },
			{ kind: "class", name: "User", visibility: "public", attributes: [], operations: [] },
		], relationships: [] };
		await tools.get("uml_class_diagram")!.execute("test", { model: JSON.stringify(classes), path: "classes.xmi" }, undefined, undefined, { cwd });
		const openedClasses = await tools.get("open_uml_class_diagram")!.execute("test", { path: "classes.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const deleteUser = { ...openedClasses.details.model, elements: (openedClasses.details.model.elements as { name: string }[]).filter(element => element.name !== "User") };
		const deletionProposal = await tools.get("update_uml_diagram")!.execute("test", { path: "classes.xmi", revision: openedClasses.details.revision, model: JSON.stringify(deleteUser) }, undefined, undefined, { cwd }) as EditorResult;
		const externalClasses = await tools.get("open_uml_class_diagram")!.execute("test", { path: "classes.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const editedUser = { ...externalClasses.details.model, elements: (externalClasses.details.model.elements as { name: string; visibility: string }[]).map(element => element.name === "User" ? { ...element, visibility: "private" } : element) };
		expect((await confirmEditor(externalClasses, editedUser)).status).toBe(200);
		expect((await confirmEditor(deletionProposal, deleteUser)).status).toBe(409);
		const reopenedClasses = await tools.get("open_uml_class_diagram")!.execute("test", { path: "classes.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect((reopenedClasses.details.model.elements as { name: string; visibility: string }[]).find(element => element.name === "User")?.visibility).toBe("private");

		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(activity), path: "rename.xmi" }, undefined, undefined, { cwd });
		const openedRename = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "rename.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const draftRename = { ...openedRename.details.model, nodes: [{ kind: "action", name: "Draft name" }] };
		const renameProposal = await tools.get("update_uml_diagram")!.execute("test", { path: "rename.xmi", revision: openedRename.details.revision, model: JSON.stringify(draftRename) }, undefined, undefined, { cwd }) as EditorResult;
		const externalRename = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "rename.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect((await confirmEditor(externalRename, { ...externalRename.details.model, nodes: [{ kind: "action", name: "External name" }] })).status).toBe(200);
		expect((await confirmEditor(renameProposal, draftRename)).status).toBe(409);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("treats layout coordinates and ERD size as atomic merge values", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-merge-geometry-"));
	const tools = registerTools();
	try {
		const activity = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [], layout: { Start: { x: 100, y: 100 } } };
		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(activity), path: "flow.xmi" }, undefined, undefined, { cwd });
		const openedActivity = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const movedHorizontally = { ...openedActivity.details.model, layout: { Start: { x: 220, y: 100 } } };
		const activityProposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: openedActivity.details.revision, model: JSON.stringify(movedHorizontally) }, undefined, undefined, { cwd }) as EditorResult;
		const externalActivity = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect((await confirmEditor(externalActivity, { ...externalActivity.details.model, layout: { Start: { x: 100, y: 240 } } })).status).toBe(200);
		expect((await confirmEditor(activityProposal, movedHorizontally)).status).toBe(409);

		const erd = { diagramType: "erd", title: "ERD", entities: [{ name: "Account", size: { width: 260, height: 120 }, fields: [{ name: "id", type: "UUID", isPrimaryKey: true }] }], relationships: [] };
		await tools.get("uml_erd_diagram")!.execute("test", { model: JSON.stringify(erd), path: "erd.xmi" }, undefined, undefined, { cwd });
		const openedErd = await tools.get("open_uml_erd_diagram")!.execute("test", { path: "erd.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const wider = { ...openedErd.details.model, entities: [{ ...(openedErd.details.model.entities as { size: { width: number; height: number } }[])[0], size: { width: 320, height: 120 } }] };
		const erdProposal = await tools.get("update_uml_diagram")!.execute("test", { path: "erd.xmi", revision: openedErd.details.revision, model: JSON.stringify(wider) }, undefined, undefined, { cwd }) as EditorResult;
		const externalErd = await tools.get("open_uml_erd_diagram")!.execute("test", { path: "erd.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const taller = { ...externalErd.details.model, entities: [{ ...(externalErd.details.model.entities as { size: { width: number; height: number } }[])[0], size: { width: 260, height: 180 } }] };
		expect((await confirmEditor(externalErd, taller)).status).toBe(200);
		expect((await confirmEditor(erdProposal, wider)).status).toBe(409);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("rejects an invalid merged model without writing it", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-invalid-merge-"));
	const tools = registerTools();
	const model = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Candidate" }, { kind: "action", name: "Start" }], edges: [] };
	try {
		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(model), path: "flow.xmi" }, undefined, undefined, { cwd });
		const opened = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const draft = { ...opened.details.model, edges: [{ source: "Start", target: "Candidate" }] };
		const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: opened.details.revision, model: JSON.stringify(draft) }, undefined, undefined, { cwd }) as EditorResult;
		const external = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const deletedCandidate = { ...external.details.model, nodes: (external.details.model.nodes as { name: string }[]).filter(node => node.name !== "Candidate") };
		expect((await confirmEditor(external, deletedCandidate)).status).toBe(200);
		const rejected = await confirmEditor(proposal, draft);
		expect(rejected.status).toBe(409);
		expect((await rejected.json() as { error: string }).error).toContain("cannot be merged safely");
		const reopened = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect(reopened.details.model).toEqual(deletedCandidate);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("rejects ERD-to-class proposals and overwriting existing models", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-proposal-type-guard-"));
	const tools = registerTools();
	const erd = { diagramType: "erd", title: "Accounts", entities: [{ name: "Account", fields: [{ name: "id", type: "UUID", isPrimaryKey: true }] }], relationships: [] };
	const activity = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
	try {
		await tools.get("uml_erd_diagram")!.execute("test", { model: JSON.stringify(erd), path: "accounts.xmi" }, undefined, undefined, { cwd });
		const openedErd = await tools.get("open_uml_erd_diagram")!.execute("test", { path: "accounts.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const erdSource = await Bun.file(join(cwd, "accounts.xmi")).text();
		const classModel = { title: "Accounts", elements: [{ kind: "class", name: "Account", visibility: "public", attributes: [], operations: [] }], relationships: [] };
		await expect(tools.get("update_uml_diagram")!.execute("test", { path: "accounts.xmi", revision: openedErd.details.revision, model: JSON.stringify(classModel) }, undefined, undefined, { cwd })).rejects.toThrow("ERD XMI must be proposed as an ERD model");
		expect(await Bun.file(join(cwd, "accounts.xmi")).text()).toBe(erdSource);

		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(activity), path: "flow.xmi" }, undefined, undefined, { cwd });
		const opened = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const proposedModel = { ...opened.details.model, title: "Proposed flow" };
		const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: opened.details.revision, model: JSON.stringify(proposedModel) }, undefined, undefined, { cwd }) as EditorResult;
		const sourceBeforeCreate = await Bun.file(join(cwd, "flow.xmi")).text();
		const replacement = { ...activity, title: "Replacement" };
		await expect(tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(replacement), path: "flow.xmi" }, undefined, undefined, { cwd })).rejects.toThrow("UML model file already exists");
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toBe(sourceBeforeCreate);
		expect((await confirmEditor(proposal, proposedModel)).status).toBe(200);
		await expect(tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(replacement), path: "flow.xmi" }, undefined, undefined, { cwd })).rejects.toThrow("UML model file already exists");
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toContain('name="Proposed flow"');
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("cancels a proposal in its editor without changing XMI", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-editor-cancel-"));
	const tools = registerTools();
	const model = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
	try {
		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(model), path: "flow.xmi" }, undefined, undefined, { cwd });
		const opened = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const proposalModel = { ...opened.details.model, title: "Cancelled" };
		const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: opened.details.revision, model: JSON.stringify(proposalModel) }, undefined, undefined, { cwd }) as EditorResult;
		const source = await Bun.file(join(cwd, "flow.xmi")).text();
		expect((await cancelEditor(proposal)).status).toBe(200);
		const cancelled = await (await requestEditor(proposal, "/model")).json() as { state: string; cancelled: boolean };
		expect(cancelled.state).toBe("cancelled");
		expect(cancelled.cancelled).toBe(true);
		const rejected = await confirmEditor(proposal, proposalModel);
		expect(rejected.status).toBe(409);
		expect((await rejected.json() as { error: string; cancelled: boolean })).toEqual({ error: "update proposal was cancelled", cancelled: true });
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toBe(source);
		const replacement = { ...opened.details.model, title: "Replacement" };
		const nextProposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: opened.details.revision, model: JSON.stringify(replacement) }, undefined, undefined, { cwd }) as EditorResult;
		expect((await confirmEditor(nextProposal, replacement)).status).toBe(200);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("agent cancellation invalidates every matching proposal and checks revisions", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-agent-cancel-"));
	const tools = registerTools();
	const model = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
	try {
		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(model), path: "flow.xmi" }, undefined, undefined, { cwd });
		const opened = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const firstModel = { ...opened.details.model, title: "First proposal" };
		const secondModel = { ...opened.details.model, title: "Second proposal" };
		const first = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: opened.details.revision, model: JSON.stringify(firstModel) }, undefined, undefined, { cwd }) as EditorResult;
		const second = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: opened.details.revision, model: JSON.stringify(secondModel) }, undefined, undefined, { cwd }) as EditorResult;
		await expect(tools.get("cancel_uml_diagram_update")!.execute("test", { path: "flow.xmi", revision: "stale" }, undefined, undefined, { cwd })).rejects.toThrow("XMI changed since it was opened");
		const cancelled = await tools.get("cancel_uml_diagram_update")!.execute("test", { path: "flow.xmi", revision: opened.details.revision }, undefined, undefined, { cwd }) as { details: { cancelled: number } };
		expect(cancelled.details.cancelled).toBe(2);
		for (const [proposal, proposedModel] of [[first, firstModel], [second, secondModel]] as const) {
			expect((await (await requestEditor(proposal, "/model")).json() as { state: string; cancelled: boolean }).state).toBe("cancelled");
			expect((await confirmEditor(proposal, proposedModel)).status).toBe(409);
		}
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).not.toContain('name="First proposal"');
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).not.toContain('name="Second proposal"');
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("serializes proposal confirmation against cancellation", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-confirm-cancel-race-"));
	const tools = registerTools();
	const model = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
	try {
		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(model), path: "flow.xmi" }, undefined, undefined, { cwd });
		const opened = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const proposedModel = { ...opened.details.model, title: "Confirmed" };
		const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: opened.details.revision, model: JSON.stringify(proposedModel) }, undefined, undefined, { cwd }) as EditorResult;
		const source = await Bun.file(join(cwd, "flow.xmi")).text();
		const [confirmed, cancelled] = await Promise.all([confirmEditor(proposal, proposedModel), cancelEditor(proposal)]);
		expect([confirmed.status, cancelled.status].sort()).toEqual([200, 409]);
		const current = await Bun.file(join(cwd, "flow.xmi")).text();
		if (confirmed.status === 200) {
			expect(current).toContain('name="Confirmed"');
			expect((await cancelled.json() as { error: string }).error).toBe("model was already confirmed");
		} else {
			expect(current).toBe(source);
			expect((await confirmed.json() as { error: string; cancelled: boolean })).toEqual({ error: "update proposal was cancelled", cancelled: true });
		}
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});
test("keeps browser drafts separate and recovers from XMI revision conflicts", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-proposal-conflict-"));
	const tools = registerTools();
	const model = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
	try {
		await tools.get("uml_activity_diagram")!.execute("test", { model: JSON.stringify(model), path: "flow.xmi" }, undefined, undefined, { cwd });
		const browser = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const browserDraft = { ...browser.details.model, title: "Browser draft" };
		const agentProposal = { ...browser.details.model, title: "Agent proposal" };
		const proposal = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: browser.details.revision, model: JSON.stringify(agentProposal) }, undefined, undefined, { cwd }) as EditorResult;
		expect((await (await requestEditor(browser, "/model")).json() as { model: typeof model }).model).toEqual(model);
		expect((await confirmEditor(browser, browserDraft)).status).toBe(200);
		const rejected = await confirmEditor(proposal, agentProposal);
		expect(rejected.status).toBe(409);
		expect((await rejected.json() as { error: string }).error).toContain("XMI changed");
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toContain('name="Browser draft"');
		await expect(tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: browser.details.revision, model: JSON.stringify(agentProposal) }, undefined, undefined, { cwd })).rejects.toThrow("XMI changed since it was opened");
		const current = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const recoveredModel = { ...current.details.model, title: "Recovered" };
		const recovered = await tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: current.details.revision, model: JSON.stringify(recoveredModel) }, undefined, undefined, { cwd }) as EditorResult;
		expect((await confirmEditor(recovered, recoveredModel)).status).toBe(200);
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toContain('name="Recovered"');
		const firstConcurrent = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const secondConcurrent = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const concurrentStatuses = await Promise.all([
			confirmEditor(firstConcurrent, { ...firstConcurrent.details.model, title: "First concurrent" }),
			confirmEditor(secondConcurrent, { ...secondConcurrent.details.model, title: "Second concurrent" }),
		]);
		expect(concurrentStatuses.map(response => response.status).sort()).toEqual([200, 409]);
		const stale = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		const staleModel = { ...stale.details.model, title: "Stale" };
		const external = await tools.get("open_uml_activity_diagram")!.execute("test", { path: "flow.xmi" }, undefined, undefined, { cwd }) as EditorResult;
		expect((await confirmEditor(external, { ...external.details.model, title: "External" })).status).toBe(200);
		await expect(tools.get("update_uml_diagram")!.execute("test", { path: "flow.xmi", revision: stale.details.revision, model: JSON.stringify(staleModel) }, undefined, undefined, { cwd })).rejects.toThrow("XMI changed since it was opened");
		const staleRejected = await confirmEditor(stale, staleModel);
		expect(staleRejected.status).toBe(409);
		expect((await staleRejected.json() as { error: string }).error).toContain("cannot be merged safely");
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});
