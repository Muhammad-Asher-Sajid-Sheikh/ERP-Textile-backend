CREATE TABLE "TechnicalSpecificationSnapshotReference" (
  "id" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "subjectType" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "specClass" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "productFamily" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TechnicalSpecificationSnapshotReference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TechnicalSpecificationSnapshotReference_snapshotId_key" ON "TechnicalSpecificationSnapshotReference"("snapshotId");
CREATE UNIQUE INDEX "TechnicalSpecificationSnapshotReference_subjectType_subjectId_specClass_revision_key" ON "TechnicalSpecificationSnapshotReference"("subjectType", "subjectId", "specClass", "revision");
CREATE INDEX "TechnicalSpecificationSnapshotReference_subjectType_subjectId_idx" ON "TechnicalSpecificationSnapshotReference"("subjectType", "subjectId");

ALTER TABLE "SampleDevelopmentRequestVersion"
  ADD CONSTRAINT "SampleDevelopmentRequestVersion_b3SnapshotId_fkey" FOREIGN KEY ("b3SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "SampleDevelopmentRequestVersion_b4SnapshotId_fkey" FOREIGN KEY ("b4SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DevelopmentSample"
  ADD CONSTRAINT "DevelopmentSample_b3SnapshotId_fkey" FOREIGN KEY ("b3SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "DevelopmentSample_b4SnapshotId_fkey" FOREIGN KEY ("b4SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrderLine"
  ADD CONSTRAINT "PurchaseOrderLine_b3SnapshotId_fkey" FOREIGN KEY ("b3SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PurchaseOrderLine_b4SnapshotId_fkey" FOREIGN KEY ("b4SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE;
