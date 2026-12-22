import { encoderArgs, encoderLevel, encoderPixelFormat, type H264Encoder } from "./hls.ts";

/** Hardware encoders worth trying on each platform, best first */
export const HARDWARE: Partial<Record<string, H264Encoder[]>> = {
	darwin: ["h264_videotoolbox"],
	// AMF needs an AMD driver, QSV an Intel one; a machine with several GPUs takes the first that works
	win32: ["h264_nvenc", "h264_amf", "h264_qsv"],
	linux: ["h264_nvenc", "h264_vaapi"],
};

/** The test picture's size */
const TEST = { width: 320, height: 240 };

/** Test the same settings as a review version, without reading or writing a file. */
export function encoderTestArgs(encoder: H264Encoder, vaapiDevice?: string) {
	const vaapi = encoder === "h264_vaapi";
	if (vaapi && !vaapiDevice) throw new Error("h264_vaapi needs a render node");
	return [
		"-hide_banner",
		"-nostdin",
		...(vaapi ? ["-init_hw_device", `vaapi=va:${vaapiDevice}`, "-filter_hw_device", "va"] : []),
		"-filter_complex",
		// no -f lavfi: our own ffmpeg build leaves the input devices out
		`color=c=gray:s=${TEST.width}x${TEST.height}:r=25:d=0.4,` +
			(vaapi ? "format=nv12,hwupload[v]" : `format=${encoderPixelFormat(encoder)}[v]`),
		"-map",
		"[v]",
		...encoderArgs(encoder),
		"-profile:v",
		"high",
		"-level:v",
		encoderLevel(encoder, TEST),
		"-bf",
		"0",
		"-b:v",
		"1000000",
		"-maxrate",
		"1500000",
		"-bufsize",
		"2000000",
		"-f",
		"null",
		"-",
	];
}
