BEGIN;

CREATE TYPE "FeasibilityRiskDecisionStatus" AS ENUM (
  'ACCEPTED',
  'CONDITIONALLY_ACCEPTED',
  'REJECTED',
  'RETURNED'
);

CREATE TABLE "FeasibilityRiskDecision" (
  "id" TEXT NOT NULL,
  "feasibilityId" TEXT NOT NULL,
  "status" "FeasibilityRiskDecisionStatus" NOT NULL,
  "version" INTEGER NOT NULL,
  "riskIds" TEXT[] NOT NULL,
  "reason" TEXT NOT NULL,
  "conditions" TEXT[] NOT NULL,
  "scopeSnapshot" JSONB NOT NULL,
  "mitigationSnapshot" JSONB NOT NULL,
  "evidenceSnapshot" JSONB NOT NULL,
  "assessmentRevision" INTEGER NOT NULL,
  "pdPpcReviewerId" TEXT NOT NULL,
  "approvedById" TEXT NOT NULL,
  "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FeasibilityRiskDecision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FeasibilityRiskDecision_feasibilityId_fkey" FOREIGN KEY ("feasibilityId") REFERENCES "FeasibilityAssessment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FeasibilityRiskDecision_pdPpcReviewerId_fkey" FOREIGN KEY ("pdPpcReviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FeasibilityRiskDecision_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "feasibility_risk_decision_positive_version" CHECK ("version" > 0 AND "assessmentRevision" > 0),
  CONSTRAINT "feasibility_risk_decision_nonempty_scope" CHECK (cardinality("riskIds") > 0)
);

CREATE UNIQUE INDEX "FeasibilityRiskDecision_feasibilityId_version_key" ON "FeasibilityRiskDecision"("feasibilityId", "version");
CREATE INDEX "FeasibilityRiskDecision_feasibilityId_decidedAt_idx" ON "FeasibilityRiskDecision"("feasibilityId", "decidedAt");
CREATE INDEX "FeasibilityRiskDecision_approvedById_decidedAt_idx" ON "FeasibilityRiskDecision"("approvedById", "decidedAt");

COMMIT;
