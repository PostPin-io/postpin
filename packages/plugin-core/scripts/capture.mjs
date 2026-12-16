// Electron main process of scripts/screenshots.mjs: opens the panel preview for each program in a
// hidden window, takes a screenshot of each tab (SHOTS) and measures the areas the plugin tutorial
// points at (data-guide="sync-to-nle/…"), in percent of the screenshot. Only the areas that show
// in a tab are measured for it.
// Usage: electron capture.mjs <preview url> <png dir> <json file> <program>...
import { app, BrowserWindow } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [url, pngDir, jsonFile, ...programs] = process.argv.slice(2);
const WIDTH = 480; // a docked panel, a little wider than Premiere's narrowest
// The tabs, each as tall as its content needs: the markers with "← Get all" staged, so the lanes
// show what comes in and the Apply bar
const SHOTS = { upload: 530, markers: 820 };
const SCALE = 2; // sharp on high-density screens

app.dock?.hide();
// Dates as an English-speaking user sees them, not as on the machine that runs this
app.commandLine.appendSwitch("lang", "en-US");
// No window shows up, and nothing of the user's Electron apps is touched
app.setPath("userData", join(app.getPath("temp"), "postpin-panel-screenshots"));

// One window for all programs: same origin, so it keeps its renderer process
async function capture(win, program) {
	const log = (step) => process.env.CAPTURE_DEBUG && console.log(`  ${program}: ${step}`);
	// The dev server may reload the page once while it prepares dependencies: try again
	for (let attempt = 1; ; attempt++) {
		try {
			await win.loadURL(`${url}?program=${program}`);
			break;
		} catch (error) {
			if (attempt === 3) throw error;
			log(`load failed, again: ${error.message}`);
		}
	}
	log("loaded");
	// The DevTools protocol sets the size and pixel density and takes the screenshot
	const cdp = win.webContents.debugger;
	if (!cdp.isAttached()) cdp.attach("1.3");
	const metrics = (height) =>
		cdp.sendCommand("Emulation.setDeviceMetricsOverride", {
			width: WIDTH,
			height,
			deviceScaleFactor: SCALE,
			mobile: false,
		});
	await metrics(800);

	const evaluate = async (expression) => {
		const { result, exceptionDetails } = await cdp.sendCommand("Runtime.evaluate", {
			expression,
			awaitPromise: true,
			returnByValue: true,
		});
		if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? expression);
		return result.value;
	};

	// Ready once the chosen export is shown: projects, timelines and exports have loaded
	await evaluate(`new Promise((resolve, reject) => {
		const started = Date.now();
		const check = () => {
			const exchange = document.querySelector('[data-guide="sync-to-nle/exchange-with"]');
			if (exchange?.textContent?.includes("Reel 1 v3")) return document.fonts.ready.then(resolve);
			if (Date.now() - started > 15000) return reject(new Error("The panel didn't load"));
			setTimeout(check, 100);
		};
		check();
	})`);

	const frames = () =>
		evaluate(
			"new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))",
		);
	const shots = {};
	for (const [shot, height] of Object.entries(SHOTS)) {
		await metrics(height);
		if (shot === "markers") {
			await evaluate(`new Promise((resolve, reject) => {
				document.querySelector('[data-guide="sync-to-nle/markers-tab"]').click();
				const started = Date.now();
				const check = () => {
					if (document.querySelector("[data-lane-row]")) {
						document.querySelector('[data-guide="sync-to-nle/get-all"]').click();
						return resolve(true);
					}
					if (Date.now() - started > 15000) return reject(new Error("The lanes didn't load"));
					setTimeout(check, 100);
				};
				check();
			})`);
		}
		// two frames, so the new size is laid out and painted
		await frames();

		const areas = await evaluate(`Object.fromEntries(
			[...document.querySelectorAll('[data-guide^="sync-to-nle/"]')].flatMap((el) => {
				const r = el.getBoundingClientRect();
				if (!r.width || !r.height) return [];
				const pct = (v, of) => Math.round((v / of) * 10000) / 100;
				return [[
					el.dataset.guide.slice("sync-to-nle/".length),
					[pct(r.left, ${WIDTH}), pct(r.top, ${height}), pct(r.width, ${WIDTH}), pct(r.height, ${height})],
				]];
			}),
		)`);

		const { data } = await cdp.sendCommand("Page.captureScreenshot", { format: "png" });
		writeFileSync(join(pngDir, `${program}-${shot}.png`), Buffer.from(data, "base64"));
		shots[shot] = { width: WIDTH, height, areas };
	}
	return shots;
}

app.whenReady().then(async () => {
	try {
		mkdirSync(pngDir, { recursive: true });
		// Offscreen: a hidden window can't be captured on macOS
		const win = new BrowserWindow({
			show: false,
			width: WIDTH,
			height: 800,
			webPreferences: { offscreen: true, backgroundThrottling: false },
		});
		if (process.env.CAPTURE_DEBUG) {
			win.webContents.on("console-message", (event) => console.log(`  console: ${event.message}`));
		}
		const result = {};
		for (const program of programs) {
			result[program] = await capture(win, program);
			for (const [shot, { areas }] of Object.entries(result[program])) {
				console.log(`  ${program} ${shot}: ${Object.keys(areas).length} areas`);
			}
		}
		writeFileSync(jsonFile, `${JSON.stringify(result, null, "\t")}\n`);
		app.exit(0);
	} catch (error) {
		console.error(error);
		app.exit(1);
	}
});
