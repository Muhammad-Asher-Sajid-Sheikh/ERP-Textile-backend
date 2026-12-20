CREATE TABLE "SampleDevelopmentRequest" (
  "id" TEXT NOT NULL,
  "requestNumber" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "currentVersion" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SampleDevelopmentRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SampleDevelopmentRequest_requestNumber_key" ON "SampleDevelopmentRequest"("requestNumber");
CREATE INDEX "SampleDevelopmentRequest_inquiryId_createdAt_idx" ON "SampleDevelopmentRequest"("inquiryId", "createdAt");

CREATE TABLE "SampleDevelopmentRequestVersion" (
  "id" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "ecsVersionId" TEXT,
  "quotationVersionId" TEXT,
  "commercialBasis" TEXT NOT NULL,
  "sampleType" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "productReference" TEXT NOT NULL,
  "specificationSnapshotId" TEXT,
  "b3SnapshotId" TEXT,
  "b4SnapshotId" TEXT,
  "designVersion" TEXT,
  "quantity" DECIMAL(38,12) NOT NULL,
  "quantityUnit" TEXT NOT NULL,
  "requiredDate" TIMESTAMP(3),
  "dispatchDestination" TEXT,
  "costCurrency" TEXT,
  "expectedMaterialCost" DECIMAL(38,12),
  "expectedServiceCost" DECIMAL(38,12),
  "expectedCourierCost" DECIMAL(38,12),
  "expectedOtherCost" DECIMAL(38,12),
  "costCeiling" DECIMAL(38,12),
  "payer" TEXT,
  "riskAssessment" TEXT,
  "managementDecision" TEXT,
  "managementDecisionById" TEXT,
  "managementDecisionAt" TIMESTAMP(3),
  "productionInputs" JSONB,
  "customerRequirements" JSONB,
  "dispatchControls" JSONB,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SampleDevelopmentRequestVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SampleDevelopmentRequestVersion_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SampleDevelopmentRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SampleDevelopmentRequestVersion_requestId_version_key" ON "SampleDevelopmentRequestVersion"("requestId", "version");
CREATE INDEX "SampleDevelopmentRequestVersion_inquiryId_status_idx" ON "SampleDevelopmentRequestVersion"("inquiryId", "status");
CREATE INDEX "SampleDevelopmentRequestVersion_ecsVersionId_idx" ON "SampleDevelopmentRequestVersion"("ecsVersionId");
CREATE INDEX "SampleDevelopmentRequestVersion_quotationVersionId_idx" ON "SampleDevelopmentRequestVersion"("quotationVersionId");

CREATE TABLE "DevelopmentSample" (
  "id" TEXT NOT NULL,
  "sampleNumber" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "sdarVersionId" TEXT NOT NULL,
  "sampleType" TEXT NOT NULL,
  "sampleRevision" INTEGER NOT NULL DEFAULT 1,
  "physicalSampleId" TEXT,
  "specificationId" TEXT,
  "b3SnapshotId" TEXT,
  "b4SnapshotId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PLANNED',
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "productionData" JSONB,
  "materialLedger" JSONB,
  "initialCostReview" JSONB,
  "finalCostReview" JSONB,
  "validation" JSONB,
  "counterSample" JSONB,
  "qaApprovalById" TEXT,
  "qaApprovedAt" TIMESTAMP(3),
  "dispatchData" JSONB,
  "customerOutcome" JSONB,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DevelopmentSample_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DevelopmentSample_sampleNumber_key" ON "DevelopmentSample"("sampleNumber");
CREATE UNIQUE INDEX "DevelopmentSample_sampleNumber_sampleRevision_key" ON "DevelopmentSample"("sampleNumber", "sampleRevision");
CREATE INDEX "DevelopmentSample_inquiryId_status_idx" ON "DevelopmentSample"("inquiryId", "status");
CREATE INDEX "DevelopmentSample_sdarVersionId_idx" ON "DevelopmentSample"("sdarVersionId");

CREATE TABLE "PurchaseOrder" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "buyerLegalEntity" TEXT,
  "poNumber" TEXT NOT NULL,
  "currentRevision" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'RECEIVED',
  "registeredById" TEXT NOT NULL,
  "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PurchaseOrder_customerId_poNumber_key" ON "PurchaseOrder"("customerId", "poNumber");
CREATE INDEX "PurchaseOrder_status_registeredAt_idx" ON "PurchaseOrder"("status", "registeredAt");

CREATE TABLE "PurchaseOrderRevision" (
  "id" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "poDate" TIMESTAMP(3),
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sourceChannel" TEXT NOT NULL,
  "originalDocument" TEXT,
  "attachmentRef" TEXT,
  "status" TEXT NOT NULL DEFAULT 'RECEIVED',
  "verification" JSONB,
  "discrepancies" JSONB,
  "managementDecision" JSONB,
  "supersededAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  CONSTRAINT "PurchaseOrderRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PurchaseOrderRevision_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PurchaseOrderRevision_purchaseOrderId_revision_key" ON "PurchaseOrderRevision"("purchaseOrderId", "revision");
CREATE INDEX "PurchaseOrderRevision_status_receivedAt_idx" ON "PurchaseOrderRevision"("status", "receivedAt");

CREATE TABLE "PurchaseOrderLine" (
  "id" TEXT NOT NULL,
  "poRevisionId" TEXT NOT NULL,
  "lineNumber" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "ecsVersionId" TEXT,
  "quotationVersionId" TEXT,
  "sdarVersionId" TEXT,
  "skuReference" TEXT,
  "specificationSnapshotId" TEXT,
  "b3SnapshotId" TEXT,
  "b4SnapshotId" TEXT,
  "quantity" DECIMAL(38,12) NOT NULL,
  "quantityUnit" TEXT NOT NULL,
  "unitPrice" DECIMAL(38,12),
  "currency" TEXT,
  "verification" JSONB,
  CONSTRAINT "PurchaseOrderLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PurchaseOrderLine_poRevisionId_fkey" FOREIGN KEY ("poRevisionId") REFERENCES "PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PurchaseOrderLine_poRevisionId_lineNumber_key" ON "PurchaseOrderLine"("poRevisionId", "lineNumber");
CREATE INDEX "PurchaseOrderLine_inquiryId_idx" ON "PurchaseOrderLine"("inquiryId");
