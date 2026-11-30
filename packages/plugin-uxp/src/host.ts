declare const require: (id: string) => any;

// UXP provides these modules at runtime, the plugins' vite.config.ts keep them external
export const uxp = require("uxp");
export const fs = require("fs");
export const os = require("os");

export const isMac = os.platform() === "darwin";
export const sep = isMac ? "/" : "\\";
