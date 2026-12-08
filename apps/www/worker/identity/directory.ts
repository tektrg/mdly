import type { Env } from "../env.js";
import type { DirectoryDurableObject } from "./directoryDurableObject.js";

/** The single identity directory instance. */
export function directoryStub(
	env: Env,
): DurableObjectStub<DirectoryDurableObject> {
	return env.DIRECTORY_DO.get(env.DIRECTORY_DO.idFromName("global"));
}
