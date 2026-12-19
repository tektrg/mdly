import { getMe, getMySettings } from "@mdly/cloudflare-client";
import {
	EMPTY_OUTBOX,
	INITIAL_SYNC,
	type OutboxState,
	type SyncState,
} from "@mdly/team-view";
import NetInfo from "@react-native-community/netinfo";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AppState } from "react-native";
import { withAliases } from "../model/identity";
import { applyServerFonts } from "../model/personalFonts";
import { forgetEverything } from "./cache";
import { resetInboxRead } from "./inboxRead";
import { Outbox } from "./outbox";
import {
	authOf,
	clearSession,
	loadSession,
	type Session,
	saveSession,
} from "./session";
import { WorkspaceSync } from "./workspaceSync";

type SessionContext = {
	/** undefined while the Keychain is read (first frame only). */
	session: Session | null | undefined;
	signIn(session: Session): Promise<void>;
	signOut(): Promise<void>;
	/** Pulls the person's personal fonts (throttled; offline or an older server keeps the cached value). */
	refreshFonts(): void;
};

/** Foreground / sync-version pulls of the personal fonts are at most this often. */
const FONTS_PULL_MIN_MS = 30_000;

const Ctx = createContext<SessionContext | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
	const [session, setSession] = useState<Session | null | undefined>(undefined);
	useEffect(() => {
		void loadSession().then(setSession);
	}, []);
	// The latest session, so an async refresh patches the current one (a slow
	// alias call must not overwrite fonts that arrived meanwhile).
	const latest = useRef<Session | null | undefined>(undefined);
	latest.current = session;
	const patchSession = useCallback(
		async (token: string, update: (s: Session) => Session) => {
			const current = latest.current;
			if (!current || current.token !== token) return;
			const next = update(current);
			if (next === current) return;
			latest.current = next;
			await saveSession(next);
			setSession(next);
		},
		[],
	);
	const lastFontsPull = useRef(0);
	const pullFonts = useCallback(
		async (force: boolean) => {
			const current = latest.current;
			if (!current) return;
			const now = Date.now();
			if (!force && now - lastFontsPull.current < FONTS_PULL_MIN_MS) return;
			lastFontsPull.current = now;
			try {
				const settings = await getMySettings({
					baseUrl: current.baseUrl,
					auth: authOf(current),
				});
				await patchSession(current.token, (s) => applyServerFonts(s, settings));
			} catch {
				// Offline or an older server: the cached value stays.
			}
		},
		[patchSession],
	);
	// Once per sign-in/launch: the account's device aliases (the Mac's old
	// per-computer comment ids) and personal fonts. Offline keeps the cache.
	const signedInToken = session?.token;
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per token, not per session object
	useEffect(() => {
		const current = latest.current;
		if (!current) return;
		void getMe({ baseUrl: current.baseUrl, auth: authOf(current) })
			.then((me) =>
				patchSession(current.token, (s) => withAliases(s, me.aliases)),
			)
			.catch(() => {});
		void pullFonts(true);
	}, [signedInToken]);
	useEffect(() => {
		const app = AppState.addEventListener("change", (s) => {
			if (s === "active") void pullFonts(false);
		});
		return () => app.remove();
	}, [pullFonts]);
	const value = useMemo<SessionContext>(
		() => ({
			session,
			async signIn(next) {
				await saveSession(next);
				disposeAllSyncs();
				disposeOutbox();
				resetInboxRead();
				setSession(next);
			},
			async signOut() {
				disposeAllSyncs();
				disposeOutbox();
				await clearSession();
				// Another person may sign in on this phone next: no leftovers.
				await forgetEverything();
				resetInboxRead();
				setSession(null);
			},
			refreshFonts: () => void pullFonts(false),
		}),
		[session, pullFonts],
	);
	return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionContext {
	const ctx = useContext(Ctx);
	if (!ctx) throw new Error("useSession outside SessionProvider");
	return ctx;
}

// One sync runtime per workspace, shared by its screens (list, inbox, doc).
const syncs = new Map<string, WorkspaceSync>();

function disposeAllSyncs() {
	for (const s of syncs.values()) s.dispose();
	syncs.clear();
}

// One write outbox per signed-in person, shared by every screen.
let outbox: Outbox | null = null;

function disposeOutbox() {
	outbox?.dispose();
	outbox = null;
}

function outboxFor(session: Session): Outbox {
	if (!outbox || outbox.session !== session) {
		outbox?.dispose();
		outbox = new Outbox(session);
		// A landed write: catch up that workspace so every screen re-reads.
		outbox.onWritten = (ws) => syncs.get(ws)?.written();
	}
	return outbox;
}

/** The person's write outbox + its live state (pending writes, failures, conflicts). */
export function useOutbox(): {
	outbox: Outbox | null;
	outboxState: OutboxState;
} {
	const { session } = useSession();
	const box = session ? outboxFor(session) : null;
	const [outboxState, setState] = useState<OutboxState>(
		box?.current ?? EMPTY_OUTBOX,
	);
	useEffect(() => box?.subscribe(setState), [box]);
	return { outbox: box, outboxState };
}

function syncFor(session: Session, ws: string): WorkspaceSync {
	let sync = syncs.get(ws);
	if (!sync || sync.session !== session) {
		sync?.dispose();
		sync = new WorkspaceSync(session, ws);
		syncs.set(ws, sync);
	}
	return sync;
}

/**
 * The workspace's sync runtime + its live status. Foreground → socket +
 * catch-up; background → socket closed; network changes feed the reducer.
 * `dataVersion` bumps whenever the cache changed, so screens re-read it.
 */
export function useWorkspaceSync(ws: string): {
	sync: WorkspaceSync | null;
	state: SyncState;
	dataVersion: number;
} {
	const { session } = useSession();
	const sync = session ? syncFor(session, ws) : null;
	const [snap, setSnap] = useState<{ state: SyncState; dataVersion: number }>({
		state: sync?.current ?? INITIAL_SYNC,
		dataVersion: 0,
	});

	useEffect(() => {
		if (!sync) return;
		const unsubscribe = sync.subscribe((state, dataVersion) =>
			setSnap({ state, dataVersion }),
		);
		const net = NetInfo.addEventListener((s) => {
			if (s.isConnected !== null) sync.setOnline(s.isConnected);
		});
		const app = AppState.addEventListener("change", (s) => {
			if (s === "active") sync.resume();
			else sync.pause();
		});
		sync.resume();
		return () => {
			unsubscribe();
			net();
			app.remove();
		};
	}, [sync]);

	return { sync, ...snap };
}
