import { INITIAL_SYNC, type SyncState } from "@mdly/team-view";
import NetInfo from "@react-native-community/netinfo";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { forgetEverything } from "./cache";
import {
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
	const value = useMemo<SessionContext>(
		() => ({
			session,
			async signIn(next) {
				await saveSession(next);
				disposeAllSyncs();
				setSession(next);
			},
			async signOut() {
				disposeAllSyncs();
				await clearSession();
				// Another person may sign in on this phone next: no leftovers.
				await forgetEverything();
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
