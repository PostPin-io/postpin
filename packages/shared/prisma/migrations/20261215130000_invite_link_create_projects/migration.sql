-- "Can create projects" per invite link, like per e-mail invitation. Links into the organization
-- gave it to everyone who joined so far, so they keep doing that until someone switches it off.
-- Project and timeline links give access there only.

ALTER TABLE "invite_link" ADD COLUMN "canCreateProjects" BOOLEAN NOT NULL DEFAULT false;
UPDATE "invite_link" SET "canCreateProjects" = true
WHERE "projectId" IS NULL AND "timelineId" IS NULL;
