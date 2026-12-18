import { createRawSnippet, mount } from "svelte";
import App from "../src/ui/App.svelte";
import { PROGRAMS, demoFetch, demoFiles, demoHost, demoNle, type ProgramId } from "./demo";
import { version } from "../package.json";
import "./app.css";

// ?program=resolve | premiere | aftereffects | protools
const param = new URLSearchParams(location.search).get("program");
const program: ProgramId = param && param in PROGRAMS ? (param as ProgramId) : "resolve";

mount(App, {
	target: document.getElementById("app")!,
	props: {
		build: {
			product: {
				resolve: "PostPin for DaVinci Resolve",
				premiere: "PostPin for Premiere Pro",
				aftereffects: "PostPin for After Effects",
				protools: "PostPin Desktop",
			}[program],
			version,
		},
		nle: demoNle(program),
		host: demoHost(),
		titleBarInset: false,
		fetch: demoFetch,
		// Pro Tools is the only desktop program in the demo. Show Desktop's picker and files tab.
		...(program === "protools" && {
			files: demoFiles(),
			programs: createRawSnippet(() => ({
				render: () =>
					'<li><button type="button" class="menu-active" aria-current="true">Pro Tools</button></li>',
			})),
		}),
	},
});
