-- AlterTable
ALTER TABLE "PipelineQueueItem"
ADD COLUMN "intervalInDays" INTEGER,
ADD COLUMN "repeatAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "PipelineQueueItem_status_repeatAt_idx" ON "PipelineQueueItem"("status", "repeatAt");

-- CreateIndex
CREATE INDEX "PipelineQueueItem_intervalInDays_status_idx" ON "PipelineQueueItem"("intervalInDays", "status");
