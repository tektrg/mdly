import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PluginHost } from "../src";

export function tempDir(prefix = "plugin-host-"): string {
	return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

export interface Sandbox {
	root: string;
	host: PluginHost;
	pluginsDir: string;
	enabledFile: string;
	install: (
		id: string,
		manifest: unknown,
		files?: Record<string, string>,
	) => string;
}

/** A throwaway THEINDIE_CONFIG_DIR with a host on it. Nothing here touches the real config. */
export function sandbox(): Sandbox {
	const root = tempDir();
	const host = new PluginHost({
		app: "mdly",
		env: { THEINDIE_CONFIG_DIR: root },
		home: root,
	});
	return {
		root,
		host,
		pluginsDir: host.paths.pluginsDir,
		enabledFile: host.paths.enabledFile,
		install(id, manifest, files = {}) {
			const dir = path.join(host.paths.pluginsDir, id);
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(
				path.join(dir, "plugin.json"),
				typeof manifest === "string" ? manifest : JSON.stringify(manifest),
			);
			for (const [name, body] of Object.entries(files)) {
				const file = path.join(dir, name);
				fs.mkdirSync(path.dirname(file), { recursive: true });
				fs.writeFileSync(file, body, { mode: 0o755 });
			}
			return dir;
		},
	};
}

/** A shell script plugin tool: prints what `body` prints. */
export const sh = (body: string) => `#!/bin/sh\n${body}\n`;

export function toolManifest(
	id: string,
	tools: Array<{ name: string; run: string | string[]; description?: string }>,
	permissions: string[] = ["files.read"],
) {
	return {
		id,
		version: 1,
		permissions,
		contributes: {
			tools: tools.map((t) => ({
				name: t.name,
				description: t.description ?? `tool ${t.name}`,
				inputSchema: { type: "object", properties: { q: { type: "string" } } },
				run: t.run,
			})),
		},
	};
}
