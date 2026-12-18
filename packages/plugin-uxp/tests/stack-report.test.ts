import { it, vi, expect, afterEach } from "vitest";
import { createNetBridge } from "../src/net";
import { createPanelFetch } from "../src/ui/panelFetch";

vi.mock("../src/auth", () => ({ getServerUrl: async () => "https://postpin.example" }));
afterEach(() => vi.unstubAllGlobals());

it("keeps reports credential-free across the webview bridge", async () => {
	const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
	vi.stubGlobal("fetch", transport);
	const fetchFromPanel = createPanelFetch(createNetBridge());
	const url = "https://postpin.example/api/stack-report";
	await fetchFromPanel(url, {
		method: "POST",
		body: "{}",
		credentials: "omit",
		headers: { "Content-Type": "application/json" },
	});
	expect(transport).toHaveBeenCalledWith(url, {
		method: "POST",
		body: "{}",
		headers: { "content-type": "application/json" },
		credentials: "omit",
		referrerPolicy: "no-referrer",
		redirect: "error",
	});
});
