-- CreateTable
CREATE TABLE "BbtIcnSequence" (
    "id" TEXT NOT NULL,
    "sequenceKey" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "nextValue" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BbtIcnSequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ErpOrder" (
    "id" TEXT NOT NULL,
    "salesContractId" TEXT NOT NULL,
    "contractRevisionId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "poRevisionId" TEXT NOT NULL,
    "orderMode" TEXT NOT NULL,
    "numberingSource" TEXT,
    "icn" TEXT,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_MANAGEMENT_ACTIVATION',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "sellerEntity" TEXT NOT NULL,
    "buyerEntity" TEXT NOT NULL,
    "invoicingEntity" TEXT NOT NULL,
    "remitterEntity" TEXT NOT NULL,
    "consignee" TEXT NOT NULL,
    "notifyParty" TEXT NOT NULL,
    "ultimateCustomer" TEXT,
    "paymentMethod" TEXT NOT NULL,
    "paymentClearanceStatus" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "approvedIncoterm" TEXT,
    "shipmentSchedule" TEXT,
    "financialExceptionIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "exceptionConditionAcknowledgements" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bulkProductionBlocked" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedById" TEXT,
    "activatedAt" TIMESTAMP(3),
    "activationReason" TEXT,
    "activationEvidence" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "ErpOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ErpOrderLine" (
    "id" TEXT NOT NULL,
    "erpOrderId" TEXT NOT NULL,
    "purchaseOrderLineId" TEXT NOT NULL,
    "salesContractLineId" TEXT NOT NULL,
    "inquiryId" TEXT NOT NULL,
    "lineNumber" TEXT NOT NULL,
    "skuReference" TEXT NOT NULL,
    "b3SnapshotId" TEXT,
    "b3Revision" INTEGER,
    "b4SnapshotId" TEXT,
    "b4Revision" INTEGER,
    "approvedSampleId" TEXT NOT NULL,
    "approvedSampleRevision" INTEGER NOT NULL,
    "sampleStorageLocation" TEXT NOT NULL,
    "contractOrderedQuantity" DECIMAL(38,12) NOT NULL,
    "quantityUnit" TEXT NOT NULL,
    "minusTolerancePercent" DECIMAL(9,6) NOT NULL,
    "plusTolerancePercent" DECIMAL(9,6) NOT NULL,
    "toleranceEvidenceReference" TEXT NOT NULL,
    "minimumShipmentQuantity" DECIMAL(38,12) NOT NULL,
    "maximumShipmentQuantity" DECIMAL(38,12) NOT NULL,
    "managementShipmentTarget" DECIMAL(38,12) NOT NULL,
    "internalProductionAllowance" DECIMAL(38,12) NOT NULL,
    "productionAllowanceUnit" TEXT NOT NULL,
    "bomProductionBasisQuantity" DECIMAL(38,12) NOT NULL,
    "bomProductionBasisUnit" TEXT NOT NULL,
    "approvedUnitPrice" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "incoterm" TEXT,
    "deliveryDate" TIMESTAMP(3),

    CONSTRAINT "ErpOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BbtIcnSequence_sequenceKey_key" ON "BbtIcnSequence"("sequenceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ErpOrder_icn_key" ON "ErpOrder"("icn");

-- CreateIndex
CREATE INDEX "ErpOrder_status_createdAt_idx" ON "ErpOrder"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ErpOrder_purchaseOrderId_poRevisionId_idx" ON "ErpOrder"("purchaseOrderId", "poRevisionId");

-- CreateIndex
CREATE INDEX "ErpOrderLine_inquiryId_idx" ON "ErpOrderLine"("inquiryId");

-- CreateIndex
CREATE UNIQUE INDEX "ErpOrderLine_erpOrderId_lineNumber_key" ON "ErpOrderLine"("erpOrderId", "lineNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ErpOrderLine_erpOrderId_purchaseOrderLineId_key" ON "ErpOrderLine"("erpOrderId", "purchaseOrderLineId");

-- AddForeignKey
ALTER TABLE "ErpOrder" ADD CONSTRAINT "ErpOrder_salesContractId_fkey" FOREIGN KEY ("salesContractId") REFERENCES "SalesContract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErpOrder" ADD CONSTRAINT "ErpOrder_contractRevisionId_fkey" FOREIGN KEY ("contractRevisionId") REFERENCES "SalesContractRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErpOrder" ADD CONSTRAINT "ErpOrder_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErpOrder" ADD CONSTRAINT "ErpOrder_poRevisionId_fkey" FOREIGN KEY ("poRevisionId") REFERENCES "PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErpOrderLine" ADD CONSTRAINT "ErpOrderLine_erpOrderId_fkey" FOREIGN KEY ("erpOrderId") REFERENCES "ErpOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErpOrderLine" ADD CONSTRAINT "ErpOrderLine_purchaseOrderLineId_fkey" FOREIGN KEY ("purchaseOrderLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErpOrderLine" ADD CONSTRAINT "ErpOrderLine_salesContractLineId_fkey" FOREIGN KEY ("salesContractLineId") REFERENCES "SalesContractLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErpOrderLine" ADD CONSTRAINT "ErpOrderLine_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
