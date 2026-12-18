// After Effects over its UXP API. The timeline is the active composition, PostPin's markers are
// its comp markers, its layers the clips of the timeline view.
import type { NleBridge } from "@postpin-io/plugin-core/bridge";
import { buildSnapshot, frameAt, secondsAt } from "@postpin-io/plugin-core/comp";
import { pickRenderPreset } from "@postpin-io/plugin-uxp/exportPreset";
import { activeComp, projectId, projectName } from "./comp";
import { ae, createMarkerValue, scripting, undoGroup } from "./host";
import { labelPalette } from "./labels";
import { listLayers } from "./layers";
import * as markers from "./markers";
import { getRenderRange, renderPresets, renderPreview, renderToDisk } from "./render";

const palette = () =>
	labelPalette(ae.preferences, scripting.PREFType?.PREF_Type_MACHINE_INDEPENDENT);

export function createAfterEffectsBridge(): NleBridge {
	return {
		getCapabilities: async () => ({
			hostName: "After Effects",
			palette: palette(),
			renderPresets: true,
			mediaEncoderDisk: true,
			renderToDisk: true,
			snapshotClips: true,
			// in the markers' cue point parameters
			customMarkerData: true,
			seeks: true,
			readsPlayhead: true,
			rendersRange: true,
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
		// The current-time indicator counts from the comp's start, bridge frames from its Start Timecode
		seekTo: async (frame) => {
			const { comp, rate, startFrame } = activeComp();
			if (typeof comp.time !== "number") {
				throw new Error("This After Effects can't move the current time from a plugin");
			}
			comp.time = Math.max(0, secondsAt(frame - startFrame, rate));
		},
		getPlayhead: async () => {
			const { comp, rate, startFrame } = activeComp();
			return typeof comp.time === "number" ? startFrame + frameAt(comp.time, rate) : null;
		},
		getRenderRange: async () => {
			try {
				return getRenderRange(activeComp());
			} catch {
				return null;
			}
		},
		pickRenderPreset,
		getRenderPresets: async () => renderPresets(activeComp().comp),
		renderPreview: (onProgress, range) => renderPreview(activeComp(), onProgress, range),
		renderToDisk,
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
