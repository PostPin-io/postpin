// UXP panel for Premiere Pro, see plugin-uxp/src/panel.ts
import { startPanel } from "@postpin-io/plugin-uxp/panel";
import { createPremiereBridge } from "./premiere";

startPanel(
	{ clientId: "io.postpin.plugin.premiere", appName: "Premiere Pro" },
	createPremiereBridge,
);
