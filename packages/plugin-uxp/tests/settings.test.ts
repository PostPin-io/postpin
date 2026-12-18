import { expect, it, vi } from "vitest";
import { settingsStore } from "../src/settings";

const saved = vi.hoisted(() => ({
	useMediaEncoder: false,
	settings: { renderToDisk: false, outputPath: "/masters", filename: "Cut", targets: "{}" },
}));

vi.mock("../src/host", () => ({
	uxp: {
		storage: {
			localFileSystem: {
				getDataFolder: async () => ({
					getEntry: async () => ({ read: async () => JSON.stringify(saved) }),
					createFile: async () => ({ write: async () => {} }),
				}),
			},
		},
	},
}));

it("restores a missing Premiere preset as an empty selection and keeps the chosen preset", async () => {
	const { settings, useMediaEncoder } = await settingsStore.read();
	expect(settings).toEqual({ ...saved.settings, renderPreset: "" });
	expect(useMediaEncoder).toBe(false);

	await settingsStore.update({
		settings: { ...settings, renderToDisk: true, renderPreset: "/Cut.epr" },
	});
	expect((await settingsStore.read()).settings.renderPreset).toBe("/Cut.epr");
});
