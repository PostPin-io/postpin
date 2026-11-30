// SoundCraft's desktop control channel, see craft/control.ts. SoundCraft wants no token.

import { createCraftControl } from "../craft/control";

export class SoundCraftError extends Error {}

export const { execute } = createCraftControl({
	name: "SoundCraft",
	slug: "soundcraft",
	bundleId: "ai.storyteller.soundcraft",
	envPrefix: "SOUNDCRAFT",
	token: false,
	// answers with an empty "Untitled" session when none is open
	probe: "session.inspect",
	error: SoundCraftError,
});
