ALTER TABLE "PurchaseOrderRevision"
  ADD COLUMN "paymentTerms" TEXT,
  ADD COLUMN "paymentMethod" TEXT;

ALTER TABLE "PurchaseOrderLine"
  ADD COLUMN "quantityTolerance" TEXT,
  ADD COLUMN "promisedDeliveryDate" TIMESTAMP(3),
  ADD COLUMN "destination" TEXT,
  ADD COLUMN "incoterm" TEXT,
  ADD COLUMN "packingRequirement" TEXT,
  ADD COLUMN "inspectionRequirement" TEXT;

ALTER TABLE "PurchaseOrderVerification"
  ADD COLUMN "data" JSONB NOT NULL DEFAULT '{}'::JSONB;
