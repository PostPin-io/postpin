-- Someone invited by e-mail can be given access to several projects, timelines and exports while
-- the invitation is pending: invitation_grant, member grants once accepted. One pending invitation
-- per e-mail address and organization. docs/plans/access-list.md

-- CreateTable
CREATE TABLE "invitation_grant" (
    "id" TEXT NOT NULL,
    "invitationId" TEXT NOT NULL,
    "projectId" TEXT,
    "timelineId" TEXT,
    "exportId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitation_grant_pkey" PRIMARY KEY ("id"),
    -- Prisma can't express CHECKs; it ignores them when diffing
    CONSTRAINT "invitation_grant_exactly_one_target"
      CHECK (num_nonnulls("projectId", "timelineId", "exportId") = 1)
);

-- CreateIndex
CREATE INDEX "invitation_grant_projectId_idx" ON "invitation_grant"("projectId");
CREATE INDEX "invitation_grant_timelineId_idx" ON "invitation_grant"("timelineId");
CREATE INDEX "invitation_grant_exportId_idx" ON "invitation_grant"("exportId");
CREATE UNIQUE INDEX "invitation_grant_invitationId_projectId_key" ON "invitation_grant"("invitationId", "projectId");
CREATE UNIQUE INDEX "invitation_grant_invitationId_timelineId_key" ON "invitation_grant"("invitationId", "timelineId");
CREATE UNIQUE INDEX "invitation_grant_invitationId_exportId_key" ON "invitation_grant"("invitationId", "exportId");

-- AddForeignKey
ALTER TABLE "invitation_grant" ADD CONSTRAINT "invitation_grant_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "invitation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invitation_grant" ADD CONSTRAINT "invitation_grant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invitation_grant" ADD CONSTRAINT "invitation_grant_timelineId_fkey" FOREIGN KEY ("timelineId") REFERENCES "timeline"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invitation_grant" ADD CONSTRAINT "invitation_grant_exportId_fkey" FOREIGN KEY ("exportId") REFERENCES "export"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invitation_grant" ADD CONSTRAINT "invitation_grant_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Without a target it was sent into the organization itself
ALTER TABLE "invitation" ADD COLUMN "toOrganization" BOOLEAN NOT NULL DEFAULT false;
UPDATE "invitation" SET "toOrganization" = true
WHERE num_nonnulls("projectId", "timelineId", "exportId") = 0;

-- One pending invitation per e-mail and organization from now on: the newest one stays and takes
-- over the projects, timelines and exports of all of them, as grants of their inviters. The
-- others are canceled
CREATE TEMP TABLE "invitation_keep" AS
SELECT "id",
       first_value("id") OVER (
         PARTITION BY "organizationId", lower("email") ORDER BY "createdAt" DESC, "id"
       ) AS "keepId"
FROM "invitation"
WHERE "status" = 'pending';

UPDATE "invitation" i SET "toOrganization" = true
FROM "invitation_keep" k
WHERE i."id" = k."keepId"
  AND EXISTS (
    SELECT 1 FROM "invitation" o JOIN "invitation_keep" ko ON ko."id" = o."id"
    WHERE ko."keepId" = k."keepId" AND o."toOrganization"
  );

INSERT INTO "invitation_grant" ("id", "invitationId", "projectId", "timelineId", "exportId", "createdById", "createdAt")
SELECT gen_random_uuid()::text, k."keepId", i."projectId", i."timelineId", i."exportId", i."inviterId", i."createdAt"
FROM "invitation" i
JOIN "invitation_keep" k ON k."id" = i."id"
WHERE num_nonnulls(i."projectId", i."timelineId", i."exportId") = 1
ON CONFLICT DO NOTHING;

-- Like member grants: nothing a wider grant of the same invitation already covers
DELETE FROM "invitation_grant" g
USING "timeline" t, "invitation_grant" p
WHERE g."timelineId" = t."id" AND p."invitationId" = g."invitationId" AND p."projectId" = t."projectId";

DELETE FROM "invitation_grant" g
USING "export" e, "timeline" t, "invitation_grant" w
WHERE g."exportId" = e."id" AND e."timelineId" = t."id" AND w."invitationId" = g."invitationId"
  AND (w."projectId" = t."projectId" OR w."timelineId" = t."id");

UPDATE "invitation" SET "status" = 'canceled'
WHERE "id" IN (SELECT "id" FROM "invitation_keep" WHERE "id" <> "keepId");

DROP TABLE "invitation_keep";

-- One pending invitation per e-mail address and organization
CREATE UNIQUE INDEX "invitation_one_pending_per_email"
  ON "invitation" ("organizationId", lower("email")) WHERE "status" = 'pending';

-- DropForeignKey
ALTER TABLE "invitation" DROP CONSTRAINT "invitation_exportId_fkey";
ALTER TABLE "invitation" DROP CONSTRAINT "invitation_projectId_fkey";
ALTER TABLE "invitation" DROP CONSTRAINT "invitation_timelineId_fkey";
ALTER TABLE "invitation" DROP CONSTRAINT "invitation_at_most_one_target";

-- DropIndex
DROP INDEX "invitation_exportId_idx";
DROP INDEX "invitation_projectId_idx";
DROP INDEX "invitation_timelineId_idx";

-- AlterTable
ALTER TABLE "invitation" DROP COLUMN "exportId",
DROP COLUMN "projectId",
DROP COLUMN "timelineId";

-- An invitation sent for a project, timeline or export is canceled once its last access is gone:
-- taken away by hand, or its project, timeline or export deleted (the cascade). Before, the
-- invitation went with its target; it must not turn into an invitation into the organization
CREATE FUNCTION "invitation_cancel_without_grants"() RETURNS trigger AS $$
BEGIN
  UPDATE "invitation" i SET "status" = 'canceled'
  WHERE i."id" = OLD."invitationId"
    AND i."status" = 'pending'
    AND NOT i."toOrganization"
    AND NOT EXISTS (SELECT 1 FROM "invitation_grant" g WHERE g."invitationId" = i."id");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "invitation_grant_last_removed"
AFTER DELETE ON "invitation_grant"
FOR EACH ROW EXECUTE FUNCTION "invitation_cancel_without_grants"();
