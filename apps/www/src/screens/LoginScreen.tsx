import {
	CloudflareResponseError,
	loginWithPassword,
	requestEmailSignInLink,
} from "@mdly/cloudflare-client";
import { useState } from "react";
import { WORKER_BASE_URL } from "../connection/workerUrl";

type Props = {
	onLoggedIn: () => void;
};

type EmailStatus =
	| { kind: "idle" }
	| { kind: "sending" }
	| { kind: "sent"; email: string }
	| { kind: "failed"; message: string };

function describeSendError(err: unknown): string {
	if (err instanceof CloudflareResponseError) {
		if (err.code === "RATE_LIMITED")
			return "Too many sign-in emails. Try again in a while.";
		if (err.code === "BAD_EMAIL") return "Enter a valid email address.";
		if (err.status === 0)
			return "Couldn't reach the server. Check your connection.";
		return err.message;
	}
	return err instanceof Error ? err.message : String(err);
}

/**
 * Sign-in: per-person email magic link (primary). The shared Cloud Sync
 * password stays available as a fallback while clients migrate (deprecated).
 */
export function LoginScreen({ onLoggedIn }: Props) {
	const [mode, setMode] = useState<"email" | "password">("email");
	const [email, setEmail] = useState("");
	const [emailStatus, setEmailStatus] = useState<EmailStatus>({
		kind: "idle",
	});
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const handleEmail = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!email || emailStatus.kind === "sending") return;
		setEmailStatus({ kind: "sending" });
		try {
			await requestEmailSignInLink(WORKER_BASE_URL, email);
			setEmailStatus({ kind: "sent", email });
		} catch (err) {
			setEmailStatus({ kind: "failed", message: describeSendError(err) });
		}
	};

	const handlePassword = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!password) return;
		setBusy(true);
		setError(null);
		try {
			const ok = await loginWithPassword(WORKER_BASE_URL, password);
			if (!ok) {
				setError("Incorrect password.");
				return;
			}
			onLoggedIn();
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Couldn't reach the server. Check your connection.",
			);
		} finally {
			setBusy(false);
		}
	};

	const inputClass =
		"rounded-sm border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-ring";
	const buttonClass =
		"rounded-sm bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50";
	const errorClass =
		"m-0 rounded-sm bg-muted px-2.5 py-1.5 text-xs text-destructive";

	return (
		<main className="flex h-dvh items-center justify-center bg-background text-foreground">
			<div className="flex w-full max-w-md flex-col gap-3 rounded-md border border-border bg-sidebar p-6">
				<div>
					<h1 className="m-0 text-base font-semibold">mdly</h1>
					<p className="m-0 mt-1 text-xs text-muted-foreground">
						{mode === "email"
							? "Sign in with your email. We'll send you a link."
							: "Enter the shared Cloud Sync password (being phased out)."}
					</p>
				</div>

				{mode === "email" ? (
					emailStatus.kind === "sent" ? (
						<p className="m-0 text-sm">
							If <b>{emailStatus.email}</b> has an account, a sign-in link is on
							its way. It works once and expires in 15 minutes.
						</p>
					) : (
						<form onSubmit={handleEmail} className="flex flex-col gap-3">
							<input
								type="email"
								// biome-ignore lint/a11y/noAutofocus: deliberate — single-field login screen
								autoFocus
								required
								autoComplete="email"
								value={email}
								onChange={(event) => setEmail(event.target.value)}
								placeholder="you@example.com"
								disabled={emailStatus.kind === "sending"}
								className={inputClass}
							/>
							{emailStatus.kind === "failed" && (
								<p className={errorClass}>{emailStatus.message}</p>
							)}
							<button
								type="submit"
								disabled={emailStatus.kind === "sending"}
								className={buttonClass}
							>
								{emailStatus.kind === "sending"
									? "Sending…"
									: "Email me a sign-in link"}
							</button>
						</form>
					)
				) : (
					<form onSubmit={handlePassword} className="flex flex-col gap-3">
						<input
							type="password"
							// biome-ignore lint/a11y/noAutofocus: deliberate — single-field login screen
							autoFocus
							required
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							placeholder="Password"
							disabled={busy}
							className={inputClass}
						/>
						{error && <p className={errorClass}>{error}</p>}
						<button type="submit" disabled={busy} className={buttonClass}>
							{busy ? "Logging in…" : "Log in"}
						</button>
					</form>
				)}

				<button
					type="button"
					onClick={() => {
						setMode(mode === "email" ? "password" : "email");
						setEmailStatus({ kind: "idle" });
						setError(null);
					}}
					className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
				>
					{mode === "email"
						? "Use the shared password instead"
						: "Sign in with email instead"}
				</button>
			</div>
		</main>
	);
}
