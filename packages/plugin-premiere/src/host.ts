import type { premierepro } from "@adobe/premierepro";

declare const require: (id: string) => any;

// UXP provides the module at runtime, vite.config.ts keeps it external
export const ppro = require("premierepro") as premierepro;
