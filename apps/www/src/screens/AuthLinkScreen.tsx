import { acceptInvite, verifyEmailSignIn } from "@mdly/cloudflare-client";
import { useEffect, useState } from "react";
import { describeApiError } from "../connection/apiError";
import { type AuthLink, redeemOnce } from "../connection/authLink";
import { WORKER_BASE_URL } from "../connection/workerUrl";

type Props = {
	link: AuthLink;
	/** Called once signed in; `workspaceId` is set for an accepted invite. */
	onSignedIn: (workspaceId: string | null) => void;
	onCancel: () => void;
};

/** Redeems an emailed sign-in or invite link, then hands off to the app. */
export function AuthLinkScreen({ link, onSignedIn, onCancel }: Props) {
	const [error, setError] = useState<string | null>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: redeem once per token; callbacks are stable
	useEffect(() => {
		let cancelled = false;
		redeemOnce(link.token, () =>
			link.kind === "invite"
				? acceptInvite(WORKER_BASE_URL, link.token)
				: verifyEmailSignIn(WORKER_BASE_URL, link.token),
		)
			.then((result) => {
				if (!cancelled) onSignedIn(result.workspaceId ?? null);
			})
			.catch((err) => {
				if (!cancelled) setError(describeApiError(err));
			});
		return () => {
			cancelled = true;
		};
	}, [link.token]);

	return (
		<main className="flex h-dvh items-center justify-center bg-background text-foreground">
			<div className="flex w-full max-w-md flex-col gap-3 rounded-md border border-border bg-sidebar p-6">
				<h1 className="m-0 text-base font-semibold">
					{link.kind === "invite" ? "Joining workspace" : "Signing in"}
				</h1>
				{error ? (
					<>
						<p className="m-0 rounded-sm bg-muted px-2.5 py-1.5 text-xs text-destructive">
							{error}
						</p>
						<button
							type="button"
							onClick={onCancel}
							className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
						>
							Back to sign in
						</button>
					</>
				) : (
					<p className="m-0 text-xs text-muted-foreground">One moment…</p>
				)}
			</div>
		</main>
	);
}
