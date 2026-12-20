BEGIN;

CREATE TYPE "QuotationStatus" AS ENUM (
  'DRAFT', 'APPROVED_FOR_ISSUE', 'ISSUED', 'NEGOTIATION', 'REVISED',
  'COMMERCIALLY_ACCEPTED_IN_PRINCIPLE', 'DECLINED', 'EXPIRED', 'ON_HOLD'
);
CREATE TYPE "QuotationNegotiationOutcome" AS ENUM (
  'OPEN', 'PRICE_DISCUSSION', 'TERMS_DISCUSSION', 'ACCEPTED_IN_PRINCIPLE', 'DECLINED', 'DEFERRED'
);

CREATE TABLE "Quotation" (
  "id" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "quotationNumber" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Quotation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuotationVersion" (
  "id" TEXT NOT NULL,
  "quotationId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "previousVersionId" TEXT,
  "ecsVersionId" TEXT NOT NULL,
  "status" "QuotationStatus" NOT NULL DEFAULT 'DRAFT',
  "quotationDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "quotationCurrency" TEXT NOT NULL,
  "incoterm" TEXT,
  "freightBasis" TEXT,
  "priceValidity" TIMESTAMP(3),
  "paymentMethod" TEXT,
  "deliveryBasis" TEXT,
  "testingInspection" TEXT,
  "exclusions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "commercialAssumptions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "provisionalPrice" BOOLEAN NOT NULL DEFAULT false,
  "provisionalAssumptions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "revalidationConditions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "sampleReferenceBasis" TEXT,
  "packingScope" TEXT,
  "changeReason" TEXT,
  "issueDate" TIMESTAMP(3),
  "issueEvidence" TEXT,
  "customerOutcomeAt" TIMESTAMP(3),
  "customerOutcomeNotes" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QuotationVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuotationArticle" (
  "id" TEXT NOT NULL,
  "quotationVersionId" TEXT NOT NULL,
  "ecsArticleId" TEXT NOT NULL,
  "articleCode" TEXT NOT NULL,
  "productName" TEXT NOT NULL,
  "quantity" DECIMAL(38,12),
  "quantityUnit" TEXT,
  "minimumOrderQuantity" DECIMAL(38,12),
  "unitPrice" DECIMAL(38,12),
  "currency" TEXT NOT NULL,
  "specificationBasis" JSONB NOT NULL,
  "sampleReferenceBasis" TEXT,
  "packingScope" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QuotationArticle_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuotationNegotiationEntry" (
  "id" TEXT NOT NULL,
  "quotationVersionId" TEXT NOT NULL,
  "targetPrice" DECIMAL(38,12),
  "currency" TEXT,
  "customerComments" TEXT NOT NULL,
  "concessionsRequested" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "negotiatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "responsibleUserId" TEXT NOT NULL,
  "outcome" "QuotationNegotiationOutcome" NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuotationNegotiationEntry_pkey" PRIMARY KEY ("id")
);

DROP INDEX "EcsCommercialApproval_ecsVersionId_ecsRevision_key";
ALTER TABLE "EcsCommercialApproval" ADD COLUMN "quotationVersionId" TEXT;
ALTER TABLE "EcsCommercialApproval" ADD COLUMN "quotationRevision" INTEGER;

CREATE UNIQUE INDEX "Quotation_quotationNumber_key" ON "Quotation"("quotationNumber");
CREATE INDEX "Quotation_inquiryId_createdAt_idx" ON "Quotation"("inquiryId", "createdAt");
CREATE UNIQUE INDEX "QuotationVersion_quotationId_version_key" ON "QuotationVersion"("quotationId", "version");
CREATE INDEX "QuotationVersion_ecsVersionId_idx" ON "QuotationVersion"("ecsVersionId");
CREATE INDEX "QuotationVersion_status_priceValidity_idx" ON "QuotationVersion"("status", "priceValidity");
CREATE UNIQUE INDEX "QuotationArticle_quotationVersionId_ecsArticleId_key" ON "QuotationArticle"("quotationVersionId", "ecsArticleId");
CREATE INDEX "QuotationArticle_ecsArticleId_idx" ON "QuotationArticle"("ecsArticleId");
CREATE INDEX "QuotationNegotiationEntry_quotationVersionId_negotiatedAt_idx" ON "QuotationNegotiationEntry"("quotationVersionId", "negotiatedAt");
CREATE UNIQUE INDEX "EcsCommercialApproval_quotationVersionId_key" ON "EcsCommercialApproval"("quotationVersionId");

ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "QuotationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_ecsVersionId_fkey" FOREIGN KEY ("ecsVersionId") REFERENCES "EcsVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationArticle" ADD CONSTRAINT "QuotationArticle_quotationVersionId_fkey" FOREIGN KEY ("quotationVersionId") REFERENCES "QuotationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationArticle" ADD CONSTRAINT "QuotationArticle_ecsArticleId_fkey" FOREIGN KEY ("ecsArticleId") REFERENCES "EcsArticle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationNegotiationEntry" ADD CONSTRAINT "QuotationNegotiationEntry_quotationVersionId_fkey" FOREIGN KEY ("quotationVersionId") REFERENCES "QuotationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationNegotiationEntry" ADD CONSTRAINT "QuotationNegotiationEntry_responsibleUserId_fkey" FOREIGN KEY ("responsibleUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "EcsCommercialApproval_quotationVersionId_fkey" FOREIGN KEY ("quotationVersionId") REFERENCES "QuotationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QuotationVersion" ADD CONSTRAINT "quotation_version_positive" CHECK ("version" > 0 AND "revision" > 0);
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "quotation_issue_evidence_consistent" CHECK (
  (("status" IN ('ISSUED', 'NEGOTIATION', 'COMMERCIALLY_ACCEPTED_IN_PRINCIPLE', 'DECLINED', 'EXPIRED', 'ON_HOLD'))
    AND "issueDate" IS NOT NULL AND "issueEvidence" IS NOT NULL)
  OR (("status" NOT IN ('ISSUED', 'NEGOTIATION', 'COMMERCIALLY_ACCEPTED_IN_PRINCIPLE', 'DECLINED', 'EXPIRED', 'ON_HOLD'))
    AND "issueDate" IS NULL AND "issueEvidence" IS NULL)
);
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "quotation_provisional_details_present" CHECK (
  NOT "provisionalPrice" OR (cardinality("provisionalAssumptions") > 0 AND cardinality("revalidationConditions") > 0)
);
ALTER TABLE "QuotationArticle" ADD CONSTRAINT "quotation_article_values_positive" CHECK (
  ("quantity" IS NULL OR "quantity" > 0) AND ("minimumOrderQuantity" IS NULL OR "minimumOrderQuantity" > 0)
  AND ("unitPrice" IS NULL OR "unitPrice" > 0)
);
ALTER TABLE "QuotationNegotiationEntry" ADD CONSTRAINT "quotation_negotiation_target_pair" CHECK (
  ("targetPrice" IS NULL) = ("currency" IS NULL)
);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_approval_quote_revision_pair" CHECK (
  ("quotationVersionId" IS NULL) = ("quotationRevision" IS NULL)
);
ALTER TABLE "EcsCommercialApproval" ADD CONSTRAINT "ecs_approval_quote_revision_positive" CHECK (
  "quotationRevision" IS NULL OR "quotationRevision" > 0
);

COMMIT;
