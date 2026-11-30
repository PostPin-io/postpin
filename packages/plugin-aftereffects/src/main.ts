// UXP panel for After Effects, see plugin-uxp/src/panel.ts
import { startPanel } from "@postpin-io/plugin-uxp/panel";
import { createAfterEffectsBridge } from "./ae";

startPanel(
	{ clientId: "io.postpin.plugin.aftereffects", appName: "After Effects" },
	createAfterEffectsBridge,
);
