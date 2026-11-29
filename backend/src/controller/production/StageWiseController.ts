import {
  PrismaClient,
  AuditActionType,
  OwiStatus,
} from "../../generated/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import "dotenv/config";
import { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { createAuditLog } from "../../utils/Audit.js";
import OwiStageSpec from "../../models/OwiStageSpec.js"; // Adjust path to your Mongoose model

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
  }),
});

interface AccessTokenPayload extends jwt.JwtPayload {
  id?: string;
  userId?: string;
  email?: string;
  role?: string;
  status?: string;
}

const sanitizeToken = (rawToken: string): string => {
  return rawToken.trim().replace(/^"(.*)"$/, "$1");
};

const getAccessToken = (req: Request): string => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Access token is required");
  }

  const token = sanitizeToken(authHeader.slice(7));
  if (!token) {
    throw new Error("Access token is required");
  }

  return token;
};

const getUserId = (accessToken: string): string => {
  const secret = process.env.ACCESS_TOKEN_SECRET;

  if (!secret) {
    throw new Error("ACCESS_TOKEN_SECRET is not configured");
  }

  const decoded = jwt.verify(accessToken, secret) as AccessTokenPayload;
  const userId = decoded.id ?? decoded.userId;

  if (!userId) {
    throw new Error("User ID not found in access token");
  }

  return userId;
};

const getParamString = (value: unknown, label = "ID"): string => {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Invalid ${label}`);
  }
  return value.trim();
};

const logOwiActivity = async (
  req: Request,
  actionType: AuditActionType,
  actionDetails: string,
  performedBy?: string
) => {
  try {
    await createAuditLog({
      req,
      actionType,
      actionDetails,
      performedBy,
    });
  } catch (error) {
    console.error("OWI audit logging failed:", error);
  }
};

// ==========================================
// GET STAGES BY POSTGRES OWI ID
// ==========================================

export const getStagesById = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    // Supports route param `:id` or `:postgresOwiId`, plus optional `icnNo` query/body check
    const rawId = req.params.id ?? req.params.postgresOwiId;
    const postgresOwiId = getParamString(rawId, "OWI ID");

    const rawIcnNo = req.query.icnNo ?? req.body?.icnNo;
    const icnNo =
      typeof rawIcnNo === "string" && rawIcnNo.trim()
        ? rawIcnNo.trim()
        : undefined;

    // 1. Fetch OWI record from PostgreSQL via Prisma
    const owiRecord = await prisma.orderWorkingInstruction.findUnique({
      where: { id: postgresOwiId },
    });

    if (!owiRecord) {
      return res.status(404).json({
        success: false,
        message: `OrderWorkingInstruction with ID ${postgresOwiId} not found.`,
      });
    }

    // Optional exact match check when icnNo is supplied
    if (icnNo && owiRecord.icnNo !== icnNo) {
      return res.status(400).json({
        success: false,
        message: `OWI ${postgresOwiId} does not belong to ICN ${icnNo}.`,
      });
    }

    // 2. Enforce that the OWI is approved and locked/active before exposing stages
    // Adjust enum values if your OwiStatus enum uses LOCKED / APPROVED separately
    const isApproved = owiRecord.status === OwiStatus.APPROVED;
    const isLockedOrActive =
      owiRecord.isActive === true &&
      (String(owiRecord.status) === "LOCKED" ||
        String(owiRecord.status) === "APPROVED_LOCKED" ||
        owiRecord.status === OwiStatus.APPROVED);

    if (!isApproved || !isLockedOrActive) {
      await logOwiActivity(
        req,
        "READ" as AuditActionType,
        `Blocked stage fetch for OWI ${postgresOwiId} (ICN: ${owiRecord.icnNo}) due to status ${owiRecord.status}`,
        userId
      );

      return res.status(409).json({
        success: false,
        message: `OWI must be APPROVED and LOCKED to access stages. Current status: ${owiRecord.status}.`,
      });
    }

    // 3. Query MongoDB stage spec using postgresOwiId (and version)
    const stageSpec = await OwiStageSpec.findOne({
      postgresOwiId: owiRecord.id,
      version: owiRecord.version,
    }).lean();

    if (!stageSpec) {
      return res.status(404).json({
        success: false,
        message: `MongoDB stage specification not found for OWI ${postgresOwiId} (version ${owiRecord.version}).`,
      });
    }

    const sortedStages = [...(stageSpec.stages ?? [])].sort(
      (a, b) => a.sequence - b.sequence
    );

    await logOwiActivity(
      req,
      "READ" as AuditActionType,
      `Fetched ${sortedStages.length} stages for OWI ${owiRecord.id} (ICN: ${owiRecord.icnNo}, v${owiRecord.version})`,
      userId
    );

    return res.status(200).json({
      success: true,
      data: {
        postgresOwiId: owiRecord.id,
        icnNo: owiRecord.icnNo,
        skuId: owiRecord.skuId,
        version: owiRecord.version,
        status: owiRecord.status,
        mongoPayloadId: owiRecord.mongoPayloadId,
        stages: sortedStages,
      },
    });
  } catch (error: any) {
    console.error("Error fetching stages by OWI ID:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch OWI stages.",
    });
  }
};