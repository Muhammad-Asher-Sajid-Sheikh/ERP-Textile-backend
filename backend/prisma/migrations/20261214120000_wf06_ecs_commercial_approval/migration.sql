BEGIN;
-- CreateEnum
CREATE TYPE "EcsCommercialApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'APPROVED_WITH_CONDITIONS', 'REVISION_REQUIRED', 'REJECTED', 'MANAGEMENT_EXCEPTION');

-- CreateTable
CREATE TABLE "EcsCommercialApproval" (
    "id" TEXT NOT NULL,
    "ecsVersionId" TEXT NOT NULL,
    "ecsRevision" INTEGER NOT NULL,
    "status" "EcsCommercialApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "submittedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "managementNotes" TEXT,
    "submissionReason" TEXT NOT NULL,
    "submissionSnapshot" JSONB NOT NULL,
    "incoterm" TEXT NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "priceValidity" TIMESTAMP(3) NOT NULL,
    "deliveryBasis" TEXT NOT NULL,
    "samplingRiskDetails" JSONB NOT NULL,
    "sampleInvestment" DECIMAL(38,12) NOT NULL,
    "sampleInvestmentCurrency" TEXT NOT NULL,
    "workingCapitalExposure" DECIMAL(38,12),
    "workingCapitalCurrency" TEXT,
    "workingCapitalBasis" TEXT NOT NULL,
    "approvedCurrency" TEXT,
    "approvedCommercialTerms" JSONB,
    "approvedConditions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "exceptionScope" TEXT,
    "exceptionJustification" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EcsCommercialApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EcsCommercialApprovalArticle" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "ecsArticleId" TEXT NOT NULL,
    "proposedSellingPrice" DECIMAL(38,12),
    "approvedSellingPrice" DECIMAL(38,12) NOT NULL,
    "minimumNegotiationPrice" DECIMAL(38,12) NOT NULL,
    "maximumNegotiationPrice" DECIMAL(38,12) NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EcsCommercialApprovalArticle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EcsCommercialApprovalLimit" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "value" DECIMAL(38,12) NOT NULL,
    "unit" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "condition" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EcsCommercialApprovalLimit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EcsCommercialApproval_status_submittedAt_idx" ON "EcsCommercialApproval"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "EcsCommercialApproval_submittedById_submittedAt_idx" ON "EcsCommercialApproval"("submittedById", "submittedAt");

-- CreateIndex
CREATE INDEX "EcsCommercialApproval_reviewedById_reviewedAt_idx" ON "EcsCommercialApproval"("reviewedById", "reviewedAt");

-- CreateIndex
CREATE UNIQUE INDEX "EcsCommercialApproval_ecsVersionId_ecsRevision_key" ON "EcsCommercialApproval"("ecsVersionId", "ecsRevision");

-- CreateIndex
CREATE INDEX "EcsCommercialApprovalArticle_ecsArticleId_idx" ON "EcsCommercialApprovalArticle"("ecsArticleId");

-- CreateIndex
CREATE UNIQUE INDEX "EcsCommercialApprovalArticle_approvalId_ecsArticleId_key" ON "EcsCommercialApprovalArticle"("approvalId", "ecsArticleId");

-- CreateIndex
CREATE INDEX "EcsCommercialApprovalLimit_approvalId_idx" ON "EcsCommercialApprovalLimit"("approvalId");

-- AddForeignKey
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "EcsCommercialApproval_ecsVersionId_fkey" FOREIGN KEY ("ecsVersionId") REFERENCES "EcsVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "EcsCommercialApproval_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "EcsCommercialApproval_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EcsCommercialApprovalArticle" ADD CONSTRAINT "EcsCommercialApprovalArticle_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "EcsCommercialApproval"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EcsCommercialApprovalArticle" ADD CONSTRAINT "EcsCommercialApprovalArticle_ecsArticleId_fkey" FOREIGN KEY ("ecsArticleId") REFERENCES "EcsArticle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EcsCommercialApprovalLimit" ADD CONSTRAINT "EcsCommercialApprovalLimit_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "EcsCommercialApproval"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_approval_revision_positive" CHECK ("ecsRevision" > 0);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_approval_decision_consistent" CHECK (
  ("status" = 'PENDING' AND "reviewedById" IS NULL AND "reviewedAt" IS NULL AND "decisionReason" IS NULL)
  OR ("status" <> 'PENDING' AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "decisionReason" IS NOT NULL)
);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_approval_terms_present" CHECK (
  "status" NOT IN ('APPROVED', 'APPROVED_WITH_CONDITIONS', 'MANAGEMENT_EXCEPTION')
  OR ("approvedCurrency" IS NOT NULL AND "approvedCommercialTerms" IS NOT NULL)
);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_approval_conditions_present" CHECK (
  "status" NOT IN ('APPROVED_WITH_CONDITIONS', 'MANAGEMENT_EXCEPTION') OR cardinality("approvedConditions") > 0
);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_management_exception_explained" CHECK (
  "status" <> 'MANAGEMENT_EXCEPTION' OR ("exceptionScope" IS NOT NULL AND "exceptionJustification" IS NOT NULL)
);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_sampling_investment_nonnegative" CHECK ("sampleInvestment" >= 0);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_working_capital_currency_pair" CHECK (("workingCapitalExposure" IS NULL) = ("workingCapitalCurrency" IS NULL));
ALTER TABLE "EcsCommercialApprovalArticle" ADD CONSTRAINT "ecs_approval_article_prices_valid" CHECK (
  "approvedSellingPrice" > 0 AND "minimumNegotiationPrice" > 0 AND
  "maximumNegotiationPrice" >= "minimumNegotiationPrice" AND
  "approvedSellingPrice" BETWEEN "minimumNegotiationPrice" AND "maximumNegotiationPrice" AND
  ("proposedSellingPrice" IS NULL OR "proposedSellingPrice" > 0)
);
ALTER TABLE "EcsCommercialApprovalLimit" ADD CONSTRAINT "ecs_approval_limit_nonnegative" CHECK ("value" >= 0);
COMMIT;
