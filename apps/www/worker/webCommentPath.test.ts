import { findCommentLogSiblings, slotCommentLogPath } from "@mdly/doc-comments";
import { createMapFileSystem } from "@mdly/team-view/mapFileSystem";
import { describe, expect, it } from "vitest";
import { authedJson, fetchWithBearer, jsonBody } from "./testHelpers.js";

/**
 * Regression: the web composer wrote `.mdly/comments/<docId> (<slot>).jsonl`
 * (parenthesised). The server parsed that as an UNSUFFIXED canonical log and
 * refused it (403) for every registered browser, and no reader globbed it.
 * The web now builds the path with the shared `slotCommentLogPath`.
 */
describe("web comment log path round-trips server + readers", () => {
	it("the path the web writes is accepted and found by every reader", async () => {
		const workspaceId = "web-comment-path-ws";
		await fetchWithBearer("/api/workspace", {
			method: "POST",
			...jsonBody({ name: workspaceId }),
		});
		const { body } = await authedJson<{ slot: number }>(
			"/api/device/register",
			{ method: "POST", ...jsonBody({ workspaceId, deviceId: "browser-w" }) },
		);
		const path = slotCommentLogPath("", "doc-1", body.slot);
		const push = await authedJson<{ ok?: true; code?: string }>("/api/files", {
			method: "POST",
			...jsonBody({
				workspaceId,
				path,
				contentHash: "h",
				content: '{"id":"e1"}\n',
				deviceId: "browser-w",
			}),
		});
		expect(push.status).toBe(200);

		const fs = createMapFileSystem({ [path]: { content: "x" } });
		expect(await findCommentLogSiblings(fs, "", "doc-1")).toContain(path);
	});

	it("the old parenthesised form is refused (documents why no stray files exist)", async () => {
		const workspaceId = "web-comment-path-ws-old";
		await fetchWithBearer("/api/workspace", {
			method: "POST",
			...jsonBody({ name: workspaceId }),
		});
		const { body } = await authedJson<{ slot: number }>(
			"/api/device/register",
			{ method: "POST", ...jsonBody({ workspaceId, deviceId: "browser-o" }) },
		);
		const push = await authedJson("/api/files", {
			method: "POST",
			...jsonBody({
				workspaceId,
				path: `.mdly/comments/doc-1 (${body.slot}).jsonl`,
				contentHash: "h",
				content: "x",
				deviceId: "browser-o",
			}),
		});
		expect(push.status).toBe(403);
	});
});
