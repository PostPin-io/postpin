import { isMac, os, sep, uxp } from "./host";

// Media Encoder can't write into UXP's data folder, so renders go to the user's movies folder
export async function outputFolder(): Promise<string> {
	const movies = `${os.homedir()}${sep}${isMac ? "Movies" : "Videos"}`;
	const parent = await uxp.storage.localFileSystem.getEntryWithUrl(`file:${movies}`);
	try {
		return (await parent.getEntry("PostPin")).nativePath;
	} catch {
		return (await parent.createFolder("PostPin")).nativePath;
	}
}
