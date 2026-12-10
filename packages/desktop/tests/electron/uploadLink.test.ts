import { describe, expect, it } from "vitest";
import { linkInArgs, parseUploadLink } from "../../src/electron/uploadLink.ts";

describe("parseUploadLink", () => {
	it("reads the server, the project and the timeline", () => {
		expect(
			parseUploadLink(
				"postpin://upload?server=https%3A%2F%2Fpostpin.example.com%2Fx&project=p1&timeline=t_2",
			),
		).toEqual({ serverUrl: "https://postpin.example.com", projectId: "p1", timelineId: "t_2" });
	});

	it("leaves out what's missing or doesn't look right", () => {
		expect(parseUploadLink("postpin://upload")).toEqual({});
		expect(parseUploadLink("postpin://upload?project=p1")).toEqual({});
		expect(parseUploadLink("postpin://upload?project=p1&timeline=../x")).toEqual({});
		expect(parseUploadLink("postpin://upload?server=javascript:alert(1)")).toEqual({});
		expect(parseUploadLink("postpin://upload?server=nope")).toEqual({});
	});

	it("ignores other links", () => {
		expect(parseUploadLink(undefined)).toBeNull();
		expect(parseUploadLink("postpin://other?project=p1")).toBeNull();
		expect(parseUploadLink("https://upload?project=p1")).toBeNull();
		expect(parseUploadLink("not a link")).toBeNull();
	});
});

describe("linkInArgs", () => {
	it("finds the link among the arguments", () => {
		expect(linkInArgs(["/app/postpin", "--flag", "postpin://upload?project=p"])).toBe(
			"postpin://upload?project=p",
		);
		expect(linkInArgs(["/app/postpin"])).toBeUndefined();
	});
});
