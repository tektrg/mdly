import {
	CloudflareResponseError,
	createDeviceToken,
	getMe,
	inviteMember,
	listMembers,
	type Me,
	removeMember,
	revokeInvite,
	type WorkspaceMembers,
} from "@mdly/cloudflare-client";
import { useCallback, useEffect, useState } from "react";
import { describeApiError, isUnauthorizedError } from "../connection/apiError";
import { WORKER_BASE_URL } from "../connection/workerUrl";

type Props = {
	workspaceId: string;
	onBack: () => void;
	onUnauthorized: () => void;
};

const BASE = { baseUrl: WORKER_BASE_URL, auth: { kind: "cookie" as const } };

function describe(err: unknown): string {
	if (
		err instanceof CloudflareResponseError &&
		err.code === "EMAIL_NOT_CONFIGURED"
	)
		return "Email sending isn't set up on the server yet, so invites can't be sent.";
	if (err instanceof CloudflareResponseError && err.code === "RATE_LIMITED")
		return "Too many invites sent. Try again later.";
	return describeApiError(err);
}

/**
 * Who is in a workspace. Everyone sees the list; owners also invite by email,
 * cancel pending invites and remove members (the server enforces all of it).
 */
export function MembersScreen({ workspaceId, onBack, onUnauthorized }: Props) {
	const [data, setData] = useState<WorkspaceMembers | null>(null);
	const [me, setMe] = useState<Me | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [email, setEmail] = useState("");
	// Per-action pending key (not one shared busy flag): "invite" or a row id.
	const [pending, setPending] = useState<string | null>(null);
	const [deviceToken, setDeviceToken] = useState<string | null>(null);

	const fail = useCallback(
		(err: unknown) => {
			if (isUnauthorizedError(err)) onUnauthorized();
			else setError(describe(err));
		},
		[onUnauthorized],
	);

	const reload = useCallback(async () => {
		try {
			const [members, who] = await Promise.all([
				listMembers(BASE, workspaceId),
				getMe(BASE),
			]);
			setData(members);
			setMe(who);
		} catch (err) {
			fail(err);
		}
	}, [workspaceId, fail]);

	useEffect(() => {
		void reload();
	}, [reload]);

	const myRole = data?.members.find((m) => m.userId === me?.user.id)?.role;
	const isOwner = myRole === "owner";

	const run = async (key: string, action: () => Promise<void>) => {
		if (pending) return;
		setPending(key);
		setError(null);
		try {
			await action();
			await reload();
		} catch (err) {
			fail(err);
		} finally {
			setPending(null);
		}
	};

	return (
		<main className="flex min-h-dvh justify-center bg-background p-6 text-foreground">
			<div className="flex w-full max-w-lg flex-col gap-4">
				<div className="flex items-center justify-between gap-3">
					<h1 className="m-0 text-base font-semibold">
						Members of “{workspaceId}”
					</h1>
					<button
						type="button"
						onClick={onBack}
						className="text-xs text-muted-foreground underline-offset-2 hover:underline"
					>
						Back
					</button>
				</div>

				{error && (
					<p className="m-0 rounded-sm bg-muted px-2.5 py-1.5 text-xs text-destructive">
						{error}
					</p>
				)}
				{!data && !error && (
					<p className="m-0 text-xs text-muted-foreground">Loading…</p>
				)}

				{data && (
					<ul className="m-0 flex flex-col gap-1 p-0">
						{data.members.map((m) => (
							<li
								key={m.userId}
								className="flex list-none items-center justify-between gap-3 rounded-sm border border-border px-3 py-2 text-sm"
							>
								<span className="truncate">
									{m.displayName}
									{m.email && (
										<span className="text-muted-foreground"> · {m.email}</span>
									)}
									{m.userId === me?.user.id && (
										<span className="text-muted-foreground"> (you)</span>
									)}
								</span>
								<span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
									{m.role}
									{isOwner && !m.implicit && (
										<button
											type="button"
											disabled={pending !== null}
											onClick={() =>
												run(m.userId, () =>
													removeMember(BASE, workspaceId, m.userId),
												)
											}
											className="text-destructive underline-offset-2 hover:underline disabled:opacity-50"
										>
											{pending === m.userId ? "Removing…" : "Remove"}
										</button>
									)}
								</span>
							</li>
						))}
						{data.invites.map((i) => (
							<li
								key={i.id}
								className="flex list-none items-center justify-between gap-3 rounded-sm border border-dashed border-border px-3 py-2 text-sm text-muted-foreground"
							>
								<span className="truncate">{i.email} · invited</span>
								{isOwner && (
									<button
										type="button"
										disabled={pending !== null}
										onClick={() =>
											run(i.id, () => revokeInvite(BASE, workspaceId, i.id))
										}
										className="text-xs underline-offset-2 hover:underline disabled:opacity-50"
									>
										{pending === i.id ? "Cancelling…" : "Cancel invite"}
									</button>
								)}
							</li>
						))}
					</ul>
				)}

				{isOwner && (
					<form
						className="flex gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							if (!email) return;
							void run("invite", async () => {
								await inviteMember(BASE, workspaceId, email);
								setEmail("");
							});
						}}
					>
						<input
							type="email"
							required
							value={email}
							onChange={(event) => setEmail(event.target.value)}
							placeholder="teammate@example.com"
							disabled={pending === "invite"}
							className="min-w-0 flex-1 rounded-sm border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-ring"
						/>
						<button
							type="submit"
							disabled={pending !== null}
							className="rounded-sm bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
						>
							{pending === "invite" ? "Sending…" : "Invite"}
						</button>
					</form>
				)}

				<section className="flex flex-col gap-2 border-t border-border pt-4">
					<h2 className="m-0 text-sm font-semibold">
						Connect the Mac app or CLI
					</h2>
					<p className="m-0 text-xs text-muted-foreground">
						Creates a personal sign-in token for you. Paste it into the Mac
						app's Cloud Sync password field; it's shown only once.
					</p>
					{deviceToken ? (
						<code className="break-all rounded-sm bg-muted px-2.5 py-1.5 text-xs">
							{deviceToken}
						</code>
					) : (
						<button
							type="button"
							disabled={pending !== null}
							onClick={() =>
								run("device-token", async () => {
									setDeviceToken(await createDeviceToken(BASE, "Mac app"));
								})
							}
							className="self-start rounded-sm border border-border px-3 py-1.5 text-sm disabled:opacity-50"
						>
							{pending === "device-token" ? "Creating…" : "Create device token"}
						</button>
					)}
				</section>
			</div>
		</main>
	);
}
