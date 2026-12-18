// Official app icons, scaled down to 128px: Resolve from Blackmagic Design's press kit,
// Premiere Pro, Pro Tools, REAPER, Baselight, FilmCraft, EffectCraft and SoundCraft from their app
// bundles (pr_app_icons.icns, ProTools.icns, FilmCraft.icns, EffectCraft.icns, SoundCraft.icns of
// SoundCraft 0.21, main-mac.icns, ae_app_stable.icns, BaselightLOOK.icns of Baselight LOOK 7.0.3)
import afterEffectsIcon from "./logos/after-effects.png";
import baselightIcon from "./logos/baselight.png";
import effectCraftIcon from "./logos/effectcraft.png";
import filmCraftIcon from "./logos/filmcraft.png";
import premiereIcon from "./logos/premiere-pro.png";
import proToolsIcon from "./logos/pro-tools.png";
import reaperIcon from "./logos/reaper.png";
import resolveIcon from "./logos/davinci-resolve.png";
import soundCraftIcon from "./logos/soundcraft.png";

// A single path drawn in currentColor, so it follows the theme
export interface MonochromeLogo {
	viewBox: string;
	path: string;
}

export interface HostInfo {
	// name shown in the UI, e.g. "DaVinci Resolve" for the hostName "Resolve"
	displayName: string;
	// URL of a full color image, a monochrome path, or null to show the initials
	logo: string | MonochromeLogo | null;
	// what the program's In and Out points are called there, when they aren't ("the selected
	// shots" in Baselight, see NleBridge.getRenderRange); left out they are "In/Out"
	inOutName?: string;
}

// Keyed by Capabilities.hostName. hostName stays short because it also names marker categories.
// The trademarks belong to their owners.
const HOSTS: Record<string, HostInfo> = {
	Resolve: { displayName: "DaVinci Resolve", logo: resolveIcon },
	"Pro Tools": { displayName: "Pro Tools", logo: proToolsIcon },
	"Premiere Pro": { displayName: "Premiere Pro", logo: premiereIcon },
	"After Effects": { displayName: "After Effects", logo: afterEffectsIcon },
	REAPER: { displayName: "REAPER", logo: reaperIcon },
	Baselight: { displayName: "Baselight", logo: baselightIcon, inOutName: "the selected shots" },
	FilmCraft: { displayName: "FilmCraft", logo: filmCraftIcon },
	EffectCraft: { displayName: "EffectCraft", logo: effectCraftIcon },
	SoundCraft: { displayName: "SoundCraft", logo: soundCraftIcon },
};

export function hostInfo(hostName: string): HostInfo {
	return HOSTS[hostName] ?? { displayName: hostName, logo: null };
}
