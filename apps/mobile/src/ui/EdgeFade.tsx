import { indieTokens } from "@tektrg/design-tokens";
import { LinearGradient } from "expo-linear-gradient";
import { HeaderHeightContext } from "expo-router/build/react-navigation/elements/index";
import { useContext, useEffect, useMemo, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
	type FadePlan,
	fadePlan,
	fallbackHeaderHeight,
} from "../model/edgeFade";
import { Text } from "./Text";
import { useTheme } from "./theme";

/** Reduced transparency: the fade turns solid at the bar height. */
function useReduceTransparency(): boolean {
	const [on, setOn] = useState(false);
	useEffect(() => {
		let live = true;
		void AccessibilityInfo.isReduceTransparencyEnabled().then((v) => {
			if (live) setOn(v);
		});
		const sub = AccessibilityInfo.addEventListener(
			"reduceTransparencyChanged",
			setOn,
		);
		return () => {
			live = false;
			sub.remove();
		};
	}, []);
	return on;
}

/**
 * The fade geometry for this screen: the native header's measured height from
 * the navigator (safe area included), else safe area + 44. `contentInset` is
 * what a scroller pads its top by so the first row clears the fade at rest.
 */
export function useEdgeFade(): FadePlan & { headerHeight: number } {
	const theme = useTheme();
	const insets = useSafeAreaInsets();
	const solid = useReduceTransparency();
	const measured = useContext(HeaderHeightContext);
	const headerHeight = measured ?? fallbackHeaderHeight(insets.top);
	const canvas = theme.color.canvas;
	return useMemo(
		() => ({
			...fadePlan({
				canvas,
				headerHeight,
				spec: indieTokens.edgeFade.top,
				solid,
			}),
			headerHeight,
		}),
		[canvas, headerHeight, solid],
	);
}

/**
 * The top edge fade: one gradient from the screen top (safe area included),
 * page colour, over the content and under the native header's buttons. It
 * takes no taps. No bar background, no line: this IS the bar.
 */
export function EdgeFade() {
	const fade = useEdgeFade();
	return (
		<View
			pointerEvents="none"
			style={{
				position: "absolute",
				top: 0,
				start: 0,
				end: 0,
				height: fade.height,
			}}
		>
			<LinearGradient
				colors={fade.colors as [string, string, ...string[]]}
				locations={fade.locations as [number, number, ...number[]]}
				style={{ flex: 1 }}
			/>
		</View>
	);
}

/** Props that make a FlatList/ScrollView run under the fade and clear it at rest. */
export function useScrollerInset() {
	const fade = useEdgeFade();
	return useMemo(
		() => ({
			top: fade.contentInset,
			scrollerProps: {
				contentInsetAdjustmentBehavior: "never" as const,
				scrollIndicatorInsets: { top: fade.headerHeight },
			},
		}),
		[fade.contentInset, fade.headerHeight],
	);
}

/** Space for a screen that is not a scroller (a state message) to clear the header + fade. */
export function TopInset() {
	const { top } = useScrollerInset();
	return <View style={{ height: top }} />;
}

/** The screen title: first element of the list content, theme heading font, scrolls away. */
export function LargeTitle({ children }: { children: string }) {
	const theme = useTheme();
	return (
		<Text
			type="largeTitle"
			font="heading"
			accessibilityRole="header"
			numberOfLines={2}
			style={{
				paddingHorizontal: theme.space["4"],
				paddingBottom: theme.space["2"],
			}}
		>
			{children}
		</Text>
	);
}
