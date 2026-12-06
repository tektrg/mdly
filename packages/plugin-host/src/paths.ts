import os from "node:os";
import path from "node:path";

export interface ConfigPaths {
	root: string;
	pluginsDir: string;
	enabledFile: string;
	runLog: string;
}

/** `$THEINDIE_CONFIG_DIR`, default `~/.config/theindie` (spec "Config root"). */
export function configPaths(
	env: Record<string, string | undefined> = process.env,
	home: string = os.homedir(),
): ConfigPaths {
	const root =
		env.THEINDIE_CONFIG_DIR && env.THEINDIE_CONFIG_DIR.length > 0
			? env.THEINDIE_CONFIG_DIR
			: path.join(home, ".config", "theindie");
	return {
		root,
		pluginsDir: path.join(root, "plugins"),
		enabledFile: path.join(root, "plugins-enabled.json"),
		runLog: path.join(root, "logs", "plugin-runs.jsonl"),
	};
}
