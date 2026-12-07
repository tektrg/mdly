import { Button } from "@hubble.md/ui";
import type { PluginScreenRow } from "../desktopApi/types";
import { LockedBadge } from "./PluginCells";
import { cellText, type ScreenColumn } from "./pluginScreenEngine";
import { headingColumn } from "./pluginScreenModel";

/** The text details card: rows without an editable file (no `path`, or a non-markdown file). */
export function PluginScreenDetail({
	row,
	columns,
	cardTitle,
	locked,
	filePath,
	onOpenPath,
	canDrill,
	onDrill,
}: {
	row: PluginScreenRow;
	columns: ScreenColumn[];
	cardTitle?: string;
	locked: string | null;
	/** Set for a non-markdown file: shows "Open file". */
	filePath: string | null;
	onOpenPath: (row: PluginScreenRow) => void;
	canDrill: boolean;
	onDrill: (id: string) => void;
}) {
	const heading = headingColumn(columns, cardTitle);
	const title = cellText(row[heading.key], heading.type) || row.id;
	return (
		<aside
			aria-label="Details"
			className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-s border-border/60 [padding:0.75rem]"
		>
			<h3 className="break-words text-sm font-semibold">{title}</h3>
			{locked ? <LockedBadge reason={locked} /> : null}
			<dl className="flex flex-col gap-1.5 text-[11px]">
				{columns
					.filter((c) => c.key !== heading.key)
					.map((column) => {
						const text = cellText(row[column.key], column.type);
						if (!text) return null;
						return (
							<div key={column.key} className="flex flex-col">
								<dt className="text-muted-foreground">{column.title}</dt>
								<dd className="break-words text-foreground">{text}</dd>
							</div>
						);
					})}
			</dl>
			{typeof row.detail === "string" && row.detail ? (
				<pre className="whitespace-pre-wrap break-words font-sans text-[11px] leading-4 text-foreground">
					{row.detail}
				</pre>
			) : null}
			<div className="flex flex-wrap gap-2">
				{canDrill ? (
					<Button size="sm" variant="outline" onClick={() => onDrill(row.id)}>
						Open
					</Button>
				) : null}
				{filePath ? (
					<Button size="sm" variant="outline" onClick={() => onOpenPath(row)}>
						Open file
					</Button>
				) : null}
			</div>
		</aside>
	);
}
