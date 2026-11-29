import { AuditActionType } from "../../generated/client.js";
import { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { createAuditLog } from "../../utils/Audit.js";
import { runStageQaCheck } from "../../services/agent.js"; // Adjust path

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

export const testValidateStageQa = async (req: Request, res: Response) => {
  try {
    const { stage, qa } = req.body;

    if (!stage || typeof stage !== "object" || Array.isArray(stage)) {
      return res.status(400).json({
        success: false,
        description: "Invalid payload: 'stage' object is required.",
      });
    }

    if (qa !== undefined && (typeof qa !== "object" || Array.isArray(qa) || qa === null)) {
      return res.status(400).json({
        success: false,
        description: "Invalid payload: 'qa' must be an object if provided.",
      });
    }

    const result = await runStageQaCheck(
      stage as Record<string, unknown>,
      qa as Record<string, unknown> | undefined
    );

    const userId = getUserId(req);
    const stageLabel =
      typeof (stage as Record<string, unknown>).stageCode === "string"
        ? (stage as Record<string, unknown>).stageCode
        : "UNKNOWN_STAGE";

    try {
      await createAuditLog({
        req,
        actionType: "READ" as AuditActionType,
        actionDetails: `Ran LLM stage/QA check on ${stageLabel}: passed=${result.success}`,
        performedBy: userId,
      });
    } catch (auditErr) {
      console.error("Stage QA audit logging failed:", auditErr);
    }

    return res.status(200).json(result);
  } catch (error: any) {
    console.error("Stage QA Validation Route Error:", error);
    return res.status(500).json({
      success: false,
      description: error?.message || "Failed to validate stage against QA rules.",
    });
  }
};