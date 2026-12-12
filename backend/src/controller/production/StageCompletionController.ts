import { AuditActionType, PrismaClient } from "../../generated/client.js";
import { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { createAuditLog } from "../../utils/Audit.js";
import { getMongoDb } from "../../lib/mongo.js"; // adjust path to your getMongoDb helper
import { PrismaPg } from "@prisma/adapter-pg";

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
  }),
});


export type StageLotProgressStatus = "SCHEDULED" | "COMPLETED";
export type QuantityComparisonStatus =
  | "NOT_STARTED"
  | "PARTIAL"
  | "ACHIEVED"
  | "EXCEEDED";

interface AccessTokenPayload extends jwt.JwtPayload {
  id?: string;
  userId?: string;
}

interface StageLotItem {
  stageSequence: number;
  allocatedQty: number;
  completedQty?: number | null;
  rejectedQty?: number | null;
}

const sanitizeToken = (rawToken: string): string =>
  rawToken.trim().replace(/^"(.*)"$/, "$1");

const getUserId = (req: Request): string | undefined => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return undefined;

  const secret = process.env.ACCESS_TOKEN_SECRET;
  if (!secret) return undefined;

  try {
    const token = sanitizeToken(authHeader.slice(7));
    const decoded = jwt.verify(token, secret) as AccessTokenPayload;
    return decoded.id ?? decoded.userId;
  } catch {
    return undefined;
  }
};

const toNum = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

const toOptionalNum = (val: unknown): number | undefined => {
  if (val === undefined || val === null || val === "") return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
};

const evaluateQuantity = (
  actual: number,
  target: number
): QuantityComparisonStatus => {
  if (actual <= 0) return "NOT_STARTED";
  if (actual < target) return "PARTIAL";
  if (actual === target) return "ACHIEVED";
  return "EXCEEDED";
};

/**
 * Extracts per-lot entries from the MongoDB stage object.
 * Supports `stage.lots` (array of lot objects with `stageSequence` / `sequence`,
 * `allocatedQty`, optional `completedQty`, optional `rejectedQty`), or falls back
 * to a single synthetic lot entry from the stage itself if `stage.lots` is omitted.
 */
const extractMongoStageLots = (
  targetStage: Record<string, unknown>,
  fallbackSequence: number
): StageLotItem[] => {
  if (Array.isArray(targetStage.lots) && targetStage.lots.length > 0) {
    return targetStage.lots.map((rawLot, idx) => {
      const lot =
        rawLot && typeof rawLot === "object"
          ? (rawLot as Record<string, unknown>)
          : {};
      const seq = toOptionalNum(lot.stageSequence ?? lot.sequence) ?? idx + 1;

      return {
        stageSequence: seq,
        allocatedQty: toNum(lot.allocatedQty),
        completedQty: toOptionalNum(lot.completedQty),
        rejectedQty: toOptionalNum(lot.rejectedQty),
      };
    });
  }

  return [
    {
      stageSequence: fallbackSequence,
      allocatedQty: toNum(targetStage.allocatedQty),
      completedQty: toOptionalNum(targetStage.completedQty),
      rejectedQty: toOptionalNum(targetStage.rejectedQty),
    },
  ];
};

export const checkStageCompletion = async (req: Request, res: Response) => {
  try {
    const source = {
      ...(typeof req.params === "object" && req.params ? req.params : {}),
      ...(typeof req.query === "object" && req.query ? req.query : {}),
      ...(typeof req.body === "object" && req.body && !Array.isArray(req.body)
        ? req.body
        : {}),
    } as Record<string, unknown>;

    const rawPostgresOwiId = source.postgresOwiId;
    const rawIcnNo = source.icnNo ?? source.incNo;
    const stageName =
      typeof source.stageName === "string" && source.stageName.trim()
        ? source.stageName.trim()
        : undefined;
    const stageCode =
      typeof source.stageCode === "string" && source.stageCode.trim()
        ? source.stageCode.trim()
        : undefined;
    const sequence =
      source.sequence !== undefined &&
      source.sequence !== "" &&
      Number.isFinite(Number(source.sequence))
        ? Number(source.sequence)
        : undefined;

    let postgresOwiId =
      typeof rawPostgresOwiId === "string" && rawPostgresOwiId.trim()
        ? rawPostgresOwiId.trim()
        : undefined;

    if (!postgresOwiId) {
      const icnNo =
        typeof rawIcnNo === "string" && rawIcnNo.trim()
          ? rawIcnNo.trim()
          : undefined;

      if (!icnNo) {
        return res.status(400).json({
          success: false,
          description: "Provide 'postgresOwiId' or 'icnNo'.",
        });
      }

      const owi = await prisma.orderWorkingInstruction.findFirst({
        where: { icnNo },
        orderBy: [
          { isActive: "desc" },
          { version: "desc" },
          { createdAt: "desc" },
        ],
        select: { id: true },
      });

      if (!owi) {
        return res.status(404).json({
          success: false,
          description: `No OrderWorkingInstruction found for icnNo '${icnNo}'.`,
        });
      }

      postgresOwiId = owi.id;
    }

    if (!stageName && !stageCode && sequence === undefined) {
      return res.status(400).json({
        success: false,
        description:
          "Provide 'stageName', 'stageCode', or 'sequence' to check the stage.",
      });
    }

    const db = await getMongoDb();
    const collection = db.collection("orderworkinginstructions");

    const doc = await collection.findOne(
      { postgresOwiId },
      { sort: { isActive: -1, version: -1, createdAt: -1 } }
    );

    if (!doc) {
      return res.status(404).json({
        success: false,
        description: `MongoDB record not found for postgresOwiId '${postgresOwiId}'.`,
      });
    }

    const stages = Array.isArray(doc.stages) ? doc.stages : [];
    const stageIndex = stages.findIndex((s: Record<string, unknown>) => {
      if (stageName && typeof s.stageName === "string") {
        return s.stageName.trim().toLowerCase() === stageName.toLowerCase();
      }
      if (stageCode && typeof s.stageCode === "string") {
        return s.stageCode.trim().toLowerCase() === stageCode.toLowerCase();
      }
      return sequence !== undefined && Number(s.sequence) === sequence;
    });

    const targetStage = stages[stageIndex] as
      | Record<string, unknown>
      | undefined;

    if (stageIndex === -1 || !targetStage) {
      return res.status(404).json({
        success: false,
        description: `Stage '${stageName ?? stageCode ?? sequence}' not found.`,
      });
    }

    const resolvedStageName = String(targetStage.stageName ?? stageName ?? "");
    const resolvedSequence = Number(targetStage.sequence ?? sequence ?? 1);

    const lotWhere: Record<string, unknown> = {
      stageName: { equals: resolvedStageName, mode: "insensitive" },
    };

    if (typeof source.masterLotId === "string" && source.masterLotId.trim()) {
      lotWhere.masterLotId = source.masterLotId.trim();
    }
    if (typeof source.gate === "string" && source.gate.trim()) {
      lotWhere.gate = source.gate.trim();
    }

    const prismaLots = await prisma.stageWiseLot.findMany({
      where: lotWhere as any,
      orderBy: [{ stageSequence: "asc" }, { createdAt: "asc" }],
    });

    const mongoLots = extractMongoStageLots(targetStage, resolvedSequence);

    // 1. Check whether total number of lots / sequences matches across both DBs
    const prismaSequences = prismaLots
      .map((l) => Number(l.stageSequence))
      .sort((a, b) => a - b);
    const mongoSequences = mongoLots
      .map((l) => Number(l.stageSequence))
      .sort((a, b) => a - b);

    if (prismaLots.length !== mongoLots.length) {
      return res.status(409).json({
        success: false,
        description: `Lot count mismatch for stage '${resolvedStageName}': Prisma StageWiseLot has ${prismaLots.length} lot(s), MongoDB has ${mongoLots.length} lot(s).`,
        prismaLotCount: prismaLots.length,
        mongoLotCount: mongoLots.length,
        prismaSequences,
        mongoSequences,
      });
    }

    // 2. Check exact sequence match and compare allocatedQty, completedQty, and rejectedQty
    const prismaBySeq = new Map<number, (typeof prismaLots)[number]>();
    for (const lot of prismaLots) {
      const seq = Number(lot.stageSequence);
      if (prismaBySeq.has(seq)) {
        return res.status(409).json({
          success: false,
          description: `Duplicate stageSequence ${seq} found in Prisma StageWiseLot for stage '${resolvedStageName}'.`,
        });
      }
      prismaBySeq.set(seq, lot);
    }

    const sequenceMismatches: Array<{
      stageSequence: number;
      field: string;
      prismaValue: number | null | undefined;
      mongoValue: number | null | undefined;
    }> = [];

    for (const mLot of mongoLots) {
      const pLot = prismaBySeq.get(mLot.stageSequence);
      if (!pLot) {
        sequenceMismatches.push({
          stageSequence: mLot.stageSequence,
          field: "stageSequence",
          prismaValue: null,
          mongoValue: mLot.stageSequence,
        });
        continue;
      }

      const pAlloc = toNum(pLot.allocatedQty);
      if (pAlloc !== mLot.allocatedQty) {
        sequenceMismatches.push({
          stageSequence: mLot.stageSequence,
          field: "allocatedQty",
          prismaValue: pAlloc,
          mongoValue: mLot.allocatedQty,
        });
      }

      // Check completedQty when provided on either side
      const pComp = toOptionalNum(pLot.completedQty);
      if (mLot.completedQty !== undefined || pComp !== undefined) {
        if ((pComp ?? 0) !== (mLot.completedQty ?? 0)) {
          sequenceMismatches.push({
            stageSequence: mLot.stageSequence,
            field: "completedQty",
            prismaValue: pComp ?? 0,
            mongoValue: mLot.completedQty ?? 0,
          });
        }
      }

      // Check rejectedQty when provided on either side
      const pRej = toOptionalNum(pLot.rejectedQty);
      if (mLot.rejectedQty !== undefined || pRej !== undefined) {
        if ((pRej ?? 0) !== (mLot.rejectedQty ?? 0)) {
          sequenceMismatches.push({
            stageSequence: mLot.stageSequence,
            field: "rejectedQty",
            prismaValue: pRej ?? 0,
            mongoValue: mLot.rejectedQty ?? 0,
          });
        }
      }
    }

    if (sequenceMismatches.length > 0) {
      return res.status(409).json({
        success: false,
        description: `Sequence quantity mismatch detected for stage '${resolvedStageName}'.`,
        mismatches: sequenceMismatches,
      });
    }

    // 3. Sum up quantities across all lots for this stage
    const totals = prismaLots.reduce(
      (acc, lot) => {
        acc.totalAllocatedQty += toNum(lot.allocatedQty);
        acc.totalCompletedQty += toNum(lot.completedQty);
        acc.totalRejectedQty += toNum(lot.rejectedQty);
        return acc;
      },
      { totalAllocatedQty: 0, totalCompletedQty: 0, totalRejectedQty: 0 }
    );

    const stageTargetQty =
      toOptionalNum(targetStage.allocatedQty) ?? totals.totalAllocatedQty;

    const completionComparison = evaluateQuantity(
      totals.totalCompletedQty,
      stageTargetQty
    );
    const allocationComparison = evaluateQuantity(
      totals.totalAllocatedQty,
      stageTargetQty
    );

    const nextStageProgressStatus: StageLotProgressStatus =
      completionComparison === "ACHIEVED" || completionComparison === "EXCEEDED"
        ? "COMPLETED"
        : "SCHEDULED";

    const now = new Date();
    const startAt = targetStage.scheduledStartAt
      ? new Date(String(targetStage.scheduledStartAt))
      : null;
    const endAt = targetStage.scheduledEndAt
      ? new Date(String(targetStage.scheduledEndAt))
      : null;

    await collection.updateOne(
      { _id: doc._id },
      {
        $set: {
          [`stages.${stageIndex}.stageCompletionStatus`]: nextStageProgressStatus,
          [`stages.${stageIndex}.completedQty`]: totals.totalCompletedQty,
          [`stages.${stageIndex}.rejectedQty`]: totals.totalRejectedQty,
          updatedAt: now,
        },
      }
    );

    try {
      await createAuditLog({
        req,
        actionType: "UPDATE" as AuditActionType,
        actionDetails: `Checked completion for stage '${resolvedStageName}' (postgresOwiId=${postgresOwiId}): lots=${prismaLots.length}, allocated=${totals.totalAllocatedQty}, completed=${totals.totalCompletedQty}, rejected=${totals.totalRejectedQty}, progressStatus=${nextStageProgressStatus}`,
        performedBy: getUserId(req),
      });
    } catch (auditErr) {
      console.error("Stage completion audit logging failed:", auditErr);
    }

    return res.status(200).json({
      success: true,
      postgresOwiId,
      mongoRecordId: String(doc._id),
      stageCode: targetStage.stageCode ?? null,
      stageName: resolvedStageName,
      sequence: resolvedSequence,
      stageCompletionStatus: nextStageProgressStatus,
      lotCount: prismaLots.length,
      quantities: {
        stageTargetQty,
        totalAllocatedQty: totals.totalAllocatedQty,
        totalCompletedQty: totals.totalCompletedQty,
        totalRejectedQty: totals.totalRejectedQty,
        allocationStatus: allocationComparison,
        completionStatus: completionComparison,
        completionVariance: totals.totalCompletedQty - stageTargetQty,
        allocationVariance: totals.totalAllocatedQty - stageTargetQty,
      },
      schedule: {
        scheduledStartAt: startAt ? startAt.toISOString() : null,
        scheduledEndAt: endAt ? endAt.toISOString() : null,
        isWithinSchedule: (!startAt || now >= startAt) && (!endAt || now <= endAt),
        isOverdue: Boolean(endAt && now > endAt),
      },
      lots: prismaLots,
    });
  } catch (error: any) {
    console.error("Check Stage Completion Error:", error);
    return res.status(500).json({
      success: false,
      description: error?.message || "Failed to evaluate stage completion.",
    });
  }
};