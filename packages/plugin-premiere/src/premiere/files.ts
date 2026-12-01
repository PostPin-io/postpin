// Premiere's files PostPin reads: the sequence as Final Cut Pro XML and the label preferences
import type { Sequence } from "@adobe/premierepro";
import { fs, os, sep, uxp } from "@postpin-io/plugin-uxp/host";
import { ppro } from "../host";
import { parseLabelPrefs, type LabelPrefs } from "./labels";

export async function exportSequenceXml(sequence: Sequence): Promise<string> {
	const folder = await uxp.storage.localFileSystem.getTemporaryFolder();
	const fileName = `postpin-snapshot-${Date.now()}.xml`;
	const path = `${folder.nativePath.replace(/[\\/]$/, "")}${sep}${fileName}`;

	const ok = await ppro.ProjectConverter.exportAsFinalCutProXML(sequence, path, true);
	if (!ok) throw new Error("Premiere couldn't export the sequence as Final Cut Pro XML");

	const file = await folder.getEntry(fileName);
	try {
		return await file.read();
	} finally {
		await file.delete().catch(() => {});
	}
}

// Premiere keeps the label settings in its preferences file,
// <Documents>/Adobe/Premiere Pro/<major.minor>/Profile-<user>/Adobe Premiere Pro Prefs.
// Premiere writes the file when the preferences dialog closes and when it quits.
export async function readLabelPrefs(): Promise<LabelPrefs> {
	const [major, minor] = String(uxp.host.version).split(".");
	const folder = [os.homedir(), "Documents", "Adobe", "Premiere Pro", `${major}.${minor}`].join(
		sep,
	);
	const profiles = ((await fs.readdir(folder)) as string[]).filter((name) =>
		name.startsWith("Profile-"),
	);
	if (profiles.length !== 1) {
		throw new Error(`Expected one profile in ${folder}, found ${profiles.join(", ") || "none"}`);
	}
	const path = [folder, profiles[0], "Adobe Premiere Pro Prefs"].join(sep);
	return parseLabelPrefs(await fs.readFile(path, { encoding: "utf-8" }));
}
