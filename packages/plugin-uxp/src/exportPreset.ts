import { uxp } from "./host";

export async function pickRenderPreset(): Promise<string> {
	const file = await uxp.storage.localFileSystem.getFileForOpening({ types: ["epr"] });
	if (!file) return "";
	if (!/\.epr$/i.test(file.nativePath)) throw new Error("Choose an Adobe export preset (.epr).");
	return file.nativePath;
}
