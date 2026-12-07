-- AlterEnum
ALTER TYPE "MarkerUndoAction" ADD VALUE 'SHARE';
ALTER TYPE "MarkerUndoAction" ADD VALUE 'UNSHARE';

-- AlterTable
ALTER TABLE "marker" ADD COLUMN     "shared" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
-- visibleToGuests defaults to false: every response written so far stays an internal note
ALTER TABLE "response" ADD COLUMN     "guestId" TEXT,
ADD COLUMN     "visibleToGuests" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "response_guestId_idx" ON "response"("guestId");

-- AddForeignKey
ALTER TABLE "response" ADD CONSTRAINT "response_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "share_guest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Prisma can't express CHECKs; it ignores them when diffing.
-- Written by a member or a guest (both null once they're deleted). A guest's response is visible
-- when written; it only turns internal when its marker goes to another export, whose guests are
-- others.
ALTER TABLE "response" ADD CONSTRAINT "response_author_check"
  CHECK (num_nonnulls("authorId", "guestId") <= 1);
