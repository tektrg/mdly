export type { CloudflareAuth } from "./auth.js";
export {
	type CreateCloudflareBackendOptions,
	createCloudflareBackend,
} from "./backend.js";
export { registerDeviceSlot } from "./devices.js";
export {
	CloudflareClientError,
	CloudflareResponseError,
	CloudflareValidationError,
} from "./errors.js";
export {
	acceptInvite,
	addMyAliases,
	createDeviceToken,
	getMe,
	getMySettings,
	type IdentityUser,
	inviteMember,
	listMembers,
	type Me,
	type MySettings,
	putMySettings,
	removeMember,
	requestEmailSignInLink,
	revokeInvite,
	type SignedIn,
	verifyEmailSignIn,
	type WorkspaceMembers,
} from "./identity.js";
export {
	assetDownloadRequest,
	getFileContent,
	type ListedFile,
	listFileMetadata,
	type ReaderOptions,
} from "./reader.js";
export {
	type CreateCloudflareSubscriberOptions,
	createCloudflareSubscriber,
	type Subscriber,
	type WebSocketFactory,
	type WebSocketLike,
} from "./subscriber.js";
export {
	createVersionLedger,
	DEFAULT_LEDGER_CAP,
	type VersionLedger,
} from "./versionLedger.js";
export {
	type DeleteWorkspaceOptions,
	deleteWorkspace,
	listWorkspaces,
	loginWithPassword,
	logout,
	type WorkspaceSummary,
} from "./workspaces.js";

// Deliberately NOT re-exported here: `./nodeWebSocket.js` (see
// `@mdly/cloudflare-client/node-ws`) — it statically imports the Node-only
// `ws` package, and this root entry is imported by apps/www's browser
// bundle, which must never need to resolve it.
