import MingcuteFolderLine from "~icons/mingcute/folder-line";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import { ROOT_FOLDER_LABEL } from "./documentTableEngine";

export const FOLDER_CHIP_TOOLTIP_DELAY_MS = 800;

/**
 * Innermost folder of a folder label ("a/b/sqlite" → "sqlite"). Empty for the
 * workspace root ("—" / ""), so callers omit the chip there — the row already
 * sits in that workspace, so naming it adds nothing.
 */
export function lastFolderName(folderLabel: string): string {
	if (!folderLabel || folderLabel === ROOT_FOLDER_LABEL) return "";
	const segments = folderLabel.split(/[\\/]/).filter(Boolean);
	return segments[segments.length - 1] ?? "";
}

/**
 * Compact folder meta chip for card rows: folder icon + the last folder name,
 * full path on hover. Same pill tokens as the tag chips (`.mdly-chip`), sized
 * down to fit the card's meta line; long names end-ellipsize.
 */
export function FolderChip({
	folderLabel,
	className,
}: {
	folderLabel: string;
	className?: string;
}) {
	const name = lastFolderName(folderLabel);
	if (!name) return null;
	return (
		<Tooltip>
			<TooltipTrigger
				delay={FOLDER_CHIP_TOOLTIP_DELAY_MS}
				render={
					<span
						data-folder-chip=""
						className={cn(
							"mdly-chip min-w-0 max-w-full shrink [block-size:18px] [font-size:11px] [padding-inline:6px]",
							className,
						)}
					>
						<MingcuteFolderLine
							aria-hidden="true"
							className="size-3 shrink-0"
						/>
						<span className="min-w-0 truncate">{name}</span>
					</span>
				}
			/>
			<TooltipContent>{folderLabel}</TooltipContent>
		</Tooltip>
	);
}
