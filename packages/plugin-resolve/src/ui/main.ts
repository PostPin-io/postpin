import { mount } from "svelte";
import { connectHostBridge, connectNleBridge } from "@postpin-io/plugin-electron/renderer";
import App from "@postpin-io/plugin-core/ui/App.svelte";
import { version } from "../../package.json";
import "./app.css";

const app = mount(App, {
	target: document.getElementById("app")!,
	props: {
		build: { product: "PostPin for DaVinci Resolve", version },
		nle: connectNleBridge(),
		host: await connectHostBridge(),
	},
});

export default app;
