-- updatedAt of projects, timelines, exports and markers is set by the app when their content
-- changes, no longer on every write (the sync's bookkeeping, the worker's processing). The lists
-- show the newest change of a thing and everything in it, see postpin's lib/server/activity.ts

-- DropIndex
DROP INDEX "marker_exportId_idx";

-- AlterTable
ALTER TABLE "export" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "marker" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "project" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "timeline" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "marker_exportId_updatedAt_idx" ON "marker"("exportId", "updatedAt");
