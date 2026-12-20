ALTER TABLE "DevelopmentSample"
  ADD COLUMN "purpose" TEXT NOT NULL DEFAULT '',
  ADD CONSTRAINT "DevelopmentSample_sdarVersionId_fkey" FOREIGN KEY ("sdarVersionId") REFERENCES "SampleDevelopmentRequestVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "DevelopmentSampleMaterialTransaction" (
  "id" TEXT NOT NULL,
  "sampleId" TEXT NOT NULL,
  "transactionType" TEXT NOT NULL,
  "materialReference" TEXT NOT NULL,
  "specification" TEXT,
  "quantity" DECIMAL(38,12) NOT NULL,
  "unit" TEXT NOT NULL,
  "sourceReference" TEXT,
  "stageCode" TEXT,
  "recordedById" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DevelopmentSampleMaterialTransaction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DevelopmentSampleMaterialTransaction_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "DevelopmentSample"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "DevelopmentSampleMaterialTransaction_sampleId_recordedAt_idx" ON "DevelopmentSampleMaterialTransaction"("sampleId", "recordedAt");
