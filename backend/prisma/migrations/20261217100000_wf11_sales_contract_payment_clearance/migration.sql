-- CreateTable
CREATE TABLE "SalesContract" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "currentRevision" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesContract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesContractRevision" (
    "id" TEXT NOT NULL,
    "salesContractId" TEXT NOT NULL,
    "poRevisionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "sellerEntity" TEXT NOT NULL,
    "buyerEntity" TEXT NOT NULL,
    "invoicingEntity" TEXT,
    "remitterEntity" TEXT,
    "remitterRelationship" TEXT,
    "consignee" TEXT,
    "notifyParty" TEXT,
    "ultimateCustomer" TEXT,
    "paymentMethod" TEXT NOT NULL,
    "paymentTermsVerifiedById" TEXT,
    "paymentTermsVerifiedAt" TIMESTAMP(3),
    "paymentTermsEvidence" TEXT,
    "currency" TEXT NOT NULL,
    "totalValue" DECIMAL(38,12) NOT NULL,
    "documentedTotalValue" DECIMAL(38,12),
    "incoterm" TEXT,
    "shipmentSchedule" TEXT,
    "packingTerms" TEXT,
    "testingTerms" TEXT,
    "documentTerms" TEXT,
    "bankDetails" TEXT,
    "sampleReference" TEXT,
    "specialConditions" TEXT,
    "signedCopyRequired" BOOLEAN NOT NULL DEFAULT false,
    "contractNumber" TEXT,
    "issuerEntity" TEXT,
    "acceptanceBasis" TEXT,
    "issuedAt" TIMESTAMP(3),
    "issuedEvidence" TEXT,
    "issuedAttachmentBytes" BYTEA,
    "issuedAttachmentSha256" TEXT,
    "issuedFilename" TEXT,
    "issuedMediaType" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "acceptedEvidence" TEXT,
    "acceptedAttachmentBytes" BYTEA,
    "acceptedAttachmentSha256" TEXT,
    "acceptedFilename" TEXT,
    "acceptedMediaType" TEXT,
    "objectionRecorded" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesContractRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesContractLine" (
    "id" TEXT NOT NULL,
    "contractRevisionId" TEXT NOT NULL,
    "purchaseOrderLineId" TEXT NOT NULL,
    "developmentSampleId" TEXT,
    "sampleRevision" INTEGER,
    "lineNumber" TEXT NOT NULL,
    "skuReference" TEXT,
    "b3SnapshotId" TEXT,
    "b4SnapshotId" TEXT,
    "quantity" DECIMAL(38,12) NOT NULL,
    "quantityUnit" TEXT NOT NULL,
    "quantityTolerance" TEXT,
    "promisedDeliveryDate" TIMESTAMP(3),
    "unitPrice" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "incoterm" TEXT,
    "shipmentSchedule" TEXT,
    "packingTerms" TEXT,
    "testingTerms" TEXT,
    "sampleReference" TEXT,

    CONSTRAINT "SalesContractLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesContractDiscrepancy" (
    "id" TEXT NOT NULL,
    "contractRevisionId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "poValue" TEXT,
    "contractValue" TEXT,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesContractDiscrepancy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentMilestone" (
    "id" TEXT NOT NULL,
    "contractRevisionId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "percentage" DECIMAL(9,6),
    "amount" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "dueEvent" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3),
    "requiredForActivation" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'PAYMENT_EXPECTED',

    CONSTRAINT "PaymentMilestone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAdvice" (
    "id" TEXT NOT NULL,
    "milestoneId" TEXT NOT NULL,
    "amount" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "remitterEntity" TEXT NOT NULL,
    "remitterRelationship" TEXT,
    "customerInstructionReference" TEXT,
    "remitterApprovedById" TEXT,
    "remitterApprovedAt" TIMESTAMP(3),
    "complianceReviewReference" TEXT,
    "bankAccount" TEXT,
    "paymentReference" TEXT NOT NULL,
    "adviceDate" TIMESTAMP(3),
    "evidenceReference" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CUSTOMER_ADVICE_RECEIVED',
    "receivedById" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentAdvice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentCredit" (
    "id" TEXT NOT NULL,
    "adviceId" TEXT NOT NULL,
    "creditedAmount" DECIMAL(38,12) NOT NULL,
    "allocatedAmount" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "bankAccount" TEXT NOT NULL,
    "bankReference" TEXT NOT NULL,
    "creditedAt" TIMESTAMP(3) NOT NULL,
    "verifiedById" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "allocationReference" TEXT NOT NULL,

    CONSTRAINT "PaymentCredit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesContractFollowup" (
    "id" TEXT NOT NULL,
    "contractRevisionId" TEXT NOT NULL,
    "contactedAt" TIMESTAMP(3) NOT NULL,
    "channel" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "nextFollowupAt" TIMESTAMP(3),
    "note" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesContractFollowup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialException" (
    "id" TEXT NOT NULL,
    "contractRevisionId" TEXT NOT NULL,
    "amountAtRisk" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "affectedMilestone" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "conditions" TEXT[],
    "reason" TEXT NOT NULL,
    "reviewAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revocationReason" TEXT,

    CONSTRAINT "FinancialException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalesContract_purchaseOrderId_key" ON "SalesContract"("purchaseOrderId");

-- CreateIndex
CREATE INDEX "SalesContract_status_createdAt_idx" ON "SalesContract"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SalesContractRevision_poRevisionId_status_idx" ON "SalesContractRevision"("poRevisionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SalesContractRevision_salesContractId_revision_key" ON "SalesContractRevision"("salesContractId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "SalesContractRevision_issuerEntity_contractNumber_key" ON "SalesContractRevision"("issuerEntity", "contractNumber");

-- CreateIndex
CREATE INDEX "SalesContractLine_purchaseOrderLineId_idx" ON "SalesContractLine"("purchaseOrderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "SalesContractLine_contractRevisionId_lineNumber_key" ON "SalesContractLine"("contractRevisionId", "lineNumber");

-- CreateIndex
CREATE INDEX "SalesContractDiscrepancy_contractRevisionId_status_idx" ON "SalesContractDiscrepancy"("contractRevisionId", "status");

-- CreateIndex
CREATE INDEX "PaymentMilestone_status_dueDate_idx" ON "PaymentMilestone"("status", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentMilestone_contractRevisionId_sequence_key" ON "PaymentMilestone"("contractRevisionId", "sequence");

-- CreateIndex
CREATE INDEX "PaymentAdvice_milestoneId_status_idx" ON "PaymentAdvice"("milestoneId", "status");

-- CreateIndex
CREATE INDEX "PaymentCredit_adviceId_verifiedAt_idx" ON "PaymentCredit"("adviceId", "verifiedAt");

-- CreateIndex
CREATE INDEX "SalesContractFollowup_contractRevisionId_contactedAt_idx" ON "SalesContractFollowup"("contractRevisionId", "contactedAt");

-- CreateIndex
CREATE INDEX "FinancialException_contractRevisionId_status_expiresAt_idx" ON "FinancialException"("contractRevisionId", "status", "expiresAt");

-- AddForeignKey
ALTER TABLE "SalesContract" ADD CONSTRAINT "SalesContract_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesContractRevision" ADD CONSTRAINT "SalesContractRevision_salesContractId_fkey" FOREIGN KEY ("salesContractId") REFERENCES "SalesContract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesContractRevision" ADD CONSTRAINT "SalesContractRevision_poRevisionId_fkey" FOREIGN KEY ("poRevisionId") REFERENCES "PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesContractLine" ADD CONSTRAINT "SalesContractLine_contractRevisionId_fkey" FOREIGN KEY ("contractRevisionId") REFERENCES "SalesContractRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesContractLine" ADD CONSTRAINT "SalesContractLine_purchaseOrderLineId_fkey" FOREIGN KEY ("purchaseOrderLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesContractLine" ADD CONSTRAINT "SalesContractLine_developmentSampleId_fkey" FOREIGN KEY ("developmentSampleId") REFERENCES "DevelopmentSample"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesContractDiscrepancy" ADD CONSTRAINT "SalesContractDiscrepancy_contractRevisionId_fkey" FOREIGN KEY ("contractRevisionId") REFERENCES "SalesContractRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentMilestone" ADD CONSTRAINT "PaymentMilestone_contractRevisionId_fkey" FOREIGN KEY ("contractRevisionId") REFERENCES "SalesContractRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAdvice" ADD CONSTRAINT "PaymentAdvice_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "PaymentMilestone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentCredit" ADD CONSTRAINT "PaymentCredit_adviceId_fkey" FOREIGN KEY ("adviceId") REFERENCES "PaymentAdvice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesContractFollowup" ADD CONSTRAINT "SalesContractFollowup_contractRevisionId_fkey" FOREIGN KEY ("contractRevisionId") REFERENCES "SalesContractRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialException" ADD CONSTRAINT "FinancialException_contractRevisionId_fkey" FOREIGN KEY ("contractRevisionId") REFERENCES "SalesContractRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
