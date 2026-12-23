import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { withRenderSettings } from "../src/electron/renderSettings.ts";
import type { Project } from "../src/electron/resolve.ts";

function fixture(directory = "/original") {
	const state = { directory, mode: 0, codec: "ProRes" };
	const presets = new Map([["Master", "DNxHR"]]);
	const jobs = new Map([["user", "/unrelated"]]);
	let active = "Custom";
	const project = {
		async AddRenderJob() {
			if (!state.directory) return "";
			jobs.set("probe", state.directory);
			return "probe";
		},
		async GetRenderJobList() {
			return Array.from(jobs, ([JobId, TargetDir]) => ({ JobId, TargetDir }));
		},
		async DeleteRenderJob(id: string) {
			return jobs.delete(id);
		},
		async GetCurrentRenderMode() {
			return state.mode;
		},
		async SetCurrentRenderMode(mode: number) {
			state.mode = mode;
			return true;
		},
		async SaveAsNewRenderPreset(name: string) {
			active = name;
			presets.set(name, state.codec);
			return true;
		},
		async LoadRenderPreset(name: string) {
			if (active === name) return true;
			active = name;
			state.codec = presets.get(name)!;
			state.directory = "/preset";
			return true;
		},
		async DeleteRenderPreset(name: string) {
			return presets.delete(name);
		},
		async SetRenderSettings({ TargetDir }: { TargetDir: string }) {
			state.directory = TargetDir;
			return true;
		},
	} as Project;
	return { state, project, jobs, presets };
}

const unexpectedFallback = () => assert.fail("unexpected fallback");
const videos = () => "/custom/videos";
const unexpectedRender = async () => assert.fail("unexpected render");

test("restores settings after Resolve reapplies the preview at render time", async () => {
	const { project, state, jobs, presets } = fixture("/Downloads");
	const result = await withRenderSettings(project, unexpectedFallback, async () => {
		assert.deepEqual([...jobs], [["user", "/unrelated"]]);
		state.mode = 1;
		state.codec = "H265";
		await Promise.resolve();
		state.directory = os.tmpdir();
		return "preview.mp4";
	});
	assert.equal(result, "preview.mp4");
	assert.deepEqual(state, { directory: "/Downloads", mode: 0, codec: "ProRes" });
	assert.deepEqual([...presets], [["Master", "DNxHR"]]);
});

test("restores settings after a cancelled disk render", async () => {
	const { project, state, presets } = fixture();
	await assert.rejects(
		withRenderSettings(project, unexpectedFallback, async () => {
			await project.LoadRenderPreset("Master");
			state.directory = "/disk";
			throw new Error("cancelled");
		}),
		/cancelled/,
	);
	assert.deepEqual(state, { directory: "/original", mode: 0, codec: "ProRes" });
	assert.deepEqual([...presets], [["Master", "DNxHR"]]);
});

test("uses the system videos folder when the original folder was unset or left by a preview", async () => {
	const temp = os.tmpdir();
	const folders = ["", temp, temp + path.sep];
	if (process.platform === "darwin" && temp.startsWith("/var/")) folders.push("/private" + temp);
	for (const folder of folders) {
		const { project, state } = fixture(folder);
		await withRenderSettings(project, videos, async () => {
			state.directory = temp;
		});
		assert.equal(state.directory, videos());
	}
});

test("preserves a specific output folder inside the temp directory", async () => {
	const directory = path.join(os.tmpdir(), "my-exports");
	const { project, state } = fixture(directory);
	await withRenderSettings(project, unexpectedFallback, async () => {
		state.directory = os.tmpdir();
	});
	assert.equal(state.directory, directory);
});

test("keeps the backup and restores mode and folder even if loading the preset fails", async () => {
	const { project, state, presets } = fixture();
	project.LoadRenderPreset = async () => false;
	await assert.rejects(
		withRenderSettings(project, videos, async () => {
			state.mode = 1;
			state.directory = "/temp";
		}),
		/Load “PostPin Backup/,
	);
	assert.equal(state.mode, 0);
	assert.equal(state.directory, "/original");
	assert.equal(presets.size, 2);
	assert.ok([...presets.keys()].some((name) => name.startsWith("PostPin Backup")));
});

test("cleans up the backup if a working preset cannot be created", async () => {
	const { project, presets } = fixture();
	const save = project.SaveAsNewRenderPreset;
	project.SaveAsNewRenderPreset = async (name) => presets.size === 1 && save(name);
	await assert.rejects(
		withRenderSettings(project, videos, unexpectedRender),
		/temporary render preset/,
	);
	assert.deepEqual([...presets], [["Master", "DNxHR"]]);
});

test("a failed lookup removes the probe and never guesses a folder", async () => {
	const { project, jobs, presets } = fixture();
	project.GetRenderJobList = async () => [];
	await assert.rejects(
		withRenderSettings(project, unexpectedFallback, unexpectedRender),
		/read the current/,
	);
	assert.deepEqual([...jobs], [["user", "/unrelated"]]);
	assert.equal(presets.size, 1);
});

test("a failed probe does not replace the original folder with the videos folder", async () => {
	const { project, state } = fixture();
	project.AddRenderJob = async () => {
		throw new Error("Resolve unavailable");
	};
	await assert.rejects(
		withRenderSettings(project, unexpectedFallback, unexpectedRender),
		/Resolve unavailable/,
	);
	assert.equal(state.directory, "/original");
});
