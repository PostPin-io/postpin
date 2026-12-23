import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { Project } from "./resolve";

// Earlier previews left the system temp folder on the Deliver page. Only match
// that exact folder, including the two spellings of /var on macOS.
function isPreviewDirectory(directory: string) {
	const normalize = (dir: string) =>
		process.platform === "darwin" ? dir.replace(/^\/private\/var\//, "/var/") : dir;
	return path.relative(normalize(os.tmpdir()), normalize(directory)) === "";
}

// Resolve has no GetRenderSettings. A queued job captures the current Deliver folder,
// so read it before loading a preset or changing the render mode. Never start this job.
async function currentRenderDirectory(project: Project) {
	const id = await project.AddRenderJob();
	// Resolve returns an empty job id for an unset folder. An API error or
	// malformed response is not evidence that the user had no folder.
	if (id === "") return null;
	if (!id) throw new Error("Failed to read the current Resolve render folder");
	try {
		const job = (await project.GetRenderJobList())?.find((j) => j.JobId === id);
		if (typeof job?.TargetDir !== "string") {
			throw new Error("Failed to read the current Resolve render folder");
		}
		return job.TargetDir;
	} finally {
		if (!(await project.DeleteRenderJob(id))) {
			throw new Error("Failed to remove the temporary Resolve render job");
		}
	}
}

// A failed restore must not prevent the remaining settings from being put back.
// Resolve can throw synchronously, reject a promise or return false.
async function attempt(action: () => Promise<boolean>) {
	try {
		return await action();
	} catch (error) {
		console.warn(error);
		return false;
	}
}

async function removePreset(project: Project, name: string) {
	if (!(await attempt(() => project.DeleteRenderPreset(name)))) {
		console.warn(`Resolve couldn't remove the temporary render preset “${name}”`);
	}
}

// A preset captures Deliver options that have no individual getters. Keep the folder
// and clip mode separately since loading a preset need not restore those.
export async function withRenderSettings<T>(
	project: Project,
	videosFolder: () => string,
	render: () => Promise<T>,
) {
	const previous = await currentRenderDirectory(project);
	const directory = previous && !isPreviewDirectory(previous) ? previous : videosFolder();
	const mode = await project.GetCurrentRenderMode();
	const id = randomUUID();
	const backup = `PostPin Backup ${id}`;
	const working = `PostPin Working ${id}`;
	if (!(await project.SaveAsNewRenderPreset(backup))) {
		throw new Error("Resolve couldn't back up the current render settings");
	}

	// Saving selects the new preset. Resolve 21.2 reports success when reloading
	// the active preset but keeps the edits. Work on a second copy instead.
	if (!(await attempt(() => project.SaveAsNewRenderPreset(working)))) {
		await removePreset(project, backup);
		throw new Error("Resolve couldn't create a temporary render preset");
	}

	try {
		return await render();
	} finally {
		const loaded = await attempt(() => project.LoadRenderPreset(backup));
		await removePreset(project, working);
		if (loaded) await removePreset(project, backup);
		const restoredMode = await attempt(
			async () =>
				(await project.GetCurrentRenderMode()) === mode || project.SetCurrentRenderMode(mode),
		);
		const restoredFolder = await attempt(() => project.SetRenderSettings({ TargetDir: directory }));
		if (!loaded) {
			// Leave the only copy available for manual recovery.
			throw new Error(`Resolve couldn't restore the render settings. Load “${backup}” manually.`);
		}
		if (!restoredMode) throw new Error("Resolve couldn't restore the previous render mode");
		if (!restoredFolder)
			throw new Error(`Resolve couldn't restore the render folder “${directory}”`);
	}
}
