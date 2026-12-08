import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCloudflareBackend } from "./backend.js";
import {
	assetDownloadRequest,
	getFileContent,
	listFileMetadata,
} from "./reader.js";
import type { RealWorkerHandle } from "./testHarness/realWorker.js";
import { startRealWorker, TEST_PASSWORD } from "./testHarness/realWorker.js";

/** The phone's read path against the real Worker (Miniflare). */
describe("reader (metadata listing, fetch on open, scoped asset URL)", () => {
	let worker: RealWorkerHandle;
	beforeAll(async () => {
		worker = await startRealWorker();
	}, 30000);
	afterAll(async () => {
		await worker.dispose();
	});

	it("lists metadata incl. tombstones, fetches one body, 404 → null, incremental since", async () => {
		const auth = { kind: "bearer" as const, token: TEST_PASSWORD };
		const opts = { baseUrl: worker.baseUrl, auth };
		const backend = createCloudflareBackend(opts);
		const ws = await backend.createWorkspace("reader-ws");
		await backend.pushFile({
			workspaceId: ws,
			path: "a.md",
			content: "# A",
			contentHash: "ha",
			deviceId: "mac",
		});
		await backend.pushFile({
			workspaceId: ws,
			path: ".mdly/comments/d.jsonl",
			content: "{}\n",
			contentHash: "hc",
			deviceId: "mac",
		});
		await backend.pushFile({
			workspaceId: ws,
			path: "gone.md",
			content: "x",
			contentHash: "hg",
			deviceId: "mac",
		});
		await backend.softDeleteFile({
			workspaceId: ws,
			path: "gone.md",
			deviceId: "mac",
		});

		const rows = await listFileMetadata(opts, ws);
		const byPath = new Map(rows.map((r) => [r.path, r]));
		expect(byPath.get("a.md")).toMatchObject({
			content: "",
			contentOmitted: true,
			size: 3,
		});
		expect(byPath.get(".mdly/comments/d.jsonl")?.content).toBe("{}\n");
		expect(byPath.get("gone.md")?.deleted).toBe(true);

		expect((await getFileContent(opts, ws, "a.md"))?.content).toBe("# A");
		expect(await getFileContent(opts, ws, "gone.md")).toBeNull();

		const newest = Math.max(...rows.map((r) => r.updatedAt));
		expect(await listFileMetadata(opts, ws, newest)).toEqual([]);

		const asset = assetDownloadRequest(opts, ws, "abc");
		expect(asset.url).toBe(
			`${worker.baseUrl}/api/asset/abc?workspaceId=reader-ws`,
		);
		expect(asset.headers.Authorization).toBe(`Bearer ${TEST_PASSWORD}`);
	});
});
