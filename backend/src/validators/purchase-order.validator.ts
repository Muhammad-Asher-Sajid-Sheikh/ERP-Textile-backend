import { z } from "zod";
import { pagination, text, uuid } from "./common.validator.js";
const positive = z.string().regex(/^\d+(?:\.\d{1,12})?$/).refine((v) => Number(v) > 0);
const attachment = z.strictObject({ filename: z.string().min(1).max(180).regex(/^[a-zA-Z0-9][a-zA-Z0-9._ -]*$/), mediaType: z.enum(["application/pdf", "image/png", "image/jpeg", "text/plain", "message/rfc822"]), base64: z.string().min(4).max(6990508).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/) });
const line = z.strictObject({ lineNumber: text.max(80), inquiryId: uuid, ecsVersionId: uuid, quotationVersionId: uuid, sdarVersionId: uuid.nullable().optional(), developmentSampleId: uuid, skuReference: text.max(200), b3SnapshotId: uuid.nullable().optional(), b4SnapshotId: uuid.nullable().optional(), quantity: positive, quantityUnit: text.max(60), quantityTolerance: z.string().trim().max(250).nullable().optional(), unitPrice: positive, currency: z.string().regex(/^[A-Z]{3}$/), promisedDeliveryDate: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).nullable().optional(), destination: z.string().trim().max(500).nullable().optional(), incoterm: z.string().trim().max(80).nullable().optional(), packingRequirement: z.string().trim().max(1000).nullable().optional(), inspectionRequirement: z.string().trim().max(1000).nullable().optional() });
const lines = z.array(line).min(1).max(200).superRefine((items, ctx) => { const ids = items.map((item) => item.lineNumber); if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "PO line numbers must be unique", path: [] }); });
export const poParams = z.strictObject({ poId: uuid });
export const revisionParams = poParams.extend({ revisionId: uuid });
export const poQuery = z.strictObject({ ...pagination, status: z.string().optional() });
export const registerPoInput = z.strictObject({ customerId: uuid, buyerLegalEntity: z.string().trim().max(250).nullable().optional(), poNumber: text.max(120), poDate: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).nullable().optional(), paymentTerms: z.string().trim().max(500).nullable().optional(), paymentMethod: z.string().trim().max(250).nullable().optional(), sourceChannel: text.max(120), originalDocument: z.string().trim().max(4000).nullable().optional(), attachment: attachment.nullable().optional(), lines });
export const amendPoInput = registerPoInput.omit({ customerId: true }).extend({ expectedRevision: z.number().int().positive(), amendmentReason: text.max(2000) });
const common = { outcome: z.enum(["VERIFIED", "DISCREPANCY"]), findings: z.array(text.max(1000)).max(100), evidence: z.array(text.max(500)).max(100), reason: text.max(2000) };
const lineId = z.strictObject({ lineId: uuid });
const checks = <T extends z.ZodType>(item: T) => z.array(item).min(1).max(200);
export const verificationInput = z.discriminatedUnion("area", [
  z.strictObject({ area: z.literal("TECHNICAL"), ...common, checks: checks(lineId.extend({ b3SnapshotId: uuid.nullable(), b3Revision: z.number().int().positive().nullable(), b4SnapshotId: uuid.nullable(), b4Revision: z.number().int().positive().nullable() })) }),
  z.strictObject({ area: z.literal("SAMPLE_REFERENCE"), ...common, checks: checks(lineId.extend({ sampleId: uuid, sampleRevision: z.number().int().positive(), customerApprovalRecorded: z.literal(true) })) }),
  z.strictObject({ area: z.literal("COMMERCIAL"), ...common, checks: checks(lineId.extend({ articleCode: text.max(200), quotationVersionId: uuid, poUnitPrice: positive, poCurrency: z.string().regex(/^[A-Z]{3}$/), approvedUnitPrice: positive, approvedCurrency: z.string().regex(/^[A-Z]{3}$/), commercialTermsConfirmed: z.boolean() })) }),
  z.strictObject({ area: z.literal("QUANTITY"), ...common, checks: checks(lineId.extend({ confirmedQuantity: positive, quantityUnit: text.max(60), tolerance: z.string().trim().max(250).nullable() })) }),
  z.strictObject({ area: z.literal("DELIVERY_CAPACITY"), ...common, checks: checks(lineId.extend({ promisedDeliveryDate: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).nullable(), destination: z.string().trim().max(500).nullable(), feasible: z.boolean(), capacityEvidence: z.string().trim().max(1000).nullable() })) }),
  z.strictObject({ area: z.literal("PAYMENT"), ...common, paymentTerms: z.string().trim().max(500).nullable(), paymentMethod: z.string().trim().max(250).nullable(), termsConfirmed: z.boolean() }),
  z.strictObject({ area: z.literal("DOCUMENTATION"), ...common, checks: checks(lineId.extend({ incoterm: z.string().trim().max(80).nullable(), packingRequirement: z.string().trim().max(1000).nullable(), inspectionRequirement: z.string().trim().max(1000).nullable(), documentReferences: z.array(text.max(500)).max(50) })) }),
]);
export const discrepancyInput = z.strictObject({ lineId: uuid.nullable().optional(), category: text.max(100), description: text.max(2000) });
export const customerQueryInput = z.strictObject({ question: text.max(2000) });
export const customerResponseInput = z.strictObject({ responseReference: text.max(500), resolution: text.max(2000) });
export const managementApprovalInput = z.strictObject({ reason: text.max(2000), releaseConditions: z.array(text.max(1000)).max(100) });
export type RegisterPo = z.infer<typeof registerPoInput>;
export type Amendment = z.infer<typeof amendPoInput>;
export type VerifyPo = z.infer<typeof verificationInput>;
