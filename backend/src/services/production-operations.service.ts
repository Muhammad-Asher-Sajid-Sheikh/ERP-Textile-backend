import { Prisma, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import type { z } from "zod";
import type * as input from "../validators/production-operations.validator.js";
type Context = BusinessContext & { role: Role };
type LineQuery = z.infer<typeof input.lineQuery>;
const dec = (value: string) => new Prisma.Decimal(value);
function production(context: Context) { if (context.role !== "PRODUCTION") throw new ApiError(403, "Production role is required", "PRODUCTION_ROLE_REQUIRED"); }
async function activeGate(tx: Prisma.TransactionClient, gateCId: string, lineId?: string, stageCode?: string) {
  const gate = await tx.wf14GateC.findUnique({ where: { id: gateCId }, include: { bomVersion: { include: { routeOperations: true } }, gateB: true, erpOrderLine: { include: { erpOrder: true } } } });
  const latest = gate && await tx.orderSpecificBomVersion.findFirst({ where: { erpOrderLineId: gate.erpOrderLineId }, orderBy: { version: "desc" } });
  if (!gate || gate.status !== "APPROVED" || !gate.managementApprovedById || gate.expiresAt <= new Date() || !gate.erpOrderLine.erpOrder.icn || !gate.erpOrderLine.erpOrder.bulkProductionBlocked || gate.bomVersion.status !== "APPROVED" || latest?.id !== gate.bomVersionId || gate.gateB.status !== "APPROVED" || gate.gateB.hardHold || (gate.gateB.customerSubmissionRequired && gate.gateB.customerDisposition !== "APPROVED") || gate.ppcDisposition !== "CONFIRMED" || gate.qaDisposition !== "CONFIRMED" || gate.merchandisingDisposition !== "CONFIRMED" || gate.pdScmDisposition !== "CONFIRMED" || (lineId && gate.erpOrderLineId !== lineId) || (stageCode && (!gate.stageScope.includes(stageCode) || !gate.bomVersion.routeOperations.some((r) => r.stageCode === stageCode)))) throw new ApiError(409, "Valid current Management-approved Gate C scope, prerequisites and route stage are required", "PRODUCTION_GATE_C_SCOPE_REQUIRED");
  return gate;
}
export async function createSchedule(lineId: string, body: z.infer<typeof input.scheduleInput>, context: Context) {
  production(context);
  if (body.plannedEndAt <= body.plannedStartAt) throw new ApiError(422, "Schedule end must follow start", "PRODUCTION_SCHEDULE_DATES_INVALID");
  return prisma.$transaction(async (tx) => {
    const gate = await activeGate(tx, body.gateCId, lineId, body.stageCode);
    const finalStage = [...gate.bomVersion.routeOperations].sort((a, b) => b.sequence - a.sequence)[0];
    if (body.stageCode === finalStage?.stageCode && (dec(body.plannedQuantity).greaterThan(gate.maximumOutputQuantity) || body.quantityUnit !== gate.outputUnit)) throw new ApiError(422, "Final-stage schedule exceeds the authorized output scope or unit", "PRODUCTION_SCHEDULE_SCOPE_EXCEEDED");
    const record = await tx.productionSchedule.create({ data: { ...body, erpOrderLineId: lineId, createdById: context.actorId } });
    await businessAudit(tx, context, "PRODUCTION_SCHEDULE_CREATED", "ProductionSchedule", record.id, undefined, auditValues(record)); return record;
  });
}
export async function recordStageTransaction(lineId: string, body: z.infer<typeof input.stageTransactionInput>, context: Context) {
  production(context);
  if ([body.inputUnit, body.outputUnit, body.lossUnit, body.rejectedUnit, body.reworkUnit].some((unit) => !unit.trim())) throw new ApiError(422, "Every production quantity requires an explicit unit", "PRODUCTION_TRANSACTION_UNIT_INVALID");
  return prisma.$transaction(async (tx) => {
    const gate = await activeGate(tx, body.gateCId, lineId, body.stageCode);
    const finalStage = [...gate.bomVersion.routeOperations].sort((a, b) => b.sequence - a.sequence)[0];
    if (body.stageCode === finalStage?.stageCode && body.outputUnit !== gate.outputUnit) throw new ApiError(422, "Final-stage output must use the Management-authorized basis unit", "PRODUCTION_TRANSACTION_UNIT_MISMATCH");
    if (body.scheduleId) {
      const schedule = await tx.productionSchedule.findUnique({ where: { id: body.scheduleId } });
      if (!schedule || schedule.erpOrderLineId !== lineId || schedule.gateCId !== gate.id || schedule.stageCode !== body.stageCode) throw new ApiError(409, "Transaction schedule does not match the authorized order, gate and stage", "PRODUCTION_SCHEDULE_MISMATCH");
    }
    if (body.stageCode === finalStage?.stageCode) {
      const recorded = await tx.productionStageTransaction.aggregate({ where: { gateCId: gate.id, stageCode: finalStage.stageCode }, _sum: { outputQuantity: true } });
      if ((recorded._sum.outputQuantity ?? new Prisma.Decimal(0)).plus(dec(body.outputQuantity)).greaterThan(gate.maximumOutputQuantity)) throw new ApiError(409, "Cumulative final-stage output exceeds Management-approved Gate C quantity", "PRODUCTION_GATE_C_OUTPUT_EXCEEDED");
    }
    const record = await tx.productionStageTransaction.create({ data: { ...body, erpOrderLineId: lineId, recordedById: context.actorId } });
    await businessAudit(tx, context, "PRODUCTION_STAGE_TRANSACTION_RECORDED", "ProductionStageTransaction", record.id, undefined, auditValues(record)); return record;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
export async function recordProcessorMovement(lineId: string, body: z.infer<typeof input.processorMovementInput>, context: Context) {
  production(context);
  return prisma.$transaction(async (tx) => {
    const gate = await activeGate(tx, body.gateCId, lineId, body.stageCode);
    const where = { erpOrderLineId: lineId, processor: body.processor, article: body.article, operation: body.operation, stageCode: body.stageCode, quantityUnit: body.quantityUnit };
    const sent = await tx.processorMaterialMovement.aggregate({ where: { ...where, movementType: "SENT" }, _sum: { quantity: true } });
    const returned = await tx.processorMaterialMovement.aggregate({ where: { ...where, movementType: "RETURNED" }, _sum: { quantity: true } });
    if (body.movementType === "RETURNED" && (returned._sum.quantity ?? new Prisma.Decimal(0)).plus(dec(body.quantity)).greaterThan(sent._sum.quantity ?? new Prisma.Decimal(0))) throw new ApiError(409, "Processor return exceeds material recorded as sent", "PROCESSOR_RETURN_EXCEEDS_SENT");
    const record = await tx.processorMaterialMovement.create({ data: { ...body, erpOrderLineId: lineId, recordedById: context.actorId } });
    await businessAudit(tx, context, "PROCESSOR_MATERIAL_MOVEMENT_RECORDED", "ProcessorMaterialMovement", record.id, undefined, auditValues(record), "Operational reconciliation only; not vendor payment approval"); return { ...record, gateCId: gate.id };
  });
}
export async function reconcileProcessor(lineId: string, body: z.infer<typeof input.reconciliationInput>, context: Context) {
  if (context.role !== "PRODUCTION" && context.role !== "MERCHANDISE") throw new ApiError(403, "Production or Merchandising role is required", "PROCESSOR_RECONCILIATION_ROLE_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const where = { erpOrderLineId: lineId, processor: body.processor, article: body.article, operation: body.operation, stageCode: body.stageCode, quantityUnit: body.quantityUnit };
    const movements = await tx.processorMaterialMovement.groupBy({ by: ["movementType"], where, _sum: { quantity: true } });
    const sent = movements.find((m) => m.movementType === "SENT")?._sum.quantity ?? new Prisma.Decimal(0);
    const returned = movements.find((m) => m.movementType === "RETURNED")?._sum.quantity ?? new Prisma.Decimal(0);
    const internalBalance = sent.minus(returned);
    const variance = internalBalance.minus(dec(body.processorBalance));
    const record = await tx.processorReconciliation.create({ data: { ...body, erpOrderLineId: lineId, internalBalance, variance, reconciledById: context.actorId } });
    await businessAudit(tx, context, "PROCESSOR_BALANCE_RECONCILED", "ProcessorReconciliation", record.id, undefined, auditValues(record), "Reconciliation does not authorize vendor payment"); return record;
  });
}
export async function dashboard(query: LineQuery) {
  const where = query.erpOrderLineId ? { erpOrderLineId: query.erpOrderLineId } : {};
  const [schedules, transactions, movements, reconciliations] = await Promise.all([
    prisma.productionSchedule.findMany({ where, orderBy: { plannedStartAt: "asc" }, include: { erpOrderLine: { include: { erpOrder: true } } } }),
    prisma.productionStageTransaction.findMany({ where, orderBy: { occurredAt: "desc" }, take: 500, include: { erpOrderLine: { include: { erpOrder: true } } } }),
    prisma.processorMaterialMovement.findMany({ where, orderBy: { occurredAt: "desc" }, take: 500, include: { erpOrderLine: { include: { erpOrder: true } } } }),
    prisma.processorReconciliation.findMany({ where, orderBy: { reconciledAt: "desc" }, take: 200, include: { erpOrderLine: { include: { erpOrder: true } } } }),
  ]);
  const wip = new Map<string, { erpOrderLineId: string; icn: string | null; article: string; operation: string; stageCode: string; quantityUnit: string; input: Prisma.Decimal; output: Prisma.Decimal; loss: Prisma.Decimal; rejected: Prisma.Decimal; calculable: boolean }>();
  for (const row of transactions) {
    const key = [row.erpOrderLineId, row.article, row.operation, row.stageCode, row.inputUnit].join("|");
    const current = wip.get(key) ?? { erpOrderLineId: row.erpOrderLineId, icn: row.erpOrderLine.erpOrder.icn, article: row.article, operation: row.operation, stageCode: row.stageCode, quantityUnit: row.inputUnit, input: new Prisma.Decimal(0), output: new Prisma.Decimal(0), loss: new Prisma.Decimal(0), rejected: new Prisma.Decimal(0), calculable: true };
    current.input = current.input.plus(row.inputQuantity);
    if (row.outputUnit !== row.inputUnit || row.lossUnit !== row.inputUnit || row.rejectedUnit !== row.inputUnit) current.calculable = false;
    else { current.output = current.output.plus(row.outputQuantity); current.loss = current.loss.plus(row.lossQuantity); current.rejected = current.rejected.plus(row.rejectedQuantity); }
    wip.set(key, current);
  }
  const wipSummary = [...wip.values()].map((row) => ({ ...row, wipQuantity: row.calculable ? row.input.minus(row.output).minus(row.loss).minus(row.rejected) : null, calculationStatus: row.calculable ? "DERIVED_SAME_UNIT" : "UNAVAILABLE_UNIT_MISMATCH" }));
  return { schedules, stageTransactions: transactions, wip: wipSummary, processorMovements: movements, processorReconciliations: reconciliations };
}
