/**
 * Agent hook UI for the open note: a "watching" badge naming each live
 * `mdly watch` subscriber (and its machine), plus the explicit "Send to agent"
 * action (edits + new comments) — typing alone never wakes an agent. Also shown (grey dot,
 * "last seen") for the last remembered agent after it stopped watching; mdly
 * then only records the event and calls the webhook, if one is configured.
 * Hidden when no agent, live or remembered, covers the note.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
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

/** Collapsed pill text: "Claude watching" / "2 agents watching" / "Claude · 2m ago". */
export function agentBarSummary(
	watchers: AgentHookState["watchers"],
	agent: AgentHookAgent | null,
	now: Date = new Date(),
): string | null {
	if (watchers.length === 1) return `${watchers[0].name} watching`;
	if (watchers.length > 1) return `${watchers.length} agents watching`;
	if (!agent) return null;
	return `${agent.name} · ${timeAgo(agent.heartbeatAt, now)}`;
}

/**
 * The comments side panel (workspace-kit `SidePanel`) is a portaled
 * `fixed end-0 z-50 w-80 max-w-[calc(100vw-2rem)]` popup, so it sits above
 * this pill in the same corner. When it is open, the pill moves to the
 * panel's leading edge: same width formula + the usual 12px gap.
 * Keep in sync with `SidePanel`'s width classes.
 */
export const SIDE_PANEL_INLINE_END = "calc(min(20rem, 100vw - 2rem) + 12px)";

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
	// A webhook failure says more than "nobody listening", so it wins.
	if (result.listener === "none" && result.webhook.status !== "failed") {
		const them = result.comments + result.changes === 1 ? "it" : "them";
		return {
			kind: "warning",
			message: `No agent listening for this file: saved ${sent}; an agent sees ${them} the next time it checks this note`,
		};
	}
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
	sidePanelOpen = false,
}: {
	path: string;
	getMarkdown: () => string;
	watchers: AgentHookState["watchers"];
	agent?: AgentHookAgent | null;
	/** Unsent comments, shown as a hint on the button. */
	pendingComments?: number;
	/** Comments side panel open: shift left so it never covers the pill. */
	sidePanelOpen?: boolean;
}) {
	const [status, setStatus] = useState<SendStatus>("idle");
	const [expanded, setExpanded] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const toggleRef = useRef<HTMLButtonElement>(null);
	const detailsId = useId();
	const live = watchers.length > 0;
	const label = agentBarLabel(watchers, agent);
	const summary = agentBarSummary(watchers, agent);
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
	// Click outside / Escape collapses (Escape returns focus to the pill).
	useEffect(() => {
		if (!expanded) return;
		const onPointer = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setExpanded(false);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			setExpanded(false);
			toggleRef.current?.focus();
		};
		document.addEventListener("pointerdown", onPointer, true);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", onPointer, true);
			document.removeEventListener("keydown", onKey);
		};
	}, [expanded]);
	if (!label || !summary) return null;
	const sendLabel =
		status === "sending"
			? "Sending…"
			: status === "failed"
				? "Retry send"
				: pendingComments > 0
					? `Send to agent (${pendingComments} new comment${pendingComments === 1 ? "" : "s"})`
					: "Send to agent";
	return (
		<div
			ref={rootRef}
			className="fixed z-(--z-overlay) flex flex-col items-end gap-1.5 transition-[inset-inline-end] duration-300 ease-snappy motion-reduce:transition-none"
			style={{
				insetBlockEnd: 12,
				insetInlineEnd: sidePanelOpen ? SIDE_PANEL_INLINE_END : 12,
			}}
			data-testid="agent-hook-bar"
			data-expanded={expanded ? "true" : "false"}
		>
			{expanded && (
				<div
					id={detailsId}
					data-testid="agent-hook-details"
					className="flex w-64 flex-col gap-2 rounded-mdly-panel border border-border bg-popover p-3 text-xs text-popover-foreground shadow-overlay"
				>
					{live ? (
						<ul className="m-0 flex list-none flex-col gap-1 p-0">
							{watchers.map((w) => (
								<li key={w.id} className="flex items-center gap-2">
									<span
										aria-hidden
										className="size-1.5 shrink-0 rounded-full bg-primary"
									/>
									<span className="font-medium text-mdly-strong">{w.name}</span>
									<span className="text-muted-foreground">
										{w.machine} · watching now
									</span>
								</li>
							))}
						</ul>
					) : agent ? (
						<div className="flex items-center gap-2">
							<span
								aria-hidden
								className="size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
							/>
							<span className="font-medium text-mdly-strong">{agent.name}</span>
							<span className="text-muted-foreground">
								{agent.machine} · last seen {timeAgo(agent.heartbeatAt)}
							</span>
						</div>
					) : null}
					<p className="m-0 text-muted-foreground">
						{live
							? "Typing doesn't wake the agent; send when ready."
							: "Not watching now; sending records it for next time."}
					</p>
					<button
						type="button"
						className="self-end rounded-full bg-primary px-2.5 py-1 text-primary-foreground disabled:opacity-60"
						disabled={status === "sending"}
						onClick={() => void send()}
					>
						{sendLabel}
					</button>
				</div>
			)}
			<button
				ref={toggleRef}
				type="button"
				aria-expanded={expanded}
				aria-controls={expanded ? detailsId : undefined}
				aria-label={`${label}. ${expanded ? "Hide" : "Show"} agent details`}
				title={label}
				onClick={() => setExpanded((v) => !v)}
				className="flex items-center gap-1.5 rounded-full border border-border bg-card/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm backdrop-blur hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mdly-ink/20"
			>
				<span aria-hidden className="relative flex size-2">
					{live && (
						<span className="absolute inline-flex size-full rounded-full bg-primary opacity-60 motion-safe:animate-ping motion-reduce:hidden" />
					)}
					<span
						data-testid="agent-hook-dot"
						data-live={live ? "true" : "false"}
						className={`relative inline-flex size-2 rounded-full ${live ? "bg-primary" : "bg-muted-foreground/50"}`}
					/>
				</span>
				<span>{summary}</span>
				{pendingComments > 0 && (
					<span className="rounded-full bg-mdly-control px-1.5 text-[10px] text-mdly-strong">
						{pendingComments}
					</span>
				)}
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
