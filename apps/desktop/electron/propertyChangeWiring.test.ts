import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readHookEvents } from "@mdly/agent-hook";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FIELD_SETTINGS } from "../src/documentTable/properties/fieldSettings";
import { resolveHookTarget, webhookConfigPath } from "./agentHookWiring";
import {
	notifyPropertyChanges,
	propertyChangesBetween,
} from "./propertyChangeWiring";

let root: string;
let appData: string;
beforeEach(async () => {
	root = await fs.realpath(
		await fs.mkdtemp(path.join(os.tmpdir(), "prop-change-")),
	);
	appData = path.join(root, "appdata");
	await fs.mkdir(path.dirname(webhookConfigPath(appData)), { recursive: true });
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

const doc = (review: string) =>
	`---\ntitle: A\nreview: ${review}\n---\n\nBody\n`;

function okFetch() {
	return vi.fn(
		async (_url: unknown, _init?: RequestInit) =>
			new Response(null, { status: 204 }),
	) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe("propertyChangesBetween", () => {
	it("detects review changes; body edits and broken YAML report nothing", () => {
		expect(
			propertyChangesBetween(
				doc("needs-review"),
				doc("approved"),
				DEFAULT_FIELD_SETTINGS,
			),
		).toEqual([{ field: "review", from: "needs-review", to: "approved" }]);
		expect(
			propertyChangesBetween(
				doc("approved"),
				`${doc("approved")}more\n`,
				DEFAULT_FIELD_SETTINGS,
			),
		).toEqual([]);
		expect(
			propertyChangesBetween(
				doc("approved"),
				"---\nreview: [\n---\n",
				DEFAULT_FIELD_SETTINGS,
			),
		).toEqual([]);
		expect(
			propertyChangesBetween(null, doc("needs-review"), DEFAULT_FIELD_SETTINGS),
		).toEqual([{ field: "review", from: null, to: "needs-review" }]);
	});
});

describe("notifyPropertyChanges (property.changed)", () => {
	async function run(origin: "human" | "agent", fetchImpl: typeof fetch) {
		const file = path.join(root, "a.md");
		const target = resolveHookTarget(file, [root]);
		const changes = await notifyPropertyChanges({
			before: doc("needs-review"),
			after: doc("changes-requested"),
			workspaceRoot: root,
			origin,
			target: () => target,
			options: { appDataDir: appData, fetchImpl },
		});
		return { target, changes };
	}

	it("human change: event appended and webhook posted at once", async () => {
		await fs.writeFile(
			webhookConfigPath(appData),
			JSON.stringify({ url: "http://127.0.0.1:9/hook" }),
		);
		const fetchImpl = okFetch();
		const { target, changes } = await run("human", fetchImpl);
		expect(changes).toHaveLength(1);
		const [event] = await readHookEvents(root, target.doc);
		expect(event).toMatchObject({
			type: "property.changed",
			origin: "user",
			field: "review",
			from: "needs-review",
			to: "changes-requested",
			by: "human",
		});
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
		expect(body).toEqual({
			event: "item.property.changed",
			v: 1,
			app: "mdly",
			eventId: event.id,
			occurredAt: event.at,
			item: {
				id: expect.stringMatching(/^[A-Za-z0-9._/:-]{1,128}$/),
				tags: [],
			},
			change: {
				field: "review",
				from: "needs-review",
				to: "changes-requested",
			},
			paths: {
				document: target.path,
				events: expect.stringMatching(/\.events\.jsonl$/),
			},
		});
		expect(body).not.toHaveProperty("diff");
	});

	it("a teammate's synced change is logged with who made it", async () => {
		const file = path.join(root, "a.md");
		const target = resolveHookTarget(file, [root]);
		await notifyPropertyChanges({
			before: doc("needs-review"),
			after: doc("approved"),
			workspaceRoot: root,
			origin: "human",
			person: { id: "u-2", name: "Bea" },
			target: () => target,
		});
		const [event] = await readHookEvents(root, target.doc);
		expect(event).toMatchObject({
			type: "property.changed",
			by: "human",
			to: "approved",
			person: { id: "u-2", name: "Bea" },
			via: "cloud-sync",
		});
	});

	it("no webhook.json: event is just logged", async () => {
		const fetchImpl = okFetch();
		const { target } = await run("human", fetchImpl);
		expect(await readHookEvents(root, target.doc)).toHaveLength(1);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("agent-originated write: no event, no webhook (no loop)", async () => {
		await fs.writeFile(
			webhookConfigPath(appData),
			JSON.stringify({ url: "http://127.0.0.1:9/hook" }),
		);
		const fetchImpl = okFetch();
		const { target, changes } = await run("agent", fetchImpl);
		expect(changes).toEqual([]);
		expect(await readHookEvents(root, target.doc)).toEqual([]);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("schema.json can switch notify off for review", async () => {
		await fs.mkdir(path.join(root, ".hubble"), { recursive: true });
		await fs.writeFile(
			path.join(root, ".hubble", "schema.json"),
			JSON.stringify({ fields: { review: { notifyAgent: false } } }),
		);
		const { target, changes } = await run("human", okFetch());
		expect(changes).toEqual([]);
		expect(await readHookEvents(root, target.doc)).toEqual([]);
	});
});
