/**
 * Who is watching what. Each `mdly watch` (or MCP subscriber) writes one small
 * JSON file naming its scope (one file, a workspace folder, or the docs open
 * in mdly) into one registry under the app's data folder, and refreshes
 * `heartbeatAt`; the app shows a "watching" badge on every doc a live
 * subscriber's scope covers. A subscriber counts as live while its heartbeat is fresh AND (when it
 * runs on this machine, which `mdly watch` always does — over ssh it still
 * executes here) its pid is alive. Files survive a restart; dead ones are
 * filtered out and pruned.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { WatchScope } from "./scope.js";

export const HEARTBEAT_MS = 10_000;
export const STALE_AFTER_MS = 35_000;
/** How long an agent that only touched a note (an MCP tool call, no watch) keeps its badge. */
export const PRESENCE_MS = 10 * 60_000;

export interface Subscriber {
	id: string;
	scope: WatchScope;
	/** Who: e.g. "Claude". */
	name: string;
	/** Where the agent sits, e.g. "Air" when reached over ssh. */
	machine: string;
	host: string;
	pid: number;
	startedAt: string;
	heartbeatAt: string;
	/**
	 * Opaque pointers a harness can use to find the agent later (e.g.
	 * `herdrPaneId`, `sshHost`). mdly never interprets them.
	 */
	meta?: Record<string, string>;
	/** Overrides STALE_AFTER_MS: presence entries (tool calls, not a watch) last longer. */
	liveForMs?: number;
}

/** The registry: `<app data>/agent-hook/subscribers/`. */
export function subscribersDir(appDataDir: string): string {
	return path.join(appDataDir, "agent-hook", "subscribers");
}

function subscriberPath(appDataDir: string, sub: Pick<Subscriber, "id">) {
	return path.join(subscribersDir(appDataDir), `${sub.id}.json`);
}

/** Machine label: explicit, else the ssh client's address, else this host. */
export function defaultMachineLabel(
	env: NodeJS.ProcessEnv = process.env,
): string {
	const client =
		env.SSH_CONNECTION?.split(" ")[0] ?? env.SSH_CLIENT?.split(" ")[0];
	return client ? `ssh ${client}` : os.hostname().replace(/\.local$/, "");
}

export async function registerSubscriber(
	appDataDir: string,
	init: {
		scope: WatchScope;
		name: string;
		machine: string;
		meta?: Record<string, string>;
	},
	now: Date = new Date(),
): Promise<Subscriber> {
	const sub: Subscriber = {
		id: randomUUID().slice(0, 12),
		scope: init.scope,
		name: init.name,
		machine: init.machine,
		host: os.hostname(),
		pid: process.pid,
		startedAt: now.toISOString(),
		heartbeatAt: now.toISOString(),
		...(init.meta && Object.keys(init.meta).length > 0
			? { meta: init.meta }
			: {}),
	};
	await fs.mkdir(subscribersDir(appDataDir), { recursive: true });
	await fs.writeFile(subscriberPath(appDataDir, sub), JSON.stringify(sub));
	await rememberSubscriber(appDataDir, sub);
	return sub;
}

/** Writes (or refreshes) a subscriber under a caller-chosen id: polling transports re-register each call. */
export async function upsertSubscriber(
	appDataDir: string,
	sub: Subscriber,
): Promise<void> {
	await fs.mkdir(subscribersDir(appDataDir), { recursive: true });
	await fs.writeFile(subscriberPath(appDataDir, sub), JSON.stringify(sub));
	await rememberSubscriber(appDataDir, sub);
}

export async function heartbeatSubscriber(
	appDataDir: string,
	sub: Subscriber,
	now: Date = new Date(),
): Promise<void> {
	sub.heartbeatAt = now.toISOString();
	await fs.writeFile(subscriberPath(appDataDir, sub), JSON.stringify(sub));
	await rememberSubscriber(appDataDir, sub);
}

export async function unregisterSubscriber(
	appDataDir: string,
	sub: Subscriber,
): Promise<void> {
	await fs.rm(subscriberPath(appDataDir, sub), { force: true });
}

export function defaultIsPidAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

export function isSubscriberLive(
	sub: Subscriber,
	now: Date,
	isPidAlive: (pid: number) => boolean = defaultIsPidAlive,
): boolean {
	const age = now.getTime() - Date.parse(sub.heartbeatAt);
	const window = sub.liveForMs ?? STALE_AFTER_MS;
	if (!(age >= -STALE_AFTER_MS && age <= window)) return false;
	if (sub.host === os.hostname() && !isPidAlive(sub.pid)) return false;
	return true;
}

/** Every live subscriber; dead or unreadable files are pruned. */
export async function listLiveSubscribers(
	appDataDir: string,
	now: Date = new Date(),
	isPidAlive?: (pid: number) => boolean,
): Promise<Subscriber[]> {
	const dir = subscribersDir(appDataDir);
	let names: string[];
	try {
		names = await fs.readdir(dir);
	} catch {
		return [];
	}
	const live: Subscriber[] = [];
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		const file = path.join(dir, name);
		let sub: Subscriber;
		try {
			sub = JSON.parse(await fs.readFile(file, "utf8")) as Subscriber;
		} catch {
			continue;
		}
		if (!sub?.scope || !isSubscriberLive(sub, now, isPidAlive)) {
			await fs.rm(file, { force: true });
			continue;
		}
		live.push(sub);
	}
	return live;
}

// --- Remembered agents -------------------------------------------------------
// The live registry forgets an agent the moment it stops watching. This one
// never prunes, so the app can still offer "Send edits to agent" (and a
// webhook can still locate the agent) after the watch ended. Bounded: one
// file per (name, machine, scope), overwritten on every register/heartbeat.

/** `<app data>/agent-hook/remembered/`. */
export function rememberedDir(appDataDir: string): string {
	return path.join(appDataDir, "agent-hook", "remembered");
}

export function rememberedKey(
	sub: Pick<Subscriber, "name" | "machine" | "scope">,
): string {
	return createHash("sha256")
		.update(`${sub.name}\0${sub.machine}\0${JSON.stringify(sub.scope)}`)
		.digest("hex")
		.slice(0, 16);
}

export async function rememberSubscriber(
	appDataDir: string,
	sub: Subscriber,
): Promise<void> {
	await fs.mkdir(rememberedDir(appDataDir), { recursive: true });
	await fs.writeFile(
		path.join(rememberedDir(appDataDir), `${rememberedKey(sub)}.json`),
		JSON.stringify(sub),
	);
}

export async function listRememberedSubscribers(
	appDataDir: string,
): Promise<Subscriber[]> {
	const dir = rememberedDir(appDataDir);
	let names: string[];
	try {
		names = await fs.readdir(dir);
	} catch {
		return [];
	}
	const out: Subscriber[] = [];
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		try {
			const sub = JSON.parse(
				await fs.readFile(path.join(dir, name), "utf8"),
			) as Subscriber;
			if (sub?.scope && typeof sub.heartbeatAt === "string") out.push(sub);
		} catch {
			// unreadable: skip, never delete (it may be mid-write)
		}
	}
	return out;
}

/** Newest first by `heartbeatAt`. */
export function mostRecent<T extends Pick<Subscriber, "heartbeatAt">>(
	subs: readonly T[],
): T | null {
	let best: T | null = null;
	for (const sub of subs)
		if (!best || Date.parse(sub.heartbeatAt) > Date.parse(best.heartbeatAt))
			best = sub;
	return best;
}
