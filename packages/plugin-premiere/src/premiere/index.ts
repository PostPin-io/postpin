import type { NleBridge } from "@postpin-io/plugin-core/bridge";
import { getActive } from "./active";
import * as markers from "./markers";
import { PALETTE } from "./palette";
import { getRenderRange, renderPreview } from "./render";
import { buildTimelineSnapshot } from "./snapshot";
import { getTiming, toFrame, toTickTime } from "./time";

export function createPremiereBridge(): NleBridge {
	return {
		getCapabilities: async () => ({
			hostName: "Premiere Pro",
			palette: PALETTE,
			renderPresets: false,
			renderToDisk: false,
			snapshotClips: true,
			customMarkerData: false,
			seeks: true,
			readsPlayhead: true,
			rendersRange: true,
		}),
		getProjectId: async () => (await getActive()).project.guid.toString(),
		// No thumbnail: Exporter.exportSequenceFrame makes Premiere show a message every time
		getTimelineInfo: async () => {
			try {
				const { project, sequence } = await getActive();
				return {
					id: sequence.guid.toString(),
					name: sequence.name,
					projectId: project.guid.toString(),
					projectName: project.name.replace(/\.prproj$/i, ""),
					startFrame: (await getTiming(sequence)).startFrame,
				};
			} catch {
				return null;
			}
		},
		getMarkers: async () => {
			const { sequence } = await getActive();
			return markers.getMarkers(sequence, await getTiming(sequence));
		},
		setMarkers: async (list) => {
			const { project, sequence } = await getActive();
			return markers.setMarkers(project, sequence, await getTiming(sequence), list);
		},
		removeMarkers: async (nleIds) => {
			const { project, sequence } = await getActive();
			await markers.removeMarkers(project, sequence, nleIds);
		},
		clearMarkers: async () => {
			const { project, sequence } = await getActive();
			await markers.clearMarkers(project, sequence);
		},
		seekTo: async (frame) => {
			const { sequence } = await getActive();
			const moved = await sequence.setPlayerPosition(toTickTime(frame, await getTiming(sequence)));
			if (!moved) throw new Error("Premiere Pro couldn't move its playhead there");
		},
		getPlayhead: async () => {
			const { sequence } = await getActive();
			const [position, timing] = await Promise.all([
				sequence.getPlayerPosition(),
				getTiming(sequence),
			]);
			return toFrame(position, timing);
		},
		getRenderRange: async () => {
			try {
				const { sequence } = await getActive();
				return await getRenderRange(sequence, await getTiming(sequence));
			} catch {
				return null;
			}
		},
		getRenderPresets: async () => [],
		renderPreview: async (onProgress, range) => {
			const { project, sequence } = await getActive();
			return renderPreview(project, sequence, onProgress, range);
		},
		// Capabilities.renderToDisk is false, so the UI never offers it
		renderToDisk: async () => {
			throw new Error("Premiere Pro can't render to disk from PostPin yet");
		},
		buildTimelineSnapshot: async () => {
			const { sequence } = await getActive();
			return buildTimelineSnapshot(sequence, await getTiming(sequence));
		},
	};
}
