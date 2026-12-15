import {
	databaseEnvVars,
	parseEnv,
	processingEnvVars,
	redisEnvVars,
	s3EnvVars,
} from "@postpin-io/shared/env";

export const env = parseEnv(
	{ ...databaseEnvVars, ...redisEnvVars, ...s3EnvVars, ...processingEnvVars },
	process.env,
);
