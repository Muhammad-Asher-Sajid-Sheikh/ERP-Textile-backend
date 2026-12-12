import { AuditActionType, PrismaClient } from "../../generated/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { createAuditLog } from "../../utils/Audit.js";
import { getMongoDb } from "../../lib/mongo.js";
import {
  STAGE_STATUS_VALUES,
  type StageExecutionMode,
  type StageStatus,
} from "../../models/OwiStageSpec.js";

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
  }),
});

interface AccessTokenPayload extends jwt.JwtPayload {
  id?: string;
  userId?: string;
}

const VALID_EXECUTION_MODES: readonly StageExecutionMode[] = [
  "IN_HOUSE",
  "OUTSOURCED",
];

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

const isPlainObject = (val: unknown): val is Record<string, unknown> =>
  typeof val === "object" && val !== null && !Array.isArray(val);

const toOptionalNonNegativeNumber = (
  val: unknown,
  fallback?: number | null
): number | null | undefined => {
  if (val === undefined) return fallback;
  if (val === null || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : NaN;
};

const toOptionalDate = (
  val: unknown,
  fallback?: Date | string | null
): Date | null | undefined => {
  if (val === undefined) return fallback === undefined ? undefined : fallback ? new Date(fallback) : null;
  if (val === null || val === "") return null;
  const parsed = val instanceof Date ? val : new Date(String(val));
  return Number.isNaN(parsed.getTime()) ? ("INVALID_DATE" as unknown as Date) : parsed;
};

const logStageAudit = async (
  req: Request,
  actionType: AuditActionType,
  actionDetails: string
) => {
  try {
    await createAuditLog({
      req,
      actionType,
      actionDetails,
      performedBy: getUserId(req),
    });
  } catch (auditErr) {
    console.error("Stage audit logging failed:", auditErr);
  }
};

async function resolvePostgresOwiId(source: Record<string, unknown>): Promise<{
  postgresOwiId?: string;
  error?: { status: number; description: string };
}> {
  const rawPostgresOwiId = source.postgresOwiId;
  const rawIcnNo = source.icnNo ?? source.incNo;

  const directId =
    typeof rawPostgresOwiId === "string" && rawPostgresOwiId.trim()
      ? rawPostgresOwiId.trim()
      : undefined;

  if (directId) {
    return { postgresOwiId: directId };
  }

  const icnNo =
    typeof rawIcnNo === "string" && rawIcnNo.trim()
      ? rawIcnNo.trim()
      : undefined;

  if (!icnNo) {
    return {
      error: {
        status: 400,
        description:
          "Invalid payload: provide 'postgresOwiId' or 'icnNo' to identify the OWI record.",
      },
    };
  }

  const owiRecord = await prisma.orderWorkingInstruction.findFirst({
    where: { icnNo },
    orderBy: [{ isActive: "desc" }, { version: "desc" }, { createdAt: "desc" }],
    select: { id: true, mongoPayloadId: true, icnNo: true, version: true },
  });

  if (!owiRecord) {
    return {
      error: {
        status: 404,
        description: `No OrderWorkingInstruction found in PostgreSQL for icnNo '${icnNo}'.`,
      },
    };
  }

  return { postgresOwiId: owiRecord.id };
}

// 1. GET ALL STAGES (READ)
export const getAllStages = async (req: Request, res: Response) => {
  try {
    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const resolved = await resolvePostgresOwiId(source);
    if (!resolved.postgresOwiId) {
      return res.status(resolved.error!.status).json({
        success: false,
        description: resolved.error!.description,
      });
    }

    const postgresOwiId = resolved.postgresOwiId;
    const db = await getMongoDb();
    const collection = db.collection("orderworkinginstructions");

    const docs = await collection
      .find({ postgresOwiId })
      .sort({ version: -1, createdAt: -1 })
      .toArray();

    if (!docs.length) {
      return res.status(404).json({
        success: false,
        description: `No records found with postgresOwiId '${postgresOwiId}' in orderworkinginstructions.`,
      });
    }

    const records = docs.map((doc) => {
      const sortedStages = Array.isArray(doc.stages)
        ? [...doc.stages].sort(
            (a, b) => Number(a?.sequence ?? 0) - Number(b?.sequence ?? 0)
          )
        : [];

      return {
        recordId: String(doc._id),
        postgresOwiId: doc.postgresOwiId,
        icnNo: doc.icnNo ?? null,
        atxScIon: doc.atxScIon ?? null,
        skuId: doc.skuId ?? null,
        version: doc.version ?? null,
        isActive: doc.isActive ?? null,
        count: sortedStages.length,
        stages: sortedStages,
      };
    });

    const stages = records.flatMap((rec) =>
      rec.stages.map((stage) => ({
        ...stage,
        recordId: rec.recordId,
        version: rec.version,
      }))
    );

    await logStageAudit(
      req,
      "READ" as AuditActionType,
      `Fetched ${stages.length} stage(s) across ${records.length} record(s) for postgresOwiId ${postgresOwiId}`
    );

    return res.status(200).json({
      success: true,
      postgresOwiId,
      recordCount: records.length,
      count: stages.length,
      records,
      stages,
    });
  } catch (error: any) {
    console.error("Get All Stages Error:", error);
    return res.status(500).json({
      success: false,
      description: error?.message || "Failed to retrieve stages.",
    });
  }
};

// 2. CREATE STAGE (ADD)
export const createStage = async (req: Request, res: Response) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const stagePayload = isPlainObject(body.stage) ? body.stage : body;
    const paramsObj = isPlainObject(req.params) ? req.params : {};
    const queryObj = isPlainObject(req.query) ? req.query : {};

    const resolved = await resolvePostgresOwiId({
      ...paramsObj,
      ...queryObj,
      ...body,
      postgresOwiId: body.postgresOwiId ?? stagePayload.postgresOwiId,
      icnNo: paramsObj.icnNo ?? queryObj.icnNo ?? body.icnNo ?? stagePayload.icnNo,
    });

    if (!resolved.postgresOwiId) {
      return res.status(resolved.error!.status).json({
        success: false,
        description: resolved.error!.description,
      });
    }

    const resolvedPostgresOwiId = resolved.postgresOwiId;

    const stageCode =
      typeof stagePayload.stageCode === "string"
        ? stagePayload.stageCode.trim()
        : "";
    const stageName =
      typeof stagePayload.stageName === "string"
        ? stagePayload.stageName.trim()
        : "";
    const sequence =
      typeof stagePayload.sequence === "number" &&
      Number.isFinite(stagePayload.sequence)
        ? stagePayload.sequence
        : undefined;

    if (!stageCode || !stageName || sequence === undefined) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: 'stageCode', 'stageName', and numeric 'sequence' are required.",
      });
    }

    const allocatedQtyRaw = Number(stagePayload.allocatedQty);
    if (
      stagePayload.allocatedQty === undefined ||
      stagePayload.allocatedQty === null ||
      !Number.isFinite(allocatedQtyRaw) ||
      allocatedQtyRaw < 0
    ) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: non-negative numeric 'allocatedQty' is required.",
      });
    }

    const completedQty = toOptionalNonNegativeNumber(
      stagePayload.completedQty,
      0
    );
    const rejectedQty = toOptionalNonNegativeNumber(
      stagePayload.rejectedQty,
      0
    );

    if (
      (completedQty !== null &&
        completedQty !== undefined &&
        Number.isNaN(completedQty)) ||
      (rejectedQty !== null &&
        rejectedQty !== undefined &&
        Number.isNaN(rejectedQty))
    ) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: 'completedQty' and 'rejectedQty' must be non-negative numbers if provided.",
      });
    }

    const scheduledStartAt = toOptionalDate(stagePayload.scheduledStartAt, null);
    const scheduledEndAt = toOptionalDate(stagePayload.scheduledEndAt, null);

    if (
      (scheduledStartAt as unknown) === "INVALID_DATE" ||
      (scheduledEndAt as unknown) === "INVALID_DATE"
    ) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: 'scheduledStartAt' and 'scheduledEndAt' must be valid dates if provided.",
      });
    }

    const executionMode: StageExecutionMode =
      typeof stagePayload.executionMode === "string" &&
      VALID_EXECUTION_MODES.includes(
        stagePayload.executionMode as StageExecutionMode
      )
        ? (stagePayload.executionMode as StageExecutionMode)
        : "IN_HOUSE";

    const processorId =
      typeof stagePayload.processorId === "string"
        ? stagePayload.processorId.trim() || null
        : null;

    const status: StageStatus =
      typeof stagePayload.status === "string" &&
      STAGE_STATUS_VALUES.includes(stagePayload.status as StageStatus)
        ? (stagePayload.status as StageStatus)
        : "Unchecked";

    const details = isPlainObject(stagePayload.details)
      ? stagePayload.details
      : {};
    const qa = isPlainObject(stagePayload.qa) ? stagePayload.qa : {};

    const db = await getMongoDb();
    const collection = db.collection("orderworkinginstructions");

    const doc = await collection.findOne(
      { postgresOwiId: resolvedPostgresOwiId },
      { sort: { isActive: -1, version: -1, createdAt: -1 } }
    );

    if (!doc) {
      return res.status(404).json({
        success: false,
        description: `MongoDB record with postgresOwiId '${resolvedPostgresOwiId}' not found in orderworkinginstructions.`,
      });
    }

    const existingStages = Array.isArray(doc.stages) ? doc.stages : [];
    const duplicate = existingStages.some(
      (s: Record<string, unknown>) =>
        s.stageCode === stageCode || s.sequence === sequence
    );

    if (duplicate) {
      return res.status(409).json({
        success: false,
        description: `A stage with stageCode '${stageCode}' or sequence ${sequence} already exists for postgresOwiId '${resolvedPostgresOwiId}'.`,
      });
    }

    const newStage = {
      stageCode,
      stageName,
      sequence,
      executionMode,
      processorId,
      status,
      allocatedQty: allocatedQtyRaw,
      completedQty: completedQty ?? 0,
      rejectedQty: rejectedQty ?? 0,
      scheduledStartAt: scheduledStartAt ?? null,
      scheduledEndAt: scheduledEndAt ?? null,
      details,
      qa,
    };

    await collection.updateOne(
      { _id: doc._id },
      {
        $push: { stages: newStage } as any,
        $set: { updatedAt: new Date() },
      }
    );

    await logStageAudit(
      req,
      "CREATE" as AuditActionType,
      `Created stage ${stageCode} (seq ${sequence}, allocatedQty=${allocatedQtyRaw}) for postgresOwiId ${resolvedPostgresOwiId} (mongoId=${String(doc._id)}) with status=${status}`
    );

    return res.status(201).json({
      success: true,
      description: `Stage '${stageCode}' created.`,
      postgresOwiId: resolvedPostgresOwiId,
      mongoRecordId: String(doc._id),
      stage: newStage,
    });
  } catch (error: any) {
    console.error("Create Stage Error:", error);
    return res.status(500).json({
      success: false,
      description: error?.message || "Failed to create stage.",
    });
  }
};

// 3. UPDATE STAGE
export const updateStage = async (req: Request, res: Response) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const stagePayload = isPlainObject(body.stage) ? body.stage : body;
    const paramsObj = isPlainObject(req.params) ? req.params : {};
    const queryObj = isPlainObject(req.query) ? req.query : {};

    const resolved = await resolvePostgresOwiId({
      ...paramsObj,
      ...queryObj,
      ...body,
      postgresOwiId: body.postgresOwiId ?? stagePayload.postgresOwiId,
      icnNo: paramsObj.icnNo ?? queryObj.icnNo ?? body.icnNo ?? stagePayload.icnNo,
    });

    if (!resolved.postgresOwiId) {
      return res.status(resolved.error!.status).json({
        success: false,
        description: resolved.error!.description,
      });
    }

    const resolvedPostgresOwiId = resolved.postgresOwiId;

    const targetStageName =
      typeof body.targetStageName === "string" && body.targetStageName.trim()
        ? body.targetStageName.trim()
        : typeof stagePayload.targetStageName === "string" &&
            stagePayload.targetStageName.trim()
          ? stagePayload.targetStageName.trim()
          : typeof stagePayload.stageName === "string" &&
              stagePayload.stageName.trim()
            ? stagePayload.stageName.trim()
            : undefined;

    const matchStageCode =
      typeof body.targetStageCode === "string" && body.targetStageCode.trim()
        ? body.targetStageCode.trim()
        : typeof stagePayload.stageCode === "string" &&
            stagePayload.stageCode.trim()
          ? stagePayload.stageCode.trim()
          : undefined;

    const matchSequence =
      typeof body.targetSequence === "number"
        ? body.targetSequence
        : typeof stagePayload.sequence === "number"
          ? stagePayload.sequence
          : undefined;

    if (!targetStageName && !matchStageCode && matchSequence === undefined) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: 'stageName' (or 'stageCode' / 'sequence') is required to identify the stage to update.",
      });
    }

    const db = await getMongoDb();
    const collection = db.collection("orderworkinginstructions");

    const doc = await collection.findOne(
      { postgresOwiId: resolvedPostgresOwiId },
      { sort: { isActive: -1, version: -1, createdAt: -1 } }
    );

    if (!doc) {
      return res.status(404).json({
        success: false,
        description: `MongoDB record with postgresOwiId '${resolvedPostgresOwiId}' not found in orderworkinginstructions.`,
      });
    }

    const stages = Array.isArray(doc.stages) ? doc.stages : [];
    const normalizedTargetName = targetStageName?.toLowerCase();

    const stageIndex = stages.findIndex((s: Record<string, unknown>) => {
      if (normalizedTargetName && typeof s.stageName === "string") {
        return s.stageName.trim().toLowerCase() === normalizedTargetName;
      }
      if (matchStageCode) {
        return s.stageCode === matchStageCode;
      }
      return s.sequence === matchSequence;
    });

    const existingStage = stages[stageIndex] as
      | Record<string, unknown>
      | undefined;

    if (stageIndex === -1 || !existingStage) {
      return res.status(404).json({
        success: false,
        description: `Stage '${targetStageName ?? matchStageCode ?? `sequence ${matchSequence}`}' not found for postgresOwiId '${resolvedPostgresOwiId}'.`,
      });
    }

    const setFields: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (
      typeof stagePayload.newStageName === "string" &&
      stagePayload.newStageName.trim()
    ) {
      setFields[`stages.${stageIndex}.stageName`] =
        stagePayload.newStageName.trim();
    } else if (
      typeof stagePayload.stageName === "string" &&
      stagePayload.stageName.trim()
    ) {
      setFields[`stages.${stageIndex}.stageName`] =
        stagePayload.stageName.trim();
    }

    if (
      typeof stagePayload.newStageCode === "string" &&
      stagePayload.newStageCode.trim()
    ) {
      setFields[`stages.${stageIndex}.stageCode`] =
        stagePayload.newStageCode.trim();
    } else if (
      typeof stagePayload.stageCode === "string" &&
      stagePayload.stageCode.trim()
    ) {
      setFields[`stages.${stageIndex}.stageCode`] =
        stagePayload.stageCode.trim();
    }

    if (
      typeof stagePayload.sequence === "number" &&
      Number.isFinite(stagePayload.sequence)
    ) {
      setFields[`stages.${stageIndex}.sequence`] = stagePayload.sequence;
    }

    if (
      typeof stagePayload.executionMode === "string" &&
      VALID_EXECUTION_MODES.includes(
        stagePayload.executionMode as StageExecutionMode
      )
    ) {
      setFields[`stages.${stageIndex}.executionMode`] =
        stagePayload.executionMode;
    }

    if (stagePayload.processorId !== undefined) {
      setFields[`stages.${stageIndex}.processorId`] =
        typeof stagePayload.processorId === "string"
          ? stagePayload.processorId.trim() || null
          : null;
    }

    if (stagePayload.allocatedQty !== undefined) {
      const allocNum = Number(stagePayload.allocatedQty);
      if (!Number.isFinite(allocNum) || allocNum < 0) {
        return res.status(400).json({
          success: false,
          description:
            "Invalid payload: 'allocatedQty' must be a non-negative number.",
        });
      }
      setFields[`stages.${stageIndex}.allocatedQty`] = allocNum;
    }

    if (stagePayload.completedQty !== undefined) {
      const compVal = toOptionalNonNegativeNumber(stagePayload.completedQty);
      if (compVal !== null && Number.isNaN(compVal)) {
        return res.status(400).json({
          success: false,
          description:
            "Invalid payload: 'completedQty' must be a non-negative number or null.",
        });
      }
      setFields[`stages.${stageIndex}.completedQty`] = compVal;
    }

    if (stagePayload.rejectedQty !== undefined) {
      const rejVal = toOptionalNonNegativeNumber(stagePayload.rejectedQty);
      if (rejVal !== null && Number.isNaN(rejVal)) {
        return res.status(400).json({
          success: false,
          description:
            "Invalid payload: 'rejectedQty' must be a non-negative number or null.",
        });
      }
      setFields[`stages.${stageIndex}.rejectedQty`] = rejVal;
    }

    if (stagePayload.scheduledStartAt !== undefined) {
      const startVal = toOptionalDate(stagePayload.scheduledStartAt);
      if ((startVal as unknown) === "INVALID_DATE") {
        return res.status(400).json({
          success: false,
          description:
            "Invalid payload: 'scheduledStartAt' must be a valid date or null.",
        });
      }
      setFields[`stages.${stageIndex}.scheduledStartAt`] = startVal;
    }

    if (stagePayload.scheduledEndAt !== undefined) {
      const endVal = toOptionalDate(stagePayload.scheduledEndAt);
      if ((endVal as unknown) === "INVALID_DATE") {
        return res.status(400).json({
          success: false,
          description:
            "Invalid payload: 'scheduledEndAt' must be a valid date or null.",
        });
      }
      setFields[`stages.${stageIndex}.scheduledEndAt`] = endVal;
    }

    const hasDetailsUpdate = isPlainObject(stagePayload.details);
    const hasQaUpdate = isPlainObject(stagePayload.qa);

    if (hasDetailsUpdate) {
      setFields[`stages.${stageIndex}.details`] = stagePayload.details;
    }

    if (hasQaUpdate) {
      setFields[`stages.${stageIndex}.qa`] = stagePayload.qa;
    }

    if (
      typeof stagePayload.status === "string" &&
      STAGE_STATUS_VALUES.includes(stagePayload.status as StageStatus)
    ) {
      setFields[`stages.${stageIndex}.status`] = stagePayload.status;
    } else if (hasDetailsUpdate || hasQaUpdate) {
      setFields[`stages.${stageIndex}.status`] = "Unchecked";
    }

    await collection.updateOne({ _id: doc._id }, { $set: setFields });

    const updatedDoc = await collection.findOne({ _id: doc._id });
    const updatedStage = Array.isArray(updatedDoc?.stages)
      ? updatedDoc.stages[stageIndex]
      : undefined;

    const stageLabel =
      typeof updatedStage?.stageName === "string"
        ? updatedStage.stageName
        : String(
            existingStage.stageName ?? targetStageName ?? "UNKNOWN_STAGE"
          );

    await logStageAudit(
      req,
      "UPDATE" as AuditActionType,
      `Updated stage '${stageLabel}' for postgresOwiId ${resolvedPostgresOwiId} (mongoId=${String(doc._id)})`
    );

    return res.status(200).json({
      success: true,
      description: `Stage '${stageLabel}' updated.`,
      postgresOwiId: resolvedPostgresOwiId,
      mongoRecordId: String(doc._id),
      stage: updatedStage,
    });
  } catch (error: any) {
    console.error("Update Stage Error:", error);
    return res.status(500).json({
      success: false,
      description: error?.message || "Failed to update stage.",
    });
  }
};

// 4. DELETE STAGE
export const deleteStage = async (req: Request, res: Response) => {
  try {
    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const resolved = await resolvePostgresOwiId(source);
    if (!resolved.postgresOwiId) {
      return res.status(resolved.error!.status).json({
        success: false,
        description: resolved.error!.description,
      });
    }

    const resolvedPostgresOwiId = resolved.postgresOwiId;

    const stageCode =
      typeof source.stageCode === "string" && source.stageCode.trim()
        ? source.stageCode.trim()
        : undefined;

    const stageName =
      typeof source.stageName === "string" && source.stageName.trim()
        ? source.stageName.trim()
        : undefined;

    const sequence =
      typeof source.sequence === "number" && Number.isFinite(source.sequence)
        ? source.sequence
        : typeof source.sequence === "string" &&
            source.sequence.trim() !== "" &&
            Number.isFinite(Number(source.sequence))
          ? Number(source.sequence)
          : undefined;

    if (!stageCode && !stageName && sequence === undefined) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: 'stageCode', 'stageName', or 'sequence' is required to delete a stage.",
      });
    }

    const db = await getMongoDb();
    const collection = db.collection("orderworkinginstructions");

    const doc = await collection.findOne(
      { postgresOwiId: resolvedPostgresOwiId },
      { sort: { isActive: -1, version: -1, createdAt: -1 } }
    );

    if (!doc) {
      return res.status(404).json({
        success: false,
        description: `MongoDB record with postgresOwiId '${resolvedPostgresOwiId}' not found in orderworkinginstructions.`,
      });
    }

    const stages = Array.isArray(doc.stages) ? doc.stages : [];
    const normalizedStageName = stageName?.toLowerCase();

    const targetStage = stages.find((s: Record<string, unknown>) => {
      if (stageCode) return s.stageCode === stageCode;
      if (normalizedStageName && typeof s.stageName === "string") {
        return s.stageName.trim().toLowerCase() === normalizedStageName;
      }
      return s.sequence === sequence;
    }) as Record<string, unknown> | undefined;

    if (!targetStage) {
      return res.status(404).json({
        success: false,
        description: `Stage '${stageCode ?? stageName ?? `sequence ${sequence}`}' not found for postgresOwiId '${resolvedPostgresOwiId}'.`,
      });
    }

    const pullFilter =
      typeof targetStage.stageCode === "string" && targetStage.stageCode.trim()
        ? { stageCode: targetStage.stageCode }
        : typeof targetStage.stageName === "string" && targetStage.stageName.trim()
          ? { stageName: targetStage.stageName }
          : { sequence: targetStage.sequence };

    await collection.updateOne(
      { _id: doc._id },
      {
        $pull: { stages: pullFilter } as any,
        $set: { updatedAt: new Date() },
      }
    );

    const stageLabel =
      typeof targetStage.stageCode === "string"
        ? targetStage.stageCode
        : typeof targetStage.stageName === "string"
          ? targetStage.stageName
          : stageCode ?? stageName ?? `sequence ${sequence}`;

    await logStageAudit(
      req,
      "DELETE" as AuditActionType,
      `Deleted stage ${stageLabel} for postgresOwiId ${resolvedPostgresOwiId} (mongoId=${String(doc._id)})`
    );

    return res.status(200).json({
      success: true,
      description: `Stage '${stageLabel}' deleted.`,
      postgresOwiId: resolvedPostgresOwiId,
      mongoRecordId: String(doc._id),
      deletedStage: targetStage,
    });
  } catch (error: any) {
    console.error("Delete Stage Error:", error);
    return res.status(500).json({
      success: false,
      description: error?.message || "Failed to delete stage.",
    });
  }
};