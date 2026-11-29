-- AlterEnum
ALTER TYPE "MarkerUndoAction" ADD VALUE 'RESOLVE';
ALTER TYPE "MarkerUndoAction" ADD VALUE 'REOPEN';

-- AlterTable
ALTER TABLE "marker" ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolvedByGuestId" TEXT,
ADD COLUMN     "resolvedById" TEXT;

-- CreateIndex
CREATE INDEX "marker_resolvedById_idx" ON "marker"("resolvedById");

-- CreateIndex
CREATE INDEX "marker_resolvedByGuestId_idx" ON "marker"("resolvedByGuestId");

-- AddForeignKey
ALTER TABLE "marker" ADD CONSTRAINT "marker_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marker" ADD CONSTRAINT "marker_resolvedByGuestId_fkey" FOREIGN KEY ("resolvedByGuestId") REFERENCES "share_guest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Prisma can't express CHECKs; it ignores them when diffing.
-- Closed by a member or a guest (both null once they're deleted), and only while closed.
ALTER TABLE "marker" ADD CONSTRAINT "marker_resolved_by_check"
  CHECK (num_nonnulls("resolvedById", "resolvedByGuestId") <= 1
    AND ("resolvedAt" IS NOT NULL OR num_nonnulls("resolvedById", "resolvedByGuestId") = 0));
