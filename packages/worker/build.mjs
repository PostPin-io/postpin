// Bundles the worker for the Docker image and the binary release:
//   dist/index.mjs     the server's worker (database, Redis, bucket)
//   dist/headless.cjs  the remote worker (runner API only); CommonJS, as Node's single executables
//                      want it
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const version =
	process.env.POSTPIN_VERSION ?? JSON.parse(readFileSync("package.json", "utf8")).version;
const common = {
	bundle: true,
	platform: "node",
	target: "node26",
	sourcemap: true,
	logLevel: "info",
};

await Promise.all([
	build({
		...common,
		entryPoints: ["src/index.ts"],
		format: "esm",
		outfile: "dist/index.mjs",
		define: { __POSTPIN_VERSION__: JSON.stringify(version) },
		banner: {
			js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
		},
	}),
	build({
		...common,
		entryPoints: ["src/headless.ts"],
		format: "cjs",
		outfile: "dist/headless.cjs",
		define: { __POSTPIN_VERSION__: JSON.stringify(version) },
	}),
]);
