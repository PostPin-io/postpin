-- CreateEnum
CREATE TYPE "ClientTranscode" AS ENUM ('ALLOWED', 'DISABLED', 'REQUIRED');

-- CreateEnum
CREATE TYPE "ProcessingTaskStatus" AS ENUM ('PENDING', 'CLAIMED', 'LOCAL', 'RELEASED');

-- CreateEnum
CREATE TYPE "ProcessingStepStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');

-- AlterTable
ALTER TABLE "media" ADD COLUMN     "originalPending" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "organization" ADD COLUMN     "allowDesktopWorkers" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "clientTranscode" "ClientTranscode" NOT NULL DEFAULT 'ALLOWED';

-- CreateTable
CREATE TABLE "worker_key" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "organizationId" TEXT,
    "hash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "worker_key_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processing_worker" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyId" TEXT,
    "userId" TEXT,
    "organizationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "version" TEXT NOT NULL,
    "protocol" INTEGER NOT NULL,
    "platform" TEXT NOT NULL,
    "steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "encoders" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "concurrency" INTEGER NOT NULL DEFAULT 1,
    "diagnostics" JSONB,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "stopped" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processing_worker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processing_task" (
    "id" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "status" "ProcessingTaskStatus" NOT NULL,
    "workerId" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "pendingSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "processing_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processing_step" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "jobKey" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "outputs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "ProcessingStepStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "error" TEXT,
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "processing_step_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "worker_key_hash_key" ON "worker_key"("hash");

-- CreateIndex
CREATE INDEX "worker_key_organizationId_idx" ON "worker_key"("organizationId");

-- CreateIndex
CREATE INDEX "processing_worker_keyId_idx" ON "processing_worker"("keyId");

-- CreateIndex
CREATE INDEX "processing_worker_userId_idx" ON "processing_worker"("userId");

-- CreateIndex
CREATE INDEX "processing_worker_lastSeenAt_idx" ON "processing_worker"("lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "processing_task_mediaId_key" ON "processing_task"("mediaId");

-- CreateIndex
CREATE INDEX "processing_task_status_organizationId_idx" ON "processing_task"("status", "organizationId");

-- CreateIndex
CREATE INDEX "processing_task_workerId_idx" ON "processing_task"("workerId");

-- CreateIndex
CREATE UNIQUE INDEX "processing_step_taskId_jobKey_key" ON "processing_step"("taskId", "jobKey");

-- AddForeignKey
ALTER TABLE "worker_key" ADD CONSTRAINT "worker_key_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_key" ADD CONSTRAINT "worker_key_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_worker" ADD CONSTRAINT "processing_worker_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "worker_key"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_worker" ADD CONSTRAINT "processing_worker_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_task" ADD CONSTRAINT "processing_task_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_task" ADD CONSTRAINT "processing_task_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "processing_worker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_step" ADD CONSTRAINT "processing_step_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "processing_task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

