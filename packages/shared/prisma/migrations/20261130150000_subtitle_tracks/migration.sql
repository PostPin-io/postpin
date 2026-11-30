-- CreateTable
CREATE TABLE "subtitle_track" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cues" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "exportId" TEXT NOT NULL,

    CONSTRAINT "subtitle_track_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subtitle_track_exportId_idx" ON "subtitle_track"("exportId");

-- AddForeignKey
ALTER TABLE "subtitle_track" ADD CONSTRAINT "subtitle_track_exportId_fkey" FOREIGN KEY ("exportId") REFERENCES "export"("id") ON DELETE CASCADE ON UPDATE CASCADE;
