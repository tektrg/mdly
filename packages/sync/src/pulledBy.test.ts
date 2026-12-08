import { describe, expect, it } from "vitest";
import type { SyncBackend } from "./backend.js";
import { contentHash, type FileSystem, type LocalFile } from "./fs.js";
import {
	isPushableSidecarPath,
	isSidecarPath,
	isSyncedSidecarPath,
} from "./sidecarScope.js";
import { sync } from "./sync.js";
import type { RemoteFile } from "./types.js";

/**
 * mdly Mobile slice 3: a pulled note carries who wrote it (server identity)
 * so the Mac can wake the agent for a teammate's review change; the
 * workspace field settings travel so the phone offers the same values.
 */
function memoryFs(seed: Record<string, string>): FileSystem & {
	files: Map<string, string>;
} {
	const files = new Map(Object.entries(seed));
	// Runtime paths arrive as `<workspace>/<relative>`; seeds are relative.
	const key = (p: string) => {
		const slash = p.indexOf("/");
		return slash === -1 ? p : p.slice(slash + 1);
	};
	return {
		files,
		async readFile(p) {
			const hit = files.get(key(p));
			if (hit === undefined) throw new Error(`ENOENT ${p}`);
			return hit;
		},
		async writeFile(p, content) {
			files.set(key(p), content);
		},
		async deleteFile(p) {
			files.delete(key(p));
		},
		async readFileOrNull(p) {
			try {
				return await this.readFile(p);
			} catch {
				return null;
			}
		},
		async ensureDir() {},
		async listMarkdownFiles() {
			const out: LocalFile[] = [];
			for (const [relativePath, content] of [...files].sort()) {
				if (relativePath.startsWith(".hubble/")) continue;
				if (!relativePath.endsWith(".md")) continue;
				out.push({
					relativePath,
					content,
					hash: await contentHash(content),
					mtime: 1000,
					size: content.length,
				});
			}
			return out;
		},
		async readBinaryFile() {
			return new Uint8Array();
		},
		async writeBinaryFile() {},
		async listAssetFiles() {
			return [];
		},
		async listSidecarFiles() {
			return [];
		},
	};
}

function backendWith(remote: RemoteFile[]): SyncBackend {
	return {
		async getWorkspace() {
			return "ws-1";
		},
		async createWorkspace() {
			return "ws-1";
		},
		async getFiles() {
			return remote;
		},
		async pushFile() {},
		async softDeleteFile() {},
		async getAssets() {
			return [];
		},
		async pushAsset() {},
		async softDeleteAsset() {},
		async generateAssetUploadUrl() {
			return { url: "http://example.invalid" };
		},
		async getAssetDownloadUrl() {
			return null;
		},
	};
}

describe("pulled notes carry their author", () => {
	it("records pulledBy for attributed rows only", async () => {
		const cloudSync = {
			provider: "cloudflare",
			deploymentUrl: "http://127.0.0.1:8787",
			workspaceId: "ws-1",
			deviceId: "d-1",
			backgroundSync: true,
		};
		const fs = memoryFs({
			".hubble/config.json": JSON.stringify({ cloudSync }),
			".hubble/state.json": JSON.stringify({ lastSyncedAt: 1, files: {} }),
		});
		const row = async (
			path: string,
			content: string,
			by?: [string, string],
		) => ({
			_id: path,
			path,
			content,
			contentHash: await contentHash(content),
			updatedAt: 5,
			deviceId: "phone",
			deleted: false,
			...(by ? { updatedBy: by[0], updatedByName: by[1] } : {}),
		});
		const result = await sync(
			backendWith([
				await row("a.md", "---\nreview: approved\n---\n", ["u-2", "Bea"]),
				await row("b.md", "legacy"),
			]),
			fs,
			"ws",
		);
		expect(result.pulled.sort()).toEqual(["a.md", "b.md"]);
		expect(result.pulledBy).toEqual({ "a.md": { id: "u-2", name: "Bea" } });
	});
});

describe(".hubble/schema.json is a synced, pushable sidecar", () => {
	it("is in scope; config.json is not", () => {
		expect(isSyncedSidecarPath(".hubble/schema.json")).toBe(true);
		expect(isSidecarPath(".hubble/schema.json")).toBe(true);
		expect(isPushableSidecarPath(".hubble/schema.json")).toBe(true);
		expect(isSyncedSidecarPath(".hubble/config.json")).toBe(false);
	});
});
