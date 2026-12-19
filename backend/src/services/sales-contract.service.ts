import { Prisma, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import { requireMarketingOwner } from "./workflow-access.service.js";
import { prepareEvidence } from "./evidence.service.js";
import type { ContractDraft } from "../validators/sales-contract.validator.js";
type Context = BusinessContext & { role: Role; department?: string | null };
function rejectPdsCmCustomerFinance(context: Context) { if (context.department?.trim().toUpperCase() === "PD-SCM") throw new ApiError(403, "PD-SCM cannot access customer selling prices or confidential contract/payment details", "PDSCM_CUSTOMER_FINANCE_RESTRICTED"); }
function requireRole(context: Context, ...roles: Role[]) { if (!roles.includes(context.role)) throw new ApiError(403, "Role is not authorized for this WF-11 action", "WF11_ROLE_REQUIRED", roles); }
const revisionInclude = { lines: { include: { purchaseOrderLine: { include: { inquiry: { select: { createdById: true } } } } }, orderBy: { lineNumber: "asc" } }, milestones: { include: { advice: { include: { credits: true } } }, orderBy: { sequence: "asc" } }, discrepancies: { orderBy: { createdAt: "asc" } }, followups: { orderBy: { contactedAt: "desc" } }, exceptions: { orderBy: { approvedAt: "desc" } } } satisfies Prisma.SalesContractRevisionInclude;

async function validateSource(tx: Prisma.TransactionClient, poId: string, context: Context) {
  const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, include: { revisions: { where: { revision: { gt: 0 } }, orderBy: { revision: "desc" }, take: 1, include: { lines: { include: { inquiry: true, developmentSample: true } }, verifications: true, discrepancies: true } } } });
  const rev = po?.revisions[0];
  if (!po || !rev || rev.status !== "VERIFIED_READY_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE" || po.status !== "VERIFIED_READY_FOR_SALES_CONTRACT_PAYMENT_CLEARANCE") throw new ApiError(409, "WF-11 requires a Management-approved current WF-10 PO revision", "WF11_PO_CLEARANCE_REQUIRED");
  if (context.role === "MARKETING") for (const line of rev.lines) requireMarketingOwner(line.inquiry, { id: context.actorId, role: context.role });
  if (rev.discrepancies.some((item) => item.status !== "RESOLVED")) throw new ApiError(409, "Resolve current PO discrepancies before Sales Contract generation", "WF11_PO_DISCREPANCY_HOLD");
  return { po, rev };
}
function money(value: string) { return new Prisma.Decimal(value); }
function validateMilestones(draft: ContractDraft, total: Prisma.Decimal) {
  if (draft.milestones.some((item) => item.currency !== draft.currency)) throw new ApiError(422, "Every payment milestone must use the contract currency", "WF11_MILESTONE_CURRENCY_MISMATCH");
  const sum = draft.milestones.reduce((result, item) => result.plus(money(item.amount)), new Prisma.Decimal(0));
  if (!sum.equals(total)) throw new ApiError(422, "Payment milestone amounts must equal the PO-derived Sales Contract value", "WF11_PAYMENT_PLAN_TOTAL_MISMATCH");
  const percents = draft.milestones.map((item) => item.percentage).filter((value): value is string => Boolean(value));
  if (percents.length && (percents.length !== draft.milestones.length || !percents.reduce((result, value) => result.plus(money(value)), new Prisma.Decimal(0)).equals(100))) throw new ApiError(422, "Provide percentages for all milestones and total exactly 100%", "WF11_PAYMENT_PERCENTAGE_MISMATCH");
  if (draft.milestones.some((item) => item.requiredForActivation && !item.dueEvent.trim())) throw new ApiError(422, "Activation-blocking payment milestones require a due event", "WF11_MILESTONE_DUE_EVENT_REQUIRED");
  if (draft.paymentMethod === "FULL_ADVANCE" && (draft.milestones.length !== 1 || !draft.milestones[0]?.amount || !new Prisma.Decimal(draft.milestones[0].amount).equals(total) || draft.milestones[0]?.requiredForActivation !== true)) throw new ApiError(422, "Full advance requires one full-value milestone due before activation", "WF11_FULL_ADVANCE_PLAN_INVALID");
}
async function saveRevision(tx: Prisma.TransactionClient, contractId: string, revisionNo: number, poRevisionId: string, poLines: Awaited<ReturnType<typeof validateSource>>["rev"]["lines"], draft: ContractDraft, context: Context, reason?: string) {
  const total = poLines.reduce((sum, line) => sum.plus(line.unitPrice ? line.quantity.mul(line.unitPrice) : new Prisma.Decimal(0)), new Prisma.Decimal(0));
  if (poLines.some((line) => !line.unitPrice || line.currency !== draft.currency)) throw new ApiError(422, "PO lines require one common, explicit contract currency and price", "WF11_PO_COMMERCIAL_TERMS_INCOMPLETE");
  validateMilestones(draft, total);
  if (draft.lines.length !== poLines.length || new Set(draft.lines.map((line) => line.purchaseOrderLineId)).size !== poLines.length || draft.lines.some((item) => !poLines.some((line) => line.id === item.purchaseOrderLineId))) throw new ApiError(422, "Sales Contract comparison must cover every verified PO line exactly once", "WF11_LINE_COVERAGE_INVALID");
  const record = await tx.salesContractRevision.create({ data: {
    salesContractId: contractId, poRevisionId, revision: revisionNo, sellerEntity: draft.sellerEntity, buyerEntity: draft.buyerEntity,
    invoicingEntity: draft.invoicingEntity, remitterEntity: draft.remitterEntity, remitterRelationship: draft.remitterRelationship,
    consignee: draft.consignee, notifyParty: draft.notifyParty, ultimateCustomer: draft.ultimateCustomer,
    paymentMethod: draft.paymentMethod, currency: draft.currency, totalValue: total, documentedTotalValue: money(draft.documentTotalValue), incoterm: draft.incoterm,
    shipmentSchedule: draft.shipmentSchedule, packingTerms: draft.packingTerms, testingTerms: draft.testingTerms,
    documentTerms: draft.documentTerms, bankDetails: draft.bankDetails, sampleReference: draft.sampleReference,
    specialConditions: draft.specialConditions, signedCopyRequired: draft.signedCopyRequired, createdById: context.actorId,
    lines: { create: draft.lines.map((item) => {
      const poLine = poLines.find((line) => line.id === item.purchaseOrderLineId)!;
      return { purchaseOrderLineId: poLine.id, developmentSampleId: poLine.developmentSampleId, sampleRevision: poLine.developmentSample?.sampleRevision, lineNumber: poLine.lineNumber, skuReference: poLine.skuReference,
        b3SnapshotId: poLine.b3SnapshotId, b4SnapshotId: poLine.b4SnapshotId,
        quantity: money(item.quantity), quantityUnit: item.quantityUnit, quantityTolerance: item.quantityTolerance, promisedDeliveryDate: item.promisedDeliveryDate,
        unitPrice: money(item.unitPrice), currency: item.currency, incoterm: item.incoterm,
        shipmentSchedule: item.shipmentSchedule, packingTerms: item.packingTerms, testingTerms: item.testingTerms,
        sampleReference: item.sampleReference };
    }) },
    milestones: { create: draft.milestones.map((item) => ({ ...item, percentage: item.percentage ? money(item.percentage) : null, amount: money(item.amount) })) },
  }, include: revisionInclude });
  const discrepancyData: Array<{ field: string; poValue: string | null; contractValue: string | null; description: string }> = [];
  const compare = (field: string, expected: string | null | undefined, actual: string | null | undefined) => { if ((expected ?? null) !== (actual ?? null)) discrepancyData.push({ field, poValue: expected ?? null, contractValue: actual ?? null, description: `${field} must match the verified PO / approved commercial terms` }); };
  const sourceRevision = await tx.purchaseOrderRevision.findUniqueOrThrow({ where: { id: poRevisionId }, select: { paymentMethod: true, lines: { select: { unitPrice: true, currency: true } } } });
  const sourcePo = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: (await tx.salesContract.findUniqueOrThrow({ where: { id: contractId } })).purchaseOrderId }, select: { buyerLegalEntity: true } });
  compare("buyerEntity", sourcePo.buyerLegalEntity, draft.buyerEntity);
  compare("paymentMethod", sourceRevision.paymentMethod, draft.paymentMethod);
  compare("documentTotalValue", total.toString(), draft.documentTotalValue);
  for (const item of draft.lines) {
    const source = poLines.find((candidate) => candidate.id === item.purchaseOrderLineId)!;
    compare(`line:${source.lineNumber}:quantity`, source.quantity.toString(), item.quantity);
    compare(`line:${source.lineNumber}:quantityUnit`, source.quantityUnit, item.quantityUnit);
    compare(`line:${source.lineNumber}:quantityTolerance`, source.quantityTolerance, item.quantityTolerance);
    compare(`line:${source.lineNumber}:promisedDeliveryDate`, source.promisedDeliveryDate?.toISOString() ?? null, item.promisedDeliveryDate?.toISOString() ?? null);
    compare(`line:${source.lineNumber}:unitPrice`, source.unitPrice?.toString(), item.unitPrice);
    compare(`line:${source.lineNumber}:currency`, source.currency, item.currency);
    compare(`line:${source.lineNumber}:incoterm`, source.incoterm, item.incoterm);
    compare(`line:${source.lineNumber}:packing`, source.packingRequirement, item.packingTerms);
    compare(`line:${source.lineNumber}:testing`, source.inspectionRequirement, item.testingTerms);
    compare(`line:${source.lineNumber}:sampleReference`, source.developmentSample ? `${source.developmentSample.id}#${source.developmentSample.sampleRevision}` : null, item.sampleReference);
  }
  if (discrepancyData.length) await tx.salesContractDiscrepancy.createMany({ data: discrepancyData.map((item) => ({ ...item, contractRevisionId: record.id, createdById: context.actorId })) });
  const final = discrepancyData.length ? await tx.salesContractRevision.update({ where: { id: record.id }, data: { status: "CONTRACT_DRAFT_DISCREPANCY_HOLD" }, include: revisionInclude }) : record;
  await tx.salesContract.update({ where: { id: contractId }, data: { status: final.status } });
  await businessAudit(tx, context, reason ? "WF11_CONTRACT_REVISED" : "WF11_CONTRACT_GENERATED", "SalesContractRevision", record.id, undefined, auditValues(final), reason);
  return final;
}
export async function createContract(poId: string, draft: ContractDraft, context: Context) {
  requireRole(context, "MARKETING");
  return prisma.$transaction(async (tx) => {
    const { po, rev } = await validateSource(tx, poId, context);
    const contract = await tx.salesContract.create({ data: { purchaseOrderId: po.id, createdById: context.actorId } });
    const revision = await saveRevision(tx, contract.id, 1, rev.id, rev.lines, draft, context);
    await businessAudit(tx, context, "WF11_CONTRACT_REGISTERED", "SalesContract", contract.id, undefined, auditValues({ id: contract.id, poId, currentRevision: 1 }));
    return { ...contract, revisions: [revision] };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
function requireContractOwner(value: { revisions: Array<{ lines: Array<{ purchaseOrderLine: { inquiry: { createdById: string } } }> }> }, context: Context) { if (context.role === "MARKETING" && value.revisions.some((revision) => revision.lines.some((line) => line.purchaseOrderLine.inquiry.createdById !== context.actorId))) throw new ApiError(404, "Sales Contract not found", "WF11_CONTRACT_NOT_FOUND"); }
export async function listContracts(context: Context) { rejectPdsCmCustomerFinance(context); const values = await prisma.salesContract.findMany({ include: { revisions: { where: { revision: { gt: 0 } }, orderBy: { revision: "desc" }, take: 1, include: revisionInclude } }, orderBy: { createdAt: "desc" } }); return context.role === "MARKETING" ? values.filter((value) => value.revisions.every((revision) => revision.lines.every((line) => line.purchaseOrderLine.inquiry.createdById === context.actorId))) : values; }
export async function getContract(id: string, context: Context) { rejectPdsCmCustomerFinance(context); return prisma.$transaction(async (tx) => { const contract = await tx.salesContract.findUnique({ where: { id }, include: { revisions: { where: { revision: { gt: 0 } }, take: 1, include: revisionInclude } } }); if (!contract) throw new ApiError(404, "Sales Contract not found", "WF11_CONTRACT_NOT_FOUND"); requireContractOwner(contract, context); await refreshClearance(tx, id, context); const value = await tx.salesContract.findUniqueOrThrow({ where: { id }, include: { revisions: { orderBy: { revision: "desc" }, include: revisionInclude } } }); requireContractOwner(value, context); return value; }); }
export async function reviseContract(id: string, input: ContractDraft & { expectedRevision: number; reason: string }, context: Context) {
  requireRole(context, "MARKETING");
  return prisma.$transaction(async (tx) => {
    const contract = await tx.salesContract.findUnique({ where: { id }, include: { revisions: { where: { revision: input.expectedRevision }, take: 1 } } });
    if (!contract || contract.currentRevision !== input.expectedRevision || !contract.revisions[0]) throw new ApiError(409, "Sales Contract revision is stale", "WF11_REVISION_STALE");
    const { rev } = await validateSource(tx, contract.purchaseOrderId, context);
    const old = contract.revisions[0];
    if (["CONTRACT_PAYMENT_CLEARED", "PO_BASIS_CONTRACT_CLEARANCE", "FINANCIAL_EXCEPTION_APPROVED_READY"].includes(old.status)) throw new ApiError(409, "Cleared contract revisions cannot be overwritten; create a controlled new contract record", "WF11_CLEARED_REVISION_IMMUTABLE");
    const next = await saveRevision(tx, id, input.expectedRevision + 1, rev.id, rev.lines, input, context, input.reason);
    await tx.salesContractRevision.update({ where: { id: old.id }, data: { status: "SUPERSEDED" } });
    await tx.salesContract.update({ where: { id }, data: { currentRevision: next.revision, status: next.status } });
    return next;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
async function currentRevision(tx: Prisma.TransactionClient, id: string, context?: Context) {
  const contract = await tx.salesContract.findUnique({ where: { id }, include: { revisions: { where: { revision: { gt: 0 } }, orderBy: { revision: "desc" }, take: 1, include: revisionInclude } } });
  const rev = contract?.revisions[0];
  if (!contract || !rev || rev.revision !== contract.currentRevision) throw new ApiError(404, "Current Sales Contract revision not found", "WF11_CONTRACT_NOT_FOUND");
  if (context) requireContractOwner({ revisions: [rev] }, context);
  return { contract, rev };
}
async function refreshClearance(tx: Prisma.TransactionClient, id: string, context: Context) {
  const { contract, rev } = await currentRevision(tx, id, context);
  if (!rev.acceptanceBasis) {
    if (rev.status === "ISSUED") {
      const held = await tx.salesContractRevision.update({ where: { id: rev.id }, data: { status: "CONTRACT_CLEARANCE_HOLD" } });
      await tx.salesContract.update({ where: { id: contract.id }, data: { status: held.status } });
      return held;
    }
    return rev;
  }
  if (rev.discrepancies.some((item) => item.status !== "RESOLVED")) return rev;
  let exceptionUsed = false;
  const exceptionBalances = rev.exceptions.filter((item) => item.status === "APPROVED" && !item.revokedAt && item.expiresAt > new Date()).map((item) => ({ id: item.id, remaining: new Prisma.Decimal(item.amountAtRisk), currency: item.currency, scope: item.affectedMilestone }));
  for (const milestone of rev.milestones.filter((item) => item.requiredForActivation)) {
    const allocated = milestone.advice.flatMap((item) => item.credits).reduce((sum, item) => sum.plus(item.allocatedAmount), new Prisma.Decimal(0));
    const outstanding = Prisma.Decimal.max(new Prisma.Decimal(0), milestone.amount.minus(allocated));
    if (outstanding.isZero()) continue;
    let uncovered = outstanding;
    for (const exception of exceptionBalances) {
      if (exception.currency !== milestone.currency || (exception.scope !== "ALL" && exception.scope !== milestone.id && exception.scope !== milestone.label)) continue;
      const used = Prisma.Decimal.min(uncovered, exception.remaining);
      exception.remaining = exception.remaining.minus(used);
      uncovered = uncovered.minus(used);
      if (uncovered.isZero()) break;
    }
    if (!uncovered.isZero()) {
      const held = await tx.salesContractRevision.update({ where: { id: rev.id }, data: { status: "PAYMENT_CLEARANCE_HOLD" } });
      await tx.salesContract.update({ where: { id: contract.id }, data: { status: held.status } });
      return held;
    }
    exceptionUsed = true;
  }
  const status = exceptionUsed ? "FINANCIAL_EXCEPTION_APPROVED_READY" : rev.acceptanceBasis === "PO_BASIS" ? "PO_BASIS_CONTRACT_CLEARANCE" : "CONTRACT_PAYMENT_CLEARED";
  const updated = await tx.salesContractRevision.update({ where: { id: rev.id }, data: { status } });
  await tx.salesContract.update({ where: { id: contract.id }, data: { status } });
  await businessAudit(tx, context, "WF11_CLEARANCE_STATUS_UPDATED", "SalesContractRevision", rev.id, auditValues(rev), auditValues(updated));
  return updated;
}
export async function verifyPaymentTerms(id: string, input: { evidenceReference: string; reason: string }, context: Context) {
  requireRole(context, "ACCOUNTS");
  return prisma.$transaction(async (tx) => {
    const { rev } = await currentRevision(tx, id, context);
    if (rev.status !== "DRAFT" || rev.discrepancies.some((item) => item.status !== "RESOLVED")) throw new ApiError(409, "Accounts can verify only a discrepancy-free Sales Contract draft", "WF11_PAYMENT_TERMS_REVIEW_BLOCKED");
    const source = await tx.purchaseOrderRevision.findUniqueOrThrow({ where: { id: rev.poRevisionId }, select: { paymentMethod: true, paymentTerms: true } });
    if (!source.paymentTerms || !source.paymentMethod || source.paymentMethod !== rev.paymentMethod) throw new ApiError(409, "Sales Contract payment method and terms must match recorded, verified PO terms before Accounts review", "WF11_PO_PAYMENT_TERMS_INCOMPLETE");
    const updated = await tx.salesContractRevision.update({ where: { id: rev.id }, data: { paymentTermsVerifiedById: context.actorId, paymentTermsVerifiedAt: new Date(), paymentTermsEvidence: input.evidenceReference } });
    await businessAudit(tx, context, "WF11_PAYMENT_TERMS_VERIFIED", "SalesContractRevision", rev.id, auditValues(rev), auditValues(updated), input.reason);
    return updated;
  });
}
export async function issueContract(id: string, contractNumber: string, issuerEntity: string, documentReference: string, attachment: { filename: string; mediaType: "application/pdf" | "image/png" | "image/jpeg" | "text/plain" | "message/rfc822"; base64: string }, reason: string, context: Context) { return prisma.$transaction(async (tx) => {
  requireRole(context, "MARKETING");
  const { contract, rev } = await currentRevision(tx, id, context);
  if (!rev.paymentTermsVerifiedAt) throw new ApiError(409, "Accounts payment-terms verification is required before issue", "WF11_PAYMENT_TERMS_REVIEW_REQUIRED");
  if (rev.status !== "DRAFT" || rev.discrepancies.some((item) => item.status !== "RESOLVED")) throw new ApiError(409, "Sales Contract discrepancies must be resolved before issue", "WF11_CONTRACT_ISSUE_BLOCKED");
  if (await tx.salesContractRevision.findFirst({ where: { issuerEntity, contractNumber }, select: { id: true } })) throw new ApiError(409, "Official Sales Contract number is already registered for this issuer", "WF11_CONTRACT_NUMBER_DUPLICATE");
  const now = new Date(); const prepared = prepareEvidence({ source: "OTHER", receivedAt: now, message: documentReference, attachment }); const updated = await tx.salesContractRevision.update({ where: { id: rev.id }, data: { status: "ISSUED", contractNumber, issuerEntity, issuedAt: now, issuedEvidence: documentReference, issuedAttachmentBytes: prepared.attachmentBytes, issuedAttachmentSha256: prepared.attachmentSha256, issuedFilename: prepared.filename, issuedMediaType: prepared.mediaType } });
  await tx.salesContract.update({ where: { id }, data: { status: "ISSUED" } });
  await businessAudit(tx, context, "WF11_CONTRACT_ISSUED", "SalesContractRevision", rev.id, auditValues(rev), auditValues(updated), reason);
  return updated;
}); }
export async function recordAcceptance(id: string, input: { basis: "SIGNED_CONTRACT" | "PO_BASIS"; evidenceReference?: string; signedAt?: Date; attachment?: { filename: string; mediaType: "application/pdf" | "image/png" | "image/jpeg" | "text/plain" | "message/rfc822"; base64: string }; formalPoAccepted?: true; customerRaisedObjection?: false; issueEvidenceReference?: string; customerCommunicationReference?: string; reason: string }, context: Context) { return prisma.$transaction(async (tx) => {
  requireRole(context, "MARKETING");
  const { contract, rev } = await currentRevision(tx, id, context);
  if (rev.status !== "ISSUED") throw new ApiError(409, "Only an issued, discrepancy-free Sales Contract can be accepted", "WF11_ACCEPTANCE_BLOCKED");
  if (!rev.paymentTermsVerifiedAt) throw new ApiError(409, "Accounts payment-terms verification is required before acceptance", "WF11_PAYMENT_TERMS_REVIEW_REQUIRED");
  if (input.basis === "PO_BASIS" && (rev.signedCopyRequired || input.formalPoAccepted !== true || input.customerRaisedObjection !== false)) throw new ApiError(409, "PO-basis acceptance is blocked when a signed contract is required or customer objection exists", "WF11_PO_BASIS_ACCEPTANCE_BLOCKED");
  const prepared = input.attachment ? prepareEvidence({ source: "OTHER", receivedAt: input.signedAt ?? new Date(), message: input.evidenceReference, attachment: input.attachment }) : undefined;
  const updated = await tx.salesContractRevision.update({ where: { id: rev.id }, data: { status: input.basis === "SIGNED_CONTRACT" ? "ACCEPTED_SIGNED" : "OPERATIONALLY_ACCEPTED_PO_BASIS", acceptanceBasis: input.basis, acceptedAt: input.signedAt ?? new Date(), acceptedEvidence: input.evidenceReference ?? input.customerCommunicationReference, acceptedAttachmentBytes: prepared?.attachmentBytes, acceptedAttachmentSha256: prepared?.attachmentSha256, acceptedFilename: prepared?.filename, acceptedMediaType: prepared?.mediaType } });
  await tx.salesContract.update({ where: { id: contract.id }, data: { status: updated.status } });
  await businessAudit(tx, context, "WF11_CONTRACT_ACCEPTED", "SalesContractRevision", rev.id, auditValues(rev), auditValues(updated), input.reason);
  return refreshClearance(tx, contract.id, context);
}); }
export async function followup(id: string, input: { contactedAt: Date; channel: string; reference: string; nextFollowupAt?: Date | null; note: string }, context: Context) { requireRole(context, "MARKETING", "MERCHANDISE"); return prisma.$transaction(async (tx) => { const { rev } = await currentRevision(tx, id, context); if (!rev.acceptanceBasis || rev.acceptanceBasis !== "PO_BASIS") throw new ApiError(409, "Signed-copy follow-up is required only for PO-basis acceptance", "WF11_FOLLOWUP_NOT_REQUIRED"); const row = await tx.salesContractFollowup.create({ data: { contractRevisionId: rev.id, ...input, recordedById: context.actorId } }); await businessAudit(tx, context, "WF11_SIGNED_COPY_FOLLOWUP", "SalesContractFollowup", row.id, undefined, auditValues(row)); return row; }); }
export async function paymentAdvice(milestoneId: string, input: { amount: string; currency: string; remitterEntity: string; remitterRelationship?: string | null; customerInstructionReference?: string | null; bankAccount?: string | null; paymentReference: string; adviceDate?: Date | null; evidenceReference: string }, context: Context) { requireRole(context, "MARKETING", "MERCHANDISE"); return prisma.$transaction(async (tx) => { const milestone = await tx.paymentMilestone.findUnique({ where: { id: milestoneId }, include: { contractRevision: true } }); if (!milestone || !["ISSUED", "ACCEPTED_SIGNED", "OPERATIONALLY_ACCEPTED_PO_BASIS", "CONTRACT_PAYMENT_CLEARED", "PO_BASIS_CONTRACT_CLEARANCE", "FINANCIAL_EXCEPTION_APPROVED_READY", "CONTRACT_CLEARANCE_HOLD", "PAYMENT_CLEARANCE_HOLD"].includes(milestone.contractRevision.status)) throw new ApiError(409, "Payment advice requires an issued Sales Contract", "WF11_PAYMENT_ADVICE_BLOCKED"); const advice = await tx.paymentAdvice.create({ data: { milestoneId, amount: money(input.amount), currency: input.currency, remitterEntity: input.remitterEntity, remitterRelationship: input.remitterRelationship, customerInstructionReference: input.customerInstructionReference, bankAccount: input.bankAccount, paymentReference: input.paymentReference, adviceDate: input.adviceDate, evidenceReference: input.evidenceReference, receivedById: context.actorId, status: "CUSTOMER_ADVICE_RECEIVED" } }); await tx.paymentMilestone.update({ where: { id: milestoneId }, data: { status: "CUSTOMER_ADVICE_RECEIVED" } }); await businessAudit(tx, context, "WF11_PAYMENT_ADVICE_RECEIVED", "PaymentAdvice", advice.id, undefined, auditValues(advice)); return advice; }); }
export async function approveRemitter(adviceId: string, input: { customerInstructionReference: string; relationship: string; complianceReviewReference?: string | null; reason: string }, context: Context) { requireRole(context, "MANAGEMENT"); return prisma.$transaction(async (tx) => { const advice = await tx.paymentAdvice.findUnique({ where: { id: adviceId }, include: { milestone: { include: { contractRevision: true } } } }); if (!advice) throw new ApiError(404, "Payment advice not found", "WF11_PAYMENT_ADVICE_NOT_FOUND"); if (advice.receivedById === context.actorId) throw new ApiError(403, "Different-remitter approval requires maker-checker separation", "WF11_REMITTER_MAKER_CHECKER_REQUIRED"); if (advice.remitterEntity.trim().toLowerCase() === advice.milestone.contractRevision.buyerEntity.trim().toLowerCase()) throw new ApiError(409, "Separate remitter approval is unnecessary when the buyer and remitter are identical", "WF11_REMITTER_APPROVAL_NOT_REQUIRED"); const updated = await tx.paymentAdvice.update({ where: { id: adviceId }, data: { customerInstructionReference: input.customerInstructionReference, remitterRelationship: input.relationship, complianceReviewReference: input.complianceReviewReference, remitterApprovedById: context.actorId, remitterApprovedAt: new Date() } }); await businessAudit(tx, context, "WF11_DIFFERENT_REMITTER_APPROVED", "PaymentAdvice", adviceId, auditValues(advice), auditValues(updated), input.reason); return updated; }); }
export async function markBankCreditPending(adviceId: string, reason: string, context: Context) { requireRole(context, "ACCOUNTS"); return prisma.$transaction(async (tx) => { const advice = await tx.paymentAdvice.findUnique({ where: { id: adviceId } }); if (!advice || advice.status !== "CUSTOMER_ADVICE_RECEIVED") throw new ApiError(409, "Only received customer advice can enter bank-credit tracking", "WF11_BANK_CREDIT_TRANSITION_INVALID"); const updated = await tx.paymentAdvice.update({ where: { id: adviceId }, data: { status: "BANK_CREDIT_PENDING" } }); await tx.paymentMilestone.update({ where: { id: advice.milestoneId }, data: { status: "BANK_CREDIT_PENDING" } }); await businessAudit(tx, context, "WF11_BANK_CREDIT_PENDING", "PaymentAdvice", adviceId, auditValues(advice), auditValues(updated), reason); return updated; }); }
export async function verifyPayment(adviceId: string, input: { creditedAmount: string; allocatedAmount: string; currency: string; bankAccount: string; bankReference: string; creditedAt: Date; allocationReference: string; reason: string }, context: Context) { requireRole(context, "ACCOUNTS"); return prisma.$transaction(async (tx) => { const advice = await tx.paymentAdvice.findUnique({ where: { id: adviceId }, include: { milestone: { include: { contractRevision: true, advice: { include: { credits: true } } } } } }); if (!advice) throw new ApiError(404, "Payment advice not found", "WF11_PAYMENT_ADVICE_NOT_FOUND"); if (advice.status !== "BANK_CREDIT_PENDING") throw new ApiError(409, "Accounts must record bank-credit pending before allocation", "WF11_BANK_CREDIT_TRANSITION_INVALID"); if (advice.remitterEntity.trim().toLowerCase() !== advice.milestone.contractRevision.buyerEntity.trim().toLowerCase() && (!advice.remitterApprovedById || !advice.customerInstructionReference || !advice.remitterRelationship)) throw new ApiError(409, "Different remitter requires customer instruction, relationship, and Management authorization before Accounts allocation", "WF11_REMITTER_APPROVAL_REQUIRED"); if (money(input.allocatedAmount).greaterThan(input.creditedAmount) || input.currency !== advice.currency || input.currency !== advice.milestone.currency) throw new ApiError(422, "Allocated credit cannot exceed confirmed funds and must match the advised/milestone currency", "WF11_PAYMENT_ALLOCATION_INVALID"); const prior = advice.milestone.advice.flatMap((item) => item.credits).reduce((sum, item) => sum.plus(item.allocatedAmount), new Prisma.Decimal(0)); const allocation = money(input.allocatedAmount); if (prior.plus(allocation).greaterThan(advice.milestone.amount)) throw new ApiError(422, "Payment allocation exceeds the outstanding milestone", "WF11_PAYMENT_OVERALLOCATION"); const credit = await tx.paymentCredit.create({ data: { adviceId, creditedAmount: money(input.creditedAmount), allocatedAmount: allocation, currency: input.currency, bankAccount: input.bankAccount, bankReference: input.bankReference, creditedAt: input.creditedAt, verifiedById: context.actorId, allocationReference: input.allocationReference } }); const paid = prior.plus(allocation); const fullyPaid = paid.greaterThanOrEqualTo(advice.milestone.amount); const amountMismatch = !advice.amount.equals(advice.milestone.amount) || !money(input.creditedAmount).equals(input.allocatedAmount); const paymentStatus = fullyPaid && !amountMismatch ? "PAYMENT_VERIFIED_AND_ALLOCATED" : "SHORT_EXCESS_UNIDENTIFIED_INVESTIGATION"; await tx.paymentAdvice.update({ where: { id: adviceId }, data: { status: paymentStatus } }); await tx.paymentMilestone.update({ where: { id: advice.milestoneId }, data: { status: paymentStatus } }); await businessAudit(tx, context, "WF11_PAYMENT_CREDIT_ALLOCATED", "PaymentCredit", credit.id, undefined, auditValues(credit), input.reason); const refreshed = await refreshClearance(tx, advice.milestone.contractRevision.salesContractId, context); return { credit, clearanceStatus: refreshed.status }; }); }
export async function managementException(id: string, input: { amountAtRisk: string; currency: string; affectedMilestone: string; scope: string; conditions: string[]; reason: string; reviewAt: Date; expiresAt: Date }, context: Context) { requireRole(context, "MANAGEMENT"); return prisma.$transaction(async (tx) => { const { contract, rev } = await currentRevision(tx, id); if (contract.createdById === context.actorId) throw new ApiError(403, "Financial exception approval requires maker-checker separation", "WF11_EXCEPTION_MAKER_CHECKER_REQUIRED"); if (input.expiresAt <= new Date() || input.reviewAt > input.expiresAt || money(input.amountAtRisk).greaterThan(rev.totalValue)) throw new ApiError(422, "Financial exception requires a future review/expiry and an amount within contract exposure", "WF11_EXCEPTION_SCOPE_INVALID"); if (!rev.acceptanceBasis || rev.status === "CONTRACT_DRAFT_DISCREPANCY_HOLD" || rev.discrepancies.some((item) => item.status !== "RESOLVED")) throw new ApiError(409, "Financial exception requires an accepted, discrepancy-free Sales Contract", "WF11_EXCEPTION_CONTRACT_HOLD"); const milestone = rev.milestones.find((item) => item.id === input.affectedMilestone || item.label === input.affectedMilestone || input.affectedMilestone === "ALL"); if (!milestone || milestone.currency !== input.currency) throw new ApiError(422, "Exception must identify an existing payment milestone and currency", "WF11_EXCEPTION_MILESTONE_INVALID"); const row = await tx.financialException.create({ data: { contractRevisionId: rev.id, amountAtRisk: money(input.amountAtRisk), currency: input.currency, affectedMilestone: input.affectedMilestone, scope: input.scope, conditions: input.conditions, reason: input.reason, reviewAt: input.reviewAt, expiresAt: input.expiresAt, approvedById: context.actorId } }); await businessAudit(tx, context, "WF11_FINANCIAL_EXCEPTION_APPROVED", "FinancialException", row.id, undefined, auditValues(row), input.reason); const status = (await refreshClearance(tx, contract.id, context)).status; return { exception: row, clearanceStatus: status }; }); }

export async function revokeFinancialException(id: string, exceptionId: string, reason: string, context: Context) {
  requireRole(context, "MANAGEMENT"); return prisma.$transaction(async (tx) => {
    const { contract, rev } = await currentRevision(tx, id);
    const exception = await tx.financialException.findFirst({ where: { id: exceptionId, contractRevisionId: rev.id } });
    if (!exception || exception.status !== "APPROVED" || exception.revokedAt || exception.expiresAt <= new Date()) throw new ApiError(409, "Only an active financial exception can be revoked", "WF11_EXCEPTION_NOT_ACTIVE");
    if (exception.approvedById === context.actorId) throw new ApiError(403, "Exception revocation requires maker-checker separation", "WF11_EXCEPTION_MAKER_CHECKER_REQUIRED");
    const updated = await tx.financialException.update({ where: { id: exceptionId }, data: { status: "REVOKED", revokedById: context.actorId, revokedAt: new Date(), revocationReason: reason } });
    await businessAudit(tx, context, "WF11_FINANCIAL_EXCEPTION_REVOKED", "FinancialException", exceptionId, auditValues(exception), auditValues(updated), reason);
    const refreshed = await refreshClearance(tx, contract.id, context);
    return { exception: updated, clearanceStatus: refreshed.status };
  });
}
