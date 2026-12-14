import { getMe } from "@mdly/cloudflare-client";
import {
	EMPTY_OUTBOX,
	INITIAL_SYNC,
	type OutboxState,
	type SyncState,
} from "@mdly/team-view";
import NetInfo from "@react-native-community/netinfo";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { withAliases } from "../model/identity";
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
};

const Ctx = createContext<SessionContext | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
	const [session, setSession] = useState<Session | null | undefined>(undefined);
	useEffect(() => {
		void loadSession().then(setSession);
	}, []);
	// Refresh the account's device aliases (the Mac's old per-computer comment
	// ids) once per sign-in/launch; offline keeps the cached list.
	const signedInToken = session?.token;
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per token, not per session object
	useEffect(() => {
		if (!session) return;
		let live = true;
		void getMe({ baseUrl: session.baseUrl, auth: authOf(session) })
			.then(async (me) => {
				if (!live) return;
				const next = withAliases(session, me.aliases);
				if (next === session) return;
				await saveSession(next);
				if (live) setSession(next);
			})
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [signedInToken]);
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
		}),
		[session],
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
