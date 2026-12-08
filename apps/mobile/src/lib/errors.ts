import { CloudflareResponseError } from "@mdly/cloudflare-client";

/** Plain-language message for a failed server call. */
export function describe(error: unknown): string {
	if (error instanceof CloudflareResponseError) {
		if (error.status === 0)
			return "Can't reach the server. Check your connection.";
		if (error.status === 401) return "That sign-in is no longer valid.";
		if (error.status === 410)
			return "This link has expired. Request a new one.";
		if (error.status === 429) return "Too many attempts. Try again later.";
		return error.message;
	}
	return error instanceof Error ? error.message : "Something went wrong.";
}
