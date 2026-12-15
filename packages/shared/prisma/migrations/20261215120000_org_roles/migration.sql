-- The organization role says only what someone is in the organization: owner, admin or member.
-- What a member may do in a project, timeline or export is the role of their grant there
-- (grant_roles), so the organization role Reviewer goes. What it still decided moves:
--   - starting new projects → member.canCreateProjects (off for former reviewers)
--   - the ceiling on grant roles → their grants are set to what the ceiling let them use
-- Nobody gains or loses a right. docs/plans/access-list.md

CREATE TYPE "OrgRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- Members: reviewers become members who can't start projects
ALTER TABLE "member" ADD COLUMN "canCreateProjects" BOOLEAN NOT NULL DEFAULT false;
UPDATE "member" SET "canCreateProjects" = ("role" <> 'REVIEWER');

UPDATE "member_grant" g
SET "role" = 'REVIEWER'
FROM "member" m
WHERE m."id" = g."memberId" AND m."role" = 'REVIEWER' AND g."role" IN ('MANAGER', 'EDITOR');

ALTER TABLE "member"
  ALTER COLUMN "role" TYPE "OrgRole"
  USING (CASE WHEN "role" = 'REVIEWER' THEN 'MEMBER' ELSE "role"::text END)::"OrgRole";

-- Pending invitations: the same, applied when they join
ALTER TABLE "invitation" ADD COLUMN "canCreateProjects" BOOLEAN NOT NULL DEFAULT false;
UPDATE "invitation" SET "canCreateProjects" = ("role" <> 'REVIEWER');

UPDATE "invitation_grant" g
SET "role" = 'REVIEWER'
FROM "invitation" i
WHERE i."id" = g."invitationId" AND i."role" = 'REVIEWER' AND g."role" IN ('MANAGER', 'EDITOR');

ALTER TABLE "invitation"
  ALTER COLUMN "role" TYPE "OrgRole"
  USING (CASE WHEN "role" = 'REVIEWER' THEN 'MEMBER' ELSE "role"::text END)::"OrgRole";

-- Invite links: links into the organization are for the team (Admin, Member). A reviewer link
-- there would now let people start projects, so it goes. Project and timeline links carry the
-- role of the access they give, as before: a reviewer link reviews, a member link manages
DELETE FROM "invite_link"
WHERE "role" = 'REVIEWER' AND "projectId" IS NULL AND "timelineId" IS NULL;

ALTER TABLE "invite_link" ADD COLUMN "grantRole" "GrantRole";
UPDATE "invite_link"
SET "grantRole" = CASE WHEN "role" = 'REVIEWER' THEN 'REVIEWER'::"GrantRole" ELSE 'MANAGER'::"GrantRole" END
WHERE "projectId" IS NOT NULL OR "timelineId" IS NOT NULL;

DROP INDEX "invite_link_organizationId_role_projectId_timelineId_key";

ALTER TABLE "invite_link"
  ALTER COLUMN "role" TYPE "OrgRole"
  USING (CASE WHEN "role" = 'REVIEWER' THEN 'MEMBER' ELSE "role"::text END)::"OrgRole";

-- NULLS NOT DISTINCT (Postgres 15+), as before: org-level links have no target and no grant role
CREATE UNIQUE INDEX "invite_link_organizationId_role_grantRole_projectId_timelin_key"
  ON "invite_link"("organizationId", "role", "grantRole", "projectId", "timelineId") NULLS NOT DISTINCT;

DROP TYPE "Role";
