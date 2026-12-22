-- CreateEnum
CREATE TYPE "ChannelPerformanceReportStatus" AS ENUM ('PENDING', 'READY', 'FAILED');

-- AlterTable
ALTER TABLE "ChannelAnalyticsSyncState" ADD COLUMN     "requestedWindowDays" INTEGER;

-- CreateTable
CREATE TABLE "ChannelAnalyticsPost" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "externalPostId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "url" TEXT,
    "content" TEXT,
    "media" JSONB,
    "hasLink" BOOLEAN NOT NULL DEFAULT false,
    "quotedExternalPostId" TEXT,
    "metrics" JSONB,
    "metricsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelAnalyticsPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelPerformanceReport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "windowDays" INTEGER NOT NULL,
    "status" "ChannelPerformanceReportStatus" NOT NULL DEFAULT 'PENDING',
    "model" TEXT NOT NULL,
    "snapshotAt" TIMESTAMP(3),
    "input" JSONB,
    "report" JSONB,
    "error" TEXT,
    "requestedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelPerformanceReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChannelAnalyticsPost_integrationId_publishedAt_idx" ON "ChannelAnalyticsPost"("integrationId", "publishedAt");

-- CreateIndex
CREATE INDEX "ChannelAnalyticsPost_organizationId_idx" ON "ChannelAnalyticsPost"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelAnalyticsPost_integrationId_externalPostId_key" ON "ChannelAnalyticsPost"("integrationId", "externalPostId");

-- CreateIndex
CREATE INDEX "ChannelPerformanceReport_integrationId_windowDays_createdAt_idx" ON "ChannelPerformanceReport"("integrationId", "windowDays", "createdAt");

-- CreateIndex
CREATE INDEX "ChannelPerformanceReport_organizationId_idx" ON "ChannelPerformanceReport"("organizationId");

-- AddForeignKey
ALTER TABLE "ChannelAnalyticsPost" ADD CONSTRAINT "ChannelAnalyticsPost_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelAnalyticsPost" ADD CONSTRAINT "ChannelAnalyticsPost_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelPerformanceReport" ADD CONSTRAINT "ChannelPerformanceReport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelPerformanceReport" ADD CONSTRAINT "ChannelPerformanceReport_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

