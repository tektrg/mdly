import {
	type DiagramError,
	type RenderDiagramResult,
	renderDiagram,
} from "@tektrg/diagram-kit";
import { useEffect, useId, useRef, useState } from "react";

const SEQUENCE_WRAP_INIT = '%%{init: {"sequence": {"wrap": true}}}%%\n';

/**
 * Strip leading blank lines, YAML frontmatter, init directives, and `%%`
 * comments to inspect the diagram header.
 */
function stripLeadingPreamble(source: string): {
	body: string;
	hasConfig: boolean;
} {
	let rest = source.trimStart();
	let hasConfig = false;

	if (rest.startsWith("---")) {
		const end = rest.indexOf("\n---", 3);
		if (end !== -1) {
			hasConfig = true;
			rest = rest.slice(end + 4).trimStart();
		}
	}

	while (rest.startsWith("%%")) {
		const newline = rest.indexOf("\n");
		const line = newline === -1 ? rest : rest.slice(0, newline);
		if (line.startsWith("%%{")) {
			hasConfig = true;
		}
		rest = newline === -1 ? "" : rest.slice(newline + 1).trimStart();
	}

	return { body: rest, hasConfig };
}

/**
 * Render Mermaid source via diagram-kit/pele.
 *
 * Sequence diagrams omit `maxWidth` because pele's compact-width fallback
 * divides `maxWidth` across all participants and crushes wide diagrams into
 * unreadable single-word columns (e.g. ~55px per actor for 10 participants).
 * Instead we let sequence diagrams lay out at natural spacing and enable
 * pele's `sequence.wrap` (unless the diagram already supplies its own config)
 * so long participant labels and notes wrap cleanly at ~160px.
 */
export function renderMermaidSource(
	source: string,
	options: { idPrefix?: string; maxWidth?: number } = {},
): RenderDiagramResult {
	const { body, hasConfig } = stripLeadingPreamble(source);
	const isSequence = /^sequenceDiagram\b/.test(body);

	if (!isSequence) {
		return renderDiagram(source, options);
	}

	if (!hasConfig) {
		const wrapped = renderDiagram(`${SEQUENCE_WRAP_INIT}${source}`, {
			idPrefix: options.idPrefix,
		});
		if (wrapped.ok) return wrapped;
		// Fall back to the unmodified source so reported error line numbers match.
	}

	return renderDiagram(source, { idPrefix: options.idPrefix });
}

export interface MermaidSvgProps {
	source: string;
	className?: string;
	onError?: (error: DiagramError | null) => void;
}

/** Renders Mermaid via diagram-kit/pele with `--pele-*` CSS theme variables. */
export function MermaidSvg({ source, className, onError }: MermaidSvgProps) {
	const diagramRef = useRef<HTMLDivElement>(null);
	const idPrefix = `mermaid-${useId().replace(/[^a-zA-Z0-9-]/g, "")}-`;
	const [error, setError] = useState<DiagramError | null>(null);
	const onErrorRef = useRef(onError);
	onErrorRef.current = onError;

	useEffect(() => {
		const container = diagramRef.current;
		if (!container) return;
		if (source.trim() === "") {
			container.innerHTML = "";
			setError(null);
			onErrorRef.current?.(null);
			return;
		}
		const result = renderMermaidSource(source, {
			idPrefix,
			maxWidth: container.clientWidth || undefined,
		});
		container.innerHTML = result.ok ? result.svg : "";
		const next = result.ok ? null : result.error;
		setError(next);
		onErrorRef.current?.(next);
	}, [source, idPrefix]);

	return (
		<div className={className}>
			{error && (
				<div className="diagram-kit-error" role="alert">
					<span className="diagram-kit-error-message">
						Diagram error{error.line ? ` (line ${error.line})` : ""}:{" "}
						{error.message}
					</span>
				</div>
			)}
			{/* Stays mounted through errors so a fixed source can render into it. */}
			<div
				ref={diagramRef}
				className="diagram-kit-diagram"
				hidden={error !== null}
			/>
		</div>
	);
}
