-- CreateEnum
CREATE TYPE "Wf14GateStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'SUPERSEDED', 'REVIEW_REQUIRED');

-- CreateTable
CREATE TABLE "Wf14GateA" (
    "id" TEXT NOT NULL,
    "erpOrderLineId" TEXT NOT NULL,
    "bomVersionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "Wf14GateStatus" NOT NULL DEFAULT 'PENDING',
    "lotReference" TEXT NOT NULL,
    "stageScope" TEXT[],
    "maximumOutputQuantity" DECIMAL(38,12) NOT NULL,
    "outputUnit" TEXT NOT NULL,
    "maximumMaterialCost" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "conditions" TEXT[],
    "proposalReason" TEXT NOT NULL,
    "proposedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wf14GateA_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wf14GateAMaterialLimit" (
    "id" TEXT NOT NULL,
    "gateAId" TEXT NOT NULL,
    "bomMaterialId" TEXT NOT NULL,
    "maximumQuantity" DECIMAL(38,12) NOT NULL,
    "quantityUnit" TEXT NOT NULL,

    CONSTRAINT "Wf14GateAMaterialLimit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wf14GateAActivity" (
    "id" TEXT NOT NULL,
    "gateAId" TEXT NOT NULL,
    "activityType" TEXT NOT NULL,
    "stageCode" TEXT NOT NULL,
    "materialId" TEXT,
    "quantity" DECIMAL(38,12) NOT NULL,
    "quantityUnit" TEXT NOT NULL,
    "externalTransactionRef" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wf14GateAActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wf14GateB" (
    "id" TEXT NOT NULL,
    "erpOrderLineId" TEXT NOT NULL,
    "bomVersionId" TEXT NOT NULL,
    "gateAId" TEXT NOT NULL,
    "ppsId" TEXT NOT NULL,
    "status" "Wf14GateStatus" NOT NULL DEFAULT 'PENDING',
    "bulkConditionsEvidence" TEXT[],
    "physicalManufactureEvidence" TEXT[],
    "customerSubmissionRequired" BOOLEAN NOT NULL,
    "customerDisposition" TEXT NOT NULL,
    "customerEvidence" TEXT,
    "physicalManufactureConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "internalQaDisposition" TEXT NOT NULL DEFAULT 'PENDING',
    "qaReviewerId" TEXT,
    "qaReviewedAt" TIMESTAMP(3),
    "retainedSampleLocation" TEXT,
    "hardHold" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wf14GateB_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wf14GateBCustomerResponse" (
    "id" TEXT NOT NULL,
    "gateBId" TEXT NOT NULL,
    "disposition" TEXT NOT NULL,
    "evidenceReference" TEXT NOT NULL,
    "responseAt" TIMESTAMP(3) NOT NULL,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wf14GateBCustomerResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wf14GateBTest" (
    "id" TEXT NOT NULL,
    "gateBId" TEXT NOT NULL,
    "testCode" TEXT NOT NULL,
    "methodReference" TEXT NOT NULL,
    "customerLimitReference" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "critical" BOOLEAN NOT NULL,
    "result" TEXT NOT NULL,
    "evidenceReference" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wf14GateBTest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wf14GateC" (
    "id" TEXT NOT NULL,
    "erpOrderLineId" TEXT NOT NULL,
    "bomVersionId" TEXT NOT NULL,
    "gateBId" TEXT NOT NULL,
    "status" "Wf14GateStatus" NOT NULL DEFAULT 'PENDING',
    "lotReference" TEXT NOT NULL,
    "stageScope" TEXT[],
    "maximumOutputQuantity" DECIMAL(38,12) NOT NULL,
    "outputUnit" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "ppcConfirmedById" TEXT,
    "ppcConfirmedAt" TIMESTAMP(3),
    "qaConfirmedById" TEXT,
    "qaConfirmedAt" TIMESTAMP(3),
    "merchandisingConfirmedById" TEXT,
    "merchandisingConfirmedAt" TIMESTAMP(3),
    "pdScmConfirmedById" TEXT,
    "pdScmConfirmedAt" TIMESTAMP(3),
    "managementApprovedById" TEXT,
    "managementApprovedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "releaseConditions" TEXT[],
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wf14GateC_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Wf14GateA_erpOrderLineId_status_expiresAt_idx" ON "Wf14GateA"("erpOrderLineId", "status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Wf14GateA_erpOrderLineId_revision_key" ON "Wf14GateA"("erpOrderLineId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "Wf14GateAMaterialLimit_gateAId_bomMaterialId_key" ON "Wf14GateAMaterialLimit"("gateAId", "bomMaterialId");

-- CreateIndex
CREATE INDEX "Wf14GateAActivity_gateAId_activityType_materialId_idx" ON "Wf14GateAActivity"("gateAId", "activityType", "materialId");

-- CreateIndex
CREATE UNIQUE INDEX "Wf14GateAActivity_activityType_externalTransactionRef_key" ON "Wf14GateAActivity"("activityType", "externalTransactionRef");

-- CreateIndex
CREATE INDEX "Wf14GateB_erpOrderLineId_status_idx" ON "Wf14GateB"("erpOrderLineId", "status");

-- CreateIndex
CREATE INDEX "Wf14GateBCustomerResponse_gateBId_recordedAt_idx" ON "Wf14GateBCustomerResponse"("gateBId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Wf14GateBTest_gateBId_testCode_key" ON "Wf14GateBTest"("gateBId", "testCode");

-- CreateIndex
CREATE INDEX "Wf14GateC_erpOrderLineId_status_expiresAt_idx" ON "Wf14GateC"("erpOrderLineId", "status", "expiresAt");

-- AddForeignKey
ALTER TABLE "Wf14GateA" ADD CONSTRAINT "Wf14GateA_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateA" ADD CONSTRAINT "Wf14GateA_bomVersionId_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateAMaterialLimit" ADD CONSTRAINT "Wf14GateAMaterialLimit_gateAId_fkey" FOREIGN KEY ("gateAId") REFERENCES "Wf14GateA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateAActivity" ADD CONSTRAINT "Wf14GateAActivity_gateAId_fkey" FOREIGN KEY ("gateAId") REFERENCES "Wf14GateA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateB" ADD CONSTRAINT "Wf14GateB_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateB" ADD CONSTRAINT "Wf14GateB_bomVersionId_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateB" ADD CONSTRAINT "Wf14GateB_gateAId_fkey" FOREIGN KEY ("gateAId") REFERENCES "Wf14GateA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateB" ADD CONSTRAINT "Wf14GateB_ppsId_fkey" FOREIGN KEY ("ppsId") REFERENCES "pre_production_samples"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateBCustomerResponse" ADD CONSTRAINT "Wf14GateBCustomerResponse_gateBId_fkey" FOREIGN KEY ("gateBId") REFERENCES "Wf14GateB"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateBTest" ADD CONSTRAINT "Wf14GateBTest_gateBId_fkey" FOREIGN KEY ("gateBId") REFERENCES "Wf14GateB"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateC" ADD CONSTRAINT "Wf14GateC_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateC" ADD CONSTRAINT "Wf14GateC_bomVersionId_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "OrderSpecificBomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wf14GateC" ADD CONSTRAINT "Wf14GateC_gateBId_fkey" FOREIGN KEY ("gateBId") REFERENCES "Wf14GateB"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
