-- A role per grant: what someone may do in the project, timeline or export they were given
-- (Manager, Editor, Reviewer, Viewer). Their organization role stays the ceiling.
-- docs/plans/access-list.md

-- CreateEnum
CREATE TYPE "GrantRole" AS ENUM ('MANAGER', 'EDITOR', 'REVIEWER', 'VIEWER');

-- Existing grants keep what they allowed until now: members manage (add people, upload, edit),
-- reviewers review
ALTER TABLE "member_grant" ADD COLUMN "role" "GrantRole";
UPDATE "member_grant" g
SET "role" = CASE WHEN m."role" = 'REVIEWER' THEN 'REVIEWER'::"GrantRole" ELSE 'MANAGER'::"GrantRole" END
FROM "member" m
WHERE m."id" = g."memberId";
ALTER TABLE "member_grant" ALTER COLUMN "role" SET NOT NULL;

ALTER TABLE "invitation_grant" ADD COLUMN "role" "GrantRole";
UPDATE "invitation_grant" g
SET "role" = CASE WHEN i."role" = 'REVIEWER' THEN 'REVIEWER'::"GrantRole" ELSE 'MANAGER'::"GrantRole" END
FROM "invitation" i
WHERE i."id" = g."invitationId";
ALTER TABLE "invitation_grant" ALTER COLUMN "role" SET NOT NULL;
