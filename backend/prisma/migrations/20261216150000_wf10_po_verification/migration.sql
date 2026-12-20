ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'ACCOUNTS';

ALTER TABLE "PurchaseOrder"
  ADD CONSTRAINT "PurchaseOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PurchaseOrder_registeredById_fkey" FOREIGN KEY ("registeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrderRevision"
  ADD COLUMN "attachmentBytes" BYTEA,
  ADD COLUMN "attachmentSha256" TEXT,
  ADD COLUMN "filename" TEXT,
  ADD COLUMN "mediaType" TEXT,
  ADD COLUMN "amendmentReason" TEXT,
  ADD COLUMN "managementApprovedById" TEXT,
  ADD COLUMN "managementApprovedAt" TIMESTAMP(3),
  ADD COLUMN "managementDecisionReason" TEXT,
  ADD COLUMN "releaseConditions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "PurchaseOrderLine"
  ADD COLUMN "developmentSampleId" TEXT,
  ADD CONSTRAINT "PurchaseOrderLine_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PurchaseOrderLine_ecsVersionId_fkey" FOREIGN KEY ("ecsVersionId") REFERENCES "EcsVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PurchaseOrderLine_quotationVersionId_fkey" FOREIGN KEY ("quotationVersionId") REFERENCES "QuotationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PurchaseOrderLine_sdarVersionId_fkey" FOREIGN KEY ("sdarVersionId") REFERENCES "SampleDevelopmentRequestVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PurchaseOrderLine_developmentSampleId_fkey" FOREIGN KEY ("developmentSampleId") REFERENCES "DevelopmentSample"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PurchaseOrderVerification" (
  "id" TEXT NOT NULL,
  "poRevisionId" TEXT NOT NULL,
  "area" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "evidence" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "findings" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "verifiedById" TEXT NOT NULL,
  "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PurchaseOrderVerification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PurchaseOrderVerification_poRevisionId_fkey" FOREIGN KEY ("poRevisionId") REFERENCES "PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PurchaseOrderVerification_poRevisionId_area_key" ON "PurchaseOrderVerification"("poRevisionId", "area");
CREATE INDEX "PurchaseOrderVerification_area_outcome_idx" ON "PurchaseOrderVerification"("area", "outcome");

CREATE TABLE "PurchaseOrderDiscrepancy" (
  "id" TEXT NOT NULL,
  "poRevisionId" TEXT NOT NULL,
  "lineId" TEXT,
  "category" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "customerQuestion" TEXT,
  "customerQueryAt" TIMESTAMP(3),
  "customerResponseRef" TEXT,
  "customerResponseAt" TIMESTAMP(3),
  "resolution" TEXT,
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PurchaseOrderDiscrepancy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PurchaseOrderDiscrepancy_poRevisionId_fkey" FOREIGN KEY ("poRevisionId") REFERENCES "PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PurchaseOrderDiscrepancy_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PurchaseOrderDiscrepancy_poRevisionId_status_idx" ON "PurchaseOrderDiscrepancy"("poRevisionId", "status");
