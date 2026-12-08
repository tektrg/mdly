import { describe, expect, it } from "vitest";
import { authedJson, fetchWithBearer, jsonBody } from "./testHelpers.js";

/**
 * Metadata listing for clients that fetch notes on open (mdly Mobile on a
 * big workspace): `content=sidecars` keeps `.mdly/` bodies (comment logs,
 * history index) and leaves note bodies out; `GET /api/file` fetches one.
 */
type Row = {
	path: string;
	content: string;
	contentOmitted?: true;
	size?: number;
	updatedAt: number;
};

async function seed(workspaceId: string) {
	await fetchWithBearer("/api/workspace", {
		method: "POST",
		...jsonBody({ name: workspaceId }),
	});
	for (const [path, content] of [
		["notes/big.md", "# Big\n\nbody é"],
		[".mdly/comments/doc1.jsonl", '{"id":"x"}\n'],
		["empty.md", ""],
	]) {
		const res = await fetchWithBearer("/api/files", {
			method: "POST",
			...jsonBody({
				workspaceId,
				path,
				content,
				contentHash: `h-${path}`,
				deviceId: "mac",
			}),
		});
		expect(res.status).toBe(200);
	}
}

describe("metadata listing + single-file fetch", () => {
	it("omits note bodies but keeps sidecar bodies; size is the byte length", async () => {
		await seed("meta-ws");
		const { body } = await authedJson<{ files: Row[] }>(
			"/api/files?workspaceId=meta-ws&content=sidecars",
		);
		const byPath = new Map(body.files.map((f) => [f.path, f]));
		expect(byPath.get("notes/big.md")).toMatchObject({
			content: "",
			contentOmitted: true,
			size: new TextEncoder().encode("# Big\n\nbody é").length,
		});
		expect(byPath.get(".mdly/comments/doc1.jsonl")?.content).toBe(
			'{"id":"x"}\n',
		);
		expect(byPath.get(".mdly/comments/doc1.jsonl")?.contentOmitted).toBe(
			undefined,
		);
		// An empty note is not "omitted": there's nothing to fetch.
		expect(byPath.get("empty.md")?.contentOmitted).toBe(undefined);

		// Default listing is unchanged for the Mac/web/CLI.
		const full = await authedJson<{ files: Row[] }>(
			"/api/files?workspaceId=meta-ws",
		);
		expect(
			full.body.files.find((f) => f.path === "notes/big.md")?.content,
		).toBe("# Big\n\nbody é");
	});

	it("GET /api/file returns one live file, 404 for missing, 400 without path", async () => {
		await seed("meta-ws-2");
		const ok = await authedJson<{ file: Row }>(
			"/api/file?workspaceId=meta-ws-2&path=notes%2Fbig.md",
		);
		expect(ok.status).toBe(200);
		expect(ok.body.file.content).toBe("# Big\n\nbody é");
		const missing = await fetchWithBearer(
			"/api/file?workspaceId=meta-ws-2&path=nope.md",
		);
		expect(missing.status).toBe(404);
		expect(
			(await fetchWithBearer("/api/file?workspaceId=meta-ws-2")).status,
		).toBe(400);
	});

	it("a non-member can't fetch a file", async () => {
		await seed("meta-ws-3");
		const res = await fetchWithBearer(
			"/api/file?workspaceId=meta-ws-3&path=notes%2Fbig.md",
			{},
			"mdly_dt_not-a-real-token",
		);
		expect(res.status).toBe(401);
	});
});
