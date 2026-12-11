-- CreateTable
CREATE TABLE "PipelineQueueItemSkippedIntegration" (
    "pipelineQueueItemId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PipelineQueueItemSkippedIntegration_pkey" PRIMARY KEY ("pipelineQueueItemId","integrationId")
);

-- CreateIndex
CREATE INDEX "PipelineQueueItemSkippedIntegration_integrationId_pipelineQ_idx" ON "PipelineQueueItemSkippedIntegration"("integrationId", "pipelineQueueItemId");

-- AddForeignKey
ALTER TABLE "PipelineQueueItemSkippedIntegration" ADD CONSTRAINT "PipelineQueueItemSkippedIntegration_pipelineQueueItemId_fkey" FOREIGN KEY ("pipelineQueueItemId") REFERENCES "PipelineQueueItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineQueueItemSkippedIntegration" ADD CONSTRAINT "PipelineQueueItemSkippedIntegration_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

