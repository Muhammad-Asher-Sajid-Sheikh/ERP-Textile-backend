BEGIN;

CREATE TYPE "FeasibilityOperationCostingScope" AS ENUM ('IN_SCOPE', 'INCLUDED_UPSTREAM', 'NOT_APPLICABLE');

ALTER TABLE "FeasibilityArticle" ADD COLUMN "routeProfile" TEXT;

ALTER TABLE "FeasibilityProcess"
  ADD COLUMN "costingScope" "FeasibilityOperationCostingScope" NOT NULL DEFAULT 'IN_SCOPE',
  ADD COLUMN "costingScopeReason" TEXT,
  ADD COLUMN "quantity" DECIMAL(24,8),
  ADD COLUMN "quantityUnit" TEXT,
  ADD COLUMN "verifiedLosses" JSONB,
  ADD CONSTRAINT "feasibility_process_cost_scope_reason" CHECK ("costingScope" = 'IN_SCOPE' OR NULLIF(BTRIM("costingScopeReason"), '') IS NOT NULL),
  ADD CONSTRAINT "feasibility_process_quantity_unit_pair" CHECK (("quantity" IS NULL) = ("quantityUnit" IS NULL)),
  ADD CONSTRAINT "feasibility_process_quantity_positive" CHECK ("quantity" IS NULL OR "quantity" > 0);
COMMIT;
