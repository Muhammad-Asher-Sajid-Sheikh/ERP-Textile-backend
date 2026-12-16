import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import { requireMarketingOwner } from "./workflow-access.service.js";
import type { Role } from "../generated/client.js";
import type { CreateSample, MaterialTransaction, RouteStep } from "../validators/development-sample.validator.js";

type Context = BusinessContext & { role: Role };
async function findSample(tx: Prisma.TransactionClient, inquiryId: string, sampleId: string) {
  const sample = await tx.developmentSample.findFirst({ where: { id: sampleId, inquiryId }, include: { materialTransactions: { orderBy: { recordedAt: "asc" } } } });
  if (!sample) throw new ApiError(404, "Development sample not found", "DEVELOPMENT_SAMPLE_NOT_FOUND");
  return sample;
}
export async function createSample(inquiryId: string, versionId: string, input: CreateSample, context: Context) {
  if (input.sampleType === "PPS") throw new ApiError(409, "PPS is an order-stage sample and cannot be created from an inquiry SDAR", "PPS_REQUIRES_ORDER_WORKFLOW");
  return prisma.$transaction(async (tx) => {
    const version = await tx.sampleDevelopmentRequestVersion.findFirst({ where: { id: versionId, inquiryId }, include: { request: true } });
    if (!version || version.status !== "AUTHORIZED") throw new ApiError(409, "Sample production requires an authorized SDAR version", "SDAR_AUTHORIZATION_REQUIRED");
    if (version.sampleType !== input.sampleType) throw new ApiError(422, "Sample type must match the authorized SDAR", "SAMPLE_TYPE_AUTHORIZATION_MISMATCH");
    for (const [id, type] of [[input.b3SnapshotId, "B3"], [input.b4SnapshotId, "B4"]] as const) {
      if (id && id !== (type === "B3" ? version.b3SnapshotId : version.b4SnapshotId)) throw new ApiError(422, `${type} snapshot must match the authorized SDAR`, "SAMPLE_SPECIFICATION_MISMATCH");
    }
    const sampleNumber = `SMP-${version.request.requestNumber}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const sample = await tx.developmentSample.create({
      data: { sampleNumber, inquiryId, sdarVersionId: version.id, sampleType: input.sampleType, purpose: input.purpose, physicalSampleId: input.physicalSampleId, b3SnapshotId: input.b3SnapshotId ?? version.b3SnapshotId, b4SnapshotId: input.b4SnapshotId ?? version.b4SnapshotId, status: "PLANNED", createdById: context.actorId },
    });
    await businessAudit(tx, context, "DEVELOPMENT_SAMPLE_CREATED", "DevelopmentSample", sample.id, undefined, auditValues(sample));
    return sample;
  });
}
export async function listSamples(inquiryId: string) {
  return prisma.developmentSample.findMany({ where: { inquiryId }, include: { materialTransactions: { orderBy: { recordedAt: "asc" } } }, orderBy: { createdAt: "desc" } });
}
export async function startSample(inquiryId: string, sampleId: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (sample.status !== "PLANNED" || !sample.initialCostReview) throw new ApiError(409, "Production requires a planned sample with its initial cost review", "SAMPLE_START_NOT_ALLOWED");
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { status: "IN_PROGRESS", startedAt: new Date() } });
    await businessAudit(tx, context, "DEVELOPMENT_SAMPLE_STARTED", "DevelopmentSample", sample.id, auditValues(sample), auditValues(updated));
    return updated;
  });
}
export async function recordMaterial(inquiryId: string, sampleId: string, input: MaterialTransaction, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (sample.status !== "IN_PROGRESS") throw new ApiError(409, "Material transactions require an in-progress sample", "SAMPLE_MATERIAL_STATUS_INVALID");
    const matching = sample.materialTransactions.filter((entry) => entry.materialReference === input.materialReference && entry.unit === input.unit);
    const issued = matching.filter((entry) => entry.transactionType === "ISSUED").reduce((sum, entry) => sum.add(entry.quantity), new Prisma.Decimal(0));
    const consumedOrReturned = matching.filter((entry) => entry.transactionType !== "ISSUED").reduce((sum, entry) => sum.add(entry.quantity), new Prisma.Decimal(0));
    const nextQuantity = new Prisma.Decimal(input.quantity);
    if (input.transactionType !== "ISSUED" && consumedOrReturned.add(nextQuantity).greaterThan(issued)) {
      throw new ApiError(422, "Consumed and returned quantities cannot exceed issued quantity for the same material and unit", "SAMPLE_MATERIAL_BALANCE_EXCEEDED");
    }
    const transaction = await tx.developmentSampleMaterialTransaction.create({ data: { sampleId, ...input, quantity: new Prisma.Decimal(input.quantity), recordedById: context.actorId } });
    await businessAudit(tx, context, `SAMPLE_MATERIAL_${input.transactionType}`, "DevelopmentSampleMaterialTransaction", transaction.id, undefined, auditValues(transaction));
    return transaction;
  });
}
export async function completeSample(inquiryId: string, sampleId: string, route: RouteStep[], notes: string | null | undefined, rejectedQuantity: string | null | undefined, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (sample.status !== "IN_PROGRESS") throw new ApiError(409, "Only an in-progress sample can be completed", "SAMPLE_COMPLETION_NOT_ALLOWED");
    if (new Set(route.map((step) => step.sequence)).size !== route.length) throw new ApiError(422, "Production route sequence numbers must be unique", "SAMPLE_ROUTE_SEQUENCE_DUPLICATE");
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { status: "COMPLETED", completedAt: new Date(), productionData: { route: route as unknown as Prisma.InputJsonValue, notes: notes ?? null, rejectedQuantity: rejectedQuantity ?? null } as Prisma.InputJsonValue } });
    await businessAudit(tx, context, "DEVELOPMENT_SAMPLE_COMPLETED", "DevelopmentSample", sample.id, auditValues(sample), auditValues(updated));
    return updated;
  });
}
export async function recordCostReview(inquiryId: string, sampleId: string, phase: "INITIAL" | "FINAL", review: Record<string, unknown>, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (phase === "INITIAL" && !["PLANNED", "IN_PROGRESS"].includes(sample.status)) throw new ApiError(409, "Initial cost review must precede sample completion", "INITIAL_SAMPLE_COST_REVIEW_LATE");
    if (phase === "FINAL" && sample.status !== "COMPLETED") throw new ApiError(409, "Final commercial cost confirmation requires completed sample production", "FINAL_SAMPLE_COST_REVIEW_EARLY");
    const key = phase === "INITIAL" ? "initialCostReview" : "finalCostReview";
    if (sample[key] !== null) throw new ApiError(409, `${phase} cost review is already recorded and cannot be overwritten`, "SAMPLE_COST_REVIEW_IMMUTABLE");
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { [key]: review as Prisma.InputJsonValue } });
    await businessAudit(tx, context, `SAMPLE_${phase}_COST_REVIEW_RECORDED`, "DevelopmentSample", sample.id, auditValues(sample[key]), auditValues(review));
    return updated;
  });
}
export async function recordValidation(inquiryId: string, sampleId: string, outcome: string, technicalDifferences: string[], notes: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (sample.status !== "COMPLETED") throw new ApiError(409, "Internal validation requires completed sample production", "SAMPLE_VALIDATION_EARLY");
    const status = outcome === "PASS" ? "INTERNALLY_VALIDATED" : outcome;
    const validation = { outcome, technicalDifferences, notes, reviewedById: context.actorId, reviewedAt: new Date() };
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { status, validation } });
    await businessAudit(tx, context, "DEVELOPMENT_SAMPLE_VALIDATED", "DevelopmentSample", sample.id, undefined, auditValues(validation));
    return updated;
  });
}
export async function retainCounterSample(inquiryId: string, sampleId: string, record: Record<string, unknown>, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (sample.status !== "INTERNALLY_VALIDATED" || sample.validation === null || (sample.validation as { outcome?: string }).outcome !== "PASS") throw new ApiError(409, "Counter-sample retention requires a passed internal validation", "COUNTER_SAMPLE_VALIDATION_REQUIRED");
    if (sample.counterSample !== null) throw new ApiError(409, "Counter-sample retention is immutable once recorded", "COUNTER_SAMPLE_ALREADY_RETAINED");
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { counterSample: { ...record, recordedById: context.actorId, recordedAt: new Date() } as Prisma.InputJsonValue } });
    await businessAudit(tx, context, "COUNTER_SAMPLE_RETAINED", "DevelopmentSample", sample.id, undefined, auditValues(updated.counterSample));
    return updated;
  });
}
export async function qaRelease(inquiryId: string, sampleId: string, physicalSampleId: string, sampleRevision: number, reason: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (sample.status !== "INTERNALLY_VALIDATED" || (sample.validation as { outcome?: string } | null)?.outcome !== "PASS" || !sample.counterSample || !sample.finalCostReview) throw new ApiError(409, "Management QA release requires passing validation, final cost confirmation and retained counter-sample", "SAMPLE_QA_RELEASE_BLOCKED");
    if (sample.createdById === context.actorId) throw new ApiError(403, "QA release requires maker-checker separation", "SAMPLE_QA_MAKER_CHECKER_REQUIRED");
    if (!sample.physicalSampleId || sample.physicalSampleId !== physicalSampleId || sample.sampleRevision !== sampleRevision) throw new ApiError(422, "QA release must identify the exact physical sample and revision", "SAMPLE_QA_IDENTITY_MISMATCH");
    const releasedAt = new Date();
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { status: "QA_RELEASED", qaApprovalById: context.actorId, qaApprovedAt: releasedAt, validation: { ...(sample.validation as object), qaReason: reason, qaReleasedAt: releasedAt, qaReleasedById: context.actorId } as Prisma.InputJsonValue } });
    await businessAudit(tx, context, "DEVELOPMENT_SAMPLE_QA_RELEASED", "DevelopmentSample", sample.id, auditValues(sample), auditValues(updated), reason);
    return updated;
  });
}
export async function dispatchSample(inquiryId: string, sampleId: string, dispatch: Record<string, unknown>, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    if (sample.status !== "QA_RELEASED" || !sample.qaApprovalById || !sample.counterSample || !sample.finalCostReview || (sample.validation as { outcome?: string } | null)?.outcome !== "PASS") throw new ApiError(409, "Dispatch is locked until QA release, cost confirmation, internal validation and counter-sample controls are complete", "SAMPLE_DISPATCH_LOCKED");
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { status: "DISPATCHED", dispatchData: { ...dispatch, dispatchedById: context.actorId } as Prisma.InputJsonValue } });
    await businessAudit(tx, context, "DEVELOPMENT_SAMPLE_DISPATCHED", "DevelopmentSample", sample.id, auditValues(sample), auditValues(updated));
    return updated;
  });
}
export async function recordCustomerResponse(inquiryId: string, sampleId: string, response: Record<string, unknown>, context: Context) {
  return prisma.$transaction(async (tx) => {
    const sample = await findSample(tx, inquiryId, sampleId);
    const inquiry = await tx.inquiry.findUnique({ where: { id: inquiryId } });
    if (!inquiry) throw new ApiError(404, "Inquiry not found", "INQUIRY_NOT_FOUND");
    requireMarketingOwner(inquiry, { id: context.actorId, role: context.role });
    if (sample.status !== "DISPATCHED") throw new ApiError(409, "Customer response can be recorded only after dispatch", "SAMPLE_RESPONSE_BEFORE_DISPATCH");
    const updated = await tx.developmentSample.update({ where: { id: sample.id }, data: { status: "CUSTOMER_RESPONSE_RECORDED", customerOutcome: { ...response, recordedById: context.actorId } as Prisma.InputJsonValue } });
    await businessAudit(tx, context, "SAMPLE_CUSTOMER_RESPONSE_RECORDED", "DevelopmentSample", sample.id, auditValues(sample), auditValues(updated));
    return updated;
  });
}
