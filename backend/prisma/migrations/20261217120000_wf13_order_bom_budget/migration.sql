CREATE TYPE "OrderBomVersionStatus" AS ENUM ('DRAFT','PENDING_TECHNICAL_VALIDATION','PENDING_MERCHANDISE_SPECIFICATION_CONFIRMATION','PENDING_FINANCIAL_REVIEW','PENDING_MANAGEMENT_APPROVAL','APPROVED','SUPERSEDED','REJECTED');
CREATE TYPE "BomInventoryCustodyClass" AS ENUM ('CONSUMED','PHYSICALLY_ISSUED_UNCONSUMED','USABLE_STORES','VERIFIED_VENDOR_HELD','RECEIVED_QUARANTINE','REJECTED_OR_RETURNED','RECEIVED_ACCEPTED','FIRM_UNRECEIVED_PURCHASE');

CREATE TABLE "OrderSpecificBomVersion" (
  "id" TEXT NOT NULL, "erpOrderLineId" TEXT NOT NULL, "version" INTEGER NOT NULL,
  "status" "OrderBomVersionStatus" NOT NULL DEFAULT 'DRAFT', "revisionType" TEXT NOT NULL,
  "revisionReason" TEXT, "productionBasisQuantity" DECIMAL(38,12) NOT NULL, "productionBasisUnit" TEXT NOT NULL,
  "b3SnapshotId" TEXT, "b3Revision" INTEGER, "b4SnapshotId" TEXT, "b4Revision" INTEGER,
  "routeReference" TEXT NOT NULL, "specificationUnchanged" BOOLEAN NOT NULL DEFAULT TRUE,
  "sourceBomVersionId" TEXT, "estimatedMaterialCost" DECIMAL(38,12) NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL, "originalEcsMaterialCost" DECIMAL(38,12) NOT NULL, "varianceAmount" DECIMAL(38,12) NOT NULL,
  "budgetTolerancePercent" DECIMAL(9,6), "technicalReviewerId" TEXT, "technicalReviewedAt" TIMESTAMP(3),
  "merchandiseConfirmedById" TEXT, "merchandiseConfirmedAt" TIMESTAMP(3),
  "accountsReviewerId" TEXT, "accountsReviewedAt" TIMESTAMP(3), "approvedById" TEXT, "approvedAt" TIMESTAMP(3),
  "approvalScope" TEXT, "trialReleaseAuthorized" BOOLEAN NOT NULL DEFAULT FALSE, "trialReleaseRequested" BOOLEAN NOT NULL DEFAULT FALSE,
  "bulkReleaseAuthorized" BOOLEAN NOT NULL DEFAULT FALSE, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrderSpecificBomVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderSpecificBomVersion_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrderSpecificBomVersion_sourceBomVersionId_fkey" FOREIGN KEY ("sourceBomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OrderSpecificBomVersion_erpOrderLineId_version_key" ON "OrderSpecificBomVersion"("erpOrderLineId","version");
CREATE INDEX "OrderSpecificBomVersion_erpOrderLineId_status_idx" ON "OrderSpecificBomVersion"("erpOrderLineId","status");

CREATE TABLE "OrderBomRouteOperation" (
  "id" TEXT NOT NULL, "bomVersionId" TEXT NOT NULL, "sequence" INTEGER NOT NULL,
  "stageCode" TEXT NOT NULL, "operation" TEXT NOT NULL, "processReference" TEXT NOT NULL, "sourceReference" TEXT NOT NULL,
  CONSTRAINT "OrderBomRouteOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderBomRouteOperation_bomVersionId_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OrderBomRouteOperation_bomVersionId_sequence_key" ON "OrderBomRouteOperation"("bomVersionId","sequence");

CREATE TABLE "OrderSpecificBomMaterial" (
  "id" TEXT NOT NULL, "bomVersionId" TEXT NOT NULL, "ecsVersionId" TEXT NOT NULL, "ecsVersionNumber" INTEGER NOT NULL, "ecsRevision" INTEGER NOT NULL, "ecsArticleId" TEXT NOT NULL,
  "ecsCostItemId" TEXT NOT NULL, "quoteVersionId" TEXT NOT NULL, "quoteVersionNumber" INTEGER NOT NULL, "quoteRevision" INTEGER NOT NULL, "quoteArticleId" TEXT NOT NULL,
  "frozenQuotationUnitPrice" DECIMAL(38,12) NOT NULL, "frozenQuotationCurrency" TEXT NOT NULL,
  "componentRole" TEXT, "materialCategory" TEXT NOT NULL, "materialCode" TEXT NOT NULL, "materialName" TEXT NOT NULL, "specification" TEXT NOT NULL,
  "composition" TEXT, "yarnCountPly" TEXT, "color" TEXT, "sourceReference" TEXT NOT NULL,
  "quantityUnit" TEXT NOT NULL, "estimatedRatio" DECIMAL(38,12), "netRequirement" DECIMAL(38,12) NOT NULL,
  "lossInclusiveRequirement" DECIMAL(38,12) NOT NULL, "processLossPercent" DECIMAL(9,6),
  "allowanceQuantity" DECIMAL(38,12), "allowanceUnit" TEXT, "calculationBasis" TEXT NOT NULL,
  "calculationSource" TEXT NOT NULL, "includedUpstream" BOOLEAN NOT NULL DEFAULT FALSE,
  "frozenEcsUnitRate" DECIMAL(38,12) NOT NULL, "frozenEcsRateUnit" TEXT NOT NULL,
  "frozenEcsCurrency" TEXT NOT NULL, "budgetedCost" DECIMAL(38,12) NOT NULL,
  "estimatedFirstBatchRatio" DECIMAL(38,12),
  CONSTRAINT "OrderSpecificBomMaterial_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderSpecificBomMaterial_bomVersionId_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "OrderSpecificBomMaterial_bomVersionId_componentRole_idx" ON "OrderSpecificBomMaterial"("bomVersionId","componentRole");
CREATE INDEX "OrderSpecificBomMaterial_ecsCostItemId_idx" ON "OrderSpecificBomMaterial"("ecsCostItemId");

CREATE TABLE "OrderBomConsumptionBatch" (
  "id" TEXT NOT NULL, "bomVersionId" TEXT NOT NULL, "batchReference" TEXT NOT NULL,
  "controlledLotReference" TEXT NOT NULL, "greigeQuantity" DECIMAL(38,12) NOT NULL, "greigeUnit" TEXT NOT NULL,
  "estimatedVsActualSummary" TEXT NOT NULL, "remainingOrderImpact" TEXT NOT NULL, "financialEffect" TEXT NOT NULL,
  "reason" TEXT NOT NULL, "recordedById" TEXT NOT NULL, "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrderBomConsumptionBatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderBomConsumptionBatch_bomVersionId_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OrderBomConsumptionBatch_bomVersionId_batchReference_key" ON "OrderBomConsumptionBatch"("bomVersionId","batchReference");

CREATE TABLE "OrderBomBatchMaterialConsumption" (
  "id" TEXT NOT NULL, "batchId" TEXT NOT NULL, "materialId" TEXT NOT NULL,
  "actualConsumed" DECIMAL(38,12) NOT NULL, "quantityUnit" TEXT NOT NULL,
  "actualConsumptionRate" DECIMAL(38,12) NOT NULL, "revisedTotalRequirement" DECIMAL(38,12) NOT NULL,
  CONSTRAINT "OrderBomBatchMaterialConsumption_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderBomBatchMaterialConsumption_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "OrderBomConsumptionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrderBomBatchMaterialConsumption_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "OrderSpecificBomMaterial"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OrderBomBatchMaterialConsumption_batchId_materialId_key" ON "OrderBomBatchMaterialConsumption"("batchId","materialId");

CREATE TABLE "OrderBomCustodyRecord" (
  "id" TEXT NOT NULL, "snapshotRevision" INTEGER NOT NULL DEFAULT 1, "bomVersionId" TEXT NOT NULL, "materialId" TEXT NOT NULL,
  "custodyClass" "BomInventoryCustodyClass" NOT NULL, "quantity" DECIMAL(38,12) NOT NULL,
  "quantityUnit" TEXT NOT NULL, "sourceRef" TEXT NOT NULL, "verified" BOOLEAN NOT NULL DEFAULT FALSE,
  "verifiedById" TEXT, "verifiedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrderBomCustodyRecord_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderBomCustodyRecord_bomVersionId_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrderBomCustodyRecord_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "OrderSpecificBomMaterial"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OrderBomCustodyRecord_bomVersionId_snapshotRevision_materialId_custodyClass_key" ON "OrderBomCustodyRecord"("bomVersionId","snapshotRevision","materialId","custodyClass");
CREATE INDEX "OrderBomCustodyRecord_bomVersionId_materialId_custodyClass_idx" ON "OrderBomCustodyRecord"("bomVersionId","materialId","custodyClass");
