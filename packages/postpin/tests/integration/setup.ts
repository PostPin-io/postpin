import { beforeEach, inject, vi } from "vitest";
import { resetRequestEvent } from "../helpers/request-event.ts";
import { fakes } from "../helpers/fakes.ts";
import { uploadLimits } from "../helpers/upload-limits.ts";

vi.mock("$app/env/private", () => ({
	// tests switch it through fakes.transcodeMode
	get TRANSCODE_MODE() {
		return fakes.transcodeMode;
	},
	DATABASE_URL: inject("databaseUrl"),
	BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
	BETTER_AUTH_URL: "http://localhost:5173",
	SMTP_HOST: "localhost",
	SMTP_PORT: 1025,
	SMTP_SECURE: false,
	SMTP_USER: "",
	SMTP_PASSWORD: "",
	SMTP_MAIL_FROM: "Postpin <noreply@localhost>",
	S3_ENDPOINT: "http://fake-s3.test",
	S3_FORCE_PATH_STYLE: true,
	S3_ACCESS_KEY: "test",
	S3_SECRET_KEY: "test",
	S3_BUCKET: "postpin-test",
	S3_REGION: "eu-west-1",
	REDIS_HOST: "localhost",
	REDIS_PORT: 6389,
	REDIS_USE_SSL: false,
	ADMIN_EMAILS: ["admin@test.local"],
	// quota tests set overrides on the rows; the ENV fallback is unit-tested
	STORAGE_DEFAULT_ORG_QUOTA: undefined,
	STORAGE_DEFAULT_USER_QUOTA: undefined,
	STORAGE_CAPACITY: 1_000_000_000n,
	STORAGE_DISK_PATH: undefined,
	SCREENING_MAX_GUESTS: 100,
	// self-hosted defaults: no landing page, noindex everywhere
	LANDING_PAGE: false,
	SENTRY_DSN: undefined,
	CLIENT_STACK_REPORTS: false,
	SEO_INDEXING: false,
	// no SSO / social providers configured
	GOOGLE_CLIENT_ID: undefined,
	GOOGLE_CLIENT_SECRET: undefined,
	MICROSOFT_CLIENT_ID: undefined,
	MICROSOFT_CLIENT_SECRET: undefined,
	MICROSOFT_TENANT_ID: undefined,
	GITHUB_CLIENT_ID: undefined,
	GITHUB_CLIENT_SECRET: undefined,
	APPLE_CLIENT_ID: undefined,
	APPLE_CLIENT_SECRET: undefined,
	OIDC_DISCOVERY_URL: undefined,
	OIDC_CLIENT_ID: undefined,
	OIDC_CLIENT_SECRET: undefined,
	OIDC_NAME: undefined,
	// tests set it with setUploadMaxFileSize()
	get UPLOAD_MAX_FILE_SIZE() {
		return uploadLimits.maxFileSize;
	},
}));

// Without this mock SvelteKit validates the real environment, which CI doesn't have
vi.mock("$app/env/public", () => ({
	DISABLE_PASSWORD_LOGIN: false,
	IMPRINT_URL: undefined,
	PRIVACY_URL: undefined,
	TERMS_URL: undefined,
	DPA_URL: undefined,
}));

vi.mock("$app/env", () => ({ building: false, dev: true, browser: false, version: "test" }));

vi.mock("$app/server", async () => await import("../helpers/app-server.ts"));

// Only Postgres is real. E-mail, S3, the queue and the running screenings are kept in `fakes`.
vi.mock("#lib/server/email.ts", async () => (await import("../helpers/fakes.ts")).fakeEmailModule);
vi.mock(
	"#lib/server/screening-store.ts",
	async () => (await import("../helpers/fakes.ts")).fakeScreeningStoreModule,
);
vi.mock("#lib/server/storage.ts", async () => {
	// one fake for both, so tests see S3 calls and presigned URLs in the same place
	const s3Client = (await import("../helpers/fakes.ts")).fakeS3Client();
	return { s3Client, s3PresignClient: s3Client };
});
vi.mock("@postpin-io/shared/queue", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@postpin-io/shared/queue")>();
	const f = await import("../helpers/fakes.ts");
	return { ...actual, getQueue: f.fakeGetQueue, getFlowProducer: f.fakeFlowProducer };
});

beforeEach(async () => {
	resetRequestEvent();
	fakes.reset();
	uploadLimits.maxFileSize = undefined;
	const { truncateAll } = await import("../helpers/db.ts");
	await truncateAll();
});
