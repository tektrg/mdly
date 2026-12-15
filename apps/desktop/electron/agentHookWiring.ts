/**
 * Main-process side of the agent hook (`@mdly/agent-hook`). `main.ts` and the
 * agent tools call these; each resolves an absolute doc path to its granted
 * workspace root + relative path and appends to the doc's event file, which
 * `mdly watch` tails. No Electron imports, so it is unit-testable.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
	appendHookEvent,
	createProposalReader,
	type EditProposal,
	eventsPath,
	formatWordDiff,
	type HookEvent,
	type HookEventType,
	type HookOrigin,
	listLiveSubscribers,
	listRememberedSubscribers,
	mostRecent,
	newHookEvent,
	readHookEvents,
	readSeen,
	readSentCursor,
	resolveDocStore,
	type Subscriber,
	seenPath,
	subscriberCovers,
	unsentComments,
	wordChanges,
	writeOpenDocs,
	writeSeen,
	writeSentCursor,
} from "@mdly/agent-hook";
import { resolveHistoryWorkspaceRoot } from "./docHistoryWiring";

export interface HookTarget {
	/** Folder whose `.mdly/agent-hook` holds the doc's stream. */
	workspaceRoot: string;
	/** The doc's key in that store (relative, or absolute when standalone). */
	doc: string;
	/** Absolute path of the doc. */
	path: string;
}

/**
 * Where a granted doc's event stream lives. With `appDataDir` (the app) the
 * shared rule applies, the same one `mdly watch` uses: the nearest `.mdly`
 * workspace, else a standalone store in app data (so a file opened outside
 * any workspace can be watched too). Without it: the granted root (legacy,
 * still used for writing-tool files).
 */
export function resolveHookTarget(
	absoluteFilePath: string,
	grantedRoots: Iterable<string>,
	appDataDir?: string,
): HookTarget {
	const workspaceRoot = resolveHistoryWorkspaceRoot(
		absoluteFilePath,
		grantedRoots,
	);
	if (!workspaceRoot) {
		throw new Error(`No granted workspace root for: ${absoluteFilePath}`);
	}
	if (appDataDir) return resolveDocStore(absoluteFilePath, appDataDir);
	return {
		workspaceRoot,
		doc: path.relative(workspaceRoot, absoluteFilePath),
		path: absoluteFilePath,
	};
}

export async function emitHookEvent(
	target: HookTarget,
	type: HookEventType,
	origin: HookOrigin,
	payload: Record<string, unknown> = {},
): Promise<HookEvent> {
	const event = newHookEvent(type, target.doc, origin, payload);
	await appendHookEvent(target.workspaceRoot, event);
	return event;
}

export interface Decision {
	proposalId?: string;
	source: string;
	/** How many of the suggestion's word changes the human accepted / rejected. */
	accepted: number;
	rejected: number;
	before?: string;
	after?: string;
	/** Set when the app rejected it without the human deciding (e.g. "ambiguous"). */
	reason?: string;
	message?: string;
}

/** All accepted, some accepted, or none: three distinct outcomes for the agent. */
export async function emitDecision(
	target: HookTarget,
	decision: Decision,
): Promise<void> {
	const type: HookEventType =
		decision.accepted > 0 && decision.rejected === 0
			? "suggestion.accepted"
			: decision.accepted > 0
				? "suggestion.partially_accepted"
				: "suggestion.rejected";
	await emitHookEvent(target, type, "user", {
		proposalId: decision.proposalId,
		source: decision.source,
		acceptedChanges: decision.accepted,
		rejectedChanges: decision.rejected,
		before: decision.before,
		after: decision.after,
		reason: decision.reason,
		message: decision.message,
	});
}

export type WebhookStatus =
	| { status: "none" }
	| { status: "delivered"; httpStatus: number }
	| { status: "failed"; error: string };

/**
 * Who will actually see a send: `live` = an agent is watching now (mdly watch
 * or watch_events polling); `pane` = no watcher, but the webhook reached the
 * remembered agent's herdr pane (agent-relay types a line); `none` = nobody
 * now -- it waits in the events file for an agent's next look. Set when the
 * host passes `appDataDir` (the app always does).
 */
export type SendListener = "live" | "pane" | "none";

export type SendEditsResult =
	| {
			status: "sent";
			changes: number;
			comments: number;
			webhook: WebhookStatus;
			listener?: SendListener;
	  }
	| { status: "unchanged" };

export interface SendEditsOptions {
	/** With it, a configured webhook is called after the send is recorded. */
	appDataDir?: string;
	openDocs?: readonly string[];
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
	/** Whether a local herdr pane still exists; a gone pane is not offered to agent-relay. Absent = trust the record. */
	paneExists?: (pane: string) => Promise<boolean>;
}

/**
 * The human's comments/replies on this doc not yet sent to the agent (see
 * `unsentComments`). Before the first send, only those after the agent last
 * saw the doc (the seen file's time) count.
 */
export async function pendingComments(
	target: HookTarget,
): Promise<HookEvent[]> {
	const [events, cursor] = await Promise.all([
		readHookEvents(target.workspaceRoot, target.doc),
		readSentCursor(target.workspaceRoot, target.doc),
	]);
	const since = cursor
		? undefined
		: await fs
				.stat(seenPath(target.workspaceRoot, target.doc))
				.then((st) => st.mtime.toISOString())
				.catch(() => undefined);
	return unsentComments(events, cursor, since);
}

/**
 * The explicit "Send to agent" action: everything new since the last send,
 * i.e. the word diff of `markdown` against the version the agent last saw
 * (recorded as a `doc.edited` event, only when there are word changes) plus
 * the human's comments/replies after the "last sent" cursor. Typing alone
 * never calls this. mdly never wakes an agent itself; when
 * `<appData>/agent-hook/webhook.json` exists it POSTs a spec `doc.sent` event
 * there (plugin event sink) so a plugin can. A webhook failure never fails the send.
 */
export async function sendEditsToAgent(
	target: HookTarget,
	markdown: string,
	options: SendEditsOptions = {},
): Promise<SendEditsResult> {
	const seen = (await readSeen(target.workspaceRoot, target.doc)) ?? "";
	const changes = wordChanges(seen, markdown);
	const comments = await pendingComments(target);
	if (changes.length === 0 && comments.length === 0)
		return { status: "unchanged" };
	let edited: HookEvent | null = null;
	if (changes.length > 0) {
		edited = await emitHookEvent(target, "doc.edited", "user", {
			diff: formatWordDiff(seen, markdown),
			changes: changes.map(({ before, after }) => ({ before, after })),
		});
		await writeSeen(target.workspaceRoot, target.doc, markdown);
	}
	const sent = [...(edited ? [edited] : []), ...comments];
	const last = edited ?? comments[comments.length - 1];
	await writeSentCursor(target.workspaceRoot, target.doc, {
		eventId: last.id,
		at: last.at,
	});
	let toPane = false;
	const webhook = options.appDataDir
		? await postSendWebhook(
				target,
				{
					at: last.at,
					changes: changes.length,
					comments: comments.length,
					eventIds: sent.map((e) => e.id),
				},
				{
					...options,
					appDataDir: options.appDataDir,
					onPointer: (has) => {
						toPane = has;
					},
				},
			)
		: ({ status: "none" } as const);
	const listener: SendListener | undefined = options.appDataDir
		? (await listWatchers(target, options.appDataDir, options.openDocs ?? []))
				.length > 0
			? "live"
			: webhook.status === "delivered" && toPane
				? "pane"
				: "none"
		: undefined;
	return {
		status: "sent",
		changes: changes.length,
		comments: comments.length,
		webhook,
		...(listener ? { listener } : {}),
	};
}

export interface WebhookConfig {
	url: string;
	token?: string;
}

export function webhookConfigPath(appDataDir: string): string {
	return path.join(appDataDir, "agent-hook", "webhook.json");
}

/** Read on every send so a harness can (re)configure it without a restart. Null = no webhook. */
export async function readWebhookConfig(
	appDataDir: string,
): Promise<WebhookConfig | null> {
	let raw: string;
	try {
		raw = await fs.readFile(webhookConfigPath(appDataDir), "utf8");
	} catch {
		return null;
	}
	const parsed = JSON.parse(raw) as Partial<WebhookConfig>;
	if (typeof parsed?.url !== "string" || !parsed.url)
		throw new Error('webhook.json needs a "url"');
	return {
		url: parsed.url,
		token: typeof parsed.token === "string" ? parsed.token : undefined,
	};
}

/**
 * Webhook bodies are theindie plugin spec events (IndieLibKit
 * `spec/plugins/README.md`, app `mdly`), so the URL can be any spec HTTP event
 * sink (Agent Bar's `POST /api/hooks/event`), which hands them to the enabled
 * plugins (agent-relay types a line into the doc's agent). Pointers only: no
 * diff, no comment text, no free-text property values.
 */
const SPEC_ID = /^[A-Za-z0-9._/:-]{1,128}$/;
const SPEC_FIELD = /^[A-Za-z0-9_-]{1,64}$/;
const SSH_HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

interface SpecEnvelope {
	v: 1;
	app: "mdly";
	eventId: string;
	occurredAt: string;
	/** `id` = the doc key (the events file's stem); mdly has no tags yet. */
	item: { id: string; tags: string[] };
	paths: { document: string; events: string };
	/** The doc's agent (live watcher, else remembered), when it sits in herdr. */
	agent?: { herdrPane: string; host?: string };
}

export interface DocSentEvent extends SpecEnvelope {
	event: "doc.sent";
	sent: { changes: number; comments: number; eventIds: string[] };
}

export interface PropertyChangedEvent extends SpecEnvelope {
	event: "item.property.changed";
	change: { field: string; from: string | null; to: string | null };
}

export type SpecEvent = DocSentEvent | PropertyChangedEvent;

type SpecBody =
	| Pick<DocSentEvent, "event" | "eventId" | "occurredAt" | "sent">
	| Pick<PropertyChangedEvent, "event" | "eventId" | "occurredAt" | "change">;

/** Values outside the spec id charset never leave as free text. */
export function specValue(value: string | null): string | null {
	return value !== null && SPEC_ID.test(value) ? value : null;
}

/** The spec `agent` pointer from a subscriber's opaque meta, or undefined. */
export function agentPointer(
	agent: Subscriber | null | undefined,
): SpecEnvelope["agent"] {
	const pane = agent?.meta?.herdrPaneId;
	if (!pane || !SPEC_ID.test(pane)) return undefined;
	const host = agent?.meta?.sshHost;
	return host && SSH_HOST.test(host)
		? { herdrPane: pane, host }
		: { herdrPane: pane };
}

type WebhookOptions = SendEditsOptions & {
	appDataDir: string;
	/** Told whether the event carried an agent pane pointer. */
	onPointer?: (hasPointer: boolean) => void;
};

function postSendWebhook(
	target: HookTarget,
	sent: { at: string; eventIds: string[]; changes: number; comments: number },
	options: WebhookOptions,
): Promise<WebhookStatus> {
	return postWebhook(
		target,
		{
			event: "doc.sent",
			eventId: sent.eventIds[sent.eventIds.length - 1],
			occurredAt: sent.at,
			sent: {
				changes: sent.changes,
				comments: sent.comments,
				eventIds: sent.eventIds,
			},
		},
		options,
	);
}

/** POSTs one spec event to the configured webhook; never throws. */
async function postWebhook(
	target: HookTarget,
	body: SpecBody,
	options: WebhookOptions,
): Promise<WebhookStatus> {
	try {
		const config = await readWebhookConfig(options.appDataDir);
		if (!config) return { status: "none" };
		const { agent } = await agentForDoc(
			target,
			options.appDataDir,
			options.openDocs ?? [],
		);
		const events = eventsPath(target.workspaceRoot, target.doc);
		let pointer = agentPointer(agent?.subscriber);
		if (
			pointer &&
			!pointer.host &&
			options.paneExists &&
			!(await options.paneExists(pointer.herdrPane).catch(() => false))
		)
			pointer = undefined;
		options.onPointer?.(pointer !== undefined);
		const payload = {
			...body,
			v: 1 as const,
			app: "mdly" as const,
			item: { id: path.basename(events, ".events.jsonl"), tags: [] },
			paths: { document: target.path, events },
			...(pointer ? { agent: pointer } : {}),
		} as SpecEvent;
		const response = await (options.fetchImpl ?? fetch)(config.url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(config.token ? { authorization: `Bearer ${config.token}` } : {}),
			},
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
		});
		if (!response.ok)
			return { status: "failed", error: `HTTP ${response.status}` };
		return { status: "delivered", httpStatus: response.status };
	} catch (error) {
		return {
			status: "failed",
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

function countOccurrences(haystack: string, needle: string): number {
	let count = 0;
	for (
		let i = haystack.indexOf(needle);
		i >= 0;
		i = haystack.indexOf(needle, i + 1)
	)
		count++;
	return count;
}

/**
 * Records an agent proposal. Placement must be unambiguous: when `find`
 * occurs more than once in the note the agent must say which match
 * (`occurrence`, 1-based) or use a longer `find`. The source check here is a
 * first gate; the editor re-checks against the rendered text and rejects
 * back to the agent (with a reason) if it still cannot place it exactly.
 */
export async function proposeEdit(
	target: HookTarget,
	input: {
		find: string;
		replace: string;
		note?: string;
		author: string;
		occurrence?: number;
	},
): Promise<EditProposal> {
	if (!input.find)
		throw new Error('"find" must be non-empty visible text from the note.');
	if (input.find === input.replace)
		throw new Error("The proposal changes nothing.");
	const { occurrence } = input;
	if (
		occurrence !== undefined &&
		!(Number.isInteger(occurrence) && occurrence >= 1)
	) {
		throw new Error('"occurrence" must be a whole number, 1 or more.');
	}
	const source = await fs.readFile(target.path, "utf8").catch(() => null);
	if (source !== null) {
		const count = countOccurrences(source, input.find);
		if (count > 1 && occurrence === undefined) {
			throw new Error(
				`"find" matches ${count} places in the note; pass "occurrence" (1-${count}, in document order) or a longer "find" that is unique.`,
			);
		}
		if (count > 0 && occurrence !== undefined && occurrence > count) {
			throw new Error(
				`"occurrence" is ${occurrence} but "find" appears only ${count} time${count === 1 ? "" : "s"}.`,
			);
		}
	}
	const proposal: EditProposal = {
		proposalId: randomUUID().slice(0, 12),
		find: input.find,
		replace: input.replace,
		occurrence,
		note: input.note,
		author: input.author,
	};
	await emitHookEvent(target, "edit.proposed", "agent", { ...proposal });
	return proposal;
}

// The app polls every open note; this reads only appended bytes each time.
const proposalReader = createProposalReader();

export async function listPendingProposals(
	target: HookTarget,
): Promise<EditProposal[]> {
	return proposalReader.read(target.workspaceRoot, target.doc);
}

/** Live subscribers whose scope covers this doc (the badge). */
export async function listWatchers(
	target: HookTarget,
	appDataDir: string,
	openDocs: readonly string[],
): Promise<Subscriber[]> {
	return (await listLiveSubscribers(appDataDir)).filter((sub) =>
		subscriberCovers(sub, target.path, openDocs),
	);
}

export interface DocAgent {
	subscriber: Subscriber;
	live: boolean;
}

/**
 * The live watchers of a doc, plus the one agent the bar names: the most
 * recent live watcher, else the most recently seen remembered agent whose
 * scope covers the doc (remembered agents never expire).
 */
export async function agentForDoc(
	target: HookTarget,
	appDataDir: string,
	openDocs: readonly string[],
): Promise<{ watchers: Subscriber[]; agent: DocAgent | null }> {
	const watchers = await listWatchers(target, appDataDir, openDocs);
	const live = mostRecent(watchers);
	if (live) return { watchers, agent: { subscriber: live, live: true } };
	const remembered = mostRecent(
		(await listRememberedSubscribers(appDataDir)).filter((sub) =>
			subscriberCovers(sub, target.path, openDocs),
		),
	);
	return {
		watchers,
		agent: remembered ? { subscriber: remembered, live: false } : null,
	};
}

export interface OpenDocsTracker {
	open(ownerId: number, absolutePath: string): Promise<void>;
	close(ownerId: number, absolutePath: string): Promise<void>;
	/** A window closed: everything it had open closes. */
	closeOwner(ownerId: number): Promise<void>;
	list(): string[];
}

/**
 * What mdly has open, per window (a doc open in two windows stays open until
 * both close it), published to app data for `mdly watch --open`.
 */
export function createOpenDocsTracker(appDataDir: string): OpenDocsTracker {
	const byOwner = new Map<number, Map<string, number>>();
	let writes: Promise<void> = Promise.resolve();
	const list = () => {
		const all = new Set<string>();
		for (const docs of byOwner.values())
			for (const doc of docs.keys()) all.add(doc);
		return [...all].sort();
	};
	const publish = () => {
		const snapshot = list();
		writes = writes
			.then(() => writeOpenDocs(appDataDir, snapshot))
			.catch((error) => console.error("[agent-hook] open docs", error));
		return writes;
	};
	return {
		list,
		open(ownerId, absolutePath) {
			const docs = byOwner.get(ownerId) ?? new Map<string, number>();
			docs.set(absolutePath, (docs.get(absolutePath) ?? 0) + 1);
			byOwner.set(ownerId, docs);
			return publish();
		},
		close(ownerId, absolutePath) {
			const docs = byOwner.get(ownerId);
			const count = docs?.get(absolutePath) ?? 0;
			if (!docs || count === 0) return writes;
			if (count > 1) docs.set(absolutePath, count - 1);
			else docs.delete(absolutePath);
			if (docs.size === 0) byOwner.delete(ownerId);
			return publish();
		},
		closeOwner(ownerId) {
			if (!byOwner.delete(ownerId)) return writes;
			return publish();
		},
	};
}

export type PropertyChangeOrigin = "human" | "agent";

/**
 * A human changed notify-flagged properties of a note (board move, properties
 * dropdown, any in-app save): one `property.changed` event per field in the
 * doc's event log, each POSTed to the webhook at once (no "Send" needed).
 * Agent-originated writes never notify — the agent would wake on its own
 * edit and loop. A missing webhook just leaves the logged events.
 */
export async function emitPropertyChanges(
	target: HookTarget,
	changes: readonly { field: string; from: string | null; to: string | null }[],
	origin: PropertyChangeOrigin,
	options: SendEditsOptions & {
		/** A teammate's change that arrived by cloud sync: who made it (local event log only; the webhook stays pointer-only). */
		person?: { id: string; name: string };
	} = {},
): Promise<{ events: HookEvent[]; webhooks: WebhookStatus[] }> {
	if (origin !== "human" || changes.length === 0)
		return { events: [], webhooks: [] };
	const events: HookEvent[] = [];
	const webhooks: WebhookStatus[] = [];
	for (const change of changes) {
		const event = await emitHookEvent(target, "property.changed", "user", {
			field: change.field,
			from: change.from,
			to: change.to,
			by: "human",
			...(options.person ? { person: options.person, via: "cloud-sync" } : {}),
		});
		events.push(event);
		if (options.appDataDir) {
			webhooks.push(
				SPEC_FIELD.test(change.field)
					? await postWebhook(
							target,
							{
								event: "item.property.changed",
								eventId: event.id,
								occurredAt: event.at,
								change: {
									field: change.field,
									from: specValue(change.from),
									to: specValue(change.to),
								},
							},
							{ ...options, appDataDir: options.appDataDir },
						)
					: {
							status: "failed",
							error: `field "${change.field}" is outside the event charset`,
						},
			);
		}
	}
	return { events, webhooks };
}
