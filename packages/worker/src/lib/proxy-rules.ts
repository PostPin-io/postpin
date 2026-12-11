import { h264Level } from "@postpin-io/shared/media/hls";

/** What ffprobe says about a proxy's video stream, as far as the rules go */
export interface ProxyVideo {
	codec_name?: string;
	profile?: string;
	level?: number;
	pix_fmt?: string;
	width?: number;
	height?: number;
}

/**
 * What a proxy's video breaks of the rules the player relies on: H.264 High at its box's level,
 * yuv420p, inside its box. For the server's check of every proxy (verifyProxies) and for
 * diagnose. Empty when it checks out.
 */
export function videoProblems(video: ProxyVideo, box: { width: number; height: number }) {
	const problems: string[] = [];
	const level = Math.round(Number(h264Level(box)) * 10);
	if (video.codec_name !== "h264") problems.push(`codec ${video.codec_name}`);
	if (video.profile !== "High") problems.push(`profile ${video.profile}`);
	if (video.level !== level) problems.push(`level ${video.level}, expected ${level}`);
	if (video.pix_fmt !== "yuv420p") problems.push(`pixel format ${video.pix_fmt}`);
	if ((video.width ?? 0) > box.width || (video.height ?? 0) > box.height) {
		problems.push(
			`${video.width}x${video.height} is larger than its ${box.width}x${box.height} box`,
		);
	}
	return problems;
}
