import { Prisma, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import type * as input from "../validators/order-bom.validator.js";
import type { batchInput, custodyInput } from "../validators/order-bom.validator.js";
import { z } from "zod";

type Context = BusinessContext & { role: Role; department?: string | null };
type Create = import("zod").infer<typeof input.createBomInput>;
const materialInclude = { items: true, routeOperations: { orderBy: { sequence: "asc" as const } }, batches: { orderBy: { recordedAt: "asc" as const }, include: { actualConsumption: true } }, custody: true } satisfies Prisma.OrderSpecificBomVersionInclude;
const moneyDecimal = (v: string | Prisma.Decimal) => new Prisma.Decimal(v);
function role(context: Context, expected: Role) { if (context.role !== expected) throw new ApiError(403, `WF-13 action requires ${expected}`, "WF13_ROLE_REQUIRED", [expected]); }
function assertVersion(bom: { version: number }, expected: number) { if (bom.version !== expected) throw new ApiError(409, "WF-13 BOM version changed; reload the latest revision", "WF13_STALE_VERSION"); }
function calculateOriginalEcsMaterialCost(items: Array<{ category: string; applicability: string; quantity: Prisma.Decimal | null; unitRate: Prisma.Decimal | null; rateCurrency: string | null; rateUnit: string | null; quantityUnit: string | null; rateClassification: string; rateReviewedAt: Date | null; rateReviewedById: string | null }>, currency: string) {
  const classes = new Set(["YARN", "FABRIC", "TRIM_ACCESSORY", "PACKING"]);
  const selected = items.filter((i) => classes.has(i.category) && i.applicability === "CHARGE");
  if (!selected.length || selected.some((i) => !i.quantity || !i.unitRate || i.quantityUnit !== i.rateUnit || i.rateCurrency !== currency || i.rateClassification !== "CURRENT_WORKING" || !i.rateReviewedAt || !i.rateReviewedById)) throw new ApiError(409, "ECS material baseline is not fully calculated with reviewed, unit-aligned rates", "WF13_ECS_MATERIAL_BASELINE_UNVERIFIED");
  return selected.reduce((total, i) => total.plus(i.quantity!.mul(i.unitRate!)), new Prisma.Decimal(0));
}

export async function createVersion(lineId: string, body: Create, context: Context) {
  role(context, "PRODUCTION");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "ErpOrderLine" WHERE "id" = ${lineId} FOR UPDATE`;
    const line = await tx.erpOrderLine.findUnique({ where: { id: lineId }, include: { erpOrder: true, purchaseOrderLine: true } });
    if (!line || !line.erpOrder.icn || line.erpOrder.status !== "ERP_ORDER_ACTIVATED_ATX_SC_ICN_REGISTERED_BULK_PRODUCTION_BLOCKED") throw new ApiError(409, "WF-12 activated order line is required", "WF13_ACTIVATED_ORDER_REQUIRED");
    const versions = await tx.orderSpecificBomVersion.findMany({ where: { erpOrderLineId: lineId }, orderBy: { version: "desc" }, take: 1, include: materialInclude });
    const previous = versions[0];
    if ((!previous && body.revisionType !== "INITIAL") || (previous && body.revisionType === "INITIAL")) throw new ApiError(409, "First approved BOM is v1; subsequent BOMs must identify their revision type", "WF13_BOM_VERSION_SEQUENCE_INVALID");
    if (previous && ["PRODUCTION_BASIS", "SPECIFICATION", "PROFITABILITY"].includes(body.revisionType) && !body.revisionReason) throw new ApiError(422, "Reason is mandatory for material basis, specification, and profitability changes", "WF13_REVISION_REASON_REQUIRED");
    const sourcePo = line.purchaseOrderLine;
    const productionBasisQuantity = body.productionBasisQuantity ? moneyDecimal(body.productionBasisQuantity) : (previous?.productionBasisQuantity ?? line.bomProductionBasisQuantity);
    const productionBasisUnit = body.productionBasisUnit ?? previous?.productionBasisUnit ?? line.bomProductionBasisUnit;
    if (productionBasisUnit !== line.bomProductionBasisUnit) throw new ApiError(422, "WF-13 production-basis unit must remain the activated WF-12 quantity unit", "WF13_PRODUCTION_BASIS_UNIT_MISMATCH");
    const basisChanged = !productionBasisQuantity.equals(previous?.productionBasisQuantity ?? line.bomProductionBasisQuantity);
    if (basisChanged !== (body.revisionType === "PRODUCTION_BASIS")) throw new ApiError(422, "A production-basis change must be explicit and classified as a production-basis revision; other revisions must preserve it", "WF13_PRODUCTION_BASIS_REVISION_REQUIRED");
    const b3SnapshotId = body.b3SnapshotId !== undefined ? body.b3SnapshotId : (previous?.b3SnapshotId ?? line.b3SnapshotId);
    const b4SnapshotId = body.b4SnapshotId !== undefined ? body.b4SnapshotId : (previous?.b4SnapshotId ?? line.b4SnapshotId);
    if (!b3SnapshotId || !b4SnapshotId) throw new ApiError(409, "Both approved B3 common and B4 product-family snapshots are required for an order BOM", "WF13_SPEC_SNAPSHOTS_REQUIRED");
    const specsChanged = b3SnapshotId !== (previous?.b3SnapshotId ?? line.b3SnapshotId) || b4SnapshotId !== (previous?.b4SnapshotId ?? line.b4SnapshotId);
    if (specsChanged !== (body.revisionType === "SPECIFICATION")) throw new ApiError(422, "Changed B3/B4 technical baseline must be an explicit specification revision; other revisions must preserve exact snapshot references", "WF13_SPECIFICATION_REVISION_REQUIRED");
    if (specsChanged && body.specificationUnchanged) throw new ApiError(422, "A changed B3/B4 snapshot cannot be declared technically unchanged", "WF13_SPECIFICATION_CHANGE_MISDECLARED");
    for (const [snapshotId, specClass] of [[b3SnapshotId, "B3"], [b4SnapshotId, "B4"]] as const) {
      if (!snapshotId) continue;
      const ref = await tx.technicalSpecificationSnapshotReference.findUnique({ where: { snapshotId } });
      const latest = await tx.technicalSpecificationSnapshotReference.findFirst({ where: { subjectType: "INQUIRY", subjectId: line.inquiryId, specClass }, orderBy: { revision: "desc" } });
      if (!ref || ref.subjectType !== "INQUIRY" || ref.subjectId !== line.inquiryId || ref.specClass !== specClass || (specsChanged && ref.id !== latest?.id)) throw new ApiError(409, `WF-13 technical baseline requires a valid${specsChanged ? " latest" : " exact"} ${specClass} snapshot for this inquiry`, "WF13_SPECIFICATION_SNAPSHOT_INVALID");
    }
    if (!sourcePo.ecsVersionId || !sourcePo.quotationVersionId) throw new ApiError(409, "Exact PO-line ECS and quotation references are required", "WF13_ECS_QUOTATION_REFERENCE_REQUIRED");
    const ecs = await tx.ecsVersion.findUnique({ where: { id: sourcePo.ecsVersionId }, include: { articles: { include: { costItems: true } }, commercialApprovals: true } });
    const quote = await tx.quotationVersion.findUnique({ where: { id: sourcePo.quotationVersionId }, include: { articles: true } });
    const quoteApproval = quote && await tx.ecsCommercialApproval.findFirst({ where: { quotationVersionId: quote.id, ecsVersionId: sourcePo.ecsVersionId, status: { in: ["APPROVED", "APPROVED_WITH_CONDITIONS"] } } });
    if (!ecs || !quote || quote.ecsVersionId !== ecs.id || !quoteApproval || !["ISSUED", "NEGOTIATION", "COMMERCIALLY_ACCEPTED_IN_PRINCIPLE"].includes(quote.status)) throw new ApiError(409, "A management-approved commercial baseline and exact issued PO quotation are required", "WF13_APPROVED_ECS_QUOTE_REQUIRED");
    if (ecs.calculatedRevision !== ecs.revision || !ecs.calculationSnapshot) throw new ApiError(409, "The cited ECS revision is not the calculated revision", "WF13_ECS_REVISION_UNCALCULATED");
    const ecsArticle = ecs.articles.find((a) => a.articleCode === line.skuReference);
    const quoteArticle = quote.articles.find((a) => a.ecsArticleId === ecsArticle?.id);
    if (!ecsArticle || !quoteArticle) throw new ApiError(409, "Order SKU must map to an article on the exact ECS/quotation baseline", "WF13_ARTICLE_PROVENANCE_INVALID");
    const latestFeasibility = await tx.feasibilityAssessment.findFirst({ where: { inquiryId: line.inquiryId, submittedAt: { not: null } }, orderBy: { version: "desc" }, select: { id: true } });
    const latestBaseline = await tx.requirementBaselineVersion.findFirst({ where: { inquiryId: line.inquiryId, frozenAt: { not: null } }, orderBy: { version: "desc" }, select: { id: true } });
    if (latestFeasibility?.id !== ecs.feasibilityId || latestBaseline?.id !== ecs.baselineVersionId) throw new ApiError(409, "BOM requires the current WF-04 feasibility and frozen technical baseline; revise/revalidate ECS first", "WF13_STALE_TECHNICAL_BASELINE");
    const snapshot = ecsArticle.engineeringSnapshot as { processes?: Array<{ id: string; sequence: number; operation: string; costingScope?: string; sourceReference?: string }> };
    const expectedRoute = snapshot.processes ?? [];
    if (expectedRoute.length !== body.routeOperations.length || expectedRoute.some((step, index) => step.sequence !== body.routeOperations[index]?.sequence || step.operation.trim().toLowerCase() !== body.routeOperations[index]?.operation.trim().toLowerCase() || step.id !== body.routeOperations[index]?.processReference)) throw new ApiError(409, "BOM route operations must match the current approved ECS/feasibility route and process references in order", "WF13_ROUTE_BASELINE_MISMATCH");
    const currency = ecs.costingCurrency;
    const originalCost = calculateOriginalEcsMaterialCost(ecsArticle.costItems, currency);
    const bomItems: Prisma.OrderSpecificBomMaterialCreateWithoutBomVersionInput[] = [];
    let estimatedCost = new Prisma.Decimal(0);
    for (const row of body.items) {
      const cost = ecsArticle.costItems.find((c) => c.id === row.ecsCostItemId);
      const pricedArticle = quote.articles.find((a) => a.id === row.quoteArticleId && a.ecsArticleId === ecsArticle.id);
      if (!cost || !pricedArticle || !pricedArticle.unitPrice || pricedArticle.currency !== quote.quotationCurrency || cost.applicability !== "CHARGE" || !cost.unitRate || !cost.rateUnit || cost.rateCurrency !== currency || cost.rateUnit !== row.quantityUnit || cost.rateClassification !== "CURRENT_WORKING" || !cost.rateReviewedAt || !cost.rateReviewedById) throw new ApiError(422, `Material ${row.materialCode} must link to the exact reviewed ECS material price and approved quotation article`, "WF13_MATERIAL_PRICE_PROVENANCE_INVALID");
      if (!["YARN", "FABRIC", "TRIM_ACCESSORY", "PACKING"].includes(cost.category)) throw new ApiError(422, "Only material/accessory ECS lines may be included as BOM material", "WF13_NON_MATERIAL_ECS_LINE");
      if (cost.componentRole && row.componentRole && cost.componentRole !== row.componentRole) throw new ApiError(422, "BOM component role differs from the approved ECS technical baseline", "WF13_COMPONENT_ROLE_MISMATCH");
      if (row.includedUpstream && (!row.calculationSource || !row.calculationBasis)) throw new ApiError(422, "Upstream-included adjustments require explicit source and calculation basis", "WF13_UPSTREAM_ALLOWANCE_REFERENCE_REQUIRED");
      if (row.lossInclusiveRequirement && moneyDecimal(row.lossInclusiveRequirement).lessThan(row.netRequirement)) throw new ApiError(422, "Loss-inclusive quantity cannot be below net requirement", "WF13_LOSS_QUANTITY_INVALID");
      if (row.processLossPercent !== undefined || row.allowanceQuantity !== undefined) {
        const specification = cost.materialSpecification as { lossAdjustments?: Array<{ classification?: string; rate?: unknown; quantity?: unknown; verificationStatus?: string; sourceReference?: string }> } | null;
        const lossRows = specification?.lossAdjustments ?? [];
        const verified = lossRows.some((loss) => loss.classification === "PHYSICAL_LOSS" && loss.verificationStatus === "PD_PPC_VERIFIED" && loss.sourceReference && (row.processLossPercent === undefined || String(loss.rate) === String(row.processLossPercent)) && (row.allowanceQuantity === undefined || String(loss.quantity) === String(row.allowanceQuantity)));
        if (!verified) throw new ApiError(422, "BOM physical losses/allowances require a matching PD-PPC-verified WF-04 source; commercial costing provisions are not physical loss", "WF13_UNVERIFIED_PHYSICAL_LOSS");
      }
      const required = moneyDecimal(row.lossInclusiveRequirement);
      const costTotal = required.mul(cost.unitRate);
      estimatedCost = estimatedCost.plus(costTotal);
      bomItems.push({ ecsVersionId: ecs.id, ecsVersionNumber: ecs.version, ecsRevision: ecs.revision, ecsArticleId: ecsArticle.id, ecsCostItemId: cost.id, quoteVersionId: quote.id, quoteVersionNumber: quote.version, quoteRevision: quote.revision, quoteArticleId: pricedArticle.id, frozenQuotationUnitPrice: pricedArticle.unitPrice, frozenQuotationCurrency: pricedArticle.currency, componentRole: row.componentRole ?? cost.componentRole, materialCategory: cost.category, materialCode: row.materialCode, materialName: row.materialName, specification: row.specification, composition: row.composition, yarnCountPly: row.yarnCountPly, color: row.color, sourceReference: row.sourceReference, quantityUnit: row.quantityUnit, estimatedRatio: row.estimatedRatio ? moneyDecimal(row.estimatedRatio) : undefined, netRequirement: moneyDecimal(row.netRequirement), lossInclusiveRequirement: required, processLossPercent: row.processLossPercent ? moneyDecimal(row.processLossPercent) : undefined, allowanceQuantity: row.allowanceQuantity ? moneyDecimal(row.allowanceQuantity) : undefined, allowanceUnit: row.allowanceUnit, calculationBasis: row.calculationBasis, calculationSource: row.calculationSource, includedUpstream: row.includedUpstream, frozenEcsUnitRate: cost.unitRate, frozenEcsRateUnit: cost.rateUnit, frozenEcsCurrency: currency, budgetedCost: costTotal });
    }
    const requiredMaterialIds = ecsArticle.costItems.filter((item) => ["YARN", "FABRIC", "TRIM_ACCESSORY", "PACKING"].includes(item.category) && item.applicability === "CHARGE").map((item) => item.id).sort();
    const submittedMaterialIds = body.items.map((item) => item.ecsCostItemId).sort();
    if (requiredMaterialIds.length !== submittedMaterialIds.length || requiredMaterialIds.some((id, index) => id !== submittedMaterialIds[index])) throw new ApiError(422, "BOM must contain every applicable charged ECS technical material line exactly once", "WF13_MATERIAL_SCOPE_INCOMPLETE");
    const variance = estimatedCost.minus(originalCost);
    if (previous && previous.status !== "APPROVED" && previous.status !== "SUPERSEDED") throw new ApiError(409, "Only an approved BOM may be revised", "WF13_PRIOR_BOM_NOT_APPROVED");
    const b3Revision = b3SnapshotId ? (await tx.technicalSpecificationSnapshotReference.findUniqueOrThrow({ where: { snapshotId: b3SnapshotId }, select: { revision: true } })).revision : null;
    const b4Revision = b4SnapshotId ? (await tx.technicalSpecificationSnapshotReference.findUniqueOrThrow({ where: { snapshotId: b4SnapshotId }, select: { revision: true } })).revision : null;
    const version = await tx.orderSpecificBomVersion.create({ data: { erpOrderLineId: lineId, version: (previous?.version ?? 0) + 1, revisionType: body.revisionType, revisionReason: body.revisionReason, productionBasisQuantity, productionBasisUnit, b3SnapshotId, b3Revision, b4SnapshotId, b4Revision, routeReference: body.routeReference, specificationUnchanged: body.specificationUnchanged, sourceBomVersionId: previous?.id, estimatedMaterialCost: estimatedCost, currency, originalEcsMaterialCost: originalCost, varianceAmount: variance, status: "PENDING_TECHNICAL_VALIDATION", trialReleaseAuthorized: false, trialReleaseRequested: body.trialReleaseRequested, bulkReleaseAuthorized: false, createdById: context.actorId, items: { create: bomItems }, routeOperations: { create: body.routeOperations } }, include: materialInclude });
    // Approved records remain immutable; the new version links through sourceBomVersionId.
    await businessAudit(tx, context, "WF13_BOM_VERSION_CREATED", "OrderSpecificBomVersion", version.id, undefined, auditValues(version), body.revisionReason);
    return version;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function technicalReview(id: string, expectedVersion: number, routeVerified: boolean, reason: string, context: Context) {
  role(context, "PRODUCTION");
  return prisma.$transaction(async (tx) => {
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id }, include: materialInclude });
    if (!bom || bom.status !== "PENDING_TECHNICAL_VALIDATION") throw new ApiError(409, "BOM is not awaiting technical review", "WF13_STATUS_TRANSITION_INVALID"); assertVersion(bom, expectedVersion);
    if (bom.createdById === context.actorId) throw new ApiError(403, "Technical validation requires maker-checker separation", "WF13_MAKER_CHECKER_REQUIRED");
    if (!routeVerified || !bom.routeOperations.length || bom.routeOperations.some((stage, index) => stage.sequence !== index + 1)) throw new ApiError(422, "A complete, ordered, source-referenced manufacturing route must be technically verified", "WF13_TECHNICAL_BASELINE_UNVERIFIED");
    const updated = await tx.orderSpecificBomVersion.update({ where: { id }, data: { status: "PENDING_MERCHANDISE_SPECIFICATION_CONFIRMATION", technicalReviewerId: context.actorId, technicalReviewedAt: new Date() }, include: materialInclude });
    await businessAudit(tx, context, "WF13_TECHNICAL_REVIEWED", "OrderSpecificBomVersion", id, auditValues(bom), auditValues(updated), reason); return updated;
  });
}

export async function confirmSpecification(id: string, expectedVersion: number, unchanged: boolean, reason: string, context: Context) {
  role(context, "MERCHANDISE");
  return prisma.$transaction(async (tx) => {
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id }, include: materialInclude });
    if (!bom || bom.status !== "PENDING_MERCHANDISE_SPECIFICATION_CONFIRMATION") throw new ApiError(409, "BOM is not awaiting Merchandising technical-baseline confirmation", "WF13_STATUS_TRANSITION_INVALID"); assertVersion(bom, expectedVersion);
    if (bom.createdById === context.actorId || bom.technicalReviewerId === context.actorId) throw new ApiError(403, "Merchandising confirmation requires separation from BOM maker and technical reviewer", "WF13_MAKER_CHECKER_REQUIRED");
    const updated = await tx.orderSpecificBomVersion.update({ where: { id }, data: { status: "PENDING_FINANCIAL_REVIEW", specificationUnchanged: unchanged, merchandiseConfirmedById: context.actorId, merchandiseConfirmedAt: new Date() }, include: materialInclude });
    await businessAudit(tx, context, "WF13_SPECIFICATION_BASELINE_CONFIRMED", "OrderSpecificBomVersion", id, auditValues(bom), auditValues(updated), reason); return updated;
  });
}

export async function financialReview(id: string, expectedVersion: number, reason: string, context: Context) {
  role(context, "ACCOUNTS");
  return prisma.$transaction(async (tx) => {
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id }, include: materialInclude });
    if (!bom || bom.status !== "PENDING_FINANCIAL_REVIEW") throw new ApiError(409, "BOM is not awaiting financial review", "WF13_STATUS_TRANSITION_INVALID"); assertVersion(bom, expectedVersion);
    if (bom.createdById === context.actorId || bom.technicalReviewerId === context.actorId || bom.merchandiseConfirmedById === context.actorId) throw new ApiError(403, "Financial review requires independent maker-checker review", "WF13_MAKER_CHECKER_REQUIRED");
    const updated = await tx.orderSpecificBomVersion.update({ where: { id }, data: { status: "PENDING_MANAGEMENT_APPROVAL", accountsReviewerId: context.actorId, accountsReviewedAt: new Date() }, include: materialInclude });
    await businessAudit(tx, context, "WF13_FINANCIAL_REVIEWED", "OrderSpecificBomVersion", id, auditValues(bom), auditValues(updated), reason); return updated;
  });
}

export async function managementApprove(id: string, expectedVersion: number, scope: "TRIAL_ONLY" | "ORDER_BASIS", reason: string, context: Context) {
  role(context, "MANAGEMENT");
  return prisma.$transaction(async (tx) => {
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id }, include: materialInclude });
    if (!bom || bom.status !== "PENDING_MANAGEMENT_APPROVAL") throw new ApiError(409, "BOM is not awaiting management approval", "WF13_STATUS_TRANSITION_INVALID"); assertVersion(bom, expectedVersion);
    if (bom.createdById === context.actorId || bom.technicalReviewerId === context.actorId || bom.merchandiseConfirmedById === context.actorId || bom.accountsReviewerId === context.actorId) throw new ApiError(403, "Management approval requires separation from maker, technical reviewer, Merchandising confirmation, and Accounts review", "WF13_MAKER_CHECKER_REQUIRED");
    if ((bom.revisionType === "PRODUCTION_BASIS" || bom.revisionType === "SPECIFICATION" || bom.revisionType === "PROFITABILITY") && scope !== "ORDER_BASIS") throw new ApiError(422, "Production-basis, specification, and profitability exceptions require explicit order-basis management approval", "WF13_MANAGEMENT_SCOPE_REQUIRED");
    if (scope === "TRIAL_ONLY" && !bom.trialReleaseRequested) throw new ApiError(422, "Trial-only scope must have been explicitly requested for this BOM version", "WF13_TRIAL_SCOPE_NOT_REQUESTED");
    const updated = await tx.orderSpecificBomVersion.update({ where: { id }, data: { status: "APPROVED", approvedById: context.actorId, approvedAt: new Date(), approvalScope: scope, trialReleaseAuthorized: scope === "TRIAL_ONLY", bulkReleaseAuthorized: false }, include: materialInclude });
    await businessAudit(tx, context, "WF13_MANAGEMENT_APPROVED", "OrderSpecificBomVersion", id, auditValues(bom), auditValues(updated), reason); return updated;
  });
}

export async function recordFirstBatch(id: string, body: z.infer<typeof batchInput>, context: Context) {
  role(context, "PRODUCTION");
  return prisma.$transaction(async (tx) => {
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id }, include: materialInclude });
    if (!bom || bom.status !== "APPROVED" || !bom.trialReleaseAuthorized) throw new ApiError(409, "Approved, scoped WF-13 trial is required before recording first-batch consumption", "WF13_TRIAL_NOT_AUTHORIZED");
    const gateA = await tx.wf14GateA.findFirst({ where: { bomVersionId: id, status: "APPROVED", expiresAt: { gt: new Date() } }, orderBy: { revision: "desc" } });
    if (!gateA || body.greigeUnit !== gateA.outputUnit || moneyDecimal(body.greigeQuantity).greaterThan(gateA.maximumOutputQuantity)) throw new ApiError(409, "First-batch actuals must remain within an active Management-authorized WF-14 Gate A trial scope", "WF13_GATE_A_SCOPE_REQUIRED");
    const byId = new Map(bom.items.map((item) => [item.id, item]));
    if (body.rows.some((row) => !byId.has(row.materialId) || byId.get(row.materialId)!.materialCategory !== "YARN")) throw new ApiError(422, "Controlled greige-batch consumption must identify yarn-role BOM lines only", "WF13_BATCH_LEDGER_INVALID");
    const greigeQuantity = moneyDecimal(body.greigeQuantity);
    const batch = await tx.orderBomConsumptionBatch.create({ data: { bomVersionId: id, batchReference: body.batchReference, controlledLotReference: body.controlledLotReference, greigeQuantity, greigeUnit: body.greigeUnit, reason: body.reason, estimatedVsActualSummary: body.estimatedVsActualSummary, remainingOrderImpact: body.remainingOrderImpact, financialEffect: body.financialEffect, recordedById: context.actorId, actualConsumption: { create: body.rows.map((row) => { const material = byId.get(row.materialId)!; if (row.quantityUnit !== material.quantityUnit || row.quantityUnit !== body.greigeUnit) throw new ApiError(422, "Consumption and controlled greige quantity must use the same validated ratio unit", "WF13_BATCH_UNIT_MISMATCH"); const actual = moneyDecimal(row.actualConsumed); return { materialId: material.id, actualConsumed: actual, quantityUnit: row.quantityUnit, actualConsumptionRate: actual.div(greigeQuantity), revisedTotalRequirement: moneyDecimal(row.revisedTotalRequirement) }; }) } }, include: { actualConsumption: true } });
    await businessAudit(tx, context, "WF13_FIRST_BATCH_CONSUMPTION_RECORDED", "OrderBomConsumptionBatch", batch.id, undefined, auditValues(batch), body.reason); return batch;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function recordCustody(id: string, rows: z.infer<typeof custodyInput>["rows"], context: Context) {
  role(context, "MERCHANDISE");
  return prisma.$transaction(async (tx) => {
    const bom = await tx.orderSpecificBomVersion.findUnique({ where: { id }, include: materialInclude });
    if (!bom || bom.status !== "APPROVED") throw new ApiError(409, "Approved BOM is required for order-material custody reconciliation", "WF13_BOM_NOT_APPROVED");
    const byId = new Map(bom.items.map((item) => [item.id, item]));
    for (const row of rows) if (!byId.has(row.materialId) || row.quantityUnit !== byId.get(row.materialId)!.quantityUnit) throw new ApiError(422, "Custody line must reference a BOM material in the same UOM", "WF13_CUSTODY_PROVENANCE_INVALID");
    if (rows.some((row) => row.verified) && context.department?.trim().toUpperCase() !== "PD-SCM") throw new ApiError(403, "Verified inventory and purchase commitments require a user assigned to PD-SCM; unverified entries remain provisional", "WF13_PDSCM_VERIFICATION_REQUIRED");
    const grouped = new Map<string, typeof rows[number]>(); const sources = new Set<string>();
    for (const row of rows) { const key = `${row.materialId}:${row.custodyClass}`; const sourceKey = `${row.materialId}:${row.sourceRef.toLowerCase()}`; if (grouped.has(key)) throw new ApiError(422, "Custody submission cannot duplicate a material/custody class", "WF13_CUSTODY_DUPLICATE_CLASS"); if (sources.has(sourceKey)) throw new ApiError(422, "The same stock or purchase reference cannot be counted in multiple custody classes", "WF13_CUSTODY_DOUBLE_COUNT_BLOCKED"); grouped.set(key, row); sources.add(sourceKey); }
    const classes = ["PHYSICALLY_ISSUED_UNCONSUMED", "USABLE_STORES", "VERIFIED_VENDOR_HELD", "RECEIVED_QUARANTINE", "REJECTED_OR_RETURNED", "RECEIVED_ACCEPTED", "FIRM_UNRECEIVED_PURCHASE"] as const;
    if (rows.length !== bom.items.length * classes.length || bom.items.some((item) => classes.some((value) => !grouped.has(`${item.id}:${value}`)))) throw new ApiError(422, "Each reconciliation revision must report every custody class for every BOM material, using zero quantities where verified none exist", "WF13_CUSTODY_SNAPSHOT_INCOMPLETE");
    const snapshotRevision = Math.max(0, ...bom.custody.map((record) => record.snapshotRevision)) + 1;
    const records = await tx.orderBomCustodyRecord.createMany({ data: rows.map((r) => ({ snapshotRevision, bomVersionId: id, materialId: r.materialId, custodyClass: r.custodyClass, quantity: moneyDecimal(r.quantity), quantityUnit: r.quantityUnit, sourceRef: r.sourceRef, verified: r.verified, verifiedById: r.verified ? context.actorId : undefined, verifiedAt: r.verified ? new Date() : undefined })) });
    const updated = await tx.orderSpecificBomVersion.findUniqueOrThrow({ where: { id }, include: materialInclude });
    await businessAudit(tx, context, "WF13_CUSTODY_SNAPSHOT_RECORDED", "OrderSpecificBomVersion", id, undefined, auditValues({ snapshotRevision, recordCount: records.count, custody: updated.custody.filter((record) => record.snapshotRevision === snapshotRevision) })); return updated;
  });
}

function withProcurementReconciliation(bom: Prisma.OrderSpecificBomVersionGetPayload<{ include: typeof materialInclude }>) {
  const classes = ["CONSUMED", "PHYSICALLY_ISSUED_UNCONSUMED", "USABLE_STORES", "VERIFIED_VENDOR_HELD", "RECEIVED_QUARANTINE", "REJECTED_OR_RETURNED", "RECEIVED_ACCEPTED", "FIRM_UNRECEIVED_PURCHASE"] as const;
  const custodyClasses = classes.filter((value) => value !== "CONSUMED");
  const materials = bom.items.map((item) => {
    const latestRevision = Math.max(0, ...bom.custody.map((record) => record.snapshotRevision));
    const records = bom.custody.filter((record) => record.snapshotRevision === latestRevision && record.materialId === item.id);
    const consumptionRows = bom.batches.flatMap((batch) => batch.actualConsumption.filter((actual) => actual.materialId === item.id).map((actual) => ({ ...actual, recordedAt: batch.recordedAt, batchReference: batch.batchReference, controlledLotReference: batch.controlledLotReference })));
    const consumed = consumptionRows.reduce((sum, row) => sum.plus(row.actualConsumed), new Prisma.Decimal(0));
    const revisedTotal = consumptionRows.at(-1)?.revisedTotalRequirement ?? null;
    const remaining = revisedTotal ? Prisma.Decimal.max(new Prisma.Decimal(0), revisedTotal.minus(consumed)) : null;
    const firstRatio = consumptionRows[0]?.actualConsumptionRate ?? null;
    const classSet = new Set(records.map((record) => record.custodyClass));
    const complete = custodyClasses.every((value) => classSet.has(value));
    const verified = records.every((record) => record.verified) && complete;
    const sameUnit = records.every((record) => record.quantityUnit === item.quantityUnit);
    const confidence = complete && verified && sameUnit && revisedTotal !== null;
    const available = records.filter((record) => ["USABLE_STORES", "VERIFIED_VENDOR_HELD", "RECEIVED_ACCEPTED"].includes(record.custodyClass) && record.verified).reduce((sum, record) => sum.plus(record.quantity), new Prisma.Decimal(0));
    const firm = records.filter((record) => record.custodyClass === "FIRM_UNRECEIVED_PURCHASE" && record.verified).reduce((sum, record) => sum.plus(record.quantity), new Prisma.Decimal(0));
    const open = confidence && remaining ? Prisma.Decimal.max(new Prisma.Decimal(0), remaining.minus(available).minus(firm)) : null;
    return { ...item, procurementReconciliation: { status: confidence ? "VERIFIED" : "PROVISIONAL_INVENTORY_SOURCE_RECONCILIATION_PENDING", estimatedFirstBatchRatio: item.estimatedFirstBatchRatio, actualFirstBatchRatio: firstRatio, actualConsumedToDate: consumed, revisedTotalRequirement: revisedTotal, remainingRequirement: remaining, eligibleAllocatedStock: confidence ? available : null, firmUnreceivedPurchases: confidence ? firm : null, openProcurementQuantity: open, forecastQuantity: remaining ? consumed.plus(remaining) : null, actualAtFrozenEcsRateCost: consumed.mul(item.frozenEcsUnitRate), custodyByClass: Object.fromEntries(classes.map((value) => [value, value === "CONSUMED" ? consumptionRows.map((actual) => ({ quantity: actual.actualConsumed, unit: actual.quantityUnit, sourceRef: `${actual.batchReference}/${actual.controlledLotReference}`, verified: true })) : records.filter((record) => record.custodyClass === value).map((record) => ({ quantity: record.quantity, unit: record.quantityUnit, sourceRef: record.sourceRef, verified: record.verified }))])), automaticProcurementAllowed: false } };
  });
  return { ...bom, items: materials, procurementStatus: materials.every((item) => item.procurementReconciliation.status === "VERIFIED") ? "RECONCILED_NOT_AUTHORIZED_FOR_PURCHASING" : "PROVISIONAL_INVENTORY_SOURCE_RECONCILIATION_PENDING" };
}
export async function getByLine(lineId: string) { const values = await prisma.orderSpecificBomVersion.findMany({ where: { erpOrderLineId: lineId }, orderBy: { version: "asc" }, include: materialInclude }); return values.map(withProcurementReconciliation); }
export async function get(id: string) { const bom = await prisma.orderSpecificBomVersion.findUnique({ where: { id }, include: materialInclude }); if (!bom) throw new ApiError(404, "WF-13 BOM version not found", "WF13_BOM_NOT_FOUND"); return withProcurementReconciliation(bom); }
