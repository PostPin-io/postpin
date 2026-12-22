export function formatMegabytes(bytes: number) {
	return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

export function formatDuration(ms: number) {
	const seconds = Math.round(ms / 1000);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// codes are 8 characters, shown as "ABCD-EFGH" like on the website
export function formatLoginCode(code: string) {
	return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

const reviewEncoders: Record<string, string> = {
	h264_videotoolbox: "Apple VideoToolbox",
	h264_nvenc: "NVIDIA NVENC",
	h264_qsv: "Intel Quick Sync",
	h264_amf: "AMD AMF",
	h264_vaapi: "VA-API",
};

export function formatReviewEncoder(encoder: string) {
	if (encoder === "server") return "Server";
	if (encoder === "local") return "Local";
	if (encoder === "libx264") return "CPU · libx264";
	const hardware = reviewEncoders[encoder];
	return hardware ? `Hardware · ${hardware}` : encoder;
}
