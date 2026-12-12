import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import umlModelerExtension from "../extensions/uml-modeler";

test("editor serves only session assets and persists a confirmed activity model", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "uml-editor-test-"));
	const tools = new Map<string, any>();
	const messages: string[] = [];
	const schema = { describe: () => schema, optional: () => schema };
	umlModelerExtension({ zod: { object: () => schema, string: () => schema }, registerTool: (tool: { name: string }) => tools.set(tool.name, tool), registerCommand: () => undefined, sendUserMessage: (message: string) => messages.push(message) } as never);
	const model = { diagramType: "activity", title: "Flow", nodes: [{ kind: "action", name: "Start" }], edges: [] };
	try {
		const created = await tools.get("uml_activity_diagram").execute("test", { model: JSON.stringify(model), path: "flow.xmi" }, undefined, undefined, { cwd });
		const url = new URL(created.details.url);
		const request = (suffix = "", init: RequestInit = {}) => fetch(`http://[::1]:${url.port}${url.pathname}${suffix}`, { ...init, headers: { ...init.headers, host: url.host } });
		const page = await request();
		expect(await page.text()).toContain(`data-editor="activity"`);
		const loaded = await (await request("/model")).json() as { model: typeof model; editorKind: string };
		expect(loaded.editorKind).toBe("activity");
		expect(loaded.model).toEqual(model);
		const asset = await request("/assets/app.js");
		expect(asset.status).toBe(200);
		expect(asset.headers.get("content-type")).toContain("javascript");
		expect((await request("/assets/unknown.js")).status).toBe(404);
		expect((await fetch(`http://[::1]:${url.port}${url.pathname}/model`, { headers: { host: `localhost:${url.port}` } })).status).toBe(404);
		const updated = { ...model, title: "Edited" };
		const confirm = () => request("/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: updated }) });
		expect((await confirm()).status).toBe(200);
		expect((await confirm()).status).toBe(409);
		expect(await Bun.file(join(cwd, "flow.xmi")).text()).toContain('name="Edited"');
		expect(messages).toHaveLength(1);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});
