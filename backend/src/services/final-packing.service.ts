import { Prisma, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
type Context = BusinessContext & { role: Role; department?: string | null };
function ih(c: Context) { if (c.role !== "PRODUCTION" || c.department?.toUpperCase() !== "PD-IH") throw new ApiError(403, "PD-IH authorization is required", "PD_IH_REQUIRED"); }
function qa(c: Context) { if (c.role !== "PRODUCTION" || c.department?.toUpperCase() !== "QUALITY") throw new ApiError(403, "Independent Production QA authorization is required", "QA_ROLE_REQUIRED"); }
export async function finalCheck(lineId: string, input: { article: string; colour: string; size: string; componentCode: string; pieceReference: string; disposition: "ACCEPTED" | "REJECTED" | "REWORK_REQUIRED"; reworked: boolean; recheckOfId?: string; evidenceReference?: string }, c: Context) {
  ih(c);
  return prisma.$transaction(async tx => {
    const previous = await tx.finalPieceCheck.findFirst({ where: { erpOrderLineId: lineId, pieceReference: input.pieceReference }, orderBy: { attempt: "desc" } });
    if (previous && (input.recheckOfId !== previous.id || !input.reworked)) throw new ApiError(409, "Every reworked piece requires a linked subsequent 100% final recheck", "FINAL_RECHECK_REQUIRED");
    if (!previous && input.recheckOfId) throw new ApiError(422, "Recheck reference is invalid", "FINAL_RECHECK_REFERENCE_INVALID");
    const result = await tx.finalPieceCheck.create({ data: { ...input, erpOrderLineId: lineId, attempt: (previous?.attempt ?? 0) + 1, checkedById: c.actorId } });
    await businessAudit(tx, c, "FINAL_PIECE_CHECK_RECORDED", "FinalPieceCheck", result.id, undefined, auditValues(result)); return result;
  });
}
export async function createPackingProfile(lineId: string, input: { article: string; colour: string; size: string; piecesPerSet: Record<string, number>; piecesOrSetsPerCarton: Record<string, number>; templateReference?: string }, c: Context) {
  ih(c);
  return prisma.$transaction(async tx => {
    if (Object.values(input.piecesPerSet).some(v => !Number.isInteger(v) || v < 1) || Object.values(input.piecesOrSetsPerCarton).some(v => !Number.isInteger(v) || v < 1)) throw new ApiError(422, "Configured component ratios and carton quantities must be positive integers", "PACKING_RATIO_INVALID");
    const rev = await tx.packingProfile.aggregate({ where: { erpOrderLineId: lineId }, _max: { revision: true } });
    const profile = await tx.packingProfile.create({ data: { ...input, erpOrderLineId: lineId, revision: (rev._max.revision ?? 0) + 1, createdById: c.actorId } });
    await businessAudit(tx, c, "PACKING_PROFILE_CREATED", "PackingProfile", profile.id, undefined, auditValues(profile)); return profile;
  });
}
export async function packCarton(lineId: string, input: { profileId: string; cartonNumber: string; piecesOrSets: number; pieceReferences: string[]; componentCounts: Record<string, number>; weight?: { gross?: string; net?: string; unit: string }; dimensions?: { length?: string; width?: string; height?: string; unit: string }; sourceReference: string }, c: Context) {
  ih(c);
  return prisma.$transaction(async tx => {
    const profile = await tx.packingProfile.findUnique({ where: { id: input.profileId } });
    if (!profile || profile.erpOrderLineId !== lineId || input.piecesOrSets < 1 || new Set(input.pieceReferences).size !== input.pieceReferences.length) throw new ApiError(422, "Carton profile or piece scope is invalid", "PACKING_CARTON_INVALID");
    const ratios = profile.piecesOrSetsPerCarton as Record<string, number>;
    for (const [component, perCarton] of Object.entries(ratios)) if (input.componentCounts[component] !== perCarton * input.piecesOrSets) throw new ApiError(422, "Carton contents do not satisfy the approved component ratio", "PACKING_SET_RATIO_MISMATCH");
    if (input.pieceReferences.length !== Object.values(input.componentCounts).reduce((a,b) => a+b,0)) throw new ApiError(422, "Every physically packed component must have an individually checked piece reference", "PACKING_PIECE_COVERAGE_MISMATCH");
    const checks = await tx.finalPieceCheck.findMany({ where: { erpOrderLineId: lineId, pieceReference: { in: input.pieceReferences } }, orderBy: { attempt: "desc" } });
    const latest = new Map<string, typeof checks[number]>(); for (const check of checks) if (!latest.has(check.pieceReference)) latest.set(check.pieceReference, check);
    if (latest.size !== input.pieceReferences.length || [...latest.values()].some(r => r.disposition !== "ACCEPTED")) throw new ApiError(409, "Only individually finally checked and accepted pieces can be packed", "PACKING_FINAL_CHECK_REQUIRED");
    const observed: Record<string, number> = {}; for (const check of latest.values()) observed[check.componentCode] = (observed[check.componentCode] ?? 0) + 1;
    if (Object.keys(input.componentCounts).some(k => input.componentCounts[k] !== observed[k]) || Object.keys(observed).some(k => input.componentCounts[k] !== observed[k])) throw new ApiError(422, "Packed component counts must match scanned, finally checked pieces", "PACKING_COMPONENT_COUNT_MISMATCH");
    const carton = await tx.packingCarton.create({ data: { erpOrderLineId: lineId, packingProfileId: profile.id, cartonNumber: input.cartonNumber, piecesOrSets: input.piecesOrSets, componentCounts: input.componentCounts, grossWeight: input.weight?.gross ? new Prisma.Decimal(input.weight.gross) : null, netWeight: input.weight?.net ? new Prisma.Decimal(input.weight.net) : null, weightUnit: input.weight?.unit, length: input.dimensions?.length ? new Prisma.Decimal(input.dimensions.length) : null, width: input.dimensions?.width ? new Prisma.Decimal(input.dimensions.width) : null, height: input.dimensions?.height ? new Prisma.Decimal(input.dimensions.height) : null, dimensionUnit: input.dimensions?.unit, verifiedById: c.actorId, sourceReference: input.sourceReference, pieces: { create: [...latest.values()].map(r => ({ finalPieceCheckId: r.id })) } } });
    await businessAudit(tx, c, "PACKING_CARTON_VERIFIED", "PackingCarton", carton.id, undefined, auditValues(carton)); return carton;
  });
}
export async function openQualityCase(lineId: string, input: { caseType: string; description: string; evidenceReferences: string[]; qualityHold: boolean }, c: Context) {
  qa(c); return prisma.$transaction(async tx => { const item = await tx.qaComplianceCase.create({ data: { ...input, erpOrderLineId: lineId, createdById: c.actorId } }); await businessAudit(tx, c, "QA_COMPLIANCE_CASE_OPENED", "QaComplianceCase", item.id, undefined, auditValues(item)); return item; });
}
export async function disposeQualityCase(id: string, input: { disposition: "RELEASED" | "HELD" | "RETEST_REQUIRED"; correctiveAction?: string; retestResult?: string; inspectionReference?: string; complianceReferences: string[]; concessionReference?: string; reason: string }, c: Context) {
  qa(c); return prisma.$transaction(async tx => { const prior = await tx.qaComplianceCase.findUnique({ where: { id } }); if (!prior) throw new ApiError(404, "QA case not found", "QA_CASE_NOT_FOUND"); if (input.disposition === "RELEASED" && prior.status !== "OPEN" && prior.status !== "RETEST_REQUIRED") throw new ApiError(409, "QA case is not eligible for release", "QA_CASE_TRANSITION_INVALID"); if (input.disposition === "RELEASED" && prior.status === "RETEST_REQUIRED" && !input.retestResult) throw new ApiError(422, "Retest evidence is required before release", "QA_RETEST_EVIDENCE_REQUIRED"); const updated = await tx.qaComplianceCase.update({ where: { id }, data: { status: input.disposition === "RETEST_REQUIRED" ? "RETEST_REQUIRED" : input.disposition, qualityHold: input.disposition !== "RELEASED", correctiveAction: input.correctiveAction, retestResult: input.retestResult, inspectionReference: input.inspectionReference, complianceReferences: input.complianceReferences, concessionReference: input.concessionReference, qaDisposition: input.disposition, qaDispositionById: c.actorId, qaDispositionAt: new Date() } }); await businessAudit(tx, c, "QA_COMPLIANCE_CASE_DISPOSED", "QaComplianceCase", id, auditValues(prior), auditValues(updated), input.reason); return updated; });
}
export async function ppl(lineId: string) { const cartons = await prisma.packingCarton.findMany({ where: { erpOrderLineId: lineId }, include: { packingProfile: true, erpOrderLine: { include: { erpOrder: true } } }, orderBy: { cartonNumber: "asc" } }); return { icn: cartons[0]?.erpOrderLine.erpOrder.icn ?? null, cartons, totalCartons: cartons.length, generatedFrom: "CARTON_WISE_PACKING_RECORDS", clientTemplateReference: cartons[0]?.packingProfile.templateReference ?? null }; }
export async function shipmentReadiness(lineId: string) { const [openCases, holds, cartons, line] = await Promise.all([prisma.qaComplianceCase.count({ where: { erpOrderLineId: lineId, status: { not: "RELEASED" } } }), prisma.qaComplianceCase.count({ where: { erpOrderLineId: lineId, qualityHold: true } }), prisma.packingCarton.count({ where: { erpOrderLineId: lineId } }), prisma.erpOrderLine.findUnique({ where: { id: lineId }, include: { erpOrder: true } })]); return { lineId, icn: line?.erpOrder.icn ?? null, unresolvedQaCaseCount: openCases, qualityHoldCount: holds, cartonCount: cartons, qaReleased: openCases === 0 && holds === 0, shipmentReleased: false, shipmentReleaseOwner: "EXPORT_LOGISTICS", shipmentAuthorizationImplemented: false }; }
