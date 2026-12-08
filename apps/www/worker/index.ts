import {
	handleLogin,
	handleLogout,
	type Principal,
	roleOf,
	forbiddenResponse,
	withAuth,
	withWorkspace,
	workspaceIdOf,
} from "./auth.js";
import { SOCKET_USER_HEADER } from "./durableObject/broadcast.js";
import type { WriteAuthor } from "./durableObject/files.js";
import {
	handleAcceptInvite,
	handleCreateDeviceToken,
	handleInvite,
	handleListDeviceTokens,
	handleListMembers,
	handleMe,
	handleRemoveMember,
	handleRevokeDeviceToken,
	handleRevokeInvite,
	handleStartEmailLogin,
	handleVerifyEmailLogin,
} from "./identity/routes.js";
import { workspaceExists } from "./workspaceRegistry.js";
import { runOrphanAssetCleanup } from "./cron.js";
import { errorToResponseBody } from "./durableObject/errors.js";
import type { Env } from "./env.js";
import { json } from "./http.js";
import {
	handleAssetDownload,
	handleAssetUpload,
	handleGenerateAssetUploadUrl,
	handleGetAssetDownloadUrl,
	handleGetAssets,
	handlePushAsset,
	handleSoftDeleteAsset,
} from "./routes/assets.js";
import { handleRegisterDevice } from "./routes/devices.js";
import {
	handleGetFiles,
	handleGetVersion,
	handlePushFile,
	handlePushFilesBatch,
	handleSoftDeleteFile,
} from "./routes/files.js";
import { workspaceStub } from "./routes/workspaceStub.js";
import {
	handleCreateWorkspace,
	handleDeleteWorkspace,
	handleEnableWorkspace,
	handleGetWorkspace,
	handleListWorkspaces,
} from "./routes/workspaces.js";

export { WorkspaceDurableObject } from "./durableObject/workspaceDurableObject.js";
export { DirectoryDurableObject } from "./identity/directoryDurableObject.js";

/** Server-stamped authorship: always the authenticated user, never a body field. */
function authorOf(principal: Principal): WriteAuthor {
	return {
		userId: principal.id,
		name: principal.displayName || principal.email || principal.id,
	};
}

function workspaceIdRequired(): Response {
	return json({ error: "workspaceId is required" }, { status: 400 });
}

/** Auth + "workspace is unregistered, or the caller is a member of it". */
function withNewOrMember(
	request: Request,
	env: Env,
	url: URL,
	handler: (principal: Principal) => Promise<Response>,
): Promise<Response> {
	return withAuth(request, env, async (principal) => {
		const id = await workspaceIdOf(request, url);
		if (
			id &&
			(await workspaceExists(env, id)) &&
			(await roleOf(env, principal, id)) === null
		) {
			return forbiddenResponse();
		}
		return handler(principal);
	});
}

/**
 * Fallback for anything thrown out of the API router. Typed DO/Worker errors
 * keep their specific status and message; anything unrecognised (notably an
 * RPC serialization blowup) becomes a generic 500 with no internals — that
 * raw `error.message` was the actual leak channel for the 32MiB RPC text.
 *
 * Exported (not just module-private) so the suite can prove the wiring:
 * `errorToResponseBody` unit tests cover the mapping, and the test below
 * covers that THIS function is what the router actually calls.
 */
export function errorResponse(error: unknown): Response {
	const { status, body } = errorToResponseBody(error);
	return json(body, { status });
}

const ASSET_DOWNLOAD_PATTERN = /^\/api\/asset\/([^/]+)$/;
const WORKSPACE_SOCKET_PATTERN = /^\/api\/workspace\/([^/]+)\/socket$/;

async function handleApi(
	request: Request,
	env: Env,
	url: URL,
): Promise<Response> {
	const { pathname: path } = url;
	const method = request.method;

	// Public — must stay outside withAuth (R41: a wrong password sets no
	// cookie and looks exactly like an absent one; login is the one route
	// that legitimately answers without already holding a credential).
	if (path === "/api/login" && method === "POST")
		return handleLogin(request, env);
	if (path === "/api/logout" && method === "POST")
		return handleLogout(request, env);

	// Per-person identity: public entry points (each proves itself with a
	// single-use emailed token, or sends one).
	if (path === "/api/auth/email/start" && method === "POST")
		return handleStartEmailLogin(request, env);
	if (path === "/api/auth/email/verify" && method === "POST")
		return handleVerifyEmailLogin(request, env);
	if (path === "/api/invite/accept" && method === "POST")
		return handleAcceptInvite(request, env);

	// Every other /api/* route, including the WebSocket upgrade, is gated
	// (R40) — nothing below this line is reachable without a valid cookie or
	// bearer token, and workspace-scoped routes also require membership of
	// the workspace they touch (checked live, so removal is immediate).
	const socketMatch = WORKSPACE_SOCKET_PATTERN.exec(path);
	if (socketMatch) {
		const workspaceId = decodeURIComponent(socketMatch[1] ?? "");
		return withWorkspace(
			request,
			env,
			url,
			"member",
			async (principal) => {
				// Tag the socket with the authenticated user (never a
				// client-supplied header) so a removal can close it.
				const headers = new Headers(request.headers);
				headers.set(SOCKET_USER_HEADER, principal.id);
				return workspaceStub(env, workspaceId).fetch(
					new Request(request, { headers }),
				);
			},
			workspaceId,
		);
	}

	if (path === "/api/me" && method === "GET") {
		return withAuth(request, env, (principal) => handleMe(principal));
	}
	if (path === "/api/auth/tokens" && method === "GET") {
		return withAuth(request, env, (p) => handleListDeviceTokens(env, p));
	}
	if (path === "/api/auth/tokens" && method === "POST") {
		return withAuth(request, env, (p) =>
			handleCreateDeviceToken(request, env, p),
		);
	}
	if (path === "/api/auth/tokens/revoke" && method === "POST") {
		return withAuth(request, env, (p) =>
			handleRevokeDeviceToken(request, env, p),
		);
	}
	if (path === "/api/workspace/members" && method === "GET") {
		return withWorkspace(request, env, url, "member", async (_p, id) =>
			id ? handleListMembers(env, id) : workspaceIdRequired(),
		);
	}
	if (path === "/api/workspace/invite" && method === "POST") {
		return withWorkspace(request, env, url, "owner", async (p, id) =>
			id ? handleInvite(request, env, p, id) : workspaceIdRequired(),
		);
	}
	if (path === "/api/workspace/invite/revoke" && method === "POST") {
		return withWorkspace(request, env, url, "owner", async (_p, id) =>
			id ? handleRevokeInvite(request, env, id) : workspaceIdRequired(),
		);
	}
	if (path === "/api/workspace/members/remove" && method === "POST") {
		return withWorkspace(request, env, url, "owner", async (p, id) =>
			id ? handleRemoveMember(request, env, p, id) : workspaceIdRequired(),
		);
	}

	if (path === "/api/workspaces" && method === "GET") {
		return withAuth(request, env, (p) => handleListWorkspaces(request, env, p));
	}
	// get / create / enable: a name nobody has registered yet is open to any
	// signed-in user (the creator becomes its owner); an existing one needs
	// membership, so a workspace can't be probed or claimed by outsiders.
	if (path === "/api/workspace" && method === "GET") {
		return withNewOrMember(request, env, url, () =>
			handleGetWorkspace(request, env),
		);
	}
	if (path === "/api/workspace" && method === "POST") {
		return withAuth(request, env, (p) =>
			handleCreateWorkspace(request, env, p),
		);
	}
	if (path === "/api/workspace/enable" && method === "POST") {
		return withNewOrMember(request, env, url, (p) =>
			handleEnableWorkspace(request, env, p),
		);
	}
	if (path === "/api/workspace/delete" && method === "POST") {
		return withWorkspace(request, env, url, "owner", () =>
			handleDeleteWorkspace(request, env),
		);
	}

	if (path === "/api/files" && method === "GET") {
		return withWorkspace(request, env, url, "member", () =>
			handleGetFiles(request, env),
		);
	}
	if (path === "/api/files" && method === "POST") {
		return withWorkspace(request, env, url, "member", (p) =>
			handlePushFile(request, env, authorOf(p)),
		);
	}
	if (path === "/api/files/batch" && method === "POST") {
		return withWorkspace(request, env, url, "member", (p) =>
			handlePushFilesBatch(request, env, authorOf(p)),
		);
	}
	if (path === "/api/version" && method === "GET") {
		return withWorkspace(request, env, url, "member", () =>
			handleGetVersion(request, env),
		);
	}
	if (path === "/api/files/delete" && method === "POST") {
		return withWorkspace(request, env, url, "member", (p) =>
			handleSoftDeleteFile(request, env, authorOf(p)),
		);
	}

	if (path === "/api/assets" && method === "GET") {
		return withWorkspace(request, env, url, "member", () =>
			handleGetAssets(request, env),
		);
	}
	if (path === "/api/assets" && method === "POST") {
		return withWorkspace(request, env, url, "member", () =>
			handlePushAsset(request, env),
		);
	}
	if (path === "/api/assets/delete" && method === "POST") {
		return withWorkspace(request, env, url, "member", () =>
			handleSoftDeleteAsset(request, env),
		);
	}

	if (path === "/api/asset/upload-url" && method === "GET") {
		return withAuth(request, env, async () =>
			handleGenerateAssetUploadUrl(request),
		);
	}
	if (path === "/api/asset/download-url" && method === "GET") {
		return withAuth(request, env, async () =>
			handleGetAssetDownloadUrl(request, url.searchParams.get("storageId")),
		);
	}
	if (path === "/api/asset/upload" && method === "POST") {
		return withAuth(request, env, () => handleAssetUpload(request, env));
	}
	const assetMatch = ASSET_DOWNLOAD_PATTERN.exec(path);
	if (assetMatch && method === "GET") {
		const hash = decodeURIComponent(assetMatch[1] ?? "");
		return withAuth(request, env, () => handleAssetDownload(hash, env));
	}

	if (path === "/api/device/register" && method === "POST") {
		return withWorkspace(request, env, url, "member", () =>
			handleRegisterDevice(request, env),
		);
	}

	return json({ error: "Not found" }, { status: 404 });
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		try {
			if (url.pathname.startsWith("/api/")) {
				return await handleApi(request, env, url);
			}
		} catch (error) {
			return errorResponse(error);
		}
		// Not an API route — serve the SPA assets (SPA deep-link fallback is
		// configured in wrangler.toml's [assets] block, mirroring
		// apps/notion-web).
		return env.ASSETS.fetch(request);
	},

	async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
		await runOrphanAssetCleanup(env);
	},
} satisfies ExportedHandler<Env>;
