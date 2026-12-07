import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { installFirstPartyPlugins } from "../src";
import { sandbox, tempDir } from "./helpers";

// The real first-party Skills plugin (one home: IndieLibKit/plugins/skills),
// installed into a throwaway config dir and pointed at a throwaway skills
// folder. Skipped where that checkout is absent.
const bundle = path.resolve(__dirname, "../../../../../IndieLibKit/plugins");
const present = fs.existsSync(path.join(bundle, "skills", "plugin.json"));

function writeSkill(home: string, name: string, description: string) {
	const dir = path.join(home, name);
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(
		path.join(dir, "SKILL.md"),
		`---\nname: ${name}\ndescription: ${description}\n---\n\nBody of ${name}.\n`,
	);
}

describe.skipIf(!present)("real skills plugin", () => {
	it("installs enabled, then serves list_skills, get_skill and the screen", async () => {
		const sb = sandbox();
		const skillsHome = tempDir("skills-home-");
		writeSkill(skillsHome, "alpha-skill", "Does alpha things");
		writeSkill(skillsHome, "beta-skill", "Does beta things");

		const report = await installFirstPartyPlugins(sb.host, bundle);
		expect(report.failed).toEqual([]);
		expect(report.changed).toContain("skills");

		// Point the plugin at the fixture folder only (settings are kept across updates).
		fs.writeFileSync(
			path.join(sb.pluginsDir, "skills", "settings.json"),
			JSON.stringify({ homes: [skillsHome], projectRoots: [] }),
		);
		// Keep usage scans away from the real session logs.
		const emptyHome = tempDir("empty-home-");
		const realHome = process.env.HOME;
		process.env.HOME = emptyHome;
		try {
			const catalog = await sb.host.toolCatalog(new Set());
			expect(catalog.tools.map((t) => t.name).sort()).toEqual([
				"skills__get_skill",
				"skills__list_skills",
			]);

			const listed = await sb.host.callTool("skills", "list_skills", {
				query: "alpha",
			});
			expect(listed.ok).toBe(true);
			if (listed.ok === true) {
				expect(listed.text).toContain("alpha-skill");
				expect(listed.text).not.toContain("beta-skill");
			}

			const got = await sb.host.callTool("skills", "get_skill", {
				name: "beta-skill",
			});
			expect(got.ok).toBe(true);
			if (got.ok === true) expect(got.text).toContain("Body of beta-skill");

			const screen = await sb.host.runScreen("skills", "skills", "list");
			expect(screen.ok).toBe(true);
			if (screen.ok === true) {
				const names = screen.data.rows.map((r) => r.name);
				expect(names).toEqual(
					expect.arrayContaining(["alpha-skill", "beta-skill"]),
				);
			}
		} finally {
			if (realHome === undefined) delete process.env.HOME;
			else process.env.HOME = realHome;
		}
	}, 30_000);

	it("ships a monochrome icon, and an install over the old manifest re-approves it", async () => {
		const sb = sandbox();
		// The previous release: same plugin without the icon keys, enabled.
		const old = path.join(sb.pluginsDir, "skills");
		fs.cpSync(path.join(bundle, "skills"), old, { recursive: true });
		fs.rmSync(path.join(old, "icon.svg"));
		const manifest = JSON.parse(
			fs.readFileSync(path.join(old, "plugin.json"), "utf8"),
		);
		delete manifest.icon;
		delete manifest.iconStyle;
		fs.writeFileSync(path.join(old, "plugin.json"), JSON.stringify(manifest));
		await sb.host.setEnabled("skills", true);

		const report = await installFirstPartyPlugins(sb.host, bundle);
		expect(report.failed).toEqual([]);
		expect((await sb.host.get("skills"))?.enabled).toBe(true);
		const [screen] = await sb.host.screens();
		expect(screen.icon?.light).toMatchObject({
			kind: "image",
			mime: "image/svg+xml",
			template: true,
		});
	});
});
