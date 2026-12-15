-- Access to a single export (one version of a timeline): member grants and e-mail invitations can
-- point at an export too. docs/plans/access-list.md

-- AlterTable
ALTER TABLE "invitation" ADD COLUMN "exportId" TEXT;

-- AlterTable
ALTER TABLE "member_grant" ADD COLUMN "exportId" TEXT;

-- CreateIndex
CREATE INDEX "invitation_exportId_idx" ON "invitation"("exportId");

-- CreateIndex
CREATE INDEX "member_grant_exportId_idx" ON "member_grant"("exportId");

-- CreateIndex
CREATE UNIQUE INDEX "member_grant_memberId_exportId_key" ON "member_grant"("memberId", "exportId");

-- AddForeignKey
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_exportId_fkey" FOREIGN KEY ("exportId") REFERENCES "export"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_grant" ADD CONSTRAINT "member_grant_exportId_fkey" FOREIGN KEY ("exportId") REFERENCES "export"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma can't express CHECKs; it ignores them when diffing. Still one target per row
ALTER TABLE "member_grant" DROP CONSTRAINT "member_grant_exactly_one_target";
ALTER TABLE "member_grant" ADD CONSTRAINT "member_grant_exactly_one_target"
  CHECK (num_nonnulls("projectId", "timelineId", "exportId") = 1);

ALTER TABLE "invitation" DROP CONSTRAINT "invitation_at_most_one_target";
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_at_most_one_target"
  CHECK (num_nonnulls("projectId", "timelineId", "exportId") <= 1);
