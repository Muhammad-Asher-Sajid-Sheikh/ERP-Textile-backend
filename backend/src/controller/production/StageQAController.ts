import { ObjectId } from "mongodb";
import { AuditActionType } from "../../generated/client.js";
import { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { createAuditLog } from "../../utils/Audit.js";
import { runStageQaCheck } from "../../services/agent.js";
import { getMongoDb } from "../../lib/mongo.js"; // adjust path to your getMongoDb helper
import { type StageStatus } from "../../models/OwiStageSpec.js";

interface AccessTokenPayload extends jwt.JwtPayload {
  id?: string;
  userId?: string;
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

const stripIdsForLlm = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(stripIdsForLlm);
  }
  if (value && typeof value === "object") {
    const blockedKeys = new Set([
      "_id",
      "id",
      "mongoId",
      "mongoPayloadId",
      "owiStageSpecId",
      "postgresOwiId",
      "__v",
    ]);
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!blockedKeys.has(k)) {
        cleaned[k] = stripIdsForLlm(v);
      }
    }
    return cleaned;
  }
  return value;
};

export const testValidateStageQa = async (req: Request, res: Response) => {
  try {
    const {
      stage,
      qa,
      owiStageSpecId,
      mongoId,
      _id,
    } = req.body as {
      stage?: Record<string, unknown>;
      qa?: Record<string, unknown>;
      owiStageSpecId?: string;
      mongoId?: string;
      _id?: string;
    };

    const targetMongoId = (owiStageSpecId ?? mongoId ?? _id)?.trim();

    if (!targetMongoId || !ObjectId.isValid(targetMongoId)) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: valid MongoDB record ID ('owiStageSpecId', 'mongoId', or '_id') is required.",
      });
    }

    if (!stage || typeof stage !== "object" || Array.isArray(stage)) {
      return res.status(400).json({
        success: false,
        description: "Invalid payload: 'stage' object is required.",
      });
    }

    if (
      qa !== undefined &&
      (typeof qa !== "object" || Array.isArray(qa) || qa === null)
    ) {
      return res.status(400).json({
        success: false,
        description: "Invalid payload: 'qa' must be an object if provided.",
      });
    }

    const stageCode =
      typeof stage.stageCode === "string" && stage.stageCode.trim()
        ? stage.stageCode.trim()
        : undefined;
    const sequence =
      typeof stage.sequence === "number" ? stage.sequence : undefined;

    if (!stageCode && sequence === undefined) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: 'stage.stageCode' or 'stage.sequence' is required to locate the stage in MongoDB.",
      });
    }

    const db = await getMongoDb();
    const collection = db.collection("orderworkinginstructions");

    // Match ObjectId first, falling back to string _id if stored as a string
    const doc = await collection.findOne({
      _id: { $in: [new ObjectId(targetMongoId), targetMongoId] } as unknown as ObjectId,
    });

    if (!doc) {
      return res.status(404).json({
        success: false,
        description: `MongoDB record '${targetMongoId}' not found in orderworkinginstructions.`,
      });
    }

    const stages = Array.isArray(doc.stages) ? doc.stages : [];
    const stageIndex = stages.findIndex((s: Record<string, unknown>) =>
      stageCode ? s.stageCode === stageCode : s.sequence === sequence
    );

    const targetStage = stages[stageIndex] as Record<string, unknown> | undefined;
    if (stageIndex === -1 || !targetStage) {
      return res.status(404).json({
        success: false,
        description: `Stage '${stageCode ?? `sequence ${sequence}`}' not found in record '${targetMongoId}'.`,
      });
    }

    const sanitizedStage = stripIdsForLlm(stage) as Record<string, unknown>;
    const sanitizedQa =
      qa !== undefined
        ? (stripIdsForLlm(qa) as Record<string, unknown>)
        : undefined;

    const result = await runStageQaCheck(sanitizedStage, sanitizedQa);

    const nextStatus: StageStatus = result.success
      ? "Checked/Approved"
      : "Checked/Rejected";

    const stageUpdateFields: Record<string, unknown> = {
      [`stages.${stageIndex}.status`]: nextStatus,
    };

    if (sanitizedQa !== undefined) {
      stageUpdateFields[`stages.${stageIndex}.qa`] = sanitizedQa;
    }

    if (
      sanitizedStage.details &&
      typeof sanitizedStage.details === "object" &&
      !Array.isArray(sanitizedStage.details)
    ) {
      stageUpdateFields[`stages.${stageIndex}.details`] = sanitizedStage.details;
    }

    await collection.updateOne(
      { _id: doc._id },
      {
        $set: {
          ...stageUpdateFields,
          updatedAt: new Date(),
        },
      }
    );

    const userId = getUserId(req);
    const stageLabel =
      typeof targetStage.stageCode === "string"
        ? targetStage.stageCode
        : stageCode ?? "UNKNOWN_STAGE";

    try {
      await createAuditLog({
        req,
        actionType: "UPDATE" as AuditActionType,
        actionDetails: `Validated stage ${stageLabel} on orderworkinginstructions ${targetMongoId}: passed=${result.success}, status=${nextStatus}`,
        performedBy: userId,
      });
    } catch (auditErr) {
      console.error("Stage QA audit logging failed:", auditErr);
    }

    return res.status(200).json({
      success: result.success,
      description: result.description,
      status: nextStatus,
      stageCode: stageLabel,
    });
  } catch (error: any) {
    console.error("Stage QA Validation Route Error:", error);
    return res.status(500).json({
      success: false,
      description:
        error?.message || "Failed to validate stage against QA rules.",
    });
  }
};


// Stage Completed QA Validation Route
