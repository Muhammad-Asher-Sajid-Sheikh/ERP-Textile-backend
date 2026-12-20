ALTER TABLE "Wf14GateC"
  ADD COLUMN "ppcDisposition" TEXT NOT NULL DEFAULT 'OUTSTANDING',
  ADD COLUMN "qaDisposition" TEXT NOT NULL DEFAULT 'OUTSTANDING',
  ADD COLUMN "merchandisingDisposition" TEXT NOT NULL DEFAULT 'OUTSTANDING',
  ADD COLUMN "pdScmDisposition" TEXT NOT NULL DEFAULT 'OUTSTANDING';
ALTER TABLE "Wf14GateA"
  ADD COLUMN "managementDecidedById" TEXT,
  ADD COLUMN "managementDecidedAt" TIMESTAMP(3);

CREATE TABLE "ProductionSchedule" (
  "id" TEXT NOT NULL,
  "erpOrderLineId" TEXT NOT NULL,
  "gateCId" TEXT NOT NULL,
  "article" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "stageCode" TEXT NOT NULL,
  "plannedQuantity" DECIMAL(38,12) NOT NULL,
  "quantityUnit" TEXT NOT NULL,
  "plannedStartAt" TIMESTAMP(3) NOT NULL,
  "plannedEndAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
  "sourceReference" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductionSchedule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProductionSchedule_erpOrderLineId_plannedStartAt_status_idx" ON "ProductionSchedule"("erpOrderLineId", "plannedStartAt", "status");

CREATE TABLE "ProductionStageTransaction" (
  "id" TEXT NOT NULL,
  "erpOrderLineId" TEXT NOT NULL,
  "gateCId" TEXT NOT NULL,
  "scheduleId" TEXT,
  "article" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "stageCode" TEXT NOT NULL,
  "inputQuantity" DECIMAL(38,12) NOT NULL,
  "inputUnit" TEXT NOT NULL,
  "outputQuantity" DECIMAL(38,12) NOT NULL,
  "outputUnit" TEXT NOT NULL,
  "lossQuantity" DECIMAL(38,12) NOT NULL DEFAULT 0,
  "lossUnit" TEXT NOT NULL,
  "rejectedQuantity" DECIMAL(38,12) NOT NULL DEFAULT 0,
  "rejectedUnit" TEXT NOT NULL,
  "reworkQuantity" DECIMAL(38,12) NOT NULL DEFAULT 0,
  "reworkUnit" TEXT NOT NULL,
  "exceptionNotes" TEXT,
  "sourceReference" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductionStageTransaction_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProductionStageTransaction_erpOrderLineId_stageCode_occurredAt_idx" ON "ProductionStageTransaction"("erpOrderLineId", "stageCode", "occurredAt");
CREATE INDEX "ProductionStageTransaction_gateCId_occurredAt_idx" ON "ProductionStageTransaction"("gateCId", "occurredAt");

CREATE TABLE "ProcessorMaterialMovement" (
  "id" TEXT NOT NULL,
  "erpOrderLineId" TEXT NOT NULL,
  "gateCId" TEXT NOT NULL,
  "processor" TEXT NOT NULL,
  "article" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "stageCode" TEXT NOT NULL,
  "movementType" TEXT NOT NULL,
  "quantity" DECIMAL(38,12) NOT NULL,
  "quantityUnit" TEXT NOT NULL,
  "sourceReference" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProcessorMaterialMovement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProcessorMaterialMovement_erpOrderLineId_processor_stageCode_occurredAt_idx" ON "ProcessorMaterialMovement"("erpOrderLineId", "processor", "stageCode", "occurredAt");
CREATE UNIQUE INDEX "ProcessorMaterialMovement_movementType_sourceReference_key" ON "ProcessorMaterialMovement"("movementType", "sourceReference");

CREATE TABLE "ProcessorReconciliation" (
  "id" TEXT NOT NULL,
  "erpOrderLineId" TEXT NOT NULL,
  "processor" TEXT NOT NULL,
  "article" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "stageCode" TEXT NOT NULL,
  "internalBalance" DECIMAL(38,12) NOT NULL,
  "processorBalance" DECIMAL(38,12) NOT NULL,
  "quantityUnit" TEXT NOT NULL,
  "variance" DECIMAL(38,12) NOT NULL,
  "sourceReference" TEXT NOT NULL,
  "notes" TEXT NOT NULL,
  "reconciledById" TEXT NOT NULL,
  "reconciledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProcessorReconciliation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProcessorReconciliation_erpOrderLineId_processor_reconciledAt_idx" ON "ProcessorReconciliation"("erpOrderLineId", "processor", "reconciledAt");

ALTER TABLE "ProductionSchedule" ADD CONSTRAINT "ProductionSchedule_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionSchedule" ADD CONSTRAINT "ProductionSchedule_gateCId_fkey" FOREIGN KEY ("gateCId") REFERENCES "Wf14GateC"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionStageTransaction" ADD CONSTRAINT "ProductionStageTransaction_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionStageTransaction" ADD CONSTRAINT "ProductionStageTransaction_gateCId_fkey" FOREIGN KEY ("gateCId") REFERENCES "Wf14GateC"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProcessorMaterialMovement" ADD CONSTRAINT "ProcessorMaterialMovement_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProcessorMaterialMovement" ADD CONSTRAINT "ProcessorMaterialMovement_gateCId_fkey" FOREIGN KEY ("gateCId") REFERENCES "Wf14GateC"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProcessorReconciliation" ADD CONSTRAINT "ProcessorReconciliation_erpOrderLineId_fkey" FOREIGN KEY ("erpOrderLineId") REFERENCES "ErpOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
