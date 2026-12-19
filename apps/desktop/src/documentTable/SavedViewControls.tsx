import { Menu } from "@base-ui/react/menu";
import { usePortalContainer } from "@mdly/workspace-kit";
import type { ViewNameError, ViewNameResult } from "@tektrg/table-core";
import { useRef, useState } from "react";
import { MAX_SAVED_VIEW_NAME_LENGTH } from "./properties/documentViews";

const NAME_ERROR: Record<ViewNameError, string> = {
	empty: "Name can't be empty",
	too_long: `Name is longer than ${MAX_SAVED_VIEW_NAME_LENGTH} characters`,
	duplicate: "A view with this name already exists",
	builtin: "That name is taken by a built-in view",
};

/** A refusal that is not about the name itself (e.g. no workspace open). */
export type SavedViewNameFailure = { ok: false; message: string };

export type SavedViewNameCommit = ViewNameResult | SavedViewNameFailure;

function failureText(result: Exclude<SavedViewNameCommit, { ok: true }>) {
	return "message" in result ? result.message : NAME_ERROR[result.reason];
}

/**
 * Inline name box for "Save view…" and "Rename" (saved views R2). Enter
 * commits through `onCommit`; a refused name keeps the box open with the
 * reason shown. Blur commits a valid name and cancels an invalid one; Escape
 * cancels. `fill` stretches the box to its row (header rename, any tier).
 */
export function SavedViewNameInput({
	initialName,
	onCommit,
	onCancel,
	className,
	fill = false,
}: {
	initialName: string;
	onCommit: (name: string) => SavedViewNameCommit;
	onCancel: () => void;
	className?: string;
	fill?: boolean;
}) {
	const [name, setName] = useState(initialName);
	const [error, setError] = useState<string | null>(null);
	// Enter/Escape already closed the box: the blur that follows is not a choice.
	const closed = useRef(false);
	return (
		<span className={className ?? "inline-flex min-w-0 flex-col"}>
			<input
				// biome-ignore lint/a11y/noAutofocus: opened by an explicit click, the user is about to type
				autoFocus
				aria-label="View name"
				aria-invalid={error !== null}
				value={name}
				maxLength={MAX_SAVED_VIEW_NAME_LENGTH}
				placeholder="View name"
				onChange={(event) => {
					setName(event.target.value);
					setError(null);
				}}
				onBlur={() => {
					if (closed.current) return;
					closed.current = true;
					if (!onCommit(name).ok) onCancel();
				}}
				onKeyDown={(event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						const result = onCommit(name);
						if (result.ok) closed.current = true;
						else setError(failureText(result));
					} else if (event.key === "Escape") {
						event.preventDefault();
						closed.current = true;
						onCancel();
					}
				}}
				className={`h-7 ${fill ? "w-full" : "w-40"} min-w-0 rounded-full bg-mdly-control px-3 text-sm outline-hidden focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 aria-invalid:ring-[3px] aria-invalid:ring-destructive/30`}
			/>
			{error ? (
				<span role="alert" className="text-[11px] text-destructive">
					{error}
				</span>
			) : null}
		</span>
	);
}

/**
 * Right-click menu of a saved-view icon: Rename / Change icon / Delete. Built-ins never
 * get one (saved views R4).
 */
export function SavedViewContextMenu({
	anchor,
	name,
	onClose,
	onRename,
	onChangeIcon,
	onDelete,
	onMoveUp,
	onMoveDown,
	watchers = [],
	onStopWatcher,
}: {
	anchor: HTMLElement | null;
	name: string;
	/** Agents watching this view (and the workspace's folders), with how to stop them. */
	watchers?: readonly {
		id: string;
		label: string;
		stoppable: boolean;
	}[];
	onStopWatcher?: (id: string) => void;
	onClose: () => void;
	onRename: () => void;
	onChangeIcon?: () => void;
	onDelete: () => void;
	/** Keyboard/a11y reorder; omitted at the first/last position. */
	onMoveUp?: () => void;
	onMoveDown?: () => void;
}) {
	const portalContainer = usePortalContainer();
	return (
		<Menu.Root
			open={anchor !== null}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<Menu.Portal container={portalContainer}>
				<Menu.Positioner
					className="z-50"
					anchor={anchor}
					align="start"
					side="bottom"
					sideOffset={4}
				>
					<Menu.Popup
						// Rename swaps the row for a name box that takes focus;
						// handing focus back to the icon would blur (cancel) it.
						finalFocus={false}
						aria-label={`${name} options`}
						className="w-44 origin-(--transform-origin) rounded-[18px] bg-popover p-1 text-[11px] text-popover-foreground shadow-overlay outline-hidden"
					>
						<Menu.Item
							className="flex h-7 cursor-pointer items-center rounded-mdly-control px-2 outline-hidden data-highlighted:bg-accent"
							onClick={onRename}
						>
							Rename view
						</Menu.Item>
						{onChangeIcon ? (
							<Menu.Item
								className="flex h-7 cursor-pointer items-center rounded-mdly-control px-2 outline-hidden data-highlighted:bg-accent"
								onClick={onChangeIcon}
							>
								Change icon…
							</Menu.Item>
						) : null}
						{onMoveUp ? (
							<Menu.Item
								className="flex h-7 cursor-pointer items-center rounded-mdly-control px-2 outline-hidden data-highlighted:bg-accent"
								onClick={onMoveUp}
							>
								Move up
							</Menu.Item>
						) : null}
						{onMoveDown ? (
							<Menu.Item
								className="flex h-7 cursor-pointer items-center rounded-mdly-control px-2 outline-hidden data-highlighted:bg-accent"
								onClick={onMoveDown}
							>
								Move down
							</Menu.Item>
						) : null}
						<Menu.Item
							className="flex h-7 cursor-pointer items-center rounded-mdly-control px-2 text-destructive outline-hidden data-highlighted:bg-accent"
							onClick={onDelete}
						>
							Delete view
						</Menu.Item>
						{watchers.length > 0 ? (
							<Menu.Group aria-label="Watching agents">
								<Menu.GroupLabel className="px-2 pt-2 pb-1 text-muted-foreground">
									Watching agents
								</Menu.GroupLabel>
								{watchers.map((w) =>
									w.stoppable ? (
										<Menu.Item
											key={w.id}
											title="Stop this watch"
											className="flex h-7 cursor-pointer items-center justify-between gap-2 rounded-mdly-control px-2 outline-hidden data-highlighted:bg-accent"
											onClick={() => onStopWatcher?.(w.id)}
										>
											<span className="truncate">{w.label}</span>
											<span className="text-muted-foreground">Remove</span>
										</Menu.Item>
									) : (
										<div
											key={w.id}
											title="Started with mdly watch: stop it in its terminal"
											className="flex h-7 items-center px-2 text-muted-foreground"
										>
											<span className="truncate">{w.label}</span>
										</div>
									),
								)}
							</Menu.Group>
						) : null}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
