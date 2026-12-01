import { useShallow, useStoreValue } from "@simplestack/store/react";
import { workspacePathStore, workspaceStore } from "../../store/state";
import { buildDocumentRows } from "../documentTableView";
import {
	derivePropertyModel,
	EMPTY_PROPERTY_MODEL,
	type PropertyModel,
} from "./propertyFields";
import { applyFieldSettings, type FieldSettings } from "./fieldSettings";
import { fieldSettingsStore } from "./fieldSettingsStore";
import { type PropertyScanState, propertyScanStore } from "./propertyScanStore";

const settingsMemo = new WeakMap<
	PropertyModel,
	{ settings: FieldSettings; model: PropertyModel }
>();

/** The model with the field settings' options merged in; same identity while both are unchanged. */
export function withFieldSettings(
	model: PropertyModel,
	settings: FieldSettings,
): PropertyModel {
	const memo = settingsMemo.get(model);
	if (memo?.settings === settings) return memo.model;
	const fields = applyFieldSettings(model.fields, settings);
	const next =
		fields.length === 0 && model.fields.length === 0
			? model
			: { ...model, fields };
	settingsMemo.set(model, { settings, model: next });
	return next;
}

/**
 * The property model for the workspace open now (front matter + built-in
 * file properties); empty for any other scope.
 */
export function usePropertyModel(): PropertyModel {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const files = useStoreValue(workspaceStore, (workspace) => workspace.files);
	// Only the fields the model reads: progress ticks (`scannedCount`,
	// `pendingCount`) must not re-render every table/board consumer.
	const scan = useStoreValue(
		propertyScanStore,
		useShallow((state) => ({
			scope: state.scope,
			propertiesByPath: state.propertiesByPath,
			statsByPath: state.statsByPath,
		})),
	);
	const settings = useStoreValue(fieldSettingsStore, (state) => state.settings);
	if (scan.scope !== workspacePath) return EMPTY_PROPERTY_MODEL;
	// Memoized on the listing (the same projection the table renders).
	const rows = buildDocumentRows(files, workspacePath);
	return withFieldSettings(
		derivePropertyModel(scan.propertiesByPath, {
			rows,
			statsByPath: scan.statsByPath,
		}),
		settings,
	);
}

export function usePropertyScanState(): PropertyScanState {
	return useStoreValue(propertyScanStore);
}

export function usePropertyScanStatus(): PropertyScanState["status"] {
	return useStoreValue(propertyScanStore, (state) => state.status);
}
