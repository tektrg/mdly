import { Redirect } from "expo-router";
import { useSession } from "../lib/appState";
import { Empty, Screen } from "../ui/components";

/** Entry: signed in → workspaces (rendered from cache), else sign-in. */
export default function Index() {
	const { session } = useSession();
	if (session === undefined)
		return (
			<Screen>
				<Empty text="" busy />
			</Screen>
		);
	return <Redirect href={session ? "/workspaces" : "/sign-in"} />;
}
