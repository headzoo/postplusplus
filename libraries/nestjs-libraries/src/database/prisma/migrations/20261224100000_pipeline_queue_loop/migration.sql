-- AlterTable
ALTER TABLE "Pipeline" ADD COLUMN "loopStartedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PipelineQueueItem" ADD COLUMN "loopedAt" TIMESTAMP(3);
