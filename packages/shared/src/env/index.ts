import * as v from "valibot";
import { isByteSize, parseByteSize } from "../logic/bytes.ts";

/** `"true"` / `"false"`, defaulting to `false` when unset. */
export const envBoolean = v.optional(
	v.pipe(
		v.picklist(["true", "false"]),
		v.transform((value) => value === "true"),
	),
	"false",
);

export const envNumber = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.toNumber());

export const envByteSize = v.pipe(
	v.optional(v.string()),
	v.transform((value) => value?.trim() || undefined),
	v.optional(
		v.pipe(
			v.string(),
			v.check(isByteSize, "Invalid byte size, e.g. 50 GB"),
			v.transform(parseByteSize),
		),
	),
);

/** An optional URL; an empty string counts as unset (compose writes `VAR=` for unset vars). */
const envOptionalUrl = v.pipe(
	v.optional(v.string()),
	v.transform((value) => value || undefined),
	v.optional(v.pipe(v.string(), v.url())),
);

export const s3EnvVars = {
	/** Endpoint the app and worker use for S3 operations, e.g. `http://rustfs:9000` inside compose. */
	S3_ENDPOINT: { schema: envOptionalUrl },
	/** Endpoint in presigned URLs for browsers and plugins. Falls back to `S3_ENDPOINT`. */
	S3_PUBLIC_ENDPOINT: { schema: envOptionalUrl },
	S3_FORCE_PATH_STYLE: { schema: envBoolean },
	S3_ACCESS_KEY: { schema: v.string() },
	S3_SECRET_KEY: { schema: v.string() },
	S3_BUCKET: { schema: v.string() },
	S3_REGION: { schema: v.string() },
};

export const databaseEnvVars = {
	DATABASE_URL: { schema: v.string() },
};

export const redisEnvVars = {
	REDIS_HOST: { schema: v.string() },
	REDIS_PORT: { schema: envNumber },
	REDIS_USE_SSL: { schema: envBoolean },
};

export const processingEnvVars = {
	/**
	 * Seconds a media waits for a remote worker (PostPin Desktop, the headless worker) to claim it
	 * while one is online; then the server's worker processes it. 0 turns remote workers off.
	 */
	REMOTE_WORKER_TIMEOUT: {
		schema: v.pipe(
			v.optional(v.string()),
			v.transform((value) => value?.trim() || "120"),
			v.toNumber(),
			v.minValue(0),
		),
	},
};

export type EnvVars = Record<string, { schema: v.GenericSchema<string | undefined, unknown> }>;
export type ParsedEnv<T extends EnvVars> = { [K in keyof T]: v.InferOutput<T[K]["schema"]> };

export type S3Env = ParsedEnv<typeof s3EnvVars>;
export type RedisEnv = ParsedEnv<typeof redisEnvVars>;
export type DatabaseEnv = ParsedEnv<typeof databaseEnvVars>;
export type ProcessingEnv = ParsedEnv<typeof processingEnvVars>;

/** Parses `vars` from `source` (e.g. `process.env`). For SvelteKit, spread the vars into `defineEnvVars` instead. */
export function parseEnv<T extends EnvVars>(
	vars: T,
	source: Record<string, string | undefined>,
): ParsedEnv<T> {
	const issues: string[] = [];
	const result: Record<string, unknown> = {};
	for (const [key, { schema }] of Object.entries(vars)) {
		const parsed = v.safeParse(schema, source[key]);
		if (parsed.success) result[key] = parsed.output;
		else issues.push(`${key}: ${parsed.issues.map((issue) => issue.message).join(", ")}`);
	}
	if (issues.length > 0) {
		throw new Error(`Invalid environment variables:\n  ${issues.join("\n  ")}`);
	}
	return result as ParsedEnv<T>;
}
