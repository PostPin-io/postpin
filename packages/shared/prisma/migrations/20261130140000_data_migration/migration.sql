-- CreateTable
CREATE TABLE "data_migration" (
    "name" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "data_migration_pkey" PRIMARY KEY ("name")
);
