import type {
	ListItem,
	PhrasingContent,
	Root,
	RootContent,
	TableRow,
} from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/**
 * Markdown → a flat, render-ready block list for the phone reader. Pure (no
 * React Native), so parsing rules are tested headless; the screen maps each
 * block to a component and virtualizes the list (big notes, lazy images).
 */
export type Inline =
	| {
			kind: "text";
			text: string;
			bold?: boolean;
			italic?: boolean;
			strike?: boolean;
	  }
	| { kind: "code"; text: string }
	| { kind: "link"; url: string; children: Inline[] }
	| { kind: "break" };

export type Block =
	| { kind: "heading"; level: number; inlines: Inline[] }
	| { kind: "paragraph"; inlines: Inline[] }
	| { kind: "image"; src: string; alt: string }
	| { kind: "code"; lang: string | null; text: string }
	| { kind: "quote"; depth: number; inlines: Inline[] }
	| {
			kind: "listItem";
			depth: number;
			marker: string;
			checked: boolean | null;
			inlines: Inline[];
	  }
	| { kind: "table"; rows: Inline[][][] }
	| { kind: "rule" };

type Style = { bold?: boolean; italic?: boolean; strike?: boolean };

function inlines(nodes: PhrasingContent[], style: Style = {}): Inline[] {
	const out: Inline[] = [];
	for (const node of nodes) {
		switch (node.type) {
			case "text":
				out.push({ kind: "text", text: node.value, ...style });
				break;
			case "strong":
				out.push(...inlines(node.children, { ...style, bold: true }));
				break;
			case "emphasis":
				out.push(...inlines(node.children, { ...style, italic: true }));
				break;
			case "delete":
				out.push(...inlines(node.children, { ...style, strike: true }));
				break;
			case "inlineCode":
				out.push({ kind: "code", text: node.value });
				break;
			case "link":
				out.push({
					kind: "link",
					url: node.url,
					children: inlines(node.children, style),
				});
				break;
			case "break":
				out.push({ kind: "break" });
				break;
			case "image":
				// Inline images are lifted to blocks by `paragraph` below.
				break;
			case "html":
				out.push({ kind: "text", text: node.value, ...style });
				break;
			default:
				if ("children" in node)
					out.push(...inlines(node.children as PhrasingContent[], style));
				else if ("value" in node)
					out.push({ kind: "text", text: String(node.value), ...style });
		}
	}
	return out;
}

/** Images anywhere in a paragraph become their own blocks, in order. */
function paragraph(children: PhrasingContent[]): Block[] {
	const blocks: Block[] = [];
	let run: PhrasingContent[] = [];
	const flush = () => {
		const parsed = inlines(run);
		if (plainText(parsed).trim() !== "")
			blocks.push({ kind: "paragraph", inlines: parsed });
		run = [];
	};
	for (const child of children) {
		if (child.type === "image") {
			flush();
			blocks.push({ kind: "image", src: child.url, alt: child.alt ?? "" });
		} else run.push(child);
	}
	flush();
	return blocks;
}

function listItem(
	item: ListItem,
	depth: number,
	marker: string,
	out: Block[],
): void {
	let first = true;
	for (const child of item.children) {
		if (child.type === "paragraph" && first) {
			const [head, ...rest] = paragraph(child.children);
			out.push({
				kind: "listItem",
				depth,
				marker,
				checked: item.checked ?? null,
				inlines: head?.kind === "paragraph" ? head.inlines : [],
			});
			if (head && head.kind !== "paragraph") out.push(head);
			out.push(...rest);
			first = false;
		} else {
			if (first) {
				out.push({
					kind: "listItem",
					depth,
					marker,
					checked: item.checked ?? null,
					inlines: [],
				});
				first = false;
			}
			walk(child, depth + 1, out);
		}
	}
	if (first)
		out.push({
			kind: "listItem",
			depth,
			marker,
			checked: item.checked ?? null,
			inlines: [],
		});
}

function tableRow(row: TableRow): Inline[][] {
	return row.children.map((cell) => inlines(cell.children));
}

function walk(node: RootContent, depth: number, out: Block[]): void {
	switch (node.type) {
		case "heading":
			out.push({
				kind: "heading",
				level: node.depth,
				inlines: inlines(node.children),
			});
			return;
		case "paragraph":
			out.push(...paragraph(node.children));
			return;
		case "code":
			out.push({ kind: "code", lang: node.lang ?? null, text: node.value });
			return;
		case "blockquote": {
			for (const child of node.children) {
				const inner: Block[] = [];
				walk(child, depth, inner);
				for (const block of inner) {
					if (block.kind === "paragraph")
						out.push({ kind: "quote", depth: 1, inlines: block.inlines });
					else if (block.kind === "quote")
						out.push({ ...block, depth: block.depth + 1 });
					else out.push(block);
				}
			}
			return;
		}
		case "list": {
			let n = node.start ?? 1;
			for (const item of node.children) {
				listItem(item, depth, node.ordered ? `${n++}.` : "•", out);
			}
			return;
		}
		case "table":
			out.push({ kind: "table", rows: node.children.map(tableRow) });
			return;
		case "thematicBreak":
			out.push({ kind: "rule" });
			return;
		case "html":
			if (node.value.trim())
				out.push({ kind: "code", lang: "html", text: node.value });
			return;
		default:
			return;
	}
}

export function parseBlocks(markdown: string): Block[] {
	const tree: Root = fromMarkdown(markdown, {
		extensions: [gfm()],
		mdastExtensions: [gfmFromMarkdown()],
	});
	const out: Block[] = [];
	for (const node of tree.children) walk(node, 0, out);
	return out;
}

export function plainText(parts: Inline[]): string {
	return parts
		.map((p) =>
			p.kind === "link"
				? plainText(p.children)
				: p.kind === "break"
					? "\n"
					: p.text,
		)
		.join("");
}

export function blockText(block: Block): string {
	switch (block.kind) {
		case "heading":
		case "paragraph":
		case "quote":
		case "listItem":
			return plainText(block.inlines);
		case "code":
			return block.text;
		case "image":
			return block.alt;
		case "table":
			return block.rows.map((r) => r.map(plainText).join(" ")).join("\n");
		case "rule":
			return "";
	}
}

/**
 * Index of the first block containing a comment's quote (whitespace- and
 * case-tolerant), so the Inbox can open a note scrolled to it. -1 if the
 * quote no longer appears (edited away): the note opens at the top.
 */
export function findQuoteBlock(
	blocks: readonly Block[],
	quote: string,
): number {
	const needle = squash(quote);
	if (!needle) return -1;
	const exact = blocks.findIndex((b) => squash(blockText(b)).includes(needle));
	if (exact !== -1) return exact;
	// A quote spanning blocks: match on its first line.
	const firstLine = squash(quote.split("\n")[0] ?? "");
	return firstLine
		? blocks.findIndex((b) => squash(blockText(b)).includes(firstLine))
		: -1;
}

function squash(text: string): string {
	return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The note as rendered plain text, one block per line: the text space a
 * new comment's quote is checked against (unique-quote rule). Close to the
 * Mac's `markdownToPlainText`; quote anchors re-search the quote on read,
 * so offsets only need to be a good hint.
 */
export function docPlainText(blocks: readonly Block[]): string {
	return blocks
		.map(blockText)
		.filter((t) => t.length > 0)
		.join("\n");
}
