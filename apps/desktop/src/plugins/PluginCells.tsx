import { cn } from "../lib/utils";
import { cellText, type ScreenColumn } from "./pluginScreenEngine";

export type LinkTarget = { id: string; screen?: string };
type LinkValue = { label: string; id: string; screen?: string };

function asLinks(value: unknown, type?: string): LinkValue[] {
	const list = type === "links" && Array.isArray(value) ? value : [value];
	return list.filter(
		(v): v is LinkValue =>
			typeof v === "object" &&
			v !== null &&
			typeof (v as LinkValue).label === "string" &&
			typeof (v as LinkValue).id === "string",
	);
}

/** One cell of any plugin column type; link/links cells are buttons that drill into the target row. */
export function PluginCell({
	column,
	value,
	onLink,
	className,
}: {
	column: ScreenColumn;
	value: unknown;
	onLink: (link: LinkTarget) => void;
	className?: string;
}) {
	const numeric = column.type === "number" || column.type === "bytes";
	if (column.type === "link" || column.type === "links") {
		return (
			<span className={cn("flex min-w-0 gap-1 truncate pe-2", className)}>
				{asLinks(value, column.type).map((link, i) => (
					<button
						key={`${link.id}-${i}`}
						type="button"
						tabIndex={-1}
						className="truncate text-start text-primary underline-offset-2 hover:underline"
						onClick={(event) => {
							event.stopPropagation();
							onLink(link);
						}}
						onDoubleClick={(event) => event.stopPropagation()}
					>
						{link.label}
					</button>
				))}
			</span>
		);
	}
	const text = cellText(value, column.type);
	if (column.type === "badge") {
		return text ? (
			<span
				className={cn(
					"w-fit max-w-full truncate rounded-mdly-control bg-muted [padding-inline:0.375rem] text-[10px] text-muted-foreground",
					className,
				)}
			>
				{text}
			</span>
		) : (
			<span />
		);
	}
	return (
		<span
			className={cn(
				"min-w-0 truncate pe-2",
				numeric && "text-end tabular-nums",
				className,
			)}
			title={text || undefined}
		>
			{text}
		</span>
	);
}

/** The "locked" reason as a small badge (spec: a row's `locked` = why its actions are off). */
export function LockedBadge({ reason }: { reason: string }) {
	return (
		<span
			title={`Locked: ${reason}`}
			className="w-fit max-w-full shrink-0 truncate rounded-mdly-control bg-muted [padding-inline:0.375rem] text-[10px] text-muted-foreground"
		>
			Locked: {reason}
		</span>
	);
}
