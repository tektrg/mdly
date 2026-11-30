/**
 * Agent hook UI for the open note: a "watching" badge naming each live
 * `mdly watch` subscriber (and its machine), plus the explicit "Send to agent"
 * action (edits + new comments) — typing alone never wakes an agent. Also shown (grey dot,
 * "last seen") for the last remembered agent after it stopped watching; mdly
 * then only records the event and calls the webhook, if one is configured.
 * Hidden when no agent, live or remembered, covers the note.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { desktopApi } from "../desktopApi";
import type {
	AgentHookAgent,
	AgentHookSendResult,
	AgentHookState,
} from "../desktopApi/types";

const POLL_MS = 5_000;

export type SendStatus = "idle" | "sending" | "failed";

export function watcherLabel(
	watchers: AgentHookState["watchers"],
): string | null {
	if (watchers.length === 0) return null;
	const names = watchers.map((w) => `${w.name} (${w.machine})`);
	return `${names.join(", ")} ${watchers.length === 1 ? "is" : "are"} watching`;
}

export function timeAgo(iso: string, now: Date = new Date()): string {
	const seconds = Math.max(0, (now.getTime() - Date.parse(iso)) / 1000);
	if (!Number.isFinite(seconds)) return "a while ago";
	if (seconds < 60) return "just now";
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h ago`;
	return `${Math.floor(hours / 24)}d ago`;
}

/** Live watchers win; otherwise the remembered agent with its last-seen time. */
export function agentBarLabel(
	watchers: AgentHookState["watchers"],
	agent: AgentHookAgent | null,
	now: Date = new Date(),
): string | null {
	const live = watcherLabel(watchers);
	if (live) return live;
	if (!agent) return null;
	return `${agent.name} (${agent.machine}) · last seen ${timeAgo(agent.heartbeatAt, now)}`;
}

export function sendToastMessage(result: AgentHookSendResult): {
	kind: "success" | "warning";
	message: string;
} {
	if (result.status === "unchanged")
		return {
			kind: "success",
			message: "Nothing new since the agent's last look",
		};
	const plural = (n: number, word: string) =>
		`${n} ${word}${n === 1 ? "" : "s"}`;
	const sent = [
		result.changes > 0 ? plural(result.changes, "change") : null,
		result.comments > 0 ? plural(result.comments, "comment") : null,
	]
		.filter(Boolean)
		.join(" and ");
	if (result.webhook.status === "delivered")
		return {
			kind: "success",
			message: `Sent ${sent} to the agent; webhook delivered`,
		};
	if (result.webhook.status === "failed")
		return {
			kind: "warning",
			message: `Saved ${sent} for the agent; webhook failed: ${result.webhook.error}`,
		};
	return { kind: "success", message: `Sent ${sent} to the agent` };
}

export function AgentHookBar({
	path,
	getMarkdown,
	watchers,
	agent = null,
	pendingComments = 0,
}: {
	path: string;
	getMarkdown: () => string;
	watchers: AgentHookState["watchers"];
	agent?: AgentHookAgent | null;
	/** Unsent comments, shown as a hint on the button. */
	pendingComments?: number;
}) {
	const [status, setStatus] = useState<SendStatus>("idle");
	const live = watchers.length > 0;
	const label = agentBarLabel(watchers, agent);
	const send = useCallback(async () => {
		setStatus("sending");
		try {
			const result = await desktopApi.agentHookSendEdits(path, getMarkdown());
			setStatus("idle");
			const { kind, message } = sendToastMessage(result);
			if (kind === "warning") toast.warning(message);
			else toast.success(message);
		} catch (error) {
			setStatus("failed");
			toast.error("Could not send to the agent", {
				description: error instanceof Error ? error.message : String(error),
			});
		}
	}, [path, getMarkdown]);
	if (!label) return null;
	return (
		<div
			className="fixed z-40 flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm"
			style={{ insetBlockEnd: 12, insetInlineEnd: 12 }}
			data-testid="agent-hook-bar"
		>
			<span
				aria-hidden
				data-testid="agent-hook-dot"
				data-live={live ? "true" : "false"}
				className={`size-2 rounded-full ${live ? "bg-emerald-500" : "bg-muted-foreground/50"}`}
			/>
			<span>{label}</span>
			<button
				type="button"
				className="rounded-full bg-primary px-2 py-0.5 text-primary-foreground disabled:opacity-60"
				disabled={status === "sending"}
				onClick={() => void send()}
			>
				{status === "sending"
					? "Sending…"
					: status === "failed"
						? "Retry send"
						: pendingComments > 0
							? `Send to agent (${pendingComments} new comment${pendingComments === 1 ? "" : "s"})`
							: "Send to agent"}
			</button>
		</div>
	);
}

/**
 * Polls (and listens for) the note's watchers and pending agent proposals,
 * and reports the note as open while mounted (the "open files" watch scope).
 */
export function useAgentHookState(
	path: string,
	enabled: boolean,
): AgentHookState {
	const [state, setState] = useState<AgentHookState>({
		proposals: [],
		watchers: [],
	});
	useEffect(() => {
		if (!enabled) return;
		let active = true;
		void desktopApi.agentHookDocOpen(path, true).catch(() => undefined);
		const refresh = () =>
			desktopApi
				.agentHookState(path)
				.then((next) => {
					if (active) setState(next);
				})
				.catch(() => undefined);
		void refresh();
		const timer = setInterval(refresh, POLL_MS);
		const unsubscribe = desktopApi.onAgentHookChanged((changed) => {
			if (changed === path) void refresh();
		});
		return () => {
			active = false;
			void desktopApi.agentHookDocOpen(path, false).catch(() => undefined);
			clearInterval(timer);
			unsubscribe();
		};
	}, [path, enabled]);
	return state;
}
