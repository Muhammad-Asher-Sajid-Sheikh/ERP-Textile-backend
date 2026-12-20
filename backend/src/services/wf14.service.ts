import { Prisma, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import type { createGateA as createGateASchema, createGateB as createGateBSchema, createGateC as createGateCSchema, gateAActivity as gateAActivitySchema, qaTests as qaTestsSchema } from "../validators/wf14.validator.js";
import { z } from "zod";
type Context = BusinessContext & { role: Role; department?: string | null };
const d = (value: string) => new Prisma.Decimal(value);
function requireRole(context: Context, role: Role) { if (context.role !== role) throw new ApiError(403, `WF-14 action requires ${role}`, "WF14_ROLE_REQUIRED"); }
function requireDepartment(context: Context, department: string) { if (context.department?.trim().toUpperCase() !== department) throw new ApiError(403, `WF-14 action requires ${department} department assignment`, "WF14_DEPARTMENT_REQUIRED"); }

export async function proposeGateA(lineId: string, body: z.infer<typeof createGateASchema>, context: Context) {
  requireRole(context, "PRODUCTION");
  return prisma.$transaction(async (tx) => {
    const line = await tx.erpOrderLine.findUnique({ where: { id: lineId }, include: { erpOrder: true } });
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id: body.bomVersionId }, include: { items: true, routeOperations: true } });
    if (!line || !line.erpOrder.icn || line.erpOrder.bulkProductionBlocked !== true || !bom || bom.erpOrderLineId !== lineId || bom.status !== "APPROVED" || !bom.trialReleaseRequested) throw new ApiError(409, "Gate A requires an active WF-12 line and approved, explicitly trial-scoped WF-13 BOM", "WF14_GATE_A_BOM_REQUIRED");
    if (body.expiresAt <= body.validFrom || body.validFrom < new Date()) throw new ApiError(422, "Gate A validity must be current, ordered and finite", "WF14_GATE_A_VALIDITY_INVALID");
    if (d(body.maximumOutputQuantity).greaterThan(bom.productionBasisQuantity) || body.outputUnit !== bom.productionBasisUnit) throw new ApiError(422, "Gate A output ceiling must be within the approved BOM basis and unit", "WF14_GATE_A_OUTPUT_LIMIT_INVALID");
    if (d(body.maximumMaterialCost).greaterThan(bom.estimatedMaterialCost) || body.currency !== bom.currency || body.stageScope.some((stage) => !bom.routeOperations.some((route) => route.stageCode === stage))) throw new ApiError(422, "Gate A material and route-stage scopes must remain within the approved BOM/FBS envelope", "WF14_GATE_A_ENVELOPE_EXCEEDED");
    if (new Set(body.materialLimits.map((row) => row.bomMaterialId)).size !== body.materialLimits.length || body.materialLimits.some((row) => { const material = bom.items.find((item) => item.id === row.bomMaterialId); return !material || row.quantityUnit !== material.quantityUnit || d(row.maximumQuantity).greaterThan(material.lossInclusiveRequirement); })) throw new ApiError(422, "Gate A material ceilings must reference unique BOM lines and remain within approved requirements", "WF14_GATE_A_MATERIAL_LIMIT_INVALID");
    const materialCeilingCost = body.materialLimits.reduce((sum, row) => { const material = bom.items.find((item) => item.id === row.bomMaterialId)!; return sum.plus(d(row.maximumQuantity).mul(material.frozenEcsUnitRate)); }, new Prisma.Decimal(0));
    if (materialCeilingCost.greaterThan(d(body.maximumMaterialCost))) throw new ApiError(422, "Gate A material ceilings exceed the separately approved financial ceiling", "WF14_GATE_A_COST_CEILING_EXCEEDED");
    const prior = await tx.wf14GateA.findMany({ where: { erpOrderLineId: lineId }, orderBy: { revision: "desc" }, take: 1 });
    const gate = await tx.wf14GateA.create({ data: { erpOrderLineId: lineId, bomVersionId: bom.id, revision: (prior[0]?.revision ?? 0) + 1, lotReference: body.lotReference, stageScope: body.stageScope, maximumOutputQuantity: d(body.maximumOutputQuantity), outputUnit: body.outputUnit, maximumMaterialCost: d(body.maximumMaterialCost), currency: body.currency, validFrom: body.validFrom, expiresAt: body.expiresAt, conditions: body.conditions, proposalReason: body.proposalReason, proposedById: context.actorId, materialLimits: { create: body.materialLimits.map((r) => ({ bomMaterialId: r.bomMaterialId, maximumQuantity: d(r.maximumQuantity), quantityUnit: r.quantityUnit })) } } });
    await businessAudit(tx, context, "WF14_GATE_A_PROPOSED", "Wf14GateA", gate.id, undefined, auditValues(gate), body.proposalReason); return gate;
  });
}

export async function decideGateA(id: string, reason: string, context: Context, disposition: "APPROVED" | "REJECTED" = "APPROVED") {
  requireRole(context, "MANAGEMENT");
  return prisma.$transaction(async (tx) => {
    const gate = await tx.wf14GateA.findUnique({ where: { id }, include: { bomVersion: true } });
    if (!gate || gate.status !== "PENDING" || gate.expiresAt <= new Date() || gate.bomVersion.status !== "APPROVED" || !gate.bomVersion.trialReleaseRequested) throw new ApiError(409, "Gate A is stale, expired or its trial-scoped BOM is no longer approved", "WF14_GATE_A_INVALID");
    if (gate.proposedById === context.actorId) throw new ApiError(403, "Gate A management approval requires maker-checker separation", "WF14_MAKER_CHECKER_REQUIRED");
    const otherActive = await tx.wf14GateA.findFirst({ where: { erpOrderLineId: gate.erpOrderLineId, status: "APPROVED", expiresAt: { gt: new Date() } } });
    if (otherActive) throw new ApiError(409, "An unexpired Gate A ceiling already governs this order line; wait for expiry or revoke it through the controlled authority flow", "WF14_GATE_A_SCOPE_ALREADY_ACTIVE");
    const decidedAt = new Date();
    const updated = await tx.wf14GateA.update({ where: { id }, data: { status: disposition, approvedById: disposition === "APPROVED" ? context.actorId : null, approvedAt: disposition === "APPROVED" ? decidedAt : null, managementDecidedById: context.actorId, managementDecidedAt: decidedAt, decisionReason: reason } });
    await businessAudit(tx, context, `WF14_GATE_A_${disposition}`, "Wf14GateA", id, auditValues(gate), auditValues(updated), reason); return updated;
  });
}

export async function recordGateAActivity(id: string, body: z.infer<typeof gateAActivitySchema>, context: Context) {
  if (body.activityType === "MATERIAL_ISSUE") { requireRole(context, "MERCHANDISE"); requireDepartment(context, "PD-SCM"); }
  else { requireRole(context, "PRODUCTION"); }
  return prisma.$transaction(async (tx) => {
    const gate = await tx.wf14GateA.findUnique({ where: { id }, include: { materialLimits: true } });
    if (!gate || gate.status !== "APPROVED" || gate.validFrom > new Date() || gate.expiresAt <= new Date() || !gate.stageScope.includes(body.stageCode)) throw new ApiError(409, "Activity is outside an active Gate A scope", "WF14_GATE_A_SCOPE_BLOCKED");
    if (body.activityType === "MATERIAL_ISSUE") {
      const limit = gate.materialLimits.find((row) => row.bomMaterialId === body.materialId);
      const sum = (await tx.wf14GateAActivity.aggregate({ where: { gateAId: id, activityType: "MATERIAL_ISSUE", materialId: body.materialId }, _sum: { quantity: true } }))._sum.quantity ?? new Prisma.Decimal(0);
      if (!limit || body.quantityUnit !== limit.quantityUnit || sum.plus(d(body.quantity)).greaterThan(limit.maximumQuantity)) throw new ApiError(409, "Cumulative material issue exceeds Gate A material limit or unit", "WF14_GATE_A_MATERIAL_CEILING_EXCEEDED");
    } else {
      const sum = (await tx.wf14GateAActivity.aggregate({ where: { gateAId: id, activityType: "PRODUCTION_OUTPUT" }, _sum: { quantity: true } }))._sum.quantity ?? new Prisma.Decimal(0);
      if (body.materialId || body.quantityUnit !== gate.outputUnit || sum.plus(d(body.quantity)).greaterThan(gate.maximumOutputQuantity)) throw new ApiError(409, "Cumulative trial output exceeds Gate A approved lot ceiling", "WF14_GATE_A_OUTPUT_CEILING_EXCEEDED");
    }
    const activity = await tx.wf14GateAActivity.create({ data: { gateAId: id, activityType: body.activityType, stageCode: body.stageCode, materialId: body.materialId, quantity: d(body.quantity), quantityUnit: body.quantityUnit, externalTransactionRef: body.externalTransactionRef, recordedById: context.actorId } });
    await businessAudit(tx, context, "WF14_GATE_A_ACTIVITY_RECORDED", "Wf14GateAActivity", activity.id, undefined, auditValues(activity)); return activity;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createGateB(lineId: string, body: z.infer<typeof createGateBSchema>, context: Context) {
  requireRole(context, "PRODUCTION");
  return prisma.$transaction(async (tx) => {
    const line = await tx.erpOrderLine.findUnique({ where: { id: lineId }, include: { erpOrder: true } });
    const gateA = await tx.wf14GateA.findUnique({ where: { id: body.gateAId } });
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id: body.bomVersionId }, include: { routeOperations: true } });
    const pps = await tx.preProductionSample.findUnique({ where: { id: body.ppsId }, include: { retentionRecords: { where: { isActive: true } } } });
    if (!line || !gateA || gateA.erpOrderLineId !== lineId || gateA.bomVersionId !== body.bomVersionId || gateA.status !== "APPROVED" || gateA.expiresAt <= new Date() || !bom || bom.erpOrderLineId !== lineId || bom.status !== "APPROVED" || !pps || pps.icnNo !== line.erpOrder.icn || pps.sampleType !== "PPS" || pps.qcStatus !== "PASSED" || !pps.retentionRecords.some((record) => record.rackLocation === body.retainedSampleLocation) || !body.physicalManufactureEvidence.length || !body.bulkConditionsEvidence.length) throw new ApiError(409, "Gate B requires active Gate A, approved BOM, PPS with passed internal QC and retained sample, and physical manufacture evidence under recorded bulk conditions", "WF14_GATE_B_PREREQUISITE_FAILED");
    if (body.customerSubmissionRequired && !["SUBMITTED", "APPROVED", "APPROVED_WITH_CONDITIONS"].includes(body.customerDisposition)) throw new ApiError(422, "Customer submission route must be recorded separately when required", "WF14_CUSTOMER_SAMPLE_DISPOSITION_REQUIRED");
    if (["NOT_REQUIRED", "WAIVED"].includes(body.customerDisposition) && !body.customerEvidence) throw new ApiError(422, "Customer submission exemption requires evidence and never waives manufacture or QA", "WF14_CUSTOMER_WAIVER_EVIDENCE_REQUIRED");
    const gate = await tx.wf14GateB.create({ data: { erpOrderLineId: lineId, bomVersionId: bom.id, gateAId: gateA.id, ppsId: pps.id, bulkConditionsEvidence: body.bulkConditionsEvidence, physicalManufactureEvidence: body.physicalManufactureEvidence, physicalManufactureConfirmed: true, customerSubmissionRequired: body.customerSubmissionRequired, customerDisposition: body.customerDisposition, customerEvidence: body.customerEvidence, retainedSampleLocation: body.retainedSampleLocation, hardHold: true, createdById: context.actorId } });
    await businessAudit(tx, context, "WF14_GATE_B_SUBMITTED", "Wf14GateB", gate.id, undefined, auditValues(gate)); return gate;
  });
}

export async function reviewGateB(id: string, body: z.infer<typeof qaTestsSchema>, context: Context) {
  requireRole(context, "PRODUCTION"); requireDepartment(context, "QUALITY");
  return prisma.$transaction(async (tx) => {
    const gate = await tx.wf14GateB.findUnique({ where: { id }, include: { tests: true } });
    if (!gate || gate.status !== "PENDING") throw new ApiError(409, "Gate B is not awaiting QA review", "WF14_GATE_B_TRANSITION_INVALID");
    if (gate.createdById === context.actorId) throw new ApiError(403, "Gate B QA disposition requires independent maker-checker review", "WF14_MAKER_CHECKER_REQUIRED");
    const duplicate = new Set(body.tests.map((item) => item.testCode)); if (duplicate.size !== body.tests.length) throw new ApiError(422, "QA test codes must be unique", "WF14_QA_TEST_DUPLICATE");
    if (body.tests.some((t) => (t.result === "PASS" || t.result === "FAIL") && !t.evidenceReference)) throw new ApiError(422, "Every completed test requires result evidence", "WF14_QA_EVIDENCE_REQUIRED");
    const failedCritical = body.tests.some((t) => t.critical && t.result === "FAIL");
    const incomplete = body.tests.some((t) => t.required && !["PASS", "NOT_APPLICABLE"].includes(t.result));
    if (incomplete && !failedCritical) throw new ApiError(422, "Required QA tests must reach a documented disposition; no noncritical default is assumed", "WF14_QA_TESTS_INCOMPLETE");
    const status = failedCritical ? "REJECTED" : "APPROVED";
    const updated = await tx.wf14GateB.update({ where: { id }, data: { status, internalQaDisposition: failedCritical ? "FAILED_CRITICAL_HARD_HOLD" : "ACCEPTABLE", qaReviewerId: context.actorId, qaReviewedAt: new Date(), hardHold: failedCritical, tests: { create: body.tests.map((test) => ({ ...test, recordedById: context.actorId })) } }, include: { tests: true } });
    await businessAudit(tx, context, "WF14_GATE_B_QA_REVIEWED", "Wf14GateB", id, auditValues(gate), auditValues(updated), body.reason); return updated;
  });
}

export async function createGateC(lineId: string, body: z.infer<typeof createGateCSchema>, context: Context) {
  requireRole(context, "PRODUCTION");
  return prisma.$transaction(async (tx) => {
    const line = await tx.erpOrderLine.findUnique({ where: { id: lineId }, include: { erpOrder: true } });
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id: body.bomVersionId }, include: { routeOperations: true } });
    const latest = await tx.orderSpecificBomVersion.findFirst({ where: { erpOrderLineId: lineId }, orderBy: { version: "desc" } });
    const gateB = await tx.wf14GateB.findUnique({ where: { id: body.gateBId } });
    const gateA = gateB && await tx.wf14GateA.findUnique({ where: { id: gateB.gateAId } });
    if (!line || !line.erpOrder.icn || !line.erpOrder.bulkProductionBlocked || !bom || bom.status !== "APPROVED" || latest?.id !== bom.id || !gateB || gateB.erpOrderLineId !== lineId || gateB.bomVersionId !== bom.id || gateB.status !== "APPROVED" || gateB.hardHold || (gateB.customerSubmissionRequired && gateB.customerDisposition !== "APPROVED") || !gateA || gateA.status !== "APPROVED" || gateA.expiresAt <= new Date() || body.expiresAt <= new Date() || d(body.maximumOutputQuantity).greaterThan(bom.productionBasisQuantity) || body.outputUnit !== bom.productionBasisUnit || body.stageScope.some((stage) => !bom.routeOperations.some((route) => route.stageCode === stage))) throw new ApiError(409, "Gate C requires active order, latest approved BOM/FBS, passed bulk-condition PPS QA and customer route, valid Gate A and bounded approved-route scope", "WF14_GATE_C_PREREQUISITE_FAILED");
    const activeGateCScope = await tx.wf14GateC.findMany({ where: { erpOrderLineId: lineId, status: "APPROVED", expiresAt: { gt: new Date() } } });
    const authorizedQuantity = activeGateCScope.reduce((total, item) => total.plus(item.maximumOutputQuantity), new Prisma.Decimal(0));
    if (authorizedQuantity.plus(d(body.maximumOutputQuantity)).greaterThan(bom.productionBasisQuantity)) throw new ApiError(409, "Cumulative Gate C production scope cannot exceed approved production basis", "WF14_GATE_C_CEILING_EXCEEDED");
    const release = await tx.wf14GateC.create({ data: { erpOrderLineId: lineId, bomVersionId: bom.id, gateBId: gateB.id, lotReference: body.lotReference, stageScope: body.stageScope, maximumOutputQuantity: d(body.maximumOutputQuantity), outputUnit: body.outputUnit, expiresAt: body.expiresAt, releaseConditions: body.releaseConditions, createdById: context.actorId } });
    await businessAudit(tx, context, "WF14_GATE_C_PROPOSED", "Wf14GateC", release.id, undefined, auditValues(release), body.reason); return release;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function recordCustomerResponse(id: string, disposition: "APPROVED" | "APPROVED_WITH_CONDITIONS" | "REJECTED", evidenceReference: string, responseAt: Date, context: Context) {
  requireRole(context, "MARKETING");
  return prisma.$transaction(async (tx) => {
    const gate = await tx.wf14GateB.findUnique({ where: { id } });
    if (!gate || !gate.customerSubmissionRequired || !["SUBMITTED", "APPROVED_WITH_CONDITIONS"].includes(gate.customerDisposition)) throw new ApiError(409, "Customer response must follow a required PPS submission", "WF14_CUSTOMER_RESPONSE_NOT_EXPECTED");
    const history = await tx.wf14GateBCustomerResponse.create({ data: { gateBId: id, disposition, evidenceReference, responseAt, recordedById: context.actorId } });
    const updated = await tx.wf14GateB.update({ where: { id }, data: { customerDisposition: disposition, customerEvidence: evidenceReference } });
    if (disposition !== "APPROVED") {
      const affected = await tx.wf14GateC.findMany({ where: { gateBId: id, status: { in: ["PENDING", "APPROVED"] } } });
      for (const release of affected) {
        const held = await tx.wf14GateC.update({ where: { id: release.id }, data: { status: "REVIEW_REQUIRED" } });
        await businessAudit(tx, context, "WF14_GATE_C_REVIEW_REQUIRED", "Wf14GateC", release.id, auditValues(release), auditValues(held), "Customer PPS response is not approved");
      }
    }
    await businessAudit(tx, context, "WF14_PPS_CUSTOMER_RESPONSE_RECORDED", "Wf14GateB", id, auditValues(gate), auditValues({ gate: updated, response: history })); return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function confirmGateC(id: string, area: "PPC" | "QA" | "MERCHANDISING" | "PD_SCM", disposition: "CONFIRMED" | "REJECTED" | "OUTSTANDING", reason: string, context: Context) {
  if (area === "PPC") requireRole(context, "PRODUCTION");
  if (area === "QA") { requireRole(context, "PRODUCTION"); requireDepartment(context, "QUALITY"); }
  if (area === "MERCHANDISING") requireRole(context, "MERCHANDISE");
  if (area === "PD_SCM") { requireRole(context, "MERCHANDISE"); requireDepartment(context, "PD-SCM"); }
  return prisma.$transaction(async (tx) => {
    const release = await tx.wf14GateC.findUnique({ where: { id } });
    if (!release || release.status !== "PENDING" || release.expiresAt <= new Date()) throw new ApiError(409, "Gate C readiness record is not current", "WF14_GATE_C_NOT_CURRENT");
    if ([release.ppcConfirmedById, release.qaConfirmedById, release.merchandisingConfirmedById, release.pdScmConfirmedById].includes(context.actorId)) throw new ApiError(403, "Gate C readiness confirmations require independent departmental actors", "WF14_MAKER_CHECKER_REQUIRED");
    const at = disposition === "CONFIRMED" ? new Date() : null;
    const data = area === "PPC" ? { ppcConfirmedById: context.actorId, ppcConfirmedAt: at, ppcDisposition: disposition } : area === "QA" ? { qaConfirmedById: context.actorId, qaConfirmedAt: at, qaDisposition: disposition } : area === "MERCHANDISING" ? { merchandisingConfirmedById: context.actorId, merchandisingConfirmedAt: at, merchandisingDisposition: disposition } : { pdScmConfirmedById: context.actorId, pdScmConfirmedAt: at, pdScmDisposition: disposition };
    const updated = await tx.wf14GateC.update({ where: { id }, data });
    await businessAudit(tx, context, `WF14_GATE_C_${area}_CONFIRMED`, "Wf14GateC", id, auditValues(release), auditValues(updated), reason); return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function authorizeGateC(id: string, reason: string, context: Context) {
  requireRole(context, "MANAGEMENT");
  return prisma.$transaction(async (tx) => {
    const release = await tx.wf14GateC.findUnique({ where: { id }, include: { gateB: { include: { tests: true } }, bomVersion: true, erpOrderLine: { include: { erpOrder: true } } } });
    const latest = release && await tx.orderSpecificBomVersion.findFirst({ where: { erpOrderLineId: release.erpOrderLineId }, orderBy: { version: "desc" } });
    if (!release || release.status !== "PENDING" || release.expiresAt <= new Date() || !release.erpOrderLine.erpOrder.icn || !release.erpOrderLine.erpOrder.bulkProductionBlocked || release.bomVersion.status !== "APPROVED" || latest?.id !== release.bomVersionId || release.ppcDisposition !== "CONFIRMED" || release.qaDisposition !== "CONFIRMED" || release.merchandisingDisposition !== "CONFIRMED" || release.pdScmDisposition !== "CONFIRMED" || !release.ppcConfirmedAt || !release.qaConfirmedAt || !release.merchandisingConfirmedAt || !release.pdScmConfirmedAt || release.gateB.status !== "APPROVED" || release.gateB.hardHold || (release.gateB.customerSubmissionRequired && release.gateB.customerDisposition !== "APPROVED") || release.gateB.tests.some((test) => test.critical && test.result !== "PASS")) throw new ApiError(409, "Gate C is blocked until every scoped readiness confirmation, customer route, latest BOM and mandatory QA disposition is current", "WF14_GATE_C_HARD_HOLD");
    if (release.createdById === context.actorId || [release.ppcConfirmedById, release.qaConfirmedById, release.merchandisingConfirmedById, release.pdScmConfirmedById].includes(context.actorId)) throw new ApiError(403, "Gate C requires independent Top Management approval", "WF14_MAKER_CHECKER_REQUIRED");
    const approvedScopes = await tx.wf14GateC.findMany({ where: { erpOrderLineId: release.erpOrderLineId, id: { not: id }, status: "APPROVED", expiresAt: { gt: new Date() } } });
    const previouslyAuthorized = approvedScopes.reduce((total, item) => total.plus(item.maximumOutputQuantity), new Prisma.Decimal(0));
    if (previouslyAuthorized.plus(release.maximumOutputQuantity).greaterThan(release.bomVersion.productionBasisQuantity)) throw new ApiError(409, "Cumulative active Gate C scopes cannot exceed the approved production basis", "WF14_GATE_C_CEILING_EXCEEDED");
    const updated = await tx.wf14GateC.update({ where: { id }, data: { status: "APPROVED", managementApprovedById: context.actorId, managementApprovedAt: new Date(), decisionReason: reason } });
    await businessAudit(tx, context, "WF14_GATE_C_BULK_SCOPE_AUTHORIZED", "Wf14GateC", id, auditValues(release), auditValues(updated), reason); return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function getLine(lineId: string) { return prisma.wf14GateA.findMany({ where: { erpOrderLineId: lineId }, include: { materialLimits: true, activities: true }, orderBy: { revision: "asc" } }); }
export async function getGateB(id: string) { const v = await prisma.wf14GateB.findUnique({ where: { id }, include: { tests: true } }); if (!v) throw new ApiError(404, "WF-14 Gate B record not found", "WF14_GATE_B_NOT_FOUND"); return v; }
export async function getGateC(id: string) { const v = await prisma.wf14GateC.findUnique({ where: { id } }); if (!v) throw new ApiError(404, "WF-14 Gate C record not found", "WF14_GATE_C_NOT_FOUND"); return v; }
