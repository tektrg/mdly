import type { Env } from "../env.js";
import { directoryStub } from "./directory.js";

/**
 * The one way this Worker sends email. Transport is chosen from the env:
 *
 *  - `EMAIL` (Cloudflare Email Sending `send_email` binding) → real send.
 *  - `MAIL_TRANSPORT = "outbox"` → fake: the message is recorded in the
 *    directory DO's outbox table (tests read it back). Never set in prod.
 *  - neither → `EMAIL_NOT_CONFIGURED`. The caller turns that into a clear
 *    error response; nothing pretends the mail went out. When
 *    `MAIL_DEV_LOG = "1"` (local `.dev.vars` only) the message, link
 *    included, is printed to the dev console so the owner can copy it.
 *    That is the ONLY place a token may ever be logged.
 */

export type MailMessage = {
	to: string;
	subject: string;
	text: string;
	html: string;
};

export type MailResult =
	| { ok: true }
	| {
			ok: false;
			code: "EMAIL_NOT_CONFIGURED" | "EMAIL_SEND_FAILED";
			message: string;
	  };

/** Minimal shape of the `send_email` binding's structured send. */
export type EmailSendingBinding = {
	send(message: {
		to: string;
		from: { email: string; name?: string } | string;
		subject: string;
		text: string;
		html: string;
	}): Promise<unknown>;
};

export function mailConfigured(env: Env): boolean {
	return Boolean(env.EMAIL && env.MAIL_FROM) || env.MAIL_TRANSPORT === "outbox";
}

export async function sendMail(
	env: Env,
	message: MailMessage,
): Promise<MailResult> {
	// Test outbox wins over the real binding: the test config reuses
	// wrangler.toml, which declares EMAIL + MAIL_FROM. Never set in production.
	if (env.MAIL_TRANSPORT === "outbox") {
		await directoryStub(env).recordOutbox({
			to: message.to,
			subject: message.subject,
			text: message.text,
		});
		return { ok: true };
	}
	if (env.EMAIL && env.MAIL_FROM) {
		try {
			await env.EMAIL.send({
				to: message.to,
				from: { email: env.MAIL_FROM, name: "mdly" },
				subject: message.subject,
				text: message.text,
				html: message.html,
			});
			return { ok: true };
		} catch (error) {
			// Log the failure class only — never the message body (it holds the token).
			console.error(
				"email send failed",
				error instanceof Error ? error.name : "unknown",
			);
			return {
				ok: false,
				code: "EMAIL_SEND_FAILED",
				message: "Couldn't send the email. Try again shortly.",
			};
		}
	}
	if (env.MAIL_DEV_LOG === "1") {
		console.log(
			`[dev mail, not sent] to=${message.to} subject=${message.subject}\n${message.text}`,
		);
	}
	return {
		ok: false,
		code: "EMAIL_NOT_CONFIGURED",
		message:
			"Email sending isn't set up on this server yet (missing EMAIL binding or MAIL_FROM).",
	};
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

export function magicLinkMessage(to: string, link: string): MailMessage {
	return {
		to,
		subject: "Your mdly sign-in link",
		text: `Sign in to mdly:\n\n${link}\n\nThe link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.`,
		html: `<p>Sign in to mdly:</p><p><a href="${escapeHtml(link)}">Sign in</a></p><p>The link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.</p>`,
	};
}

export function inviteMessage(args: {
	to: string;
	link: string;
	workspace: string;
	inviter: string;
}): MailMessage {
	return {
		to: args.to,
		subject: `${args.inviter} invited you to "${args.workspace}" on mdly`,
		text: `${args.inviter} invited you to the workspace "${args.workspace}" on mdly.\n\nAccept: ${args.link}\n\nThe invite works once and expires in 7 days.`,
		html: `<p>${escapeHtml(args.inviter)} invited you to the workspace <b>${escapeHtml(args.workspace)}</b> on mdly.</p><p><a href="${escapeHtml(args.link)}">Accept the invite</a></p><p>The invite works once and expires in 7 days.</p>`,
	};
}
