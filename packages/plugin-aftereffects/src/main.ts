// One UXP package with a panel in each host.
import { startPanel } from "@postpin-io/plugin-uxp/panel";
import { createAfterEffectsBridge } from "./ae";
import { initAfterEffects } from "./ae/host";
import { startEncoderPanel } from "./ame/panel";
import type { MediaEncoder } from "./ame/encode";

declare const require: (id: string) => unknown;

function encoder(): MediaEncoder | null {
	try {
		return require("mediaencoder") as MediaEncoder;
	} catch {
		return null;
	}
}
const ame = encoder();
if (ame?.RenderQueue) {
	startEncoderPanel(ame);
} else {
	initAfterEffects();
	startPanel(
		{ clientId: "io.postpin.plugin.aftereffects", appName: "After Effects" },
		createAfterEffectsBridge,
	);
}
