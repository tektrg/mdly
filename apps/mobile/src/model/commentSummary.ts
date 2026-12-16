/** Header badge for a note's comments: open count first, resolved apart, deleted hidden. */
export function commentSummary(threads: readonly { state: string }[]): {
	open: number;
	resolved: number;
	label: string;
} {
	let open = 0;
	let resolved = 0;
	for (const t of threads) {
		if (t.state === "resolved") resolved++;
		else if (t.state !== "deleted") open++;
	}
	const plural = (n: number, w: string) =>
		`${n} ${w} comment${n === 1 ? "" : "s"}`;
	const label = open
		? plural(open, "open")
		: resolved
			? plural(resolved, "resolved")
			: "Comments";
	return { open, resolved, label };
}
