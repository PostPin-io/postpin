import { describe, expect, it } from "vitest";
import { createClient } from "@postpin-io/api-client-ts/client";
import { apiResponseError, errorMessage, isPluginRoleError } from "../src/errors.ts";

describe("errorMessage", () => {
	it("returns an Error's message", () => {
		expect(errorMessage(new TypeError("boom"))).toBe("boom");
	});

	it("returns the message of an API error body", () => {
		expect(errorMessage({ message: "Not found", status: 404 })).toBe("Not found");
		expect(errorMessage({ message: 42 })).toBe("42");
	});

	it("uses alternative error fields and plain text", () => {
		expect(errorMessage("plain")).toBe("plain");
		expect(errorMessage({ error: "Upload rejected" })).toBe("Upload rejected");
		expect(errorMessage({ error_description: "Not available" })).toBe("Not available");
	});

	it.each([null, undefined, {}, { message: {} }, "  ", "[object Object]"])(
		"shows a fallback for %j",
		(error) => {
			expect(errorMessage(error)).toContain("No error details");
		},
	);
});

describe("API error responses", () => {
	function post(response: Response, url = "/exports/exp/complete-upload") {
		const client = createClient({
			baseUrl: "https://postpin.example/api",
			fetch: async () => response,
		});
		client.interceptors.error.use(apiResponseError);
		return client.post({ url, throwOnError: true });
	}

	it("keeps the HTTP status when a proxy refuses the upload without a body", async () => {
		await expect(post(new Response(null, { status: 403 }))).rejects.toThrow(
			"The server refused to finish the upload (HTTP 403). Try uploading the video in the PostPin web app.",
		);
	});

	it("shows the status instead of an HTML error page or an empty JSON object", async () => {
		const html = new Response("<html>error</html>", {
			status: 502,
			headers: { "Content-Type": "text/html" },
		});
		await expect(post(html)).rejects.toThrow("The upload could not be completed (HTTP 502).");
		await expect(post(Response.json({}, { status: 500 }), "/projects")).rejects.toThrow("HTTP 500");
	});

	it("keeps PostPin's own message and role error handling", async () => {
		const role = { name: "PluginRoleError", message: "Members only" };
		const error = await post(Response.json(role, { status: 403 })).catch((err) => err);
		expect(isPluginRoleError(error)).toBe(true);
		expect(errorMessage(error)).toBe("Members only");
		await expect(
			post(Response.json({ message: "Upload cancelled" }, { status: 409 })),
		).rejects.toEqual({
			message: "Upload cancelled",
		});
	});
});
