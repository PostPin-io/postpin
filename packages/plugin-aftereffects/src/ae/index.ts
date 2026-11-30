// After Effects over its UXP API. The timeline is the active composition, PostPin's markers are
// its comp markers, its layers the clips of the timeline view.
import type { NleBridge } from "@postpin-io/plugin-core/bridge";
import { buildSnapshot } from "@postpin-io/plugin-core/comp";
import { activeComp, projectId, projectName } from "./comp";
import { ae, createMarkerValue, scripting, undoGroup } from "./host";
import { labelPalette } from "./labels";
import { listLayers } from "./layers";
import * as markers from "./markers";
import { renderPresets, renderPreview, renderToDisk } from "./render";

const palette = () =>
	labelPalette(ae.preferences, scripting.PREFType?.PREF_Type_MACHINE_INDEPENDENT);

export function createAfterEffectsBridge(): NleBridge {
	return {
		getCapabilities: async () => ({
			hostName: "After Effects",
			palette: palette(),
			renderPresets: true,
			renderToDisk: true,
			snapshotClips: true,
			// in the markers' cue point parameters
			customMarkerData: true,
		}),
		getProjectId: async () => projectId(),
		getTimelineInfo: async () => {
			try {
				const { comp, startFrame } = activeComp();
				const project = projectId();
				return {
					id: String(comp.id),
					name: comp.name,
					projectId: project,
					projectName: projectName(project),
					startFrame,
				};
			} catch {
				return null;
			}
		},
		getMarkers: async () => {
			const { comp, rate, startFrame } = activeComp();
			// new ids go into the markers, as one undo step
			return undoGroup("PostPin: Marker IDs", () =>
				markers.getMarkers(comp.markerProperty, { rate, startFrame }, palette()),
			);
		},
		setMarkers: async (list) => {
			const { comp, rate, startFrame } = activeComp();
			const colors = palette();
			return undoGroup("PostPin: Sync markers", () =>
				list.map((marker) =>
					markers.setMarker(comp.markerProperty, marker, { rate, startFrame }, colors, {
						createValue: createMarkerValue,
					}),
				),
			);
		},
		removeMarkers: async (nleIds) => {
			const { comp } = activeComp();
			undoGroup("PostPin: Delete markers", () =>
				markers.removeMarkers(comp.markerProperty, nleIds, palette()),
			);
		},
		clearMarkers: async () => {
			const { comp } = activeComp();
			undoGroup("PostPin: Delete markers", () => markers.clearMarkers(comp.markerProperty));
		},
		getRenderPresets: async () => renderPresets(activeComp().comp),
		renderPreview: (onProgress) => renderPreview(activeComp().comp, onProgress),
		renderToDisk: (options, onProgress) => renderToDisk(activeComp().comp, options, onProgress),
		buildTimelineSnapshot: async () => {
			const { comp, rate, startFrame } = activeComp();
			return buildSnapshot(
				listLayers(comp),
				{ id: comp.id, name: comp.name, frameRate: comp.frameRate, duration: comp.duration },
				rate,
				startFrame,
				palette(),
				{ host: "After Effects" },
			);
		},
	};
}
