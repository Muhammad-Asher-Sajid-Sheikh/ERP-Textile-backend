import { randomUUID } from "node:crypto";
import { Prisma, type Inquiry, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import { requireMarketingOwner } from "./workflow-access.service.js";
import type { CreateSdar, ProductionInputs, UpdateSdar } from "../validators/sdar.validator.js";

type Context = BusinessContext & { role: Role };
const versionInclude = { b3Snapshot: true, b4Snapshot: true } satisfies Prisma.SampleDevelopmentRequestVersionInclude;

async function inquiryForWrite(tx: Prisma.TransactionClient, inquiryId: string, context: Context) {
  const inquiry = await tx.inquiry.findUnique({ where: { id: inquiryId } });
  if (!inquiry) throw new ApiError(404, "Inquiry not found", "INQUIRY_NOT_FOUND");
  requireMarketingOwner(inquiry, { id: context.actorId, role: context.role });
  if (["CLOSED", "DUPLICATE_LINKED"].includes(inquiry.status)) {
    throw new ApiError(409, "Sample development cannot be initiated for a closed or duplicate inquiry", "SDAR_INQUIRY_INELIGIBLE");
  }
  return inquiry;
}

async function validateCommercialBasis(tx: Prisma.TransactionClient, inquiryId: string, input: Partial<CreateSdar>) {
  let ecsVersion: { id: string; status: string; ecs: { inquiryId: string }; commercialApprovals: Array<{ status: string }> } | null = null;
  let quotationVersion: { id: string; status: string; provisionalPrice: boolean; ecsVersionId: string; quotation: { inquiryId: string } } | null = null;
  if (input.ecsVersionId) {
    ecsVersion = await tx.ecsVersion.findFirst({ where: { id: input.ecsVersionId }, select: { id: true, status: true, ecs: { select: { inquiryId: true } }, commercialApprovals: { select: { status: true } } } });
    if (!ecsVersion || ecsVersion.ecs.inquiryId !== inquiryId) throw new ApiError(422, "ECS version must belong to the originating inquiry", "SDAR_ECS_MISMATCH");
  }
  if (input.quotationVersionId) {
    quotationVersion = await tx.quotationVersion.findFirst({
      where: { id: input.quotationVersionId },
      select: { id: true, status: true, provisionalPrice: true, ecsVersionId: true, quotation: { select: { inquiryId: true } } },
    });
    if (!quotationVersion || quotationVersion.quotation.inquiryId !== inquiryId) throw new ApiError(422, "Quotation version must belong to the originating inquiry", "SDAR_QUOTATION_MISMATCH");
    if (ecsVersion && quotationVersion.ecsVersionId !== ecsVersion.id) throw new ApiError(422, "Quotation version must use the selected ECS version", "SDAR_COMMERCIAL_VERSION_MISMATCH");
  }
  if (input.commercialBasis === "FIRM_PRICE" && (!quotationVersion || quotationVersion.provisionalPrice)) {
    throw new ApiError(422, "Firm-price development requires a non-provisional quotation version", "SDAR_FIRM_PRICE_BASIS_REQUIRED");
  }
  if (input.commercialBasis === "PROVISIONAL_PRICE" && (!quotationVersion || !quotationVersion.provisionalPrice)) {
    throw new ApiError(422, "Provisional development requires the exact provisional quotation version", "SDAR_PROVISIONAL_PRICE_BASIS_REQUIRED");
  }
  if (input.commercialBasis !== "DEFERRED_UNTIL_SAMPLE") {
    const approved = ecsVersion?.commercialApprovals.some((approval) => ["APPROVED", "APPROVED_WITH_CONDITIONS"].includes(approval.status));
    if (!approved || !["APPROVED_FOR_ISSUE", "ISSUED", "NEGOTIATION"].includes(quotationVersion?.status ?? "")) {
      throw new ApiError(409, "Selected ECS and quotation versions must have recorded commercial approval", "SDAR_COMMERCIAL_APPROVAL_REQUIRED");
    }
  }
  if (input.commercialBasis === "DEFERRED_UNTIL_SAMPLE" && ecsVersion && ecsVersion.status !== "PRICE_DEFERRED") {
    throw new ApiError(422, "Deferred sample development must reference an ECS version with deferred-price disposition", "SDAR_ECS_NOT_DEFERRED");
  }
  if (input.commercialBasis === "DEFERRED_UNTIL_SAMPLE" && !input.deferredCostingReason?.trim()) {
    throw new ApiError(422, "Record why reliable costing is deferred until sample development", "SDAR_DEFERRED_COSTING_REASON_REQUIRED");
  }
}

async function validateSnapshot(tx: Prisma.TransactionClient, id: string | null | undefined, specClass: "B3" | "B4", subjectType: string, subjectId: string) {
  if (!id) return;
  const ref = await tx.technicalSpecificationSnapshotReference.findUnique({ where: { snapshotId: id } });
  if (!ref || ref.specClass !== specClass || ref.subjectType !== subjectType || ref.subjectId !== subjectId) {
    throw new ApiError(422, `${specClass} snapshot must match the exact SDAR version`, "SDAR_SPECIFICATION_SNAPSHOT_MISMATCH");
  }
}

function costSum(input: Partial<CreateSdar>) {
  const costs = [input.expectedMaterialCost, input.expectedServiceCost, input.expectedCourierCost, input.expectedOtherCost]
    .filter((value): value is string => value !== undefined && value !== null)
    .map((value) => new Prisma.Decimal(value));
  return costs.reduce((sum, value) => sum.add(value), new Prisma.Decimal(0));
}
function checkCeiling(input: Partial<CreateSdar>) {
  if (input.costCeiling && costSum(input).greaterThan(input.costCeiling)) {
    throw new ApiError(422, "Expected development cost exceeds the recorded cost ceiling", "SDAR_COST_CEILING_EXCEEDED");
  }
}

export async function createSdar(inquiryId: string, input: CreateSdar, context: Context) {
  const inquiry = await prisma.$transaction(async (tx) => {
    const inquiry = await inquiryForWrite(tx, inquiryId, context);
    await validateCommercialBasis(tx, inquiryId, input);
    await validateSnapshot(tx, input.b3SnapshotId, "B3", "INQUIRY", inquiryId);
    await validateSnapshot(tx, input.b4SnapshotId, "B4", "INQUIRY", inquiryId);
    checkCeiling(input);
    const requestId = randomUUID();
    const requestNumber = `SDAR-${inquiry.irn}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const request = await tx.sampleDevelopmentRequest.create({
      data: { id: requestId, requestNumber, inquiryId, customerId: inquiry.customerId, createdById: context.actorId },
    });
    const version = await tx.sampleDevelopmentRequestVersion.create({
      data: {
        requestId, version: 1, inquiryId,
        ecsVersionId: input.ecsVersionId, quotationVersionId: input.quotationVersionId,
        commercialBasis: input.commercialBasis, ultimateClient: input.ultimateClient,
        seasonProgram: input.seasonProgram ?? inquiry.seasonProgram,
        commercialAssumptions: input.commercialAssumptions, priceValidity: input.priceValidity,
        revalidationConditions: input.revalidationConditions, deferredCostingReason: input.deferredCostingReason,
        sampleType: input.sampleType, purpose: input.purpose, productReference: input.productReference,
        b3SnapshotId: input.b3SnapshotId, b4SnapshotId: input.b4SnapshotId,
        designVersion: input.designVersion, quantity: input.quantity, quantityUnit: input.quantityUnit,
        requiredDate: input.requiredDate, dispatchDestination: input.dispatchDestination,
        customerRequirements: input.customerRequirements as Prisma.InputJsonValue,
        costCurrency: input.costCurrency, expectedMaterialCost: input.expectedMaterialCost,
        expectedServiceCost: input.expectedServiceCost, expectedCourierCost: input.expectedCourierCost,
        expectedOtherCost: input.expectedOtherCost, costCeiling: input.costCeiling, payer: input.payer,
        customerSeriousness: input.customerSeriousness, commercialJustification: input.commercialJustification,
        costRecoveryResponsibility: input.costRecoveryResponsibility, riskAssessment: input.riskAssessment,
        assignedMarketingId: input.assignedMarketingId ?? inquiry.merchandiserId,
        internalReviewRequirements: input.internalReviewRequirements, createdById: context.actorId,
      }, include: versionInclude,
    });
    await businessAudit(tx, context, "SDAR_CREATED", "SampleDevelopmentRequest", request.id, undefined, auditValues({ request, version }));
    return { ...request, versions: [version] };
  });
  return inquiry;
}

export async function listSdars(inquiryId: string, page: { page: number; pageSize: number }, context: Context) {
  const inquiry = await prisma.inquiry.findUnique({ where: { id: inquiryId } });
  if (!inquiry) throw new ApiError(404, "Inquiry not found", "INQUIRY_NOT_FOUND");
  if (context.role === "MARKETING") requireMarketingOwner(inquiry, { id: context.actorId, role: context.role });
  const where = { inquiryId };
  const [data, total] = await prisma.$transaction([
    prisma.sampleDevelopmentRequest.findMany({ where, include: { versions: { where: { version: { not: undefined } }, orderBy: { version: "desc" }, take: 1, include: versionInclude } }, orderBy: { createdAt: "desc" }, skip: (page.page - 1) * page.pageSize, take: page.pageSize }),
    prisma.sampleDevelopmentRequest.count({ where }),
  ]);
  return { data, meta: { page: page.page, pageSize: page.pageSize, total, totalPages: Math.ceil(total / page.pageSize) } };
}

export async function getSdar(inquiryId: string, requestId: string, context: Context) {
  const request = await prisma.sampleDevelopmentRequest.findFirst({ where: { id: requestId, inquiryId }, include: { versions: { orderBy: { version: "desc" }, include: versionInclude } } });
  if (!request) throw new ApiError(404, "Sample development request not found", "SDAR_NOT_FOUND");
  if (context.role === "MARKETING") {
    const inquiry = await prisma.inquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    requireMarketingOwner(inquiry, { id: context.actorId, role: context.role });
  }
  return request;
}

async function currentDraft(tx: Prisma.TransactionClient, inquiryId: string, requestId: string, expectedVersion: number) {
  const request = await tx.sampleDevelopmentRequest.findFirst({ where: { id: requestId, inquiryId }, include: { versions: { where: { version: expectedVersion }, take: 1 } } });
  if (!request || !request.versions[0]) throw new ApiError(404, "SDAR version not found", "SDAR_VERSION_NOT_FOUND");
  const version = request.versions[0];
  if (version.status !== "DRAFT" && version.status !== "PENDING_PRODUCTION_INPUT") throw new ApiError(409, "Only an editable SDAR draft can be changed", "SDAR_VERSION_LOCKED");
  if (request.currentVersion !== expectedVersion) throw new ApiError(409, "SDAR version is stale", "SDAR_STALE_VERSION");
  return { request, version };
}

export async function updateSdar(inquiryId: string, requestId: string, input: UpdateSdar, context: Context) {
  return prisma.$transaction(async (tx) => {
    const inquiry = await inquiryForWrite(tx, inquiryId, context);
    const { request, version } = await currentDraft(tx, inquiryId, requestId, input.expectedVersion);
    await validateCommercialBasis(tx, inquiryId, input);
    await validateSnapshot(tx, input.b3SnapshotId, "B3", "INQUIRY", inquiryId);
    await validateSnapshot(tx, input.b4SnapshotId, "B4", "INQUIRY", inquiryId);
    checkCeiling(input);
    const { expectedVersion: _expectedVersion, ...data } = input;
    const updated = await tx.sampleDevelopmentRequestVersion.update({
      where: { id: version.id },
      data: {
        ...data,
        customerRequirements: data.customerRequirements as Prisma.InputJsonValue | undefined,
        seasonProgram: data.seasonProgram ?? inquiry.seasonProgram,
        assignedMarketingId: data.assignedMarketingId,
      }, include: versionInclude,
    });
    await businessAudit(tx, context, "SDAR_DRAFT_UPDATED", "SampleDevelopmentRequest", requestId, auditValues(version), auditValues(updated));
    return updated;
  });
}

export async function recordProductionInputs(inquiryId: string, requestId: string, expectedVersion: number, inputs: ProductionInputs, context: Context) {
  return prisma.$transaction(async (tx) => {
    const { request, version } = await currentDraft(tx, inquiryId, requestId, expectedVersion);
    const updated = await tx.sampleDevelopmentRequestVersion.update({ where: { id: version.id }, data: { productionInputs: inputs as unknown as Prisma.InputJsonValue, status: "DRAFT" } });
    await businessAudit(tx, context, "SDAR_PRODUCTION_INPUTS_RECORDED", "SampleDevelopmentRequest", requestId, auditValues(version.productionInputs), auditValues(inputs));
    return updated;
  });
}

export async function submitSdar(inquiryId: string, requestId: string, expectedVersion: number, context: Context) {
  return prisma.$transaction(async (tx) => {
    const inquiry = await inquiryForWrite(tx, inquiryId, context);
    const { request, version } = await currentDraft(tx, inquiryId, requestId, expectedVersion);
    if (!version.productionInputs || !version.requiredDate || !version.dispatchDestination || !version.costCeiling || !version.payer || !version.customerSeriousness || !version.riskAssessment) {
      throw new ApiError(409, "SDAR requires Production inputs, dates, destination, cost ceiling, payer, customer justification and risk assessment", "SDAR_SUBMISSION_INCOMPLETE");
    }
    if (version.commercialBasis === "DEFERRED_UNTIL_SAMPLE" && !version.deferredCostingReason) throw new ApiError(409, "Deferred-costing rationale is required", "SDAR_DEFERRED_COSTING_REASON_REQUIRED");
    const updated = await tx.sampleDevelopmentRequestVersion.update({ where: { id: version.id }, data: { status: "PENDING_MANAGEMENT_AUTHORIZATION", submittedAt: new Date() } });
    await tx.sampleDevelopmentRequest.update({ where: { id: requestId }, data: { status: "PENDING_MANAGEMENT_AUTHORIZATION" } });
    await businessAudit(tx, context, "SDAR_SUBMITTED", "SampleDevelopmentRequest", requestId, auditValues(version), auditValues(updated));
    return updated;
  });
}

export async function decideSdar(inquiryId: string, requestId: string, expectedVersion: number, decision: "AUTHORIZE" | "REJECT", reason: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.sampleDevelopmentRequest.findFirst({ where: { id: requestId, inquiryId }, include: { versions: { where: { version: expectedVersion }, take: 1 } } });
    const version = request?.versions[0];
    if (!request || !version || request.currentVersion !== expectedVersion) throw new ApiError(404, "Current SDAR version not found", "SDAR_VERSION_NOT_FOUND");
    if (request.createdById === context.actorId) throw new ApiError(403, "Management authorization requires maker-checker separation", "SDAR_MAKER_CHECKER_REQUIRED");
    if (version.status !== "PENDING_MANAGEMENT_AUTHORIZATION") throw new ApiError(409, "SDAR is not awaiting Management authorization", "SDAR_DECISION_NOT_ALLOWED");
    if (decision === "AUTHORIZE" && version.commercialBasis === "DEFERRED_UNTIL_SAMPLE" && !version.deferredCostingReason) throw new ApiError(409, "Deferred pricing risk is not documented", "SDAR_DEFERRED_RISK_UNDOCUMENTED");
    const status = decision === "AUTHORIZE" ? "AUTHORIZED" : "REJECTED";
    const updated = await tx.sampleDevelopmentRequestVersion.update({ where: { id: version.id }, data: { status, managementDecision: decision, managementDecisionById: context.actorId, managementDecisionAt: new Date(), approvedAt: decision === "AUTHORIZE" ? new Date() : null, rejectedAt: decision === "REJECT" ? new Date() : null, decisionReason: reason } });
    await tx.sampleDevelopmentRequest.update({ where: { id: requestId }, data: { status } });
    await businessAudit(tx, context, decision === "AUTHORIZE" ? "SDAR_AUTHORIZED" : "SDAR_REJECTED", "SampleDevelopmentRequest", requestId, auditValues(version), auditValues(updated), reason);
    return updated;
  });
}

export async function reviseSdar(inquiryId: string, requestId: string, expectedVersion: number, reason: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    await inquiryForWrite(tx, inquiryId, context);
    const request = await tx.sampleDevelopmentRequest.findFirst({ where: { id: requestId, inquiryId }, include: { versions: { where: { version: expectedVersion }, take: 1 } } });
    const version = request?.versions[0];
    if (!request || !version || request.currentVersion !== expectedVersion) throw new ApiError(404, "Current SDAR version not found", "SDAR_VERSION_NOT_FOUND");
    if (!["AUTHORIZED", "REJECTED", "ON_HOLD", "DRAFT", "PENDING_PRODUCTION_INPUT"].includes(version.status)) throw new ApiError(409, "SDAR cannot be revised from its current status", "SDAR_REVISION_NOT_ALLOWED");
    const { id: _id, ...copy } = version;
    const next = await tx.sampleDevelopmentRequestVersion.create({
      data: {
        ...copy,
        id: randomUUID(), version: expectedVersion + 1, status: "DRAFT", createdById: context.actorId,
        customerRequirements: version.customerRequirements === null ? Prisma.DbNull : version.customerRequirements as Prisma.InputJsonValue,
        productionInputs: version.productionInputs === null ? Prisma.DbNull : version.productionInputs as Prisma.InputJsonValue,
        dispatchControls: version.dispatchControls === null ? Prisma.DbNull : version.dispatchControls as Prisma.InputJsonValue,
        managementDecision: null, managementDecisionById: null, managementDecisionAt: null,
        submittedAt: null, approvedAt: null, rejectedAt: null, decisionReason: null,
      },
    });
    await tx.sampleDevelopmentRequest.update({ where: { id: requestId }, data: { currentVersion: next.version, status: "DRAFT" } });
    await businessAudit(tx, context, "SDAR_REVISED", "SampleDevelopmentRequest", requestId, auditValues(version), auditValues(next), reason);
    return next;
  });
}

export async function transitionSdar(inquiryId: string, requestId: string, expectedVersion: number, status: "ON_HOLD" | "CANCELLED", reason: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    await inquiryForWrite(tx, inquiryId, context);
    const request = await tx.sampleDevelopmentRequest.findFirst({ where: { id: requestId, inquiryId }, include: { versions: { where: { version: expectedVersion }, take: 1 } } });
    const version = request?.versions[0];
    if (!request || !version || request.currentVersion !== expectedVersion) throw new ApiError(404, "Current SDAR version not found", "SDAR_VERSION_NOT_FOUND");
    if (!(["DRAFT", "PENDING_PRODUCTION_INPUT", "PENDING_MANAGEMENT_AUTHORIZATION", "AUTHORIZED"].includes(version.status))) throw new ApiError(409, "SDAR cannot transition from its current status", "SDAR_TRANSITION_NOT_ALLOWED");
    const updated = await tx.sampleDevelopmentRequestVersion.update({ where: { id: version.id }, data: { status, decisionReason: reason } });
    await tx.sampleDevelopmentRequest.update({ where: { id: requestId }, data: { status } });
    await businessAudit(tx, context, `SDAR_${status}`, "SampleDevelopmentRequest", requestId, auditValues(version), auditValues(updated), reason);
    return updated;
  });
}
