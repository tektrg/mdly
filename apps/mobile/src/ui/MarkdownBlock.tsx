import {
	assetDownloadRequest,
	type ReaderOptions,
} from "@mdly/cloudflare-client";
import { resolveMarkdownAssetPath } from "@mdly/team-view";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import {
	Linking,
	ScrollView,
	type TextStyle,
	useWindowDimensions,
	View,
} from "react-native";
import { assetStorageId } from "../lib/cache";
import type { FontRole } from "../model/fonts";
import type { Block, Inline } from "../model/markdownBlocks";
import {
	headingRole,
	scaledWidth,
	TYPE_SCALE,
	type TypeRole,
} from "../model/typeScale";
import { Text } from "./Text";
import { type Theme, useTheme } from "./theme";

function InlineText({
	parts,
	style,
	font = "body",
	type = "body",
}: {
	parts: Inline[];
	style: TextStyle;
	font?: FontRole;
	type?: TypeRole;
}) {
	const theme = useTheme();
	// Nested runs re-resolve the theme font, so they carry the block's role and weight.
	const base = style.fontWeight ?? TYPE_SCALE[type].fontWeight;
	return (
		<Text type={type} style={style} font={font}>
			{parts.map((p, i) => {
				const key = `${i}`;
				if (p.kind === "break") return "\n";
				if (p.kind === "code")
					return (
						<Text
							key={key}
							font="code"
							style={{ backgroundColor: theme.color.sunken }}
						>
							{p.text}
						</Text>
					);
				if (p.kind === "link")
					return (
						<Text
							key={key}
							font={font}
							style={{
								color: theme.color.accentText,
								textDecorationLine: "underline",
								fontWeight: base,
							}}
							onPress={() =>
								/^https?:/i.test(p.url) && void Linking.openURL(p.url)
							}
						>
							<InlineText
								parts={p.children}
								style={{ fontWeight: base }}
								font={font}
								type={type}
							/>
						</Text>
					);
				return (
					<Text
						key={key}
						font={font}
						style={{
							fontWeight: p.bold ? "700" : base,
							fontStyle: p.italic ? "italic" : undefined,
							textDecorationLine: p.strike ? "line-through" : undefined,
						}}
					>
						{p.text}
					</Text>
				);
			})}
		</Text>
	);
}

/** Image loaded on demand (only when its row renders), via the workspace-scoped asset route; disk-cached for offline. */
function AssetImage({
	src,
	alt,
	notePath,
	ws,
	reader,
	theme,
}: {
	src: string;
	alt: string;
	notePath: string;
	ws: string;
	reader: ReaderOptions;
	theme: Theme;
}) {
	const [source, setSource] = useState<
		{ uri: string; headers?: Record<string, string> } | null | "missing"
	>(null);
	useEffect(() => {
		let live = true;
		const resolved = resolveMarkdownAssetPath(notePath, src);
		if (/^https?:/i.test(resolved)) {
			setSource({ uri: resolved });
			return;
		}
		void assetStorageId(ws, resolved).then((id) => {
			if (!live) return;
			if (!id) return setSource("missing");
			const req = assetDownloadRequest(reader, ws, id);
			setSource({ uri: req.url, headers: req.headers });
		});
		return () => {
			live = false;
		};
	}, [src, notePath, ws, reader]);
	if (source === "missing")
		return (
			<Text style={{ color: theme.color.textMuted }}>
				[Image not synced: {alt || src}]
			</Text>
		);
	return (
		<Image
			source={source ?? undefined}
			accessibilityLabel={alt}
			cachePolicy="disk"
			contentFit="contain"
			transition={150}
			style={{
				width: "100%",
				aspectRatio: 4 / 3,
				backgroundColor: theme.color.sunken,
				borderRadius: theme.radius.md,
			}}
		/>
	);
}

export function MarkdownBlock({
	block,
	notePath,
	ws,
	reader,
	highlight,
}: {
	block: Block;
	notePath: string;
	ws: string;
	reader: ReaderOptions;
	highlight: boolean;
}) {
	const theme = useTheme();
	const c = theme.color;
	const { fontScale } = useWindowDimensions();
	const body: TextStyle = { color: c.text };
	const wrap = (child: React.ReactNode) => (
		<View
			style={{
				paddingHorizontal: theme.space["4"],
				paddingVertical: theme.space["1"],
				backgroundColor: highlight ? c.accentSoft : "transparent",
			}}
		>
			{child}
		</View>
	);
	switch (block.kind) {
		case "heading": {
			return wrap(
				<InlineText
					parts={block.inlines}
					type={headingRole(block.level)}
					style={{ ...body, marginTop: theme.space["3"] }}
					font="heading"
				/>,
			);
		}
		case "paragraph":
			return wrap(<InlineText parts={block.inlines} style={body} />);
		case "quote":
			return wrap(
				<View
					style={{
						borderLeftWidth: 3 * block.depth,
						borderLeftColor: c.border,
						paddingLeft: theme.space["3"],
					}}
				>
					<InlineText
						parts={block.inlines}
						style={{ ...body, color: c.textSecondary }}
					/>
				</View>,
			);
		case "listItem":
			return wrap(
				<View
					style={{
						flexDirection: "row",
						paddingLeft: theme.space["4"] * block.depth,
						gap: theme.space["2"],
					}}
				>
					<Text type="body" style={{ ...body, color: c.textMuted }}>
						{block.checked === null
							? block.marker
							: block.checked
								? "[x]"
								: "[ ]"}
					</Text>
					<View style={{ flex: 1 }}>
						<InlineText parts={block.inlines} style={body} />
					</View>
				</View>,
			);
		case "code":
			return wrap(
				<ScrollView
					horizontal
					style={{ backgroundColor: c.sunken, borderRadius: theme.radius.md }}
				>
					<Text
						font="code"
						type="code"
						style={{
							color: c.text,
							padding: theme.space["3"],
						}}
					>
						{block.text}
					</Text>
				</ScrollView>,
			);
		case "table":
			return wrap(
				<ScrollView horizontal>
					<View
						style={{
							borderWidth: 1,
							borderColor: c.border,
							borderRadius: theme.radius.sm,
						}}
					>
						{block.rows.map((row, r) => (
							<View
								// biome-ignore lint/suspicious/noArrayIndexKey: table cells are a static parse; position is the identity
								key={`${r}`}
								style={{
									flexDirection: "row",
									borderTopWidth: r ? 1 : 0,
									borderColor: c.borderSubtle,
								}}
							>
								{row.map((cell, i) => (
									<View
										// biome-ignore lint/suspicious/noArrayIndexKey: table cells are a static parse; position is the identity
										key={`${i}`}
										style={{
											width: scaledWidth(140, "cell", fontScale),
											padding: theme.space["2"],
										}}
									>
										<InlineText
											parts={cell}
											type={r === 0 ? "cellHead" : "cell"}
											style={body}
										/>
									</View>
								))}
							</View>
						))}
					</View>
				</ScrollView>,
			);
		case "image":
			return wrap(
				<AssetImage
					src={block.src}
					alt={block.alt}
					notePath={notePath}
					ws={ws}
					reader={reader}
					theme={theme}
				/>,
			);
		case "rule":
			return wrap(
				<View
					style={{
						height: 1,
						backgroundColor: c.border,
						marginVertical: theme.space["3"],
					}}
				/>,
			);
	}
}
