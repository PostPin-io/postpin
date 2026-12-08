import * as v from "valibot";

/** How the tiles sit in the sheets of one size */
const spriteLayout = {
	tileWidth: v.number(),
	tileHeight: v.number(),
	columns: v.number(),
	rows: v.number(),
	sheets: v.number(),
};

export const seekSprites = v.object({
	interval: v.number(),
	count: v.number(),
	...spriteLayout,
	/**
	 * The same tiles at a quarter of the size, many to a sheet: loaded ahead, they stand in while
	 * a sheet of the full size is still on its way. Missing on sprites rendered before
	 */
	small: v.optional(v.object(spriteLayout)),
});

export type SeekSprites = v.InferOutput<typeof seekSprites>;
