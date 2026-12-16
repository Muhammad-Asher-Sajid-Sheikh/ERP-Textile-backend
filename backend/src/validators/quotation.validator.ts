import { z } from "zod";
import { Prisma } from "../generated/client.js";
import { pagination, text, uuid } from "./common.validator.js";
import { requestApprovalInput } from "./ecs-approval.validator.js";

const decimal = z.string().max(39).regex(/^\d+(?:\.\d+)?$/, "Use a non-negative decimal string")
  .transform((value) => new Prisma.Decimal(value))
  .refine((value) => value.decimalPlaces() <= 12 && value.lessThan("1e26"), "Use at most 26 integer digits and 12 decimal places");
const positive = decimal.refine((value) => value.greaterThan(0), "Value must be positive");
const currency = z.string().regex(/^[A-Z]{3}$/, "Use an uppercase ISO currency code")
  .refine((value) => new Set(Intl.supportedValuesOf("currency")).has(value), "Use a supported ISO currency code");
const strings = z.array(text).max(100);

export const quotationParams = z.strictObject({ id: uuid, quotationId: uuid });
export const quotationVersionParams = quotationParams.extend({ versionId: uuid });
export const quotationQuery = z.strictObject(pagination);

export const createQuotationInput = z.strictObject({
  ecsVersionId: uuid,
  changeReason: text,
  quotationDate: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
});

const articleInput = z.strictObject({
  ecsArticleId: uuid,
  minimumOrderQuantity: positive.nullable().optional(),
  unitPrice: positive.nullable().optional(),
  currency: currency.optional(),
  sampleReferenceBasis: text.nullable().optional(),
  packingScope: text.nullable().optional(),
});

export const updateQuotationInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  reason: text,
  quotationDate: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
  incoterm: text.nullable().optional(),
  freightBasis: text.nullable().optional(),
  priceValidity: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullable().optional(),
  paymentMethod: text.nullable().optional(),
  deliveryBasis: text.nullable().optional(),
  testingInspection: text.nullable().optional(),
  exclusions: strings.optional(),
  commercialAssumptions: strings.optional(),
  provisionalPrice: z.boolean().optional(),
  provisionalAssumptions: strings.optional(),
  revalidationConditions: strings.optional(),
  sampleReferenceBasis: text.nullable().optional(),
  packingScope: text.nullable().optional(),
  articles: z.array(articleInput).optional(),
}).superRefine((value, context) => {
  const ids = value.articles?.map((article) => article.ecsArticleId) ?? [];
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["articles"], message: "Duplicate ECS article identifiers" });
  }
});

export const reviseQuotationInput = z.strictObject({
  changeReason: text,
  ecsVersionId: uuid.optional(),
});

export const submitQuotationInput = requestApprovalInput.omit({ quotationVersionId: true });

export const issueQuotationInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  issueDate: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  issueEvidence: text,
  reason: text,
});

export const negotiationInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  targetPrice: positive.nullable(),
  currency: currency.nullable(),
  customerComments: text,
  concessionsRequested: strings,
  negotiatedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  outcome: z.enum(["OPEN", "PRICE_DISCUSSION", "TERMS_DISCUSSION", "ACCEPTED_IN_PRINCIPLE", "DECLINED", "DEFERRED"]),
});

export const outcomeInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  outcome: z.enum(["COMMERCIALLY_ACCEPTED_IN_PRINCIPLE", "DECLINED", "EXPIRED", "ON_HOLD"]),
  customerOutcomeAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  customerOutcomeNotes: text,
});

export type CreateQuotation = z.infer<typeof createQuotationInput>;
export type UpdateQuotation = z.infer<typeof updateQuotationInput>;
export type ReviseQuotation = z.infer<typeof reviseQuotationInput>;
export type SubmitQuotation = z.infer<typeof submitQuotationInput>;
export type IssueQuotation = z.infer<typeof issueQuotationInput>;
export type Negotiation = z.infer<typeof negotiationInput>;
export type RecordOutcome = z.infer<typeof outcomeInput>;
