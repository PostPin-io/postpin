import { S3 } from "@aws-sdk/client-s3";
import type { S3Env } from "../env/index.ts";
import { cachedLookup } from "./dns-cache.ts";
export * from "./paths.ts";
export * from "./multipart.ts";
export * from "./measure.ts";
export * from "./shot-thumbnails.ts";
export * from "./objects.ts";

function buildClient(env: S3Env, endpoint: string | undefined): S3 {
	return new S3({
		endpoint,
		forcePathStyle: env.S3_FORCE_PATH_STYLE,
		region: env.S3_REGION,
		credentials: {
			accessKeyId: env.S3_ACCESS_KEY,
			secretAccessKey: env.S3_SECRET_KEY,
		},
		requestChecksumCalculation: "WHEN_REQUIRED",
		responseChecksumValidation: "WHEN_REQUIRED",
		// the SDK's own keep-alive agents, only with the cached lookup, see dns-cache.ts
		requestHandler: {
			httpAgent: { lookup: cachedLookup },
			httpsAgent: { lookup: cachedLookup },
		},
	});
}

/** Client for S3 operations, talks to `S3_ENDPOINT`. */
export function createS3Client(env: S3Env): S3 {
	return buildClient(env, env.S3_ENDPOINT);
}

/**
 * Client for presigning URLs handed to browsers and plugins. It never connects to S3 itself; the
 * signature covers the host, so the URLs must be signed for the public endpoint up front.
 */
export function createS3PresignClient(env: S3Env): S3 {
	return buildClient(env, env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT);
}

export async function ensureBucket(client: S3, env: S3Env): Promise<void> {
	if (!(await client.headBucket({ Bucket: env.S3_BUCKET }).catch(() => false))) {
		await client.createBucket({ Bucket: env.S3_BUCKET });
	}
}

/**
 * Allows `origin` to use the bucket from the browser. Origins that are already allowed stay:
 * several app instances may share one bucket (e.g. dev server and a local Docker build), and
 * replacing the list would lock out whichever started first.
 */
export async function ensureCORS(client: S3, env: S3Env, origin: string): Promise<void> {
	// direct comparison of objects may not work due to ordering, so we check the rules instead
	const currentCors = await client.getBucketCors({ Bucket: env.S3_BUCKET }).catch(() => null);
	const allowedOrigins = [
		...new Set([
			...(currentCors?.CORSRules?.flatMap((rule) => rule.AllowedOrigins ?? []) ?? []),
			origin,
		]),
	];
	const corsConfig = {
		CORSRules: [
			{
				AllowedHeaders: ["*"],
				AllowedMethods: ["GET", "PUT", "POST", "DELETE", "HEAD"],
				AllowedOrigins: allowedOrigins,
				MaxAgeSeconds: 3000,
				ExposeHeaders: ["Content-Range", "Content-Length", "ETag"],
			},
		],
	};

	if (
		currentCors &&
		currentCors.CORSRules &&
		currentCors.CORSRules.length === corsConfig.CORSRules.length &&
		currentCors.CORSRules.every((rule, index) => {
			const expectedRule = corsConfig.CORSRules[index];
			if (!expectedRule) return false;
			return (
				rule.AllowedHeaders?.join(",") === expectedRule.AllowedHeaders?.join(",") &&
				rule.AllowedMethods?.join(",") === expectedRule.AllowedMethods?.join(",") &&
				rule.AllowedOrigins?.join(",") === expectedRule.AllowedOrigins?.join(",") &&
				rule.ExposeHeaders?.join(",") === expectedRule.ExposeHeaders?.join(",") &&
				rule.MaxAgeSeconds === expectedRule.MaxAgeSeconds
			);
		})
	) {
		return;
	}

	await client.putBucketCors({ Bucket: env.S3_BUCKET, CORSConfiguration: corsConfig });
}
