import MingcuteLayoutGridLine from "~icons/mingcute/layout-grid-line";
import { setCurrentListDensity } from "./documentTableStore";
import type { NavDensityMode } from "./navDensity";
import {
	PropertyMenu,
	PropertyMenuItem,
	PropertyMenuLabel,
} from "./properties/PropertyMenu";
import { useCurrentListDensity } from "./useDocumentTableRows";

/** Menu order and labels: Auto follows the list width; the rest lock the view's shape. */
export const LIST_SHAPE_OPTIONS: readonly {
	mode: NavDensityMode;
	label: string;
}[] = [
	{ mode: "auto", label: "Auto" },
	{ mode: "table", label: "Table" },
	{ mode: "card", label: "Card" },
	{ mode: "list", label: "List" },
	{ mode: "rail", label: "Rail" },
];

/**
 * "Shape" in the list's view header: per-view lock of the list shape
 * (`listDensity`, persisted with the view). A locked Table in a narrow list
 * scrolls sideways instead of squeezing.
 */
export function ListShapeMenu() {
	const mode = useCurrentListDensity();
	const current = LIST_SHAPE_OPTIONS.find((option) => option.mode === mode);
	return (
		<PropertyMenu
			trigger={
				<MingcuteLayoutGridLine aria-hidden="true" className="size-3.5" />
			}
			triggerClassName="inline-flex size-6 shrink-0 items-center justify-center rounded-mdly-control text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20"
			triggerLabel={`Shape: ${current?.label ?? "Auto"}`}
		>
			<PropertyMenuLabel>Shape</PropertyMenuLabel>
			{LIST_SHAPE_OPTIONS.map((option) => (
				<PropertyMenuItem
					key={option.mode}
					checked={option.mode === mode}
					onClick={() => setCurrentListDensity(option.mode)}
				>
					{option.label}
				</PropertyMenuItem>
			))}
		</PropertyMenu>
	);
}
