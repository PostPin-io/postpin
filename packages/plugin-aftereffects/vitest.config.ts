import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		name: "plugin-aftereffects:unit",
		include: ["tests/**/*.test.ts"],
	},
});
