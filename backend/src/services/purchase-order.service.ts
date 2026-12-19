import { randomUUID } from "node:crypto";
import { Prisma, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import { requireMarketingOwner } from "./workflow-access.service.js";
import { prepareEvidence } from "./evidence.service.js";
import type { Amendment, RegisterPo, VerifyPo } from "../validators/purchase-order.validator.js";

type Context = BusinessContext & { role: Role; department?: string | null };
function denyPdsCmCustomerPo(context: Context) { if (context.department?.trim().toUpperCase() === "PD-SCM") throw new ApiError(403, "PD-SCM vendor procurement must not expose customer PO pricing or buyer terms", "PDSCM_CUSTOMER_PO_RESTRICTED"); }
const includeRevision = { lines: { include: { inquiry: { select: { irn: true, createdById: true } }, b3Snapshot: true, b4Snapshot: true, developmentSample: true }, orderBy: { lineNumber: "asc" } }, verifications: { orderBy: { area: "asc" } }, discrepancies: { orderBy: { createdAt: "asc" } } } satisfies Prisma.PurchaseOrderRevisionInclude;

async function validateLines(tx: Prisma.TransactionClient, customerId: string, lines: RegisterPo["lines"], context: Context) {
  for (const line of lines) {
    const inquiry = await tx.inquiry.findUnique({ where: { id: line.inquiryId } });
    if (!inquiry || inquiry.customerId !== customerId) throw new ApiError(422, "Every PO line must reference an inquiry for the PO customer", "PO_LINE_INQUIRY_CUSTOMER_MISMATCH");
    if (context.role === "MARKETING") requireMarketingOwner(inquiry, { id: context.actorId, role: context.role });
    const ecs = await tx.ecsVersion.findFirst({ where: { id: line.ecsVersionId, ecs: { inquiryId: inquiry.id } }, select: { id: true, commercialApprovals: { select: { status: true } } } });
    if (!ecs) throw new ApiError(422, "PO line ECS version must belong to its exact inquiry", "PO_LINE_ECS_MISMATCH");
    const quote = await tx.quotationVersion.findFirst({ where: { id: line.quotationVersionId, quotation: { inquiryId: inquiry.id } }, select: { id: true, ecsVersionId: true, status: true, articles: { select: { articleCode: true, unitPrice: true, currency: true } } } });
    if (!quote || quote.ecsVersionId !== ecs.id) throw new ApiError(422, "PO line quotation must use the linked ECS version and inquiry", "PO_LINE_QUOTATION_MISMATCH");
    if (!["ISSUED", "NEGOTIATION", "COMMERCIALLY_ACCEPTED_IN_PRINCIPLE"].includes(quote.status)) throw new ApiError(422, "PO line must cite an issued quotation version", "PO_LINE_QUOTATION_NOT_ISSUED");
    if (!quote.articles.some((article) => article.articleCode === line.skuReference)) throw new ApiError(422, "PO SKU reference must map to an article in the exact quotation version", "PO_LINE_SKU_QUOTATION_MISMATCH");
    const approved = ecs.commercialApprovals.some((approval) => ["APPROVED", "APPROVED_WITH_CONDITIONS"].includes(approval.status));
    if (!approved) throw new ApiError(422, "PO line ECS version has no recorded commercial approval", "PO_LINE_ECS_NOT_APPROVED");
    if (line.sdarVersionId) {
      const sdar = await tx.sampleDevelopmentRequestVersion.findFirst({ where: { id: line.sdarVersionId, inquiryId: inquiry.id }, select: { status: true } });
      if (!sdar || sdar.status !== "AUTHORIZED") throw new ApiError(422, "PO sample provenance must reference an authorized SDAR version", "PO_LINE_SDAR_NOT_AUTHORIZED");
    }
    const sample = await tx.developmentSample.findFirst({ where: { id: line.developmentSampleId, inquiryId: inquiry.id }, select: { id: true, customerOutcome: true } });
    if (!sample || (sample.customerOutcome as { outcome?: string } | null)?.outcome !== "APPROVED") throw new ApiError(422, "PO line requires a customer-approved sample from the same inquiry", "PO_LINE_SAMPLE_NOT_APPROVED");
    for (const [id, specClass] of [[line.b3SnapshotId, "B3"], [line.b4SnapshotId, "B4"]] as const) {
      if (!id) continue;
      const ref = await tx.technicalSpecificationSnapshotReference.findUnique({ where: { snapshotId: id } });
      if (!ref || ref.specClass !== specClass || ref.subjectType !== "INQUIRY" || ref.subjectId !== inquiry.id) throw new ApiError(422, `PO ${specClass} snapshot must match the line inquiry`, "PO_LINE_SPECIFICATION_MISMATCH");
    }
  }
}

function attachmentData(input: RegisterPo) {
  if (!input.attachment) return {};
  const evidence = prepareEvidence({ source: "OTHER", receivedAt: new Date(), message: input.originalDocument ?? undefined, attachment: input.attachment });
  return { attachmentBytes: evidence.attachmentBytes, attachmentSha256: evidence.attachmentSha256, filename: evidence.filename, mediaType: evidence.mediaType };
}
function lineData(lines: RegisterPo["lines"]) {
  return lines.map((line) => ({
    lineNumber: line.lineNumber, inquiryId: line.inquiryId, ecsVersionId: line.ecsVersionId,
    quotationVersionId: line.quotationVersionId, sdarVersionId: line.sdarVersionId,
    developmentSampleId: line.developmentSampleId,
    skuReference: line.skuReference, b3SnapshotId: line.b3SnapshotId, b4SnapshotId: line.b4SnapshotId,
    quantity: new Prisma.Decimal(line.quantity), quantityUnit: line.quantityUnit,
    quantityTolerance: line.quantityTolerance, promisedDeliveryDate: line.promisedDeliveryDate,
    destination: line.destination, incoterm: line.incoterm, packingRequirement: line.packingRequirement,
    inspectionRequirement: line.inspectionRequirement,
    unitPrice: new Prisma.Decimal(line.unitPrice), currency: line.currency,
  }));
}
async function saveRevision(tx: Prisma.TransactionClient, poId: string, revision: number, input: RegisterPo, context: Context, amendmentReason?: string) {
  await validateLines(tx, input.customerId, input.lines, context);
  const revisionRecord = await tx.purchaseOrderRevision.create({
    data: {
      purchaseOrderId: poId, revision, poDate: input.poDate, sourceChannel: input.sourceChannel,
      paymentTerms: input.paymentTerms, paymentMethod: input.paymentMethod,
      originalDocument: input.originalDocument, ...attachmentData(input), amendmentReason, createdById: context.actorId,
      lines: { create: lineData(input.lines) },
    }, include: includeRevision,
  });
  await businessAudit(tx, context, amendmentReason ? "PO_AMENDMENT_REGISTERED" : "PO_REGISTERED", "PurchaseOrderRevision", revisionRecord.id, undefined, auditValues(revisionRecord), amendmentReason);
  return revisionRecord;
}
export async function registerPo(input: RegisterPo, context: Context) {
  if (!input.attachment) throw new ApiError(422, "Upload the original received PO document to preserve its exact bytes", "PO_ORIGINAL_DOCUMENT_REQUIRED");
  try {
    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
      if (!customer || !customer.active) throw new ApiError(404, "Active customer not found", "CUSTOMER_NOT_FOUND");
      const po = await tx.purchaseOrder.create({ data: { customerId: customer.id, buyerLegalEntity: input.buyerLegalEntity, poNumber: input.poNumber, registeredById: context.actorId } });
      const revision = await saveRevision(tx, po.id, 1, input, context);
      await businessAudit(tx, context, "PO_RECEIPT_REGISTERED", "PurchaseOrder", po.id, undefined, auditValues({ id: po.id, customerId: po.customerId, poNumber: po.poNumber, revision: revision.id }));
      return { ...po, revisions: [revision] };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ApiError(409, "This customer PO number is already registered", "PO_DUPLICATE");
    throw error;
  }
}
export async function listPos(page: { page: number; pageSize: number }, context: Context, status?: string) {
  denyPdsCmCustomerPo(context);
  const where = {
    ...(status ? { status } : {}),
    ...(context.role === "MARKETING" ? { revisions: { some: { lines: { every: { inquiry: { createdById: context.actorId } } } } } } : {}),
  };
  const [data, total] = await prisma.$transaction([
    prisma.purchaseOrder.findMany({ where, include: { revisions: { where: { revision: { gt: 0 } }, orderBy: { revision: "desc" }, take: 1, include: includeRevision } }, orderBy: { registeredAt: "desc" }, skip: (page.page - 1) * page.pageSize, take: page.pageSize }),
    prisma.purchaseOrder.count({ where }),
  ]);
  return { data, meta: { page: page.page, pageSize: page.pageSize, total, totalPages: Math.ceil(total / page.pageSize) } };
}
export async function getPo(poId: string, context: Context) {
  denyPdsCmCustomerPo(context);
  const po = await prisma.purchaseOrder.findUnique({ where: { id: poId }, include: { revisions: { orderBy: { revision: "desc" }, include: includeRevision } } });
  if (!po) throw new ApiError(404, "Purchase order not found", "PO_NOT_FOUND");
  if (context.role === "MARKETING" && po.revisions.some((revision) => revision.lines.some((line) => line.inquiry.createdById !== context.actorId))) throw new ApiError(403, "PO contains an inquiry not owned by this Marketing user", "WORKFLOW_OWNER_REQUIRED");
  return po;
}
export async function amendPo(poId: string, input: Amendment, context: Context) {
  if (!input.attachment) throw new ApiError(422, "Upload the original customer amendment document", "PO_AMENDMENT_DOCUMENT_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, include: { revisions: { where: { revision: input.expectedRevision }, take: 1, include: includeRevision } } });
    if (!po || !po.revisions[0] || po.currentRevision !== input.expectedRevision) throw new ApiError(409, "PO revision is stale or missing", "PO_REVISION_STALE");
    const old = po.revisions[0];
    if (context.role === "MARKETING") for (const line of old.lines) if (line.inquiry.createdById !== context.actorId) throw new ApiError(403, "PO contains an inquiry not owned by this Marketing user", "WORKFLOW_OWNER_REQUIRED");
    const { expectedRevision, amendmentReason, ...doc } = input;
    const next = await saveRevision(tx, poId, expectedRevision + 1, { ...doc, customerId: po.customerId }, context, amendmentReason);
    await tx.purchaseOrderRevision.update({ where: { id: old.id }, data: { status: "SUPERSEDED", supersededAt: new Date() } });
    await tx.purchaseOrder.update({ where: { id: poId }, data: { currentRevision: next.revision, status: "RECEIVED" } });
    return next;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
export async function verifyPoRevision(poId: string, revisionId: string, input: VerifyPo, context: Context) {
  return prisma.$transaction(async (tx) => {
    const revision = await tx.purchaseOrderRevision.findFirst({ where: { id: revisionId, purchaseOrderId: poId }, include: { purchaseOrder: true, lines: { include: { inquiry: true, b3Snapshot: true, b4Snapshot: true, developmentSample: true, quotationVersion: { include: { articles: true } } } } } });
    if (!revision) throw new ApiError(404, "PO revision not found", "PO_REVISION_NOT_FOUND");
    if (revision.revision !== revision.purchaseOrder.currentRevision || revision.status === "SUPERSEDED") throw new ApiError(409, "Only the current PO revision may be verified", "PO_REVISION_SUPERSEDED");
    const expectedRole = input.area === "TECHNICAL" || input.area === "DELIVERY_CAPACITY" ? "PRODUCTION" : input.area === "PAYMENT" ? "ACCOUNTS" : input.area === "SAMPLE_REFERENCE" ? "MERCHANDISE" : "MARKETING";
    if (context.role !== expectedRole) throw new ApiError(403, `The ${input.area} verification requires ${expectedRole}`, "PO_VERIFICATION_ROLE_REQUIRED");
    if (context.role === "MARKETING") for (const line of revision.lines) requireMarketingOwner(line.inquiry, { id: context.actorId, role: context.role });
    if (input.area !== "PAYMENT") {
      const receivedLineIds = new Set(revision.lines.map((line) => line.id));
      type Check = { lineId: string; b3SnapshotId?: string | null; b3Revision?: number | null; b4SnapshotId?: string | null; b4Revision?: number | null; sampleId?: string; sampleRevision?: number; articleCode?: string; quotationVersionId?: string; poUnitPrice?: string; poCurrency?: string; approvedUnitPrice?: string; approvedCurrency?: string; commercialTermsConfirmed?: boolean; confirmedQuantity?: string; quantityUnit?: string; tolerance?: string | null; promisedDeliveryDate?: Date | null; destination?: string | null; feasible?: boolean; incoterm?: string | null; packingRequirement?: string | null; inspectionRequirement?: string | null; documentReferences?: string[] };
      const checks = input.checks as Check[];
      const checkedLines = checks.map((check) => check.lineId);
      if (checkedLines.length !== receivedLineIds.size || new Set(checkedLines).size !== checkedLines.length || checkedLines.some((id) => !receivedLineIds.has(id))) {
        throw new ApiError(422, "Verification must cover each PO line exactly once", "PO_VERIFICATION_LINE_COVERAGE_INVALID");
      }
      if (input.outcome === "VERIFIED") {
        for (const check of checks) {
          const line = revision.lines.find((item) => item.id === check.lineId)!;
          if (input.area === "TECHNICAL" && (check.b3SnapshotId !== line.b3SnapshotId || check.b4SnapshotId !== line.b4SnapshotId || (check.b3Revision ?? null) !== (line.b3Snapshot?.revision ?? null) || (check.b4Revision ?? null) !== (line.b4Snapshot?.revision ?? null))) throw new ApiError(422, "Technical verification must confirm the exact B3/B4 revisions on each PO line", "PO_TECHNICAL_COMPARISON_MISMATCH");
          if (input.area === "SAMPLE_REFERENCE" && (!line.developmentSample || check.sampleId !== line.developmentSample.id || check.sampleRevision !== line.developmentSample.sampleRevision || (line.developmentSample.customerOutcome as { outcome?: string } | null)?.outcome !== "APPROVED")) throw new ApiError(422, "Sample verification must confirm the exact customer-approved sample and revision", "PO_SAMPLE_COMPARISON_MISMATCH");
          if (input.area === "COMMERCIAL") {
            const article = line.quotationVersion?.articles.find((candidate) => candidate.articleCode === check.articleCode);
            if (!check.poUnitPrice || !check.approvedUnitPrice || check.articleCode !== line.skuReference || check.quotationVersionId !== line.quotationVersionId || !article?.unitPrice || !line.unitPrice || new Prisma.Decimal(check.poUnitPrice).comparedTo(line.unitPrice) !== 0 || check.poCurrency !== line.currency || new Prisma.Decimal(check.approvedUnitPrice).comparedTo(article.unitPrice) !== 0 || check.approvedCurrency !== article.currency || check.commercialTermsConfirmed !== true) throw new ApiError(422, "Commercial verification does not match the exact issued quotation and PO line", "PO_COMMERCIAL_COMPARISON_MISMATCH");
          }
          if (input.area === "QUANTITY" && (!check.confirmedQuantity || new Prisma.Decimal(check.confirmedQuantity).comparedTo(line.quantity) !== 0 || check.quantityUnit !== line.quantityUnit || check.tolerance !== line.quantityTolerance)) throw new ApiError(422, "Quantity verification must confirm the registered PO quantity, unit and tolerance", "PO_QUANTITY_COMPARISON_MISMATCH");
          if (input.area === "DELIVERY_CAPACITY" && (!check.feasible || check.promisedDeliveryDate?.getTime() !== line.promisedDeliveryDate?.getTime() || check.destination !== line.destination)) throw new ApiError(422, "Delivery/capacity verification must confirm the PO date and destination", "PO_DELIVERY_COMPARISON_MISMATCH");
          if (input.area === "DOCUMENTATION" && (check.incoterm !== line.incoterm || check.packingRequirement !== line.packingRequirement || check.inspectionRequirement !== line.inspectionRequirement || !check.documentReferences?.length)) throw new ApiError(422, "Documentation verification must confirm Incoterm, packing, inspection and supporting references", "PO_DOCUMENTATION_COMPARISON_MISMATCH");
        }
      }
    } else if (input.outcome === "VERIFIED" && (input.termsConfirmed !== true || input.paymentTerms !== revision.paymentTerms || input.paymentMethod !== revision.paymentMethod)) {
      throw new ApiError(422, "Payment verification must match the registered PO payment terms and method", "PO_PAYMENT_COMPARISON_MISMATCH");
    }
    const previous = await tx.purchaseOrderVerification.findUnique({ where: { poRevisionId_area: { poRevisionId: revisionId, area: input.area } } });
    const verification = await tx.purchaseOrderVerification.upsert({
      where: { poRevisionId_area: { poRevisionId: revisionId, area: input.area } },
      create: { poRevisionId: revisionId, area: input.area, outcome: input.outcome, findings: input.findings, evidence: input.evidence, data: input as unknown as Prisma.InputJsonValue, verifiedById: context.actorId },
      update: { outcome: input.outcome, findings: input.findings, evidence: input.evidence, data: input as unknown as Prisma.InputJsonValue, verifiedById: context.actorId, verifiedAt: new Date() },
    });
    if (input.outcome === "DISCREPANCY") await tx.purchaseOrderRevision.update({ where: { id: revisionId }, data: { status: "VERIFICATION_HOLD" } });
    await businessAudit(tx, context, "PO_DEPARTMENTAL_VERIFICATION_RECORDED", "PurchaseOrderVerification", verification.id, previous ? auditValues(previous) : undefined, auditValues(verification), input.reason);
    return verification;
  });
}
export async function createPoDiscrepancy(poId: string, revisionId: string, lineId: string | null | undefined, category: string, description: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const revision = await tx.purchaseOrderRevision.findFirst({ where: { id: revisionId, purchaseOrderId: poId }, include: { lines: { include: { inquiry: true } } } });
    if (!revision) throw new ApiError(404, "PO revision not found", "PO_REVISION_NOT_FOUND");
    for (const line of revision.lines) requireMarketingOwner(line.inquiry, { id: context.actorId, role: context.role });
    if (lineId && !revision.lines.some((line) => line.id === lineId)) throw new ApiError(422, "Discrepancy line must belong to this PO revision", "PO_DISCREPANCY_LINE_MISMATCH");
    const record = await tx.purchaseOrderDiscrepancy.create({ data: { poRevisionId: revisionId, lineId, category, description, createdById: context.actorId } });
    await tx.purchaseOrderRevision.update({ where: { id: revisionId }, data: { status: "VERIFICATION_HOLD" } });
    await businessAudit(tx, context, "PO_DISCREPANCY_RECORDED", "PurchaseOrderDiscrepancy", record.id, undefined, auditValues(record));
    return record;
  });
}
export async function sendPoCustomerQuery(poId: string, revisionId: string, discrepancyId: string, question: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const discrepancy = await tx.purchaseOrderDiscrepancy.findFirst({ where: { id: discrepancyId, poRevisionId: revisionId, poRevision: { purchaseOrderId: poId }, status: { not: "RESOLVED" } }, include: { poRevision: { include: { lines: { include: { inquiry: true } } } } } });
    if (!discrepancy) throw new ApiError(404, "PO discrepancy not found", "PO_DISCREPANCY_NOT_FOUND");
    for (const line of discrepancy.poRevision.lines) requireMarketingOwner(line.inquiry, { id: context.actorId, role: context.role });
    const updated = await tx.purchaseOrderDiscrepancy.update({ where: { id: discrepancyId }, data: { customerQuestion: question, customerQueryAt: new Date(), status: "CUSTOMER_QUERY_SENT" } });
    await businessAudit(tx, context, "PO_CUSTOMER_CLARIFICATION_SENT", "PurchaseOrderDiscrepancy", discrepancy.id, auditValues(discrepancy), auditValues(updated));
    return updated;
  });
}
export async function recordPoCustomerResponse(poId: string, revisionId: string, discrepancyId: string, responseReference: string, resolution: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const discrepancy = await tx.purchaseOrderDiscrepancy.findFirst({ where: { id: discrepancyId, poRevisionId: revisionId, poRevision: { purchaseOrderId: poId }, status: "CUSTOMER_QUERY_SENT" }, include: { poRevision: { include: { lines: { include: { inquiry: true } } } } } });
    if (!discrepancy) throw new ApiError(409, "No customer clarification is awaiting a response", "PO_CUSTOMER_RESPONSE_NOT_EXPECTED");
    for (const line of discrepancy.poRevision.lines) requireMarketingOwner(line.inquiry, { id: context.actorId, role: context.role });
    const updated = await tx.purchaseOrderDiscrepancy.update({ where: { id: discrepancyId }, data: { customerResponseRef: responseReference, customerResponseAt: new Date(), resolution, resolvedById: context.actorId, resolvedAt: new Date(), status: "RESOLVED" } });
    await businessAudit(tx, context, "PO_CUSTOMER_CLARIFICATION_RESOLVED", "PurchaseOrderDiscrepancy", discrepancy.id, auditValues(discrepancy), auditValues(updated));
    return updated;
  });
}
export async function approvePo(poId: string, revisionId: string, reason: string, conditions: string[], context: Context) {
  return prisma.$transaction(async (tx) => {
    const revision = await tx.purchaseOrderRevision.findFirst({ where: { id: revisionId, purchaseOrderId: poId }, include: { verifications: true, discrepancies: true, purchaseOrder: true } });
    if (!revision || revision.revision !== revision.purchaseOrder.currentRevision) throw new ApiError(404, "Current PO revision not found", "PO_REVISION_NOT_FOUND");
    if (revision.purchaseOrder.registeredById === context.actorId) throw new ApiError(403, "Management progression approval requires maker-checker separation", "PO_MAKER_CHECKER_REQUIRED");
    const required = ["TECHNICAL", "SAMPLE_REFERENCE", "COMMERCIAL", "QUANTITY", "DELIVERY_CAPACITY", "PAYMENT", "DOCUMENTATION"];
    const verified = new Set(revision.verifications.filter((item) => item.outcome === "VERIFIED").map((item) => item.area));
    const missing = required.filter((area) => !verified.has(area));
    if (missing.length) throw new ApiError(409, "PO is missing required departmental verifications", "PO_APPROVAL_VERIFICATION_BLOCKED", missing);
    const open = revision.discrepancies.filter((item) => item.status !== "RESOLVED");
    const uncontrolled = open.filter((item) => !conditions.some((condition) => condition.includes(item.id)));
    if (uncontrolled.length) throw new ApiError(409, "Open discrepancies require resolution or a release condition identifying each discrepancy", "PO_APPROVAL_DISCREPANCY_BLOCKED", uncontrolled.map((item) => item.id));
    const approvedAt = new Date();
    const updated = await tx.purchaseOrderRevision.update({ where: { id: revisionId }, data: { status: "VERIFIED_READY_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE", managementApprovedById: context.actorId, managementApprovedAt: approvedAt, managementDecisionReason: reason, releaseConditions: conditions } });
    await tx.purchaseOrder.update({ where: { id: poId }, data: { status: "VERIFIED_READY_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE" } });
    await businessAudit(tx, context, "PO_VERIFIED_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE", "PurchaseOrderRevision", revisionId, auditValues(revision), auditValues(updated), reason);
    return updated;
  });
}
