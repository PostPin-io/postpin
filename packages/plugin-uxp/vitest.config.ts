import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		name: "plugin-uxp:unit",
		include: ["tests/**/*.test.ts"],
	},
});
