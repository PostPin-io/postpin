import * as env from "$app/env/private";
import { version } from "$app/env";
import { Controller, Get, Query, Route, Security } from "@tsoa/runtime";
import { clientTranscode } from "#lib/server/export-upload.ts";
import { apiAuthorize } from "../access.ts";
import { PROXY_AUDIO, PROXY_RENDITIONS } from "@postpin-io/shared/media/hls";
import { POSTPIN_API_VERSION } from "@postpin-io/shared/api-version";

interface ProxyRendition {
	/** the box the video is fitted into, keeping its aspect ratio */
	width: number;
	height: number;
	/** video bits per second */
	bitRate: number;
}

interface ClientConfig {
	/** Plugins must speak exactly this API version, the API rejects others with 426 */
	apiVersion: number;
	/** Release the server runs, e.g. `1.4.2`; its plugins speak its API version */
	serverRelease: string;
	transcode: {
		/**
		 * `plugin`: plugins encode the review proxies with hlsArgs() and upload them with the original.
		 * The server still encodes when a plugin can't. `server`: the server always encodes.
		 */
		mode: "plugin" | "server";
		/**
		 * The project's organization wants its proxies encoded by the plugins: don't offer to leave
		 * it to the server. Only with `project`. A failed encode still uploads without proxies.
		 */
		required: boolean;
		/** Largest first. Encode only those selectRenditions() picks for the render's size. */
		renditions: ProxyRendition[];
		audio: { codec: string; bitRate: number };
	};
}

@Route("v1/config")
@Security("session")
export class ConfigController extends Controller {
	/**
	 * What a plugin needs to know before rendering and uploading.
	 * @param project the project it uploads to: `transcode` then follows its organization's setting
	 */
	@Get("")
	public async getConfig(@Query() project?: string): Promise<ClientConfig> {
		let organizationId: string | null = null;
		if (project) {
			const { member } = await apiAuthorize("project", "read", { type: "project", id: project });
			organizationId = member.organizationId;
		}
		const decision = project
			? await clientTranscode(organizationId)
			: { mode: env.TRANSCODE_MODE, required: false };
		return {
			apiVersion: POSTPIN_API_VERSION,
			serverRelease: version,
			transcode: {
				...decision,
				renditions: PROXY_RENDITIONS.map((rendition) => ({ ...rendition })),
				audio: { ...PROXY_AUDIO },
			},
		};
	}
}
