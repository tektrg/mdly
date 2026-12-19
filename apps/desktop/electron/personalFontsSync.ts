import fs from "node:fs/promises";
import path from "node:path";
import {
	isNeutralPersonalFonts,
	type PersonalFonts,
	parsePersonalFonts,
	samePersonalChoice,
} from "@mdly/workspace-theme";

/**
 * Sends this Mac's PERSONAL "Editor font" and "Heading font" choices to the
 * signed-in person's settings on the sync server, so their phone shows them.
 * Never touches a workspace file: teammates do not see these.
 *
 * Pushes happen on every change and every launch. Two Macs of one person
 * disagree by last-writer-wins, so each push carries the time of the last
 * CHANGE (kept in `personal-fonts-sync.json`), not the time of the push: a Mac
 * that merely launches with an old choice cannot overwrite a newer one made
 * elsewhere. Offline or signed out: nothing is sent, the record keeps the
 * change time, and the next launch retries.
 */

const FILE_NAME = "personal-fonts-sync.json";

export interface SyncCredential {
	baseUrl: string;
	token: string;
}

export interface PersonalFontsSyncDeps {
	userDataDir: string;
	/** The Keychain token + server of a synced workspace; null = signed out. */
	getCredential(): Promise<SyncCredential | null>;
	getSettings(cred: SyncCredential): Promise<PersonalFonts | null>;
	putSettings(cred: SyncCredential, fonts: PersonalFonts): Promise<void>;
	now(): number;
}

export type PersonalFontsSyncResult =
	| "pushed"
	| "signed-out"
	| "nothing-to-send"
	| "server-newer"
	| "invalid"
	| "failed";

type SyncRecord = Pick<PersonalFonts, "editorFont" | "headingFont"> & {
	/** When the person last changed the choice on this Mac (epoch ms; 0 = adopted from the server). */
	changedAt: number;
};

function parseRecord(raw: string): SyncRecord | null {
	try {
		const v = JSON.parse(raw) as Record<string, unknown>;
		const fonts = parsePersonalFonts({ ...v, updatedAt: v.changedAt });
		return fonts
			? {
					editorFont: fonts.editorFont,
					headingFont: fonts.headingFont,
					changedAt: fonts.updatedAt,
				}
			: null;
	} catch {
		return null;
	}
}

export function createPersonalFontsSync(deps: PersonalFontsSyncDeps) {
	const filePath = path.join(deps.userDataDir, FILE_NAME);

	async function readRecord(): Promise<SyncRecord | null> {
		try {
			return parseRecord(await fs.readFile(filePath, "utf8"));
		} catch {
			return null;
		}
	}
	async function writeRecord(record: SyncRecord): Promise<void> {
		await fs.mkdir(deps.userDataDir, { recursive: true });
		await fs.writeFile(filePath, JSON.stringify(record));
	}

	return {
		/** Call on every change and at launch with the Mac's current choices. */
		async push(choice: {
			editorFont: string;
			headingFont: string;
		}): Promise<PersonalFontsSyncResult> {
			try {
				const checked = parsePersonalFonts({ ...choice, updatedAt: 0 });
				if (!checked) return "invalid";
				const cred = await deps.getCredential();
				if (!cred) return "signed-out";
				const record = await readRecord();
				let changedAt: number;
				if (record && samePersonalChoice(record, checked)) {
					changedAt = record.changedAt;
				} else if (record) {
					changedAt = deps.now();
				} else {
					// First run of this feature on this Mac: a value the person
					// already has on the server (set on another Mac) is not
					// overwritten by what happens to be here.
					const server = await deps.getSettings(cred);
					if (server) changedAt = 0;
					else if (isNeutralPersonalFonts({ ...checked, updatedAt: 0 }))
						return "nothing-to-send";
					else changedAt = deps.now();
				}
				// Record the change time before the network: a failed push keeps it.
				if (
					!record ||
					!samePersonalChoice(record, checked) ||
					record.changedAt !== changedAt
				)
					await writeRecord({
						editorFont: checked.editorFont,
						headingFont: checked.headingFont,
						changedAt,
					});
				if (changedAt === 0) return "server-newer";
				await deps.putSettings(cred, { ...checked, updatedAt: changedAt });
				return "pushed";
			} catch {
				return "failed";
			}
		},
	};
}

export type PersonalFontsSync = ReturnType<typeof createPersonalFontsSync>;
