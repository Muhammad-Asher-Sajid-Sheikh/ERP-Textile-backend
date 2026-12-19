import { Prisma, type Role } from "../generated/client.js";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import { requireMarketingOwner } from "./workflow-access.service.js";
import type { createOrderInput, sequenceInput } from "../validators/erp-order.validator.js";

type Context = BusinessContext & { role: Role; department?: string | null };
function denyPdsCmCustomerCommercial(context: Context) { if (context.department?.trim().toUpperCase() === "PD-SCM") throw new ApiError(403, "PD-SCM cannot access customer selling prices or profitability data", "PDSCM_CUSTOMER_COMMERCIAL_RESTRICTED"); }
type Draft = z.infer<typeof createOrderInput>;
type SequenceInput = z.infer<typeof sequenceInput>;
const includeOrder = { lines: { include: { purchaseOrderLine: { include: { inquiry: { select: { createdById: true } } } } }, orderBy: { lineNumber: "asc" } }, purchaseOrder: { select: { poNumber: true } }, salesContract: { select: { id: true } } } satisfies Prisma.ErpOrderInclude;
function requireRole(context: Context, ...roles: Role[]) { if (!roles.includes(context.role)) throw new ApiError(403, "Role is not authorized for this WF-12 action", "WF12_ROLE_REQUIRED", roles); }
function dec(value: string) { return new Prisma.Decimal(value); }
function within(value: Prisma.Decimal, lower: Prisma.Decimal, upper: Prisma.Decimal) { return value.greaterThanOrEqualTo(lower) && value.lessThanOrEqualTo(upper); }
function approvedSample(value: unknown) { return z.object({ outcome: z.literal("APPROVED") }).safeParse(value).success; }

async function sources(tx: Prisma.TransactionClient, salesContractId: string, context: Context) {
  const contract = await tx.salesContract.findUnique({ where: { id: salesContractId }, include: { purchaseOrder: { include: { revisions: { orderBy: { revision: "desc" }, take: 1, include: { lines: { include: { inquiry: true } }, discrepancies: true } } } }, revisions: { orderBy: { revision: "desc" }, take: 1, include: { lines: { include: { purchaseOrderLine: { include: { inquiry: true, developmentSample: true } }, developmentSample: true } }, milestones: { include: { advice: { include: { credits: true } } } }, discrepancies: true, exceptions: true } } } });
  const sc = contract?.revisions[0];
  const po = contract?.purchaseOrder;
  const poRevision = po?.revisions[0];
  if (!contract || !sc || !po || !poRevision || sc.revision !== contract.currentRevision || poRevision.revision !== po.currentRevision) throw new ApiError(409, "Current WF-10/WF-11 revisions are required", "WF12_CURRENT_REVISION_REQUIRED");
  if (sc.poRevisionId !== poRevision.id) throw new ApiError(409, "WF-11 Sales Contract must cite the current verified PO revision", "WF12_PO_REVISION_LINK_MISMATCH");
  if (context.role === "MARKETING") for (const line of poRevision.lines) requireMarketingOwner(line.inquiry, { id: context.actorId, role: context.role });
  if (po.status !== "VERIFIED_READY_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE" || poRevision.status !== "VERIFIED_READY_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE") throw new ApiError(409, "WF-10 PO verification and Management progression approval are required", "WF12_PO_CLEARANCE_REQUIRED");
  if (!["CONTRACT_PAYMENT_CLEARED", "PO_BASIS_CONTRACT_CLEARANCE", "FINANCIAL_EXCEPTION_APPROVED_READY"].includes(sc.status) || contract.status !== sc.status) throw new ApiError(409, "WF-11 contract and payment clearance is not current", "WF12_CONTRACT_PAYMENT_CLEARANCE_REQUIRED");
  if (poRevision.discrepancies.some((item) => item.status !== "RESOLVED") || sc.discrepancies.some((item) => item.status !== "RESOLVED")) throw new ApiError(409, "Unresolved PO/contract discrepancies block order activation", "WF12_DISCREPANCY_HOLD");
  if (!sc.sellerEntity || !sc.buyerEntity || !sc.invoicingEntity || !sc.remitterEntity || !sc.consignee || !sc.notifyParty || !sc.paymentMethod || !sc.currency) throw new ApiError(409, "Ordering, invoicing, remitting, consignee, notify, and commercial terms must be identified", "WF12_PARTY_TERMS_INCOMPLETE");
  if (sc.remitterEntity.trim().toLowerCase() !== sc.buyerEntity.trim().toLowerCase()) {
    const advice = sc.milestones.flatMap((milestone) => milestone.advice).filter((item) => item.remitterEntity.trim().toLowerCase() !== sc.buyerEntity.trim().toLowerCase());
    if (!advice.length || advice.some((item) => !item.remitterApprovedById || !item.customerInstructionReference || !item.remitterRelationship)) throw new ApiError(409, "Different remitter requires customer instruction, documented relationship, and Management authorization before activation", "WF12_REMITTER_AUTHORIZATION_REQUIRED");
  }
  const activeExceptions = sc.exceptions.filter((item) => item.status === "APPROVED" && !item.revokedAt && item.expiresAt > new Date());
  if (sc.status === "FINANCIAL_EXCEPTION_APPROVED_READY" && !activeExceptions.length) throw new ApiError(409, "Financial exception has expired or been revoked; WF-11 clearance must be renewed", "WF12_FINANCIAL_EXCEPTION_INACTIVE");
  if (sc.acceptanceBasis === "PO_BASIS" && sc.signedCopyRequired) throw new ApiError(409, "Signed Sales Contract is required and remains outstanding", "WF12_SIGNED_CONTRACT_BLOCKED");
  if (!sc.acceptanceBasis) throw new ApiError(409, "Customer Sales Contract acceptance evidence is required", "WF12_CONTRACT_ACCEPTANCE_REQUIRED");
  return { contract, po, poRevision, sc, activeExceptions };
}

export async function createOrderDraft(salesContractId: string, input: Draft, context: Context) {
  requireRole(context, "MARKETING");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "SalesContract" WHERE "id" = ${salesContractId} FOR UPDATE`;
    const { contract, po, poRevision, sc, activeExceptions } = await sources(tx, salesContractId, context);
    if (input.orderMode === "ATX_JOINT" && (sc.issuerEntity !== "ATX" || !sc.contractNumber)) throw new ApiError(422, "ATX joint orders must use the official ATX Sales Contract number as ICN", "WF12_ATX_ICN_SOURCE_REQUIRED");
    if (input.orderMode === "BBTI_ONLY" && sc.issuerEntity !== "BBTI") throw new ApiError(422, "BBTI-only order classification requires a BBTI-issued commercial Sales Contract", "WF12_ORDER_CLASSIFICATION_MISMATCH");
    if (sc.status === "FINANCIAL_EXCEPTION_APPROVED_READY") {
      const required = activeExceptions.flatMap((item) => item.conditions);
      if (required.some((condition) => !input.exceptionConditionAcknowledgements.includes(condition))) throw new ApiError(422, "Every active financial-exception condition must be included in the activation scope", "WF12_EXCEPTION_CONDITIONS_INCOMPLETE");
    }
    if (input.lines.length !== sc.lines.length || new Set(input.lines.map((line) => line.salesContractLineId)).size !== sc.lines.length || input.lines.some((inputLine) => !sc.lines.some((source) => source.id === inputLine.salesContractLineId && source.purchaseOrderLineId === inputLine.purchaseOrderLineId))) throw new ApiError(422, "Activation quantities must cover every exact Sales Contract/PO line once", "WF12_LINE_PROVENANCE_INVALID");
    const previousDrafts = await tx.erpOrder.findMany({ where: { salesContractId, status: "AWAITING_MANAGEMENT_ACTIVATION" } });
    for (const previous of previousDrafts) {
      const cancelled = await tx.erpOrder.update({ where: { id: previous.id }, data: { status: "SUPERSEDED_DRAFT", revision: { increment: 1 } } });
      await businessAudit(tx, context, "WF12_ACTIVATION_DRAFT_SUPERSEDED", "ErpOrder", previous.id, auditValues(previous), auditValues(cancelled), "Replaced by a newer activation draft");
    }
    for (const line of sc.lines) {
      const retained = z.object({ physicalStorageLocation: z.string().trim().min(1) }).safeParse(line.developmentSample?.counterSample);
      const retainedLocation = retained.success ? retained.data.physicalStorageLocation : undefined;
      const entry = input.lines.find((item) => item.salesContractLineId === line.id)!;
      if (!line.skuReference || !line.developmentSample || line.developmentSample.sampleRevision !== line.sampleRevision || !approvedSample(line.developmentSample.customerOutcome) || typeof retainedLocation !== "string" || retainedLocation !== entry.sampleStorageLocation || line.developmentSample.status !== "CUSTOMER_RESPONSE_RECORDED") throw new ApiError(409, "Every line requires its exact customer-approved sample and retained counter-sample storage location", "WF12_APPROVED_SAMPLE_REQUIRED");
      for (const [snapshotId, specClass] of [[line.b3SnapshotId, "B3"], [line.b4SnapshotId, "B4"]] as const) {
        if (!snapshotId) continue;
        const ref = await tx.technicalSpecificationSnapshotReference.findUnique({ where: { snapshotId } });
        const latest = await tx.technicalSpecificationSnapshotReference.findFirst({ where: { subjectType: "INQUIRY", subjectId: line.purchaseOrderLine.inquiryId, specClass }, orderBy: { revision: "desc" } });
        if (!ref || ref.subjectType !== "INQUIRY" || ref.subjectId !== line.purchaseOrderLine.inquiryId || ref.specClass !== specClass || ref.id !== latest?.id) throw new ApiError(409, `WF-12 requires the latest ${specClass} snapshot for each source inquiry`, "WF12_SPECIFICATION_VERSION_STALE");
      }
    }
    const specRevision = new Map<string, number>();
    for (const line of sc.lines) for (const snapshotId of [line.b3SnapshotId, line.b4SnapshotId]) if (snapshotId) {
      const reference = await tx.technicalSpecificationSnapshotReference.findUniqueOrThrow({ where: { snapshotId }, select: { snapshotId: true, revision: true } });
      specRevision.set(snapshotId, reference.revision);
    }
    const byLine = new Map(input.lines.map((line) => [line.salesContractLineId, line]));
    const order = await tx.erpOrder.create({ data: {
      salesContractId: contract.id, contractRevisionId: sc.id, purchaseOrderId: po.id, poRevisionId: poRevision.id,
      orderMode: input.orderMode, status: "AWAITING_MANAGEMENT_ACTIVATION", sellerEntity: sc.sellerEntity, buyerEntity: sc.buyerEntity,
      invoicingEntity: sc.invoicingEntity!, remitterEntity: sc.remitterEntity!, consignee: sc.consignee!, notifyParty: sc.notifyParty!,
      ultimateCustomer: sc.ultimateCustomer, paymentMethod: sc.paymentMethod, paymentClearanceStatus: sc.status, currency: sc.currency,
      approvedIncoterm: sc.incoterm, shipmentSchedule: sc.shipmentSchedule,
      financialExceptionIds: activeExceptions.map((item) => item.id), exceptionConditionAcknowledgements: input.exceptionConditionAcknowledgements,
      createdById: context.actorId,
      lines: { create: sc.lines.map((source) => {
        const entry = byLine.get(source.id)!;
        const quantity = source.quantity;
        const minus = dec(entry.minusTolerancePercent);
        const plus = dec(entry.plusTolerancePercent);
        const minimum = quantity.mul(new Prisma.Decimal(1).minus(minus.div(100)));
        const maximum = quantity.mul(new Prisma.Decimal(1).plus(plus.div(100)));
        const target = dec(entry.managementShipmentTarget);
        const allowance = dec(entry.internalProductionAllowance);
        const bomBasis = dec(entry.bomProductionBasisQuantity);
        if (!within(target, minimum, maximum)) throw new ApiError(422, `Management shipment target for ${source.lineNumber} must stay within contractual tolerance`, "WF12_SHIPMENT_TARGET_OUT_OF_RANGE");
        if (entry.productionAllowanceUnit !== source.quantityUnit || entry.bomProductionBasisUnit !== source.quantityUnit) throw new ApiError(422, `Production allowance and BOM basis for ${source.lineNumber} must retain the contract quantity unit`, "WF12_QUANTITY_UNIT_MISMATCH");
        return { purchaseOrderLineId: source.purchaseOrderLineId, salesContractLineId: source.id, inquiryId: source.purchaseOrderLine.inquiryId,
          lineNumber: source.lineNumber, skuReference: source.skuReference!, b3SnapshotId: source.b3SnapshotId,
          b4SnapshotId: source.b4SnapshotId, b3Revision: source.b3SnapshotId ? specRevision.get(source.b3SnapshotId) : null, b4Revision: source.b4SnapshotId ? specRevision.get(source.b4SnapshotId) : null,
          approvedSampleId: source.developmentSample!.id, approvedSampleRevision: source.developmentSample!.sampleRevision,
          sampleStorageLocation: entry.sampleStorageLocation, contractOrderedQuantity: quantity, quantityUnit: source.quantityUnit,
          minusTolerancePercent: minus, plusTolerancePercent: plus, toleranceEvidenceReference: entry.toleranceEvidenceReference,
          minimumShipmentQuantity: minimum, maximumShipmentQuantity: maximum, managementShipmentTarget: target,
          internalProductionAllowance: allowance, productionAllowanceUnit: entry.productionAllowanceUnit,
          bomProductionBasisQuantity: bomBasis, bomProductionBasisUnit: entry.bomProductionBasisUnit,
          approvedUnitPrice: source.unitPrice, currency: source.currency, incoterm: source.incoterm, deliveryDate: source.promisedDeliveryDate };
      }) },
    } });
    const updated = await tx.erpOrder.findUniqueOrThrow({ where: { id: order.id }, include: includeOrder });
    await businessAudit(tx, context, "WF12_ORDER_ACTIVATION_DRAFT_CREATED", "ErpOrder", order.id, undefined, auditValues(updated));
    return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function activateOrder(orderId: string, expectedRevision: number, reason: string, evidence: string[], context: Context) {
  requireRole(context, "MANAGEMENT");
  return prisma.$transaction(async (tx) => {
    const identity = await tx.erpOrder.findUnique({ where: { id: orderId }, select: { salesContractId: true } });
    if (!identity) throw new ApiError(404, "ERP order not found", "WF12_ORDER_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "SalesContract" WHERE "id" = ${identity.salesContractId} FOR UPDATE`;
    const order = await tx.erpOrder.findUnique({ where: { id: orderId }, include: { lines: true, salesContract: { include: { revisions: { where: { revision: { gt: 0 }, }, orderBy: { revision: "desc" }, take: 1, include: { exceptions: true } } } }, purchaseOrder: { include: { revisions: { where: { revision: { gt: 0 } }, orderBy: { revision: "desc" }, take: 1 } } } } });
    if (!order || order.status !== "AWAITING_MANAGEMENT_ACTIVATION" || order.revision !== expectedRevision) throw new ApiError(409, "Order is not awaiting approval or its draft revision is stale", "WF12_ORDER_STATE_STALE");
    if (order.createdById === context.actorId) throw new ApiError(403, "Order activation approval requires maker-checker separation", "WF12_MAKER_CHECKER_REQUIRED");
    const sc = order.salesContract.revisions[0];
    const po = order.purchaseOrder.revisions[0];
    if (!sc || sc.id !== order.contractRevisionId || !po || po.id !== order.poRevisionId || sc.status !== order.paymentClearanceStatus || !["CONTRACT_PAYMENT_CLEARED", "PO_BASIS_CONTRACT_CLEARANCE", "FINANCIAL_EXCEPTION_APPROVED_READY"].includes(sc.status) || po.status !== "VERIFIED_READY_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE") throw new ApiError(409, "Exact WF-10/WF-11 source clearance changed; activation is blocked", "WF12_SOURCE_CLEARANCE_CHANGED");
    if (sc.status === "FINANCIAL_EXCEPTION_APPROVED_READY") {
      const active = sc.exceptions.filter((item) => order.financialExceptionIds.includes(item.id) && item.status === "APPROVED" && !item.revokedAt && item.expiresAt > new Date());
      if (active.length !== order.financialExceptionIds.length || active.flatMap((item) => item.conditions).some((condition) => !order.exceptionConditionAcknowledgements.includes(condition))) throw new ApiError(409, "An approved financial exception expired, was revoked, or has an unacknowledged condition", "WF12_EXCEPTION_GATE_FAILED");
    }
    if (order.status !== "AWAITING_MANAGEMENT_ACTIVATION" || order.bulkProductionBlocked !== true) throw new ApiError(409, "Order activation state is invalid", "WF12_STATUS_TRANSITION_INVALID");
    let icn: string;
    let numberingSource: string;
    if (order.orderMode === "ATX_JOINT") {
      const official = await tx.salesContractRevision.findUniqueOrThrow({ where: { id: order.contractRevisionId }, select: { contractNumber: true, issuerEntity: true } });
      if (official.issuerEntity !== "ATX" || !official.contractNumber) throw new ApiError(409, "ATX-issued Sales Contract number is mandatory for joint business", "WF12_ATX_ICN_SOURCE_REQUIRED");
      icn = official.contractNumber;
      numberingSource = "ATX_OFFICIAL_SALES_CONTRACT";
    } else {
      const sequence = await tx.bbtIcnSequence.findUnique({ where: { sequenceKey: "BBTI_ONLY" } });
      if (!sequence || !sequence.active) throw new ApiError(409, "Authorized BBTI-only ICN sequence is not configured", "WF12_BBTI_SEQUENCE_NOT_CONFIGURED");
      const number = sequence.nextValue;
      const incremented = await tx.bbtIcnSequence.updateMany({ where: { id: sequence.id, nextValue: number, active: true }, data: { nextValue: { increment: 1 }, updatedById: context.actorId } });
      if (incremented.count !== 1) throw new ApiError(409, "BBTI-only sequence changed concurrently; retry activation", "WF12_SEQUENCE_CONFLICT");
      icn = `${sequence.prefix}${String(number).padStart(sequence.width, "0")}`;
      numberingSource = "BBTI_AUTHORIZED_ERP_SEQUENCE";
    }
    if (await tx.erpOrder.findUnique({ where: { icn }, select: { id: true } })) throw new ApiError(409, "ICN is already assigned and cannot be reused", "WF12_ICN_ALREADY_USED");
    const updated = await tx.erpOrder.update({ where: { id: orderId }, data: { icn, numberingSource, status: "ERP_ORDER_ACTIVATED_ATX_SC_ICN_REGISTERED_BULK_PRODUCTION_BLOCKED", activatedById: context.actorId, activatedAt: new Date(), activationReason: reason, activationEvidence: evidence }, include: includeOrder });
    await businessAudit(tx, context, "WF12_ERP_ORDER_ACTIVATED", "ErpOrder", orderId, auditValues(order), auditValues(updated), reason);
    return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function configureBbtIcnSequence(input: SequenceInput, context: Context) {
  requireRole(context, "MANAGEMENT");
  return prisma.$transaction(async (tx) => {
    const existing = await tx.bbtIcnSequence.findUnique({ where: { sequenceKey: "BBTI_ONLY" } }); if (existing && input.nextValue < existing.nextValue) throw new ApiError(409, "The BBTI-only sequence cannot be moved backwards or reuse prior numbers", "WF12_SEQUENCE_REUSE_BLOCKED");
    const updated = existing ? await tx.bbtIcnSequence.update({ where: { id: existing.id }, data: { prefix: input.prefix, nextValue: input.nextValue, width: input.width, active: input.active, updatedById: context.actorId } }) : await tx.bbtIcnSequence.create({ data: { sequenceKey: "BBTI_ONLY", prefix: input.prefix, nextValue: input.nextValue, width: input.width, active: input.active, updatedById: context.actorId } });
    await businessAudit(tx, context, "WF12_BBTI_ICN_SEQUENCE_CONFIGURED", "BbtIcnSequence", updated.id, existing ? auditValues(existing) : undefined, auditValues(updated), input.reason);
    return updated;
  });
}

export async function listOrders(context: Context) {
  denyPdsCmCustomerCommercial(context);
  const values = await prisma.erpOrder.findMany({ include: includeOrder, orderBy: { createdAt: "desc" } });
  if (context.role !== "MARKETING") return values;
  return values.filter((order) => order.lines.length > 0 && order.lines.every((line) => line.purchaseOrderLine.inquiry.createdById === context.actorId));
}
export async function getOrder(orderId: string, context: Context) {
  denyPdsCmCustomerCommercial(context);
  const order = await prisma.erpOrder.findUnique({ where: { id: orderId }, include: includeOrder });
  if (!order || (context.role === "MARKETING" && (!order.lines.length || order.lines.some((line) => line.purchaseOrderLine.inquiry.createdById !== context.actorId)))) throw new ApiError(404, "ERP order not found", "WF12_ORDER_NOT_FOUND");
  return order;
}
