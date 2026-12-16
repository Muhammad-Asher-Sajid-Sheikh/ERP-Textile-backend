ALTER TABLE "pre_production_samples" ALTER COLUMN "rackId" DROP NOT NULL;
CREATE UNIQUE INDEX "pre_production_samples_icnNo_owiId_ppsVersion_key" ON "pre_production_samples"("icnNo", "owiId", "ppsVersion");

CREATE TABLE "PreProductionSampleRetention" (
  "id" TEXT NOT NULL,
  "ppsId" TEXT NOT NULL,
  "sampleCode" TEXT NOT NULL,
  "rackLocation" TEXT NOT NULL,
  "custodianId" TEXT NOT NULL,
  "markingNotes" TEXT,
  "photographRefs" TEXT[] NOT NULL,
  "retainedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "supersededReason" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PreProductionSampleRetention_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PreProductionSampleRetention_ppsId_fkey" FOREIGN KEY ("ppsId") REFERENCES "pre_production_samples"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PreProductionSampleRetention_rackLocation_isActive_idx" ON "PreProductionSampleRetention"("rackLocation", "isActive");
CREATE INDEX "PreProductionSampleRetention_ppsId_retainedAt_idx" ON "PreProductionSampleRetention"("ppsId", "retainedAt");
