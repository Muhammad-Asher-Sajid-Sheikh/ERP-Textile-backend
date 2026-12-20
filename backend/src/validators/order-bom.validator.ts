import { z } from "zod";
import { text, uuid } from "./common.validator.js";
const qty = z.string().regex(/^\d+(?:\.\d{1,12})?$/).refine((v) => Number(v) > 0);
const nonnegative = z.string().regex(/^\d+(?:\.\d{1,12})?$/);
export const lineParams = z.strictObject({ lineId: uuid });
export const versionParams = z.strictObject({ versionId: uuid });
const routeOperation = z.strictObject({ sequence: z.number().int().positive(), stageCode: text.max(100), operation: text.max(500), processReference: text.max(500), sourceReference: text.max(500) });
const material = z.strictObject({
  ecsCostItemId: uuid, quoteArticleId: uuid, componentRole: text.max(100).optional(), materialCode: text.max(100),
  materialName: text.max(300), specification: text.max(2000), composition: text.max(500).optional(), yarnCountPly: text.max(200).optional(),
  color: text.max(100).optional(), sourceReference: text.max(500), quantityUnit: text.max(50), estimatedRatio: nonnegative.optional(),
  netRequirement: qty, lossInclusiveRequirement: qty, processLossPercent: nonnegative.optional(), allowanceQuantity: nonnegative.optional(),
  allowanceUnit: text.max(50).optional(), calculationBasis: text.max(1000), calculationSource: text.max(500), includedUpstream: z.boolean(),
});
export const createBomInput = z.strictObject({ revisionType: z.enum(["INITIAL", "MATERIAL_CONSUMPTION", "PRODUCTION_BASIS", "SPECIFICATION", "PROFITABILITY"]), revisionReason: text.max(2000).optional(), productionBasisQuantity: qty.optional(), productionBasisUnit: text.max(60).optional(), b3SnapshotId: uuid.nullable().optional(), b4SnapshotId: uuid.nullable().optional(), routeReference: text.max(1000), routeOperations: z.array(routeOperation).min(1).max(100), specificationUnchanged: z.boolean(), trialReleaseRequested: z.boolean().default(false), items: z.array(material).min(1).max(500) }).refine((value) => new Set(value.routeOperations.map((stage) => stage.sequence)).size === value.routeOperations.length, "Route operation sequence values must be unique");
export const technicalInput = z.strictObject({ expectedVersion: z.number().int().positive(), routeVerified: z.boolean(), reason: text.max(2000) });
export const specificationConfirmationInput = z.strictObject({ expectedVersion: z.number().int().positive(), specificationUnchanged: z.boolean(), reason: text.max(2000) });
export const financialInput = z.strictObject({ expectedVersion: z.number().int().positive(), reason: text.max(2000) });
export const approvalInput = z.strictObject({ expectedVersion: z.number().int().positive(), scope: z.enum(["TRIAL_ONLY", "ORDER_BASIS"]), reason: text.max(2000) });
export const batchInput = z.strictObject({ batchReference: text.max(200), controlledLotReference: text.max(200), greigeQuantity: qty, greigeUnit: text.max(50), reason: text.max(2000), rows: z.array(z.strictObject({ materialId: uuid, actualConsumed: qty, revisedTotalRequirement: qty, quantityUnit: text.max(50) })).min(1).max(100), estimatedVsActualSummary: text.max(2000), remainingOrderImpact: text.max(2000), financialEffect: text.max(2000) });
export const custodyInput = z.strictObject({ rows: z.array(z.strictObject({ materialId: uuid, custodyClass: z.enum(["PHYSICALLY_ISSUED_UNCONSUMED", "USABLE_STORES", "VERIFIED_VENDOR_HELD", "RECEIVED_QUARANTINE", "REJECTED_OR_RETURNED", "RECEIVED_ACCEPTED", "FIRM_UNRECEIVED_PURCHASE"]), quantity: nonnegative, quantityUnit: text.max(50), sourceRef: text.max(500), verified: z.boolean() })).min(1).max(1000) });
