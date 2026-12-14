import { z } from "zod";
import { Prisma } from "../generated/client.js";
import { pagination, text, uuid } from "./common.validator.js";

const decimal = z.string().max(39).regex(/^\d+(?:\.\d+)?$/, "Use a non-negative decimal string")
  .refine((value) => {
    const amount = new Prisma.Decimal(value);
    return amount.decimalPlaces() <= 12 && amount.lessThan("1e26");
  }, "Use at most 26 integer digits and 12 decimal places");
const positiveDecimal = decimal.refine((value) => new Prisma.Decimal(value).greaterThan(0), "Value must be positive");
const currency = z.string().regex(/^[A-Z]{3}$/, "Use an uppercase ISO currency code");
const futureInstant = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).refine((value) => value > new Date(), "Price validity must be in the future");

export const ecsApprovalParams = z.strictObject({
  id: uuid,
  ecsId: uuid,
  versionId: uuid,
});

export const managementApprovalParams = z.strictObject({
  id: uuid,
  approvalId: uuid,
});

export const approvalPageQuery = z.strictObject({
  ...pagination,
  status: z.enum([
    "PENDING",
    "APPROVED",
    "APPROVED_WITH_CONDITIONS",
    "REVISION_REQUIRED",
    "REJECTED",
    "MANAGEMENT_EXCEPTION",
  ]).optional(),
});

export const requestApprovalInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  expectedQuotationRevision: z.number().int().positive(),
  quotationVersionId: uuid,
  submissionReason: text,
  incoterm: text,
  paymentMethod: text,
  priceValidity: futureInstant,
  deliveryBasis: text,
  samplingRiskDetails: z.strictObject({
    sampleInvestment: decimal,
    currency,
    courierResponsibility: text,
    priceStatus: z.enum(["FIRM", "PROVISIONAL", "DEFERRED"]),
    technicalUncertainty: z.array(text).max(100),
    riskNotes: text,
  }),
  workingCapitalExposure: z.strictObject({
    amount: decimal.nullable(),
    currency: currency.nullable(),
    basis: text,
  }).superRefine((value, context) => {
    if ((value.amount === null) !== (value.currency === null)) {
      context.addIssue({ code: "custom", message: "Supply both working-capital amount and currency, or leave both unknown with an explanation" });
    }
  }),
});

const approvedPrice = z.strictObject({
  articleId: uuid,
  amount: positiveDecimal,
});

const negotiationRange = z.strictObject({
  articleId: uuid,
  minimumPrice: positiveDecimal,
  maximumPrice: positiveDecimal,
});

const negotiationLimit = z.strictObject({
  limit: text,
  value: decimal,
  unit: text,
  scope: text,
  condition: text,
});

export const approvalDecisionInput = z.strictObject({
  decision: z.enum([
    "APPROVED",
    "APPROVED_WITH_CONDITIONS",
    "REVISION_REQUIRED",
    "REJECTED",
    "MANAGEMENT_EXCEPTION",
  ]),
  decisionReason: text,
  managementNotes: text.nullable().optional(),
  approvedSellingPrices: z.array(approvedPrice).optional(),
  approvedCurrency: currency.optional(),
  approvedNegotiationRange: z.array(negotiationRange).optional(),
  approvedNegotiationLimits: z.array(negotiationLimit).max(100).optional(),
  incoterm: text.optional(),
  paymentMethod: text.optional(),
  priceValidity: futureInstant.optional(),
  deliveryBasis: text.optional(),
  approvedConditions: z.array(text).max(100).optional(),
  exceptionScope: text.optional(),
  exceptionJustification: text.optional(),
}).superRefine((input, context) => {
  const approvalDecision = ["APPROVED", "APPROVED_WITH_CONDITIONS", "MANAGEMENT_EXCEPTION"].includes(input.decision);
  if (approvalDecision) {
    if (!input.approvedSellingPrices?.length || !input.approvedCurrency ||
        !input.approvedNegotiationRange?.length || !input.approvedNegotiationLimits) {
      context.addIssue({ code: "custom", message: "Approval decisions require per-article approved prices, currency and negotiation ranges" });
    }
    if (!input.incoterm || !input.paymentMethod || !input.priceValidity || !input.deliveryBasis) {
      context.addIssue({ code: "custom", message: "Approval decisions require Incoterm, payment method, price validity and delivery basis" });
    }
  }
  if (input.decision === "APPROVED_WITH_CONDITIONS" && !input.approvedConditions?.length) {
    context.addIssue({ code: "custom", path: ["approvedConditions"], message: "Record conditions for conditional approval" });
  }
  if (input.decision === "MANAGEMENT_EXCEPTION" && (!input.exceptionScope || !input.exceptionJustification || !input.approvedConditions?.length)) {
    context.addIssue({ code: "custom", message: "Management exceptions require explicit scope, justification and conditions" });
  }
  if (["REVISION_REQUIRED", "REJECTED"].includes(input.decision) && input.approvedSellingPrices) {
    context.addIssue({ code: "custom", path: ["approvedSellingPrices"], message: "Revision and rejection decisions cannot set approved prices" });
  }
  if (["REVISION_REQUIRED", "REJECTED"].includes(input.decision) &&
      (input.approvedSellingPrices || input.approvedCurrency || input.approvedNegotiationRange ||
       input.approvedNegotiationLimits || input.incoterm || input.paymentMethod || input.priceValidity ||
       input.deliveryBasis || input.approvedConditions || input.exceptionScope || input.exceptionJustification)) {
    context.addIssue({ code: "custom", message: "Revision and rejection decisions cannot record approval terms or conditions" });
  }
  if (["APPROVED", "APPROVED_WITH_CONDITIONS"].includes(input.decision) &&
      (input.exceptionScope || input.exceptionJustification)) {
    context.addIssue({ code: "custom", message: "Exception fields apply only to MANAGEMENT_EXCEPTION" });
  }
  if (input.approvedSellingPrices && new Set(input.approvedSellingPrices.map((price) => price.articleId)).size !== input.approvedSellingPrices.length) {
    context.addIssue({ code: "custom", path: ["approvedSellingPrices"], message: "Each article may have one approved price" });
  }
  if (input.approvedNegotiationRange && new Set(input.approvedNegotiationRange.map((range) => range.articleId)).size !== input.approvedNegotiationRange.length) {
    context.addIssue({ code: "custom", path: ["approvedNegotiationRange"], message: "Each article may have one negotiation range" });
  }
});

export type RequestApproval = z.infer<typeof requestApprovalInput>;
export type ApprovalDecision = z.infer<typeof approvalDecisionInput>;
