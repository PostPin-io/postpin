/**
 * Where the plugins are downloaded. Plugins and server are released together with one version,
 * so the installers of the server's own release are the ones that speak its API.
 */

export const DOWNLOADS_URL = "https://docs.postpin.io/downloads";
const RELEASES_URL = "https://github.com/PostPin-io/postpin/releases/download";

/** The server the plugins sign in to unless told otherwise ("Use hosted PostPin server") */
export const HOSTED_SERVER_URL = "https://postpin.io";

/** This server is the hosted one, or in dev the dev server (dev builds of the plugins use it) */
export const isHostedServer = (origin: string, dev = false) =>
	origin === (dev ? "http://localhost:5173" : HOSTED_SERVER_URL);

export type DesktopOs = "mac" | "windows" | "linux";

/** The OSes of the plugins of their own (Resolve, Premiere, After Effects); only PostPin Desktop
 * runs on Linux too */
export type PluginOs = Exclude<DesktopOs, "linux">;

/** For a plugin of its own, whose tutorial offers no Linux (PLUGIN_PROGRAMS `os`) */
export const pluginOs = (os: DesktopOs): PluginOs => (os === "windows" ? "windows" : "mac");

export const OS_LABEL: Record<DesktopOs, string> = {
	mac: "macOS",
	windows: "Windows",
	linux: "Linux",
};

export type Plugin = "resolve" | "premiere" | "aftereffects" | "desktop";

/**
 * Release asset names, as packages/*\/scripts and electron-builder.yml build them. Only PostPin
 * Desktop has a Linux build; the plugin's PLUGIN_PROGRAMS `os` keeps the others off Linux
 */
const ASSET: Record<Plugin, (version: string, os: DesktopOs) => string> = {
	resolve: (v, os) => `PostPin-Resolve-${v}.${os === "mac" ? "pkg" : "exe"}`,
	// one .ccx for both
	premiere: (v) => `PostPin-Premiere-${v}.ccx`,
	aftereffects: (v) => `PostPin-AfterEffects-${v}.ccx`,
	desktop: (v, os) =>
		os === "mac"
			? `PostPin-Desktop-${v}-universal.dmg`
			: os === "windows"
				? `PostPin-Desktop-${v}-x64.exe`
				: `PostPin-Desktop-${v}-x86_64.AppImage`,
};

/** PostPin Desktop's Linux packages next to the AppImage (electron-builder names their arch so) */
export const LINUX_PACKAGES = {
	deb: (v: string) => `PostPin-Desktop-${v}-amd64.deb`,
	rpm: (v: string) => `PostPin-Desktop-${v}-x86_64.rpm`,
};

/** "0.5.2+abc123-dirty" → "0.5.2"; null for builds without a release behind them ("ci-<sha>") */
export function releaseVersion(appVersion: string): string | null {
	return /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+|$)/.exec(appVersion)?.[1] ?? null;
}

/** The installer of this release, or the downloads page when there is no release */
export function pluginInstaller(plugin: Plugin, os: DesktopOs, appVersion: string) {
	const version = releaseVersion(appVersion);
	if (!version) return { url: DOWNLOADS_URL, file: null };
	const file = ASSET[plugin](version, os);
	return { url: releaseAsset(version, file), file };
}

const releaseAsset = (version: string, file: string) => `${RELEASES_URL}/v${version}/${file}`;

/** PostPin Desktop's .deb and .rpm of this release; null when there is no release */
export function desktopLinuxPackages(appVersion: string) {
	const version = releaseVersion(appVersion);
	if (!version) return null;
	return {
		deb: releaseAsset(version, LINUX_PACKAGES.deb(version)),
		rpm: releaseAsset(version, LINUX_PACKAGES.rpm(version)),
	};
}

/**
 * The OS of this browser, as a default only: people often read on one machine and install on
 * another. Anything that isn't Windows or desktop Linux counts as macOS (phones, ChromeOS).
 */
export function detectOs(
	platform = typeof navigator === "undefined"
		? ""
		: ((navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ??
			navigator.userAgent),
): DesktopOs {
	if (/win/i.test(platform)) return "windows";
	// Android's and ChromeOS's user agents say Linux or X11 too
	if (/linux|x11/i.test(platform) && !/android|cros|chrome os/i.test(platform)) return "linux";
	return "mac";
}
