import { readdirSync } from "node:fs";

/** The GPUs' render nodes, e.g. /dev/dri/renderD128, where VAAPI encodes */
export function renderNodes(dir = "/dev/dri"): string[] {
	try {
		return readdirSync(dir)
			.filter((name) => /^renderD\d+$/.test(name))
			.sort()
			.map((name) => `${dir}/${name}`);
	} catch {
		return [];
	}
}
