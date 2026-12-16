import { z } from "zod";
import { pagination, text, uuid } from "./common.validator.js";

const decimal = z.string().max(39).regex(/^\d+(?:\.\d+)?$/).refine((v) => {
  const [whole = "", fraction = ""] = v.split(".");
  return whole.length <= 26 && fraction.length <= 12;
}, "Use at most 26 integer digits and 12 decimal places");
const requirements = z.array(z.strictObject({ requirement: text.max(500), source: text.max(500) })).max(100);
const stage = z.strictObject({
  stageCode: text.max(80),
  stageName: text.max(160),
  sequence: z.number().int().positive(),
  executionMode: z.enum(["IN_HOUSE", "OUTSOURCED"]),
  processorOrVendor: z.string().trim().max(250).nullable().optional(),
  responsibleDepartment: z.string().trim().max(120),
});
const productionInputs = z.strictObject({
  responsiblePerson: text.max(160),
  materialSource: text.max(300),
  externalProcessor: z.string().trim().max(250).nullable().optional(),
  loomPrinterResponsibility: z.string().trim().max(250).nullable().optional(),
  plannedCompletionDate: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
  stages: z.array(stage).max(50),
  technicalNotes: z.string().trim().max(3000).nullable().optional(),
});

export const sdarParams = z.strictObject({ inquiryId: uuid, requestId: uuid });
export const sdarVersionParams = sdarParams.extend({ versionId: uuid });
export const sdarQuery = z.strictObject(pagination);
export const createSdarInput = z.strictObject({
  ultimateClient: z.string().trim().max(250).nullable().optional(),
  seasonProgram: z.string().trim().max(250).nullable().optional(),
  ecsVersionId: uuid.nullable().optional(),
  quotationVersionId: uuid.nullable().optional(),
  commercialBasis: z.enum(["FIRM_PRICE", "PROVISIONAL_PRICE", "DEFERRED_UNTIL_SAMPLE"]),
  commercialAssumptions: z.array(text.max(500)).max(100).default([]),
  priceValidity: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).nullable().optional(),
  revalidationConditions: z.array(text.max(500)).max(100).default([]),
  deferredCostingReason: z.string().trim().max(2000).nullable().optional(),
  sampleType: z.enum(["APPROVAL_SAMPLE", "PHOTO_SAMPLE", "REVISED_SAMPLE", "PACKING_SAMPLE"]),
  purpose: text.max(1000),
  productReference: text.max(250),
  b3SnapshotId: uuid.nullable().optional(),
  b4SnapshotId: uuid.nullable().optional(),
  designVersion: z.string().trim().max(120).nullable().optional(),
  quantity: decimal.refine((v) => Number(v) > 0, "Quantity must be positive"),
  quantityUnit: text.max(60),
  requiredDate: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).nullable().optional(),
  dispatchDestination: z.string().trim().max(500).nullable().optional(),
  customerRequirements: requirements.default([]),
  costCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  expectedMaterialCost: decimal.nullable().optional(),
  expectedServiceCost: decimal.nullable().optional(),
  expectedCourierCost: decimal.nullable().optional(),
  expectedOtherCost: decimal.nullable().optional(),
  costCeiling: decimal.nullable().optional(),
  payer: z.string().trim().max(250).nullable().optional(),
  customerSeriousness: z.string().trim().max(1000).nullable().optional(),
  commercialJustification: z.string().trim().max(2000).nullable().optional(),
  costRecoveryResponsibility: z.string().trim().max(500).nullable().optional(),
  riskAssessment: z.string().trim().max(3000).nullable().optional(),
  assignedMarketingId: uuid.nullable().optional(),
  internalReviewRequirements: z.array(text.max(400)).max(50).default([]),
});
export const updateSdarInput = createSdarInput.partial().extend({ expectedVersion: z.number().int().positive() });
export const productionInputsInput = z.strictObject({ expectedVersion: z.number().int().positive(), productionInputs });
export const transitionReasonInput = z.strictObject({ expectedVersion: z.number().int().positive(), reason: text.max(2000) });
export const decisionInput = z.strictObject({ expectedVersion: z.number().int().positive(), decision: z.enum(["AUTHORIZE", "REJECT"]), reason: text.max(2000) });
export const reviseSdarInput = z.strictObject({ expectedVersion: z.number().int().positive(), reason: text.max(2000) });
export type CreateSdar = z.infer<typeof createSdarInput>;
export type UpdateSdar = z.infer<typeof updateSdarInput>;
export type ProductionInputs = z.infer<typeof productionInputs>;
