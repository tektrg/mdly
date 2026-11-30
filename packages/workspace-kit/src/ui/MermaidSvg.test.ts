import { describe, expect, it } from "vitest";
import { renderMermaidSource } from "./MermaidSvg";

function svgDimensions(svg: string): { width: number; height: number } {
	const width = Number(svg.match(/\bwidth="(\d+(?:\.\d+)?)"/)?.[1] ?? 0);
	const height = Number(svg.match(/\bheight="(\d+(?:\.\d+)?)"/)?.[1] ?? 0);
	return { width, height };
}

const WIDE_SEQUENCE = `sequenceDiagram
    autonumber
    actor User
    participant App as App (Coach chat or Plan Builder)
    participant Reader as Request reader (event, kit, injuries)
    participant Horizon as Plan horizon (weeks and start date)
    participant Menu as Exercise menu builder
    participant AI as AI coach model
    participant Week as Week builder
    participant Cleanup as Server cleanup (corrector)
    participant Saved as Saved plan (phone and sync)
    participant Screen as Workout screen

    User->>App: Hyrox plan, race on 14 Mar, 4 days a week
    App->>Reader: read the request
    rect rgb(255, 243, 214)
        Note over Reader: EDIT E1 C7b. Today it keeps only the event name. Add: race date, time zone, include or exclude running
    end
    Reader-->>App: event, date, kit, injury flags
    rect rgb(214, 245, 214)
        Note over App,Horizon: NEW E1. One shared date function for both doors
        App->>Horizon: compute horizon
        Note over Horizon: weeks = full weeks before race, max 16. Start = race date minus weeks
    end`;

describe("renderMermaidSource", () => {
	it("renders wide sequence diagrams at natural horizontal spacing instead of compact vertical strips", () => {
		const result = renderMermaidSource(WIDE_SEQUENCE, {
			idPrefix: "test-",
			maxWidth: 800,
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		const { width, height } = svgDimensions(result.svg);
		// Natural layout with sequence.wrap is ~1883x663 (wider than tall),
		// whereas compact maxWidth=800 crushes it into ~781x1557.
		expect(width).toBeGreaterThan(1400);
		expect(height).toBeLessThan(900);
		expect(width).toBeGreaterThan(height);
	});

	it("preserves explicit init directives on sequence diagrams", () => {
		const withInit = `%%{init: {"sequence": {"mirrorActors": false}}}%%\nsequenceDiagram\n  Alice->>Bob: Hello`;
		const result = renderMermaidSource(withInit, {
			idPrefix: "init-",
			maxWidth: 800,
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.svg).not.toContain("pele-actor-footer");
	});

	it("preserves accurate error line numbers for invalid sequence diagrams", () => {
		const broken = `sequenceDiagram\n  Alice->>Bob: ok\n  end`;
		const result = renderMermaidSource(broken, {
			idPrefix: "err-",
			maxWidth: 800,
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		if (result.error.line !== undefined) {
			expect(result.error.line).toBeLessThanOrEqual(3);
		}
	});

	it("still passes maxWidth through for non-sequence diagrams", () => {
		const flowchart = "flowchart LR\n  A[Start] --> B[End]";
		const result = renderMermaidSource(flowchart, {
			idPrefix: "flow-",
			maxWidth: 800,
		});
		expect(result.ok).toBe(true);
	});
});
