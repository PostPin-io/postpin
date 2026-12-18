-- What the plugin or PostPin Desktop reports about an upload it runs, with the time of the report
-- as its heartbeat. The parts go straight to storage, so the server knew nothing else about it.

ALTER TABLE "media" ADD COLUMN "uploadProgress" JSONB,
ADD COLUMN "uploadProgressAt" TIMESTAMP(3);
