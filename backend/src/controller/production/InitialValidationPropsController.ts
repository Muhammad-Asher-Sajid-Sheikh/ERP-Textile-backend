import "dotenv/config";
import jwt from "jsonwebtoken";
import { type Request, type Response } from "express";
import { AuditActionType, BomStatus, OwiStatus, PrismaClient } from "../../generated/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { getMongoDb } from "../../lib/mongo.js";
import { createAuditLog } from "../../utils/Audit.js";
import { ObjectId } from "mongodb";

import {
  STAGE_STATUS_VALUES,
  type StageExecutionMode,
  type StageStatus,
} from "../../models/OwiSpecs.js";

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

const getAccessToken = (req: Request): string => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Access token is required");
  }

  const token = authHeader.slice(7).trim();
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

const isPlainObject = (val: unknown): val is Record<string, unknown> =>
  typeof val === "object" && val !== null && !Array.isArray(val);

const LogOWIActivity = async (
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


const extractIcnNo = (req: Request): string => {
  const source = {
    ...(isPlainObject(req.params) ? req.params : {}),
    ...(isPlainObject(req.query) ? req.query : {}),
    ...(isPlainObject(req.body) ? req.body : {}),
  };

  const rawIcn = source.icnNo ?? source.id;
  return typeof rawIcn === "string" ? rawIcn.trim() : "";
};

const handleProductionReadError = (
  error: any,
  res: Response,
  fallbackMessage: string,
  logPrefix: string
) => {
  console.error(`${logPrefix}:`, error);
  const statusCode =
    error?.message === "Access token is required" ||
    error?.message === "ACCESS_TOKEN_SECRET is not configured" ||
    error?.message === "User ID not found in access token" ||
    error?.name === "JsonWebTokenError" ||
    error?.name === "TokenExpiredError"
      ? 401
      : 500;

  return res.status(statusCode).json({
    success: false,
    description: error?.message || fallbackMessage,
  });
};

// 1. Read BOM by icnNo (Approved + Highest Version + Active BOM Items)
export const getBomByIcnNo = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);
    const icnNo = extractIcnNo(req);

    if (!icnNo) {
      return res.status(400).json({
        success: false,
        description: "Invalid request: 'icnNo' is required.",
      });
    }

    const bomRecord = await prisma.orderBom.findFirst({
      where: {
        icnNo,
        status: BomStatus.APPROVED,
      },
      orderBy: [{ version: "desc" }, { updatedAt: "desc" }],
      include: {
        items: {
          where: { isActive: true },
          orderBy: { createdAt: "asc" },
        },
        workingInstructions: {
          orderBy: { version: "desc" },
        },
      },
    });

    if (!bomRecord) {
      return res.status(404).json({
        success: false,
        description: `No approved BOM found for icnNo '${icnNo}'.`,
      });
    }

    await LogOWIActivity(
      req,
      "READ" as AuditActionType,
      `Production read approved BOM ${bomRecord.id} (v${bomRecord.version}) for icnNo='${icnNo}'`,
      userId
    );

    return res.status(200).json({
      success: true,
      icnNo,
      data: bomRecord,
    });
  } catch (error: any) {
    return handleProductionReadError(
      error,
      res,
      "Failed to fetch BOM by icnNo.",
      "Get BOM By ICN Error"
    );
  }
};

// 2. Read OWI by icnNo (Approved + Locked [isActive: false] + Highest Version + Postgres & Mongo Info)
export const getOwiByIcnNo = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);
    const icnNo = extractIcnNo(req);

    if (!icnNo) {
      return res.status(400).json({
        success: false,
        description: "Invalid request: 'icnNo' is required.",
      });
    }

    const pgOwiRecord = await prisma.orderWorkingInstruction.findFirst({
      where: {
        icnNo,
        status: OwiStatus.APPROVED,
        isActive: false, // Locked record
      },
      orderBy: [{ version: "desc" }, { updatedAt: "desc" }],
      include: {
        orderBom: {
          include: {
            items: {
              where: { isActive: true },
            },
          },
        },
      },
    });

    if (!pgOwiRecord) {
      return res.status(404).json({
        success: false,
        description: `No approved and locked OWI record found for icnNo '${icnNo}'.`,
      });
    }

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    const mongoFilters: Record<string, unknown>[] = [
      { postgresOwiId: pgOwiRecord.id },
      { icnNo: pgOwiRecord.icnNo, skuId: pgOwiRecord.skuId, version: pgOwiRecord.version },
    ];

    if (pgOwiRecord.mongoPayloadId) {
      mongoFilters.push({ mongoPayloadId: pgOwiRecord.mongoPayloadId });
      mongoFilters.push({ _id: pgOwiRecord.mongoPayloadId });
      if (ObjectId.isValid(pgOwiRecord.mongoPayloadId)) {
        mongoFilters.push({ _id: new ObjectId(pgOwiRecord.mongoPayloadId) });
      }
    }

    const mongoOwiDoc = await collection.findOne(
      { $or: mongoFilters },
      { sort: { version: -1, createdAt: -1 } }
    );

    await LogOWIActivity(
      req,
      "READ" as AuditActionType,
      `Production read approved & locked OWI ${pgOwiRecord.id} (v${pgOwiRecord.version}) for icnNo='${icnNo}'`,
      userId
    );

    return res.status(200).json({
      success: true,
      icnNo,
      postgresOwiId: pgOwiRecord.id,
      mongoId: mongoOwiDoc ? String(mongoOwiDoc._id) : null,
      data: {
        postgresRecord: pgOwiRecord,
        mongoRecord: mongoOwiDoc ?? null,
      },
    });
  } catch (error: any) {
    return handleProductionReadError(
      error,
      res,
      "Failed to fetch OWI by icnNo.",
      "Get OWI By ICN Error"
    );
  }
};

// 3. Read T&A by icnNo (Locked [isLocked: true] + Highest taVersion + Stages & MasterLots)
export const getTaByIcnNo = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);
    const icnNo = extractIcnNo(req);

    if (!icnNo) {
      return res.status(400).json({
        success: false,
        description: "Invalid request: 'icnNo' is required.",
      });
    }

    const taRecord = await prisma.timeActionPlan.findFirst({
      where: {
        icnNo,
        isLocked: true,
      },
      orderBy: [{ taVersion: "desc" }, { updatedAt: "desc" }],
      include: {
        stages: {
          orderBy: { plannedStartDate: "asc" },
        },
        masterLots: true,
      },
    });

    if (!taRecord) {
      return res.status(404).json({
        success: false,
        description: `No locked Time & Action plan found for icnNo '${icnNo}'.`,
      });
    }

    await LogOWIActivity(
      req,
      "READ" as AuditActionType,
      `Production read locked TimeActionPlan ${taRecord.id} (v${taRecord.taVersion}) for icnNo='${icnNo}'`,
      userId
    );

    return res.status(200).json({
      success: true,
      icnNo,
      data: taRecord,
    });
  } catch (error: any) {
    return handleProductionReadError(
      error,
      res,
      "Failed to fetch Time & Action plan by icnNo.",
      "Get TA By ICN Error"
    );
  }
};