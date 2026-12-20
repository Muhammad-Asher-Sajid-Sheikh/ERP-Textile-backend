import { z } from "zod";
import { text, uuid } from "./common.validator.js";

const positive = z.string().regex(/^\d+(?:\.\d{1,12})?$/).refine((value) => Number(value) > 0);
const nullableText = z.string().trim().max(1000).nullable().optional();
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const attachment = z.strictObject({ filename: z.string().min(1).max(180).regex(/^[a-zA-Z0-9][a-zA-Z0-9._ -]*$/), mediaType: z.enum(["application/pdf", "image/png", "image/jpeg", "text/plain", "message/rfc822"]), base64: z.string().min(4).max(6990508).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/) });
const paymentMethod = z.enum(["FULL_ADVANCE", "ADVANCE_TT_BALANCE", "TT_BEFORE_SHIPMENT", "TT_AGAINST_DOCUMENTS", "CREDIT_OPEN_ACCOUNT", "LETTER_OF_CREDIT", "MILESTONE_BASED", "SPECIAL"]);
const milestone = z.strictObject({ sequence: z.number().int().positive(), label: text.max(160), percentage: z.string().regex(/^\d+(?:\.\d{1,6})?$/).nullable().optional(), amount: positive, currency: z.string().regex(/^[A-Z]{3}$/), dueEvent: text.max(250), dueDate: date.nullable().optional(), requiredForActivation: z.boolean() });
const line = z.strictObject({ purchaseOrderLineId: uuid, quantity: positive, quantityUnit: text.max(60), quantityTolerance: nullableText, unitPrice: positive, currency: z.string().regex(/^[A-Z]{3}$/), incoterm: nullableText, promisedDeliveryDate: date.nullable().optional(), shipmentSchedule: nullableText, packingTerms: nullableText, testingTerms: nullableText, sampleReference: nullableText });
export const contractParams = z.strictObject({ contractId: uuid });
export const poParams = z.strictObject({ poId: uuid });
export const revisionInput = z.strictObject({ expectedRevision: z.number().int().positive(), reason: text.max(2000), sellerEntity: text.max(250), buyerEntity: text.max(250), invoicingEntity: nullableText, remitterEntity: nullableText, remitterRelationship: nullableText, consignee: nullableText, notifyParty: nullableText, ultimateCustomer: nullableText, paymentMethod, currency: z.string().regex(/^[A-Z]{3}$/), documentTotalValue: positive, incoterm: nullableText, shipmentSchedule: nullableText, packingTerms: nullableText, testingTerms: nullableText, documentTerms: nullableText, bankDetails: nullableText, sampleReference: nullableText, specialConditions: nullableText, signedCopyRequired: z.boolean(), lines: z.array(line).min(1).max(200), milestones: z.array(milestone).min(1).max(30) });
export const createInput = revisionInput.omit({ expectedRevision: true, reason: true });
export const issueInput = z.strictObject({ contractNumber: text.max(120), issuerEntity: z.enum(["ATX", "BBTI"]), documentReference: text.max(500), attachment, reason: text.max(2000) });
export const paymentTermsReviewInput = z.strictObject({ evidenceReference: text.max(500), reason: text.max(2000) });
export const acceptanceInput = z.discriminatedUnion("basis", [
  z.strictObject({ basis: z.literal("SIGNED_CONTRACT"), evidenceReference: text.max(500), signedAt: date, attachment, reason: text.max(2000) }),
  z.strictObject({ basis: z.literal("PO_BASIS"), formalPoAccepted: z.literal(true), customerRaisedObjection: z.literal(false), issueEvidenceReference: text.max(500), customerCommunicationReference: text.max(500), reason: text.max(2000) }),
]);
export const followupInput = z.strictObject({ contactedAt: date, channel: z.enum(["EMAIL", "WHATSAPP", "PHONE", "PORTAL", "MEETING", "OTHER"]), reference: text.max(500), nextFollowupAt: date.nullable().optional(), note: text.max(2000) });
export const adviceInput = z.strictObject({ amount: positive, currency: z.string().regex(/^[A-Z]{3}$/), remitterEntity: text.max(250), remitterRelationship: nullableText, customerInstructionReference: nullableText, bankAccount: nullableText, paymentReference: text.max(250), adviceDate: date.nullable().optional(), evidenceReference: text.max(500) });
export const creditInput = z.strictObject({ creditedAmount: positive, allocatedAmount: positive, currency: z.string().regex(/^[A-Z]{3}$/), bankAccount: text.max(250), bankReference: text.max(250), creditedAt: date, allocationReference: text.max(500), reason: text.max(2000) });
export const bankPendingInput = z.strictObject({ reason: text.max(2000) });
export const remitterApprovalInput = z.strictObject({ customerInstructionReference: text.max(500), relationship: text.max(1000), complianceReviewReference: z.string().trim().max(500).nullable().optional(), reason: text.max(2000) });
export const exceptionInput = z.strictObject({ amountAtRisk: positive, currency: z.string().regex(/^[A-Z]{3}$/), affectedMilestone: text.max(250), scope: text.max(1000), conditions: z.array(text.max(1000)).min(1).max(30), reason: text.max(2000), reviewAt: date, expiresAt: date });
export const revokeExceptionInput = z.strictObject({ reason: text.max(2000) });
export type ContractDraft = z.infer<typeof createInput>;
