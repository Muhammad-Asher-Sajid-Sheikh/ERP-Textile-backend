import { Prisma, type Role } from "../generated/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit, type BusinessContext } from "./business-audit.service.js";
import { approvedEmployee } from "./workflow-access.service.js";
import type { CreatePps, PpsRetentionInput } from "../validators/pps.validator.js";
type Context = BusinessContext & { role: Role };

export async function createPps(input: CreatePps, context: Context) {
  return prisma.$transaction(async (tx) => {
    const owi = await tx.orderWorkingInstruction.findFirst({ where: { id: input.owiId, icnNo: input.icnNo, status: "APPROVED", isActive: true } });
    if (!owi) throw new ApiError(409, "PPS requires the exact active, approved OWI and ICN", "PPS_OWI_APPROVAL_REQUIRED");
    const previous = await tx.preProductionSample.aggregate({ where: { icnNo: owi.icnNo, owiId: owi.id }, _max: { ppsVersion: true } });
    const pps = await tx.preProductionSample.create({
      data: { icnNo: owi.icnNo, owiId: owi.id, owi: owi.id, sampleType: "PPS", ppsVersion: (previous._max.ppsVersion ?? 0) + 1, remarks: input.remarks, qcStatus: "PENDING", isApproved: false, isLocked: false, status: "PENDING" },
      include: { retentionRecords: true },
    });
    await businessAudit(tx, context, "PPS_CREATED", "PreProductionSample", pps.id, undefined, auditValues(pps));
    return pps;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
export async function listPps(icnNo?: string) {
  return prisma.preProductionSample.findMany({ where: { sampleType: "PPS", ...(icnNo ? { icnNo } : {}) }, include: { retentionRecords: { where: { isActive: true } }, }, orderBy: [{ icnNo: "asc" }, { ppsVersion: "desc" }] });
}
export async function getPps(id: string) {
  const pps = await prisma.preProductionSample.findUnique({ where: { id }, include: { retentionRecords: { orderBy: { retainedAt: "desc" } } } });
  if (!pps || pps.sampleType !== "PPS") throw new ApiError(404, "PPS record not found", "PPS_NOT_FOUND");
  return pps;
}
export async function recordPpsQc(id: string, result: "PASSED" | "FAILED", notes: string, context: Context) {
  return prisma.$transaction(async (tx) => {
    const pps = await tx.preProductionSample.findUnique({ where: { id } });
    if (!pps || pps.sampleType !== "PPS") throw new ApiError(404, "PPS record not found", "PPS_NOT_FOUND");
    if (pps.isLocked || pps.isApproved || pps.qcStatus !== "PENDING") throw new ApiError(409, "PPS internal QC is no longer editable", "PPS_QC_LOCKED");
    const updated = await tx.preProductionSample.update({ where: { id }, data: { qcStatus: result, remarks: [pps.remarks, notes].filter(Boolean).join("\n") } });
    await businessAudit(tx, context, "PPS_INTERNAL_QC_RECORDED", "PreProductionSample", id, auditValues(pps), auditValues(updated), notes);
    return updated;
  });
}
export async function retainPps(id: string, input: PpsRetentionInput, context: Context) {
  return prisma.$transaction(async (tx) => {
    const pps = await tx.preProductionSample.findUnique({ where: { id }, include: { retentionRecords: { where: { isActive: true } } } });
    if (!pps || pps.sampleType !== "PPS") throw new ApiError(404, "PPS record not found", "PPS_NOT_FOUND");
    if (pps.qcStatus !== "PASSED") throw new ApiError(409, "Counter-sample retention requires passed internal QC", "PPS_QC_REQUIRED");
    if (pps.isLocked) throw new ApiError(409, "PPS is locked", "PPS_LOCKED");
    const custodian = await approvedEmployee(tx, input.custodianId, ["PRODUCTION", "MERCHANDISE"]);
    for (const previous of pps.retentionRecords) {
      await tx.preProductionSampleRetention.update({ where: { id: previous.id }, data: { isActive: false, supersededReason: input.supersededReason ?? "Replaced by a newer PPS retention record" } });
    }
    const record = await tx.preProductionSampleRetention.create({ data: { ppsId: id, sampleCode: input.sampleCode, rackLocation: input.rackLocation, custodianId: custodian.id, markingNotes: input.markingNotes, photographRefs: input.photographRefs, createdById: context.actorId } });
    await businessAudit(tx, context, "PPS_COUNTER_SAMPLE_RETAINED", "PreProductionSampleRetention", record.id, auditValues(pps.retentionRecords), auditValues(record));
    return record;
  });
}
