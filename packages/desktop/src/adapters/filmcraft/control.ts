// FilmCraft's desktop control channel, see craft/control.ts. FilmCraft wants a token
// (FILMCRAFT_CONTROL_TOKEN) in its environment and in every request.

import { createCraftControl } from "../craft/control";

export class FilmCraftError extends Error {}

export const { execute } = createCraftControl({
	name: "FilmCraft",
	slug: "filmcraft",
	bundleId: "ai.storyteller.filmcraft",
	envPrefix: "FILMCRAFT",
	token: true,
	probe: "project.inspect",
	error: FilmCraftError,
});
