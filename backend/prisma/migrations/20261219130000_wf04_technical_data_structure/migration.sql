BEGIN;

ALTER TABLE "FeasibilityAssessment" ADD COLUMN "quantityBasis" JSONB;

ALTER TABLE "FeasibilityArticle"
  ADD COLUMN "finishedWeightBasis" JSONB,
  ADD COLUMN "dimensions" JSONB,
  ADD COLUMN "accessories" JSONB,
  ADD COLUMN "feasibilityDetails" JSONB,
  ADD COLUMN "b3SnapshotId" TEXT,
  ADD COLUMN "b3Revision" INTEGER,
  ADD COLUMN "b4SnapshotId" TEXT,
  ADD COLUMN "b4Revision" INTEGER,
  ADD CONSTRAINT "FeasibilityArticle_b3SnapshotId_fkey" FOREIGN KEY ("b3SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "FeasibilityArticle_b4SnapshotId_fkey" FOREIGN KEY ("b4SnapshotId") REFERENCES "TechnicalSpecificationSnapshotReference"("snapshotId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "feasibility_b3_snapshot_revision_pair" CHECK (("b3SnapshotId" IS NULL) = ("b3Revision" IS NULL)),
  ADD CONSTRAINT "feasibility_b4_snapshot_revision_pair" CHECK (("b4SnapshotId" IS NULL) = ("b4Revision" IS NULL));

ALTER TABLE "FeasibilityMaterial"
  ADD COLUMN "specificationDetails" JSONB,
  ADD COLUMN "lossAdjustments" JSONB,
  ADD COLUMN "processingMinimum" JSONB;

ALTER TABLE "FeasibilityProcess"
  ADD COLUMN "routeType" TEXT,
  ADD COLUMN "sourceReference" TEXT,
  ADD COLUMN "isVerified" BOOLEAN NOT NULL DEFAULT FALSE;

COMMIT;
