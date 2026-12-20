import "dotenv/config";
import jwt from "jsonwebtoken";
import { type Request, type Response } from "express";
import { AuditActionType, OwiStatus, PrismaClient } from "../../generated/client.js";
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



export const createPostgresOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const body = isPlainObject(req.body) ? req.body : {};
    const pgInput = isPlainObject(body.postgresData)
      ? body.postgresData
      : isPlainObject(body.postgres)
        ? body.postgres
        : body;

    const icnNo =
      typeof pgInput.icnNo === "string" ? pgInput.icnNo.trim() : "";
    const skuId =
      typeof pgInput.skuId === "string" ? pgInput.skuId.trim() : "";

    if (!icnNo || !skuId) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: 'icnNo' and 'skuId' are required to create a PostgreSQL OrderWorkingInstruction.",
      });
    }

    const version =
      typeof pgInput.version === "number" && Number.isFinite(pgInput.version)
        ? pgInput.version
        : 1;

    // Respect @@unique([icnNo, skuId, version])
    const duplicate = await prisma.orderWorkingInstruction.findFirst({
      where: { icnNo, skuId, version },
      select: { id: true, version: true },
    });

    if (duplicate) {
      return res.status(409).json({
        success: false,
        description: `OrderWorkingInstruction already exists in PostgreSQL for icnNo='${icnNo}', skuId='${skuId}', version=${version}.`,
        postgresOwiId: duplicate.id,
      });
    }

    let approvedAt: Date | null = null;
    if (pgInput.approvedAt !== undefined && pgInput.approvedAt !== null) {
      const parsedDate =
        pgInput.approvedAt instanceof Date
          ? pgInput.approvedAt
          : new Date(String(pgInput.approvedAt));
      if (Number.isNaN(parsedDate.getTime())) {
        return res.status(400).json({
          success: false,
          description: "Invalid payload: 'approvedAt' must be a valid date.",
        });
      }
      approvedAt = parsedDate;
    }

    const validStatuses = Object.values(OwiStatus) as readonly OwiStatus[];
    const resolvedStatus: OwiStatus =
      typeof pgInput.status === "string" &&
      validStatuses.includes(pgInput.status.trim() as OwiStatus)
        ? (pgInput.status.trim() as OwiStatus)
        : OwiStatus.DRAFT;

    const createdPgRecord = await prisma.orderWorkingInstruction.create({
      data: {
        icnNo,
        atxScIon:
          typeof pgInput.atxScIon === "string"
            ? pgInput.atxScIon.trim() || null
            : null,
        skuId,
        orderBomId:
          typeof pgInput.orderBomId === "string" && pgInput.orderBomId.trim()
            ? pgInput.orderBomId.trim()
            : null,
        productFamily:
          typeof pgInput.productFamily === "string"
            ? pgInput.productFamily.trim() || null
            : null,
        construction:
          typeof pgInput.construction === "string"
            ? pgInput.construction.trim() || null
            : null,
        composition:
          typeof pgInput.composition === "string"
            ? pgInput.composition.trim() || null
            : null,
        gsmOrWeight:
          typeof pgInput.gsmOrWeight === "string"
            ? pgInput.gsmOrWeight.trim() || null
            : null,
        dimensions:
          typeof pgInput.dimensions === "string"
            ? pgInput.dimensions.trim() || null
            : null,
        shadeOrColour:
          typeof pgInput.shadeOrColour === "string"
            ? pgInput.shadeOrColour.trim() || null
            : null,
        finish:
          typeof pgInput.finish === "string"
            ? pgInput.finish.trim() || null
            : null,
        packingSpec:
          typeof pgInput.packingSpec === "string"
            ? pgInput.packingSpec.trim() || null
            : null,
        version,
        status: resolvedStatus,
        mongoPayloadId: "", // Left blank until createOWI creates the MongoDB record
        revisionReason:
          typeof pgInput.revisionReason === "string"
            ? pgInput.revisionReason.trim() || null
            : null,
        createdById: userId,
        approvedById:
          typeof pgInput.approvedById === "string"
            ? pgInput.approvedById.trim() || null
            : null,
        approvedAt,
        isActive:
          typeof pgInput.isActive === "boolean" ? pgInput.isActive : true,
      },
    });

    await LogOWIActivity(
      req,
      "CREATE" as AuditActionType,
      `Created PostgreSQL OrderWorkingInstruction ${createdPgRecord.id} (icnNo=${createdPgRecord.icnNo}, skuId=${createdPgRecord.skuId}, version=${createdPgRecord.version}) with empty mongoPayloadId`,
      userId
    );

    return res.status(201).json({
      success: true,
      description: "PostgreSQL OrderWorkingInstruction created successfully.",
      postgresOwiId: createdPgRecord.id,
      mongoPayloadId: createdPgRecord.mongoPayloadId,
      data: createdPgRecord,
    });
  } catch (error: any) {
    console.error("Create Postgres OWI Error:", error);
    const statusCode =
      error?.message === "Access token is required" ||
      error?.message === "ACCESS_TOKEN_SECRET is not configured" ||
      error?.message === "User ID not found in access token" ||
      error?.name === "JsonWebTokenError" ||
      error?.name === "TokenExpiredError"
        ? 401
        : error?.code === "P2002"
          ? 409
          : 500;

    return res.status(statusCode).json({
      success: false,
      description:
        error?.code === "P2002"
          ? "A record with this icnNo, skuId, and version already exists."
          : error?.message || "Failed to create PostgreSQL OWI record.",
    });
  }
};

export const createOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const body = isPlainObject(req.body) ? req.body : {};
    const paramsObj = isPlainObject(req.params) ? req.params : {};
    const queryObj = isPlainObject(req.query) ? req.query : {};

    const icnNo =
      typeof (body.icnNo ?? paramsObj.icnNo ?? queryObj.icnNo) === "string"
        ? String(body.icnNo ?? paramsObj.icnNo ?? queryObj.icnNo).trim()
        : "";

    const skuId =
      typeof (body.skuId ?? paramsObj.skuId ?? queryObj.skuId) === "string"
        ? String(body.skuId ?? paramsObj.skuId ?? queryObj.skuId).trim()
        : "";

    const explicitPostgresOwiId =
      typeof body.postgresOwiId === "string" && body.postgresOwiId.trim()
        ? body.postgresOwiId.trim()
        : undefined;

    if (!explicitPostgresOwiId && !icnNo && !skuId) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: provide 'icnNo' or 'skuId' (or 'postgresOwiId') to link the PostgreSQL OrderWorkingInstruction.",
      });
    }

    const whereClause: Record<string, unknown> = {};
    if (explicitPostgresOwiId) {
      whereClause.id = explicitPostgresOwiId;
    } else {
      if (icnNo) whereClause.icnNo = icnNo;
      if (skuId) whereClause.skuId = skuId;
    }

    const pgOwi = await prisma.orderWorkingInstruction.findFirst({
      where: whereClause as any,
      orderBy: [{ isActive: "desc" }, { version: "desc" }, { createdAt: "desc" }],
    });

    if (!pgOwi) {
      return res.status(404).json({
        success: false,
        description: `No PostgreSQL OrderWorkingInstruction found matching ${
          explicitPostgresOwiId
            ? `id='${explicitPostgresOwiId}'`
            : [icnNo && `icnNo='${icnNo}'`, skuId && `skuId='${skuId}'`]
                .filter(Boolean)
                .join(" and ")
        }.`,
      });
    }

    const rawStages = Array.isArray(body.stages) ? body.stages : [];
    const normalizedStages = rawStages
      .filter(isPlainObject)
      .map((s, idx) => {
        const executionMode: StageExecutionMode =
          typeof s.executionMode === "string" &&
          VALID_EXECUTION_MODES.includes(
            s.executionMode as StageExecutionMode
          )
            ? (s.executionMode as StageExecutionMode)
            : "IN_HOUSE";

        const status: StageStatus =
          typeof s.status === "string" &&
          STAGE_STATUS_VALUES.includes(s.status as StageStatus)
            ? (s.status as StageStatus)
            : "Unchecked";

        return {
          ...s,
          stageCode:
            typeof s.stageCode === "string" && s.stageCode.trim()
              ? s.stageCode.trim()
              : `STAGE_${idx + 1}`,
          stageName:
            typeof s.stageName === "string" && s.stageName.trim()
              ? s.stageName.trim()
              : `Stage ${idx + 1}`,
          sequence:
            typeof s.sequence === "number" && Number.isFinite(s.sequence)
              ? s.sequence
              : idx + 1,
          executionMode,
          processorId:
            typeof s.processorId === "string"
              ? s.processorId.trim() || null
              : null,
          status,
          details: isPlainObject(s.details) ? s.details : {},
          qa: isPlainObject(s.qa) ? s.qa : {},
        };
      });

    const version =
      typeof body.version === "number" && Number.isFinite(body.version)
        ? body.version
        : pgOwi.version;

    const isActive =
      typeof body.isActive === "boolean" ? body.isActive : pgOwi.isActive;

    const atxScIon =
      typeof body.atxScIon === "string"
        ? body.atxScIon.trim() || null
        : pgOwi.atxScIon ?? null;

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    const existingMongoDoc = await collection.findOne({
      postgresOwiId: pgOwi.id,
      version,
    });

    if (existingMongoDoc) {
      return res.status(409).json({
        success: false,
        description: `MongoDB OWI record already exists for postgresOwiId '${pgOwi.id}' and version ${version}.`,
        mongoId: String(existingMongoDoc._id),
        postgresOwiId: pgOwi.id,
      });
    }

    const now = new Date();
    const owiDocument = {
      ...body,
      postgresOwiId: pgOwi.id,
      icnNo: pgOwi.icnNo,
      atxScIon,
      skuId: pgOwi.skuId,
      version,
      isActive,
      stages: normalizedStages,
      createdById: userId,
      createdAt: now,
      updatedAt: now,
    };

    const insertResult = await collection.insertOne(owiDocument);
    const mongoId = String(insertResult.insertedId);

    // Keep Postgres mongoPayloadId synchronized if empty or pointing elsewhere
    if (!pgOwi.mongoPayloadId || pgOwi.mongoPayloadId !== mongoId) {
      await prisma.orderWorkingInstruction.update({
        where: { id: pgOwi.id },
        data: { mongoPayloadId: mongoId },
      });
    }

    await LogOWIActivity(
      req,
      "CREATE" as AuditActionType,
      `Created OWI record ${mongoId} (postgresOwiId=${pgOwi.id}, icnNo=${pgOwi.icnNo}, skuId=${pgOwi.skuId})`,
      userId
    );

    return res.status(201).json({
      success: true,
      description: "OWI record created successfully.",
      mongoId,
      postgresOwiId: pgOwi.id,
      data: {
        _id: insertResult.insertedId,
        ...owiDocument,
      },
    });
  } catch (error: any) {
    console.error("Create OWI Error:", error);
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
      description: error?.message || "Failed to create OWI record.",
    });
  }
};

export const getAllPostgresOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const where: Record<string, unknown> = {};

    if (typeof source.id === "string" && source.id.trim()) {
      where.id = source.id.trim();
    }

    if (typeof source.icnNo === "string" && source.icnNo.trim()) {
      where.icnNo = source.icnNo.trim();
    }

    if (typeof source.skuId === "string" && source.skuId.trim()) {
      where.skuId = source.skuId.trim();
    }

    if (typeof source.atxScIon === "string" && source.atxScIon.trim()) {
      where.atxScIon = source.atxScIon.trim();
    }

    if (typeof source.orderBomId === "string" && source.orderBomId.trim()) {
      where.orderBomId = source.orderBomId.trim();
    }

    if (typeof source.status === "string" && source.status.trim()) {
      const validStatuses = Object.values(OwiStatus) as readonly OwiStatus[];
      const candidate = source.status.trim() as OwiStatus;
      if (!validStatuses.includes(candidate)) {
        return res.status(400).json({
          success: false,
          description: `Invalid 'status' filter. Expected one of: ${validStatuses.join(", ")}.`,
        });
      }
      where.status = candidate;
    }

    if (source.version !== undefined && source.version !== "") {
      const parsedVersion = Number(source.version);
      if (!Number.isFinite(parsedVersion)) {
        return res.status(400).json({
          success: false,
          description: "Invalid 'version' filter: must be a valid number.",
        });
      }
      where.version = parsedVersion;
    }

    if (source.isActive !== undefined && source.isActive !== "") {
      if (typeof source.isActive === "boolean") {
        where.isActive = source.isActive;
      } else if (String(source.isActive).toLowerCase() === "true") {
        where.isActive = true;
      } else if (String(source.isActive).toLowerCase() === "false") {
        where.isActive = false;
      } else {
        return res.status(400).json({
          success: false,
          description:
            "Invalid 'isActive' filter: must be a boolean ('true' or 'false').",
        });
      }
    }

    const records = await prisma.orderWorkingInstruction.findMany({
      where: where as any,
      include: {
        orderBom: true,
      },
      orderBy: [{ isActive: "desc" }, { version: "desc" }, { createdAt: "desc" }],
    });

    await LogOWIActivity(
      req,
      "READ" as AuditActionType,
      `Fetched ${records.length} PostgreSQL OrderWorkingInstruction record(s) with filters=${JSON.stringify(where)}`,
      userId
    );

    return res.status(200).json({
      success: true,
      count: records.length,
      data: records,
    });
  } catch (error: any) {
    console.error("Get All Postgres OWI Error:", error);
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
      description:
        error?.message || "Failed to fetch PostgreSQL OWI records.",
    });
  }
};

export const getAllOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const filter: Record<string, unknown> = {};

    if (
      typeof source.postgresOwiId === "string" &&
      source.postgresOwiId.trim()
    ) {
      filter.postgresOwiId = source.postgresOwiId.trim();
    }

    if (typeof source.icnNo === "string" && source.icnNo.trim()) {
      filter.icnNo = source.icnNo.trim();
    }

    if (typeof source.skuId === "string" && source.skuId.trim()) {
      filter.skuId = source.skuId.trim();
    }

    if (typeof source.atxScIon === "string" && source.atxScIon.trim()) {
      filter.atxScIon = source.atxScIon.trim();
    }

    if (source.version !== undefined && source.version !== "") {
      const parsedVersion = Number(source.version);
      if (!Number.isFinite(parsedVersion)) {
        return res.status(400).json({
          success: false,
          description: "Invalid query/body: 'version' must be a valid number.",
        });
      }
      filter.version = parsedVersion;
    }

    if (source.isActive !== undefined && source.isActive !== "") {
      if (typeof source.isActive === "boolean") {
        filter.isActive = source.isActive;
      } else if (String(source.isActive).toLowerCase() === "true") {
        filter.isActive = true;
      } else if (String(source.isActive).toLowerCase() === "false") {
        filter.isActive = false;
      } else {
        return res.status(400).json({
          success: false,
          description:
            "Invalid query/body: 'isActive' must be a boolean ('true' or 'false').",
        });
      }
    }

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    const docs = await collection
      .find(filter)
      .sort({ isActive: -1, version: -1, createdAt: -1 })
      .toArray();

    const postgresIds = Array.from(
      new Set(
        docs
          .map((d) =>
            typeof d.postgresOwiId === "string" ? d.postgresOwiId.trim() : ""
          )
          .filter(Boolean)
      )
    );

    const pgRecords = postgresIds.length
      ? await prisma.orderWorkingInstruction.findMany({
          where: { id: { in: postgresIds } },
          select: {
            id: true,
            icnNo: true,
            atxScIon: true,
            skuId: true,
            orderBomId: true,
            productFamily: true,
            construction: true,
            composition: true,
            gsmOrWeight: true,
            dimensions: true,
            shadeOrColour: true,
            finish: true,
            packingSpec: true,
            version: true,
            status: true,
            mongoPayloadId: true,
            revisionReason: true,
            isActive: true,
          },
        })
      : [];

    const pgById = new Map(pgRecords.map((row) => [row.id, row]));

    const items = docs.map((doc) => {
      const pgId =
        typeof doc.postgresOwiId === "string" ? doc.postgresOwiId : undefined;
      const postgresSpec = pgId ? pgById.get(pgId) ?? null : null;

      return {
        ...doc,
        mongoId: String(doc._id),
        postgresSpec,
      };
    });

    await LogOWIActivity(
      req,
      "READ" as AuditActionType,
      `Fetched ${items.length} OWI record(s) with filters=${JSON.stringify(filter)}`,
      userId
    );

    return res.status(200).json({
      success: true,
      count: items.length,
      data: items,
    });
  } catch (error: any) {
    console.error("Get All OWI Error:", error);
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
      description: error?.message || "Failed to fetch OWI records.",
    });
  }
};


export const getOWIbyId = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const rawId =
      source.id ??
      source.postgresOwiId ??
      source.owiId ??
      source.mongoId ??
      source._id;

    const lookupId = typeof rawId === "string" ? rawId.trim() : "";

    if (!lookupId) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid identifier: provide 'id' (PostgreSQL OrderWorkingInstruction ID or MongoDB ID).",
      });
    }

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    // 1. Query PostgreSQL via Prisma (by id or linked mongoPayloadId)
    let pgRecord = await prisma.orderWorkingInstruction.findFirst({
      where: {
        OR: [{ id: lookupId }, { mongoPayloadId: lookupId }],
      },
      include: {
        orderBom: true,
      },
    });

    // 2. Query MongoDB via native driver (by postgresOwiId, mongoPayloadId, or ObjectId _id)
    const mongoOrFilters: Record<string, unknown>[] = [
      { postgresOwiId: lookupId },
      { mongoPayloadId: lookupId },
      { _id: lookupId },
    ];

    if (ObjectId.isValid(lookupId)) {
      mongoOrFilters.push({ _id: new ObjectId(lookupId) });
    }

    let mongoDoc = await collection.findOne(
      { $or: mongoOrFilters },
      { sort: { isActive: -1, version: -1, createdAt: -1 } }
    );

    // 3. Cross-link if only one side matched initially
    if (!pgRecord && mongoDoc?.postgresOwiId) {
      pgRecord = await prisma.orderWorkingInstruction.findUnique({
        where: { id: String(mongoDoc.postgresOwiId) },
        include: {
          orderBom: true,
        },
      });
    }

    if (!mongoDoc && pgRecord) {
      const fallbackFilters: Record<string, unknown>[] = [
        { postgresOwiId: pgRecord.id },
      ];
      if (pgRecord.mongoPayloadId) {
        fallbackFilters.push({ mongoPayloadId: pgRecord.mongoPayloadId });
        fallbackFilters.push({ _id: pgRecord.mongoPayloadId });
        if (ObjectId.isValid(pgRecord.mongoPayloadId)) {
          fallbackFilters.push({ _id: new ObjectId(pgRecord.mongoPayloadId) });
        }
      }

      mongoDoc = await collection.findOne(
        { $or: fallbackFilters },
        { sort: { isActive: -1, version: -1, createdAt: -1 } }
      );
    }

    if (!pgRecord && !mongoDoc) {
      return res.status(404).json({
        success: false,
        description: `No OWI record found in PostgreSQL or MongoDB for id '${lookupId}'.`,
      });
    }

    const mongoId = mongoDoc ? String(mongoDoc._id) : null;
    const postgresOwiId = pgRecord?.id ?? (mongoDoc?.postgresOwiId ? String(mongoDoc.postgresOwiId) : null);

    await LogOWIActivity(
      req,
      "READ" as AuditActionType,
      `Fetched OWI by id '${lookupId}' (postgresOwiId=${postgresOwiId ?? "none"}, mongoId=${mongoId ?? "none"})`,
      userId
    );

    return res.status(200).json({
      success: true,
      postgresOwiId,
      mongoId,
      data: {
        postgresRecord: pgRecord,
        mongoRecord: mongoDoc,
      },
    });
  } catch (error: any) {
    console.error("Get OWI By ID Error:", error);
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
      description: error?.message || "Failed to fetch OWI record by ID.",
    });
  }
};



const PG_UPDATABLE_FIELDS = [
  "icnNo",
  "atxScIon",
  "skuId",
  "orderBomId",
  "productFamily",
  "construction",
  "composition",
  "gsmOrWeight",
  "dimensions",
  "shadeOrColour",
  "finish",
  "packingSpec",
  "version",
  "status",
  "mongoPayloadId",
  "revisionReason",
  "approvedById",
  "approvedAt",
  "isActive",
] as const;

const MONGO_HEADER_FIELDS = [
  "postgresOwiId",
  "icnNo",
  "atxScIon",
  "skuId",
  "version",
  "isActive",
] as const;

const isDeepEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;

  if (a instanceof Date || b instanceof Date) {
    const timeA = a instanceof Date ? a.getTime() : Date.parse(String(a ?? ""));
    const timeB = b instanceof Date ? b.getTime() : Date.parse(String(b ?? ""));
    if (Number.isNaN(timeA) || Number.isNaN(timeB)) return false;
    return timeA === timeB;
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, idx) => isDeepEqual(item, b[idx]));
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
    const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
    if (keysA.length !== keysB.length) return false;

    return keysA.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(b, key) &&
        isDeepEqual(a[key], b[key])
    );
  }

  return false;
};

const normalizeStageEntry = (
  raw: Record<string, unknown>,
  fallback: Record<string, unknown> | undefined,
  index: number
): Record<string, unknown> => {
  const base = fallback ? { ...fallback } : {};

  const executionMode: StageExecutionMode =
    typeof raw.executionMode === "string" &&
    VALID_EXECUTION_MODES.includes(raw.executionMode as StageExecutionMode)
      ? (raw.executionMode as StageExecutionMode)
      : typeof base.executionMode === "string" &&
          VALID_EXECUTION_MODES.includes(
            base.executionMode as StageExecutionMode
          )
        ? (base.executionMode as StageExecutionMode)
        : "IN_HOUSE";

  const status: StageStatus =
    typeof raw.status === "string" &&
    STAGE_STATUS_VALUES.includes(raw.status as StageStatus)
      ? (raw.status as StageStatus)
      : typeof base.status === "string" &&
          STAGE_STATUS_VALUES.includes(base.status as StageStatus)
        ? (base.status as StageStatus)
        : "Unchecked";

  const processorId =
    raw.processorId !== undefined
      ? typeof raw.processorId === "string"
        ? raw.processorId.trim() || null
        : null
      : (base.processorId ?? null);

  const details = isPlainObject(raw.details)
    ? isPlainObject(base.details)
      ? { ...base.details, ...raw.details }
      : { ...raw.details }
    : isPlainObject(base.details)
      ? { ...base.details }
      : {};

  const qa = isPlainObject(raw.qa)
    ? isPlainObject(base.qa)
      ? { ...base.qa, ...raw.qa }
      : { ...raw.qa }
    : isPlainObject(base.qa)
      ? { ...base.qa }
      : {};

  return {
    ...base,
    ...raw,
    stageCode:
      typeof raw.stageCode === "string" && raw.stageCode.trim()
        ? raw.stageCode.trim()
        : typeof base.stageCode === "string" && base.stageCode.trim()
          ? base.stageCode.trim()
          : `STAGE_${index + 1}`,
    stageName:
      typeof raw.stageName === "string" && raw.stageName.trim()
        ? raw.stageName.trim()
        : typeof base.stageName === "string" && base.stageName.trim()
          ? base.stageName.trim()
          : `Stage ${index + 1}`,
    sequence:
      typeof raw.sequence === "number" && Number.isFinite(raw.sequence)
        ? raw.sequence
        : typeof base.sequence === "number" && Number.isFinite(base.sequence)
          ? base.sequence
          : index + 1,
    executionMode,
    processorId,
    status,
    details,
    qa,
  };
};

const mergeStagesList = (
  existingStages: Record<string, unknown>[],
  incomingStages: Record<string, unknown>[],
  replaceAllStages = false
): Record<string, unknown>[] => {
  if (replaceAllStages) {
    return incomingStages.map((stage, idx) => {
      const matchedExisting = existingStages.find(
        (ex) =>
          (typeof stage.stageCode === "string" &&
            ex.stageCode === stage.stageCode.trim()) ||
          (typeof stage.stageName === "string" &&
            typeof ex.stageName === "string" &&
            ex.stageName.trim().toLowerCase() ===
              stage.stageName.trim().toLowerCase()) ||
          (typeof stage.sequence === "number" &&
            ex.sequence === stage.sequence)
      );
      return normalizeStageEntry(stage, matchedExisting, idx);
    });
  }

  const nextStages = existingStages.map((s) => ({ ...s }));

  for (const incoming of incomingStages) {
    const targetCode =
      typeof incoming.stageCode === "string" && incoming.stageCode.trim()
        ? incoming.stageCode.trim()
        : undefined;
    const targetName =
      typeof incoming.stageName === "string" && incoming.stageName.trim()
        ? incoming.stageName.trim().toLowerCase()
        : undefined;
    const targetSeq =
      typeof incoming.sequence === "number" && Number.isFinite(incoming.sequence)
        ? incoming.sequence
        : undefined;

    const matchIndex = nextStages.findIndex((curr) => {
      if (targetCode && curr.stageCode === targetCode) return true;
      if (
        targetName &&
        typeof curr.stageName === "string" &&
        curr.stageName.trim().toLowerCase() === targetName
      ) {
        return true;
      }
      if (targetSeq !== undefined && curr.sequence === targetSeq) return true;
      return false;
    });

    if (matchIndex !== -1) {
      nextStages[matchIndex] = normalizeStageEntry(
        incoming,
        nextStages[matchIndex],
        matchIndex
      );
    } else {
      nextStages.push(
        normalizeStageEntry(incoming, undefined, nextStages.length)
      );
    }
  }

  return nextStages.sort(
    (a, b) => Number(a?.sequence ?? 0) - Number(b?.sequence ?? 0)
  );
};


const isPostgresOwiLocked = (
  pgRecord: Record<string, unknown> | null | undefined
): boolean => {
  if (!pgRecord) return false;

  if (pgRecord.isActive === false) {
    return true;
  }

  if (
    typeof pgRecord.status === "string" &&
    pgRecord.status.trim().toUpperCase() === "LOCKED"
  ) {
    return true;
  }

  return false;
};

export const updateOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const body = isPlainObject(req.body) ? req.body : {};
    const paramsObj = isPlainObject(req.params) ? req.params : {};
    const queryObj = isPlainObject(req.query) ? req.query : {};

    const pgInput = isPlainObject(body.postgresData)
      ? body.postgresData
      : isPlainObject(body.postgres)
        ? body.postgres
        : body;

    const mongoInput = isPlainObject(body.mongoData)
      ? body.mongoData
      : isPlainObject(body.mongo)
        ? body.mongo
        : body;

    const rawLookupId =
      paramsObj.id ??
      body.id ??
      body.postgresOwiId ??
      queryObj.postgresOwiId ??
      body.mongoId ??
      queryObj.mongoId ??
      body._id ??
      body.icnNo ??
      queryObj.icnNo ??
      body.skuId ??
      queryObj.skuId;

    const lookupId = typeof rawLookupId === "string" ? rawLookupId.trim() : "";

    if (!lookupId) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: provide 'id', 'postgresOwiId', 'mongoId', 'icnNo', or 'skuId' to identify the OWI record.",
      });
    }

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    // 1. Locate PostgreSQL record
    const pgOrConditions: Record<string, unknown>[] = [
      { id: lookupId },
      { mongoPayloadId: lookupId },
      { icnNo: lookupId },
      { skuId: lookupId },
    ];

    let pgRecord = await prisma.orderWorkingInstruction.findFirst({
      where: { OR: pgOrConditions as any },
      orderBy: [{ isActive: "desc" }, { version: "desc" }, { createdAt: "desc" }],
    });

    // 2. Locate MongoDB record
    const mongoOrConditions: Record<string, unknown>[] = [
      { postgresOwiId: lookupId },
      { mongoPayloadId: lookupId },
      { _id: lookupId },
      { icnNo: lookupId },
      { skuId: lookupId },
    ];

    if (ObjectId.isValid(lookupId)) {
      mongoOrConditions.push({ _id: new ObjectId(lookupId) });
    }

    let mongoDoc = await collection.findOne(
      { $or: mongoOrConditions },
      { sort: { isActive: -1, version: -1, createdAt: -1 } }
    );

    if (!pgRecord && mongoDoc?.postgresOwiId) {
      pgRecord = await prisma.orderWorkingInstruction.findUnique({
        where: { id: String(mongoDoc.postgresOwiId) },
      });
    }

    if (!mongoDoc && pgRecord) {
      const linkedFilters: Record<string, unknown>[] = [
        { postgresOwiId: pgRecord.id },
      ];
      if (pgRecord.mongoPayloadId) {
        linkedFilters.push({ mongoPayloadId: pgRecord.mongoPayloadId });
        linkedFilters.push({ _id: pgRecord.mongoPayloadId });
        if (ObjectId.isValid(pgRecord.mongoPayloadId)) {
          linkedFilters.push({ _id: new ObjectId(pgRecord.mongoPayloadId) });
        }
      }

      mongoDoc = await collection.findOne(
        { $or: linkedFilters },
        { sort: { isActive: -1, version: -1, createdAt: -1 } }
      );
    }

    if (!pgRecord && !mongoDoc) {
      return res.status(404).json({
        success: false,
        description: `No OWI record found for '${lookupId}'.`,
      });
    }

    // 2b. Block edits if the PostgreSQL OrderWorkingInstruction record is locked
    if (isPostgresOwiLocked(pgRecord as Record<string, unknown> | null)) {
      await LogOWIActivity(
        req,
        "UPDATE" as AuditActionType,
        `Blocked update on locked OWI '${lookupId}' (postgresOwiId=${pgRecord?.id ?? "none"})`,
        userId
      );

      return res.status(423).json({
        success: false,
        isLocked: true,
        postgresOwiId: pgRecord?.id ?? null,
        description:
          "OrderWorkingInstruction is locked and cannot be updated or edited.",
      });
    }

    // 3. Compute diff & update PostgreSQL ONLY if merchandiser/spec fields changed
    let postgresUpdated = false;
    let updatedPgRecord = pgRecord;
    const pgDiffFields: string[] = [];

    if (pgRecord) {
      const pgUpdateData: Record<string, unknown> = {};

      for (const field of PG_UPDATABLE_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(pgInput, field)) continue;

        let incomingVal: unknown = pgInput[field];
        if (incomingVal === undefined) continue;

        if (field === "approvedAt" && incomingVal !== null) {
          const parsedDate =
            incomingVal instanceof Date
              ? incomingVal
              : new Date(String(incomingVal));
          if (Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({
              success: false,
              description: "Invalid payload: 'approvedAt' must be a valid date.",
            });
          }
          incomingVal = parsedDate;
        }

        const currentVal = (pgRecord as Record<string, unknown>)[field];
        if (!isDeepEqual(currentVal, incomingVal)) {
          pgUpdateData[field] = incomingVal;
          pgDiffFields.push(field);
        }
      }

      if (pgDiffFields.length > 0) {
        pgUpdateData.updatedAt = new Date();
        updatedPgRecord = await prisma.orderWorkingInstruction.update({
          where: { id: pgRecord.id },
          data: pgUpdateData as any,
        });
        postgresUpdated = true;
      }
    }

    // 4. Compute diff & update MongoDB ONLY if document header or stages changed
    let mongoUpdated = false;
    let updatedMongoDoc = mongoDoc;
    const mongoDiffFields: string[] = [];

    if (mongoDoc) {
      const mongoSetData: Record<string, unknown> = {};

      for (const field of MONGO_HEADER_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(mongoInput, field)) continue;

        const incomingVal = mongoInput[field];
        if (incomingVal === undefined) continue;

        const normalizedVal =
          typeof incomingVal === "string" ? incomingVal.trim() : incomingVal;

        if (!isDeepEqual(mongoDoc[field], normalizedVal)) {
          mongoSetData[field] = normalizedVal;
          mongoDiffFields.push(field);
        }
      }

      const rawStagesInput = Array.isArray(body.stages)
        ? body.stages
        : Array.isArray(mongoInput.stages)
          ? mongoInput.stages
          : undefined;

      if (rawStagesInput !== undefined) {
        const validIncomingStages = rawStagesInput.filter(isPlainObject);
        const currentStages = Array.isArray(mongoDoc.stages)
          ? (mongoDoc.stages as Record<string, unknown>[])
          : [];
        const replaceAllStages = body.replaceAllStages === true;

        const nextStages = mergeStagesList(
          currentStages,
          validIncomingStages,
          replaceAllStages
        );

        if (!isDeepEqual(currentStages, nextStages)) {
          mongoSetData.stages = nextStages;
          mongoDiffFields.push("stages");
        }
      }

      if (mongoDiffFields.length > 0) {
        mongoSetData.updatedAt = new Date();
        await collection.updateOne(
          { _id: mongoDoc._id },
          { $set: mongoSetData }
        );
        updatedMongoDoc = await collection.findOne({ _id: mongoDoc._id });
        mongoUpdated = true;
      }
    }

    const anyUpdated = postgresUpdated || mongoUpdated;

    await LogOWIActivity(
      req,
      "UPDATE" as AuditActionType,
      anyUpdated
        ? `Updated OWI '${lookupId}' (postgresUpdated=${postgresUpdated} [${pgDiffFields.join(", ")}], mongoUpdated=${mongoUpdated} [${mongoDiffFields.join(", ")}])`
        : `Checked OWI '${lookupId}' for update — no changes detected in PostgreSQL or MongoDB`,
      userId
    );

    return res.status(200).json({
      success: true,
      updated: anyUpdated,
      postgresUpdated,
      mongoUpdated,
      changes: {
        postgresFields: pgDiffFields,
        mongoFields: mongoDiffFields,
      },
      description: anyUpdated
        ? "OWI record updated where changes were detected."
        : "No changes detected; neither PostgreSQL nor MongoDB was modified.",
      data: {
        postgresRecord: updatedPgRecord,
        mongoRecord: updatedMongoDoc,
      },
    });
  } catch (error: any) {
    console.error("Update OWI Error:", error);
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
      description: error?.message || "Failed to update OWI record.",
    });
  }
};

export const deleteOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    let icnNo =
      typeof source.icnNo === "string" && source.icnNo.trim()
        ? source.icnNo.trim()
        : undefined;

    const fallbackLookupId =
      typeof (source.id ?? source.postgresOwiId ?? source.mongoId ?? source._id) ===
      "string"
        ? String(
            source.id ?? source.postgresOwiId ?? source.mongoId ?? source._id
          ).trim()
        : undefined;

    // Resolve icnNo from Postgres or MongoDB if an ID was passed instead of icnNo directly
    if (!icnNo && fallbackLookupId) {
      const pgMatch = await prisma.orderWorkingInstruction.findFirst({
        where: {
          OR: [
            { id: fallbackLookupId },
            { mongoPayloadId: fallbackLookupId },
            { icnNo: fallbackLookupId },
          ],
        },
        select: { icnNo: true },
      });

      if (pgMatch?.icnNo) {
        icnNo = pgMatch.icnNo;
      } else {
        const mongoOrFilters: Record<string, unknown>[] = [
          { postgresOwiId: fallbackLookupId },
          { mongoPayloadId: fallbackLookupId },
          { _id: fallbackLookupId },
          { icnNo: fallbackLookupId },
        ];
        if (ObjectId.isValid(fallbackLookupId)) {
          mongoOrFilters.push({ _id: new ObjectId(fallbackLookupId) });
        }

        const mongoMatch = await collection.findOne({ $or: mongoOrFilters });
        if (typeof mongoMatch?.icnNo === "string" && mongoMatch.icnNo.trim()) {
          icnNo = mongoMatch.icnNo.trim();
        }
      }
    }

    if (!icnNo) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: provide 'icnNo' (or a matching record 'id') to delete the OWI record from PostgreSQL and MongoDB.",
      });
    }

    const [pgExisting, mongoExisting] = await Promise.all([
      prisma.orderWorkingInstruction.findMany({
        where: { icnNo },
      }),
      collection.find({ icnNo }).toArray(),
    ]);

    if (!pgExisting.length && !mongoExisting.length) {
      return res.status(404).json({
        success: false,
        description: `No OWI record found in PostgreSQL or MongoDB for icnNo '${icnNo}'.`,
      });
    }

    const [pgDeleteResult, mongoDeleteResult] = await Promise.all([
      prisma.orderWorkingInstruction.deleteMany({
        where: { icnNo },
      }),
      collection.deleteMany({ icnNo }),
    ]);

    await LogOWIActivity(
      req,
      "DELETE" as AuditActionType,
      `Deleted OWI records for icnNo='${icnNo}' (postgresDeleted=${pgDeleteResult.count}, mongoDeleted=${mongoDeleteResult.deletedCount})`,
      userId
    );

    return res.status(200).json({
      success: true,
      icnNo,
      description: `OWI record(s) for icnNo '${icnNo}' deleted from PostgreSQL and MongoDB.`,
      deleted: {
        postgresCount: pgDeleteResult.count,
        mongoCount: mongoDeleteResult.deletedCount,
      },
    });
  } catch (error: any) {
    console.error("Delete OWI Error:", error);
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
      description: error?.message || "Failed to delete OWI record.",
    });
  }
};


export const lockOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const rawLookupId =
      source.id ??
      source.postgresOwiId ??
      source.owiId ??
      source.mongoId ??
      source._id ??
      source.icnNo ??
      source.skuId;

    const lookupId = typeof rawLookupId === "string" ? rawLookupId.trim() : "";

    if (!lookupId) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: provide 'id', 'postgresOwiId', 'mongoId', 'icnNo', or 'skuId' to lock the OWI record.",
      });
    }

    const pgRecord = await prisma.orderWorkingInstruction.findFirst({
      where: {
        OR: [
          { id: lookupId },
          { mongoPayloadId: lookupId },
          { icnNo: lookupId },
          { skuId: lookupId },
        ] as any,
      },
      orderBy: [{ isActive: "desc" }, { version: "desc" }, { createdAt: "desc" }],
    });

    if (!pgRecord) {
      return res.status(404).json({
        success: false,
        description: `No PostgreSQL OrderWorkingInstruction found for '${lookupId}'.`,
      });
    }

    const updatedPgRecord = await prisma.orderWorkingInstruction.update({
      where: { id: pgRecord.id },
      data: {
        isActive: false,
        updatedAt: new Date(),
      },
    });

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    await collection.updateMany(
      {
        $or: [
          { postgresOwiId: pgRecord.id },
          ...(pgRecord.mongoPayloadId
            ? [{ mongoPayloadId: pgRecord.mongoPayloadId }]
            : []),
        ],
      },
      {
        $set: {
          isActive: false,
          updatedAt: new Date(),
        },
      }
    );

    await LogOWIActivity(
      req,
      "UPDATE" as AuditActionType,
      `Locked OWI record ${pgRecord.id} (icnNo=${pgRecord.icnNo}, skuId=${pgRecord.skuId}, version=${pgRecord.version}) by setting isActive=false`,
      userId
    );

    return res.status(200).json({
      success: true,
      description: `OWI record '${pgRecord.id}' locked (isActive set to false).`,
      postgresOwiId: pgRecord.id,
      isActive: updatedPgRecord.isActive,
      data: updatedPgRecord,
    });
  } catch (error: any) {
    console.error("Lock OWI Error:", error);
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
      description: error?.message || "Failed to lock OWI record.",
    });
  }
};



export const unlockOWI = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const source = {
      ...(isPlainObject(req.params) ? req.params : {}),
      ...(isPlainObject(req.query) ? req.query : {}),
      ...(isPlainObject(req.body) ? req.body : {}),
    };

    const rawLookupId =
      source.id ??
      source.postgresOwiId ??
      source.owiId ??
      source.mongoId ??
      source._id ??
      source.icnNo ??
      source.skuId;

    const lookupId = typeof rawLookupId === "string" ? rawLookupId.trim() : "";

    if (!lookupId) {
      return res.status(400).json({
        success: false,
        description:
          "Invalid payload: provide 'id', 'postgresOwiId', 'mongoId', 'icnNo', or 'skuId' to unlock the OWI record.",
      });
    }

    // 1. Find the previous PostgreSQL record
    const previousPgRecord = await prisma.orderWorkingInstruction.findFirst({
      where: {
        OR: [
          { id: lookupId },
          { mongoPayloadId: lookupId },
          { icnNo: lookupId },
          { skuId: lookupId },
        ] as any,
      },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    });

    const db = await getMongoDb();
    const collectionName =
      process.env.MONGODB_OWI_COLLECTION || "orderworkinginstructions";
    const collection = db.collection(collectionName);

    // 2. Check if a MongoDB stages/OWI record already exists for this record
    const mongoFilters: Record<string, unknown>[] = [];
    if (previousPgRecord) {
      mongoFilters.push({ postgresOwiId: previousPgRecord.id });
      if (previousPgRecord.mongoPayloadId) {
        mongoFilters.push({ mongoPayloadId: previousPgRecord.mongoPayloadId });
        mongoFilters.push({ _id: previousPgRecord.mongoPayloadId });
        if (ObjectId.isValid(previousPgRecord.mongoPayloadId)) {
          mongoFilters.push({ _id: new ObjectId(previousPgRecord.mongoPayloadId) });
        }
      }
      mongoFilters.push({
        icnNo: previousPgRecord.icnNo,
        skuId: previousPgRecord.skuId,
      });
    } else {
      mongoFilters.push(
        { postgresOwiId: lookupId },
        { mongoPayloadId: lookupId },
        { _id: lookupId },
        { icnNo: lookupId },
        { skuId: lookupId }
      );
      if (ObjectId.isValid(lookupId)) {
        mongoFilters.push({ _id: new ObjectId(lookupId) });
      }
    }

    const existingMongoDoc = await collection.findOne(
      { $or: mongoFilters },
      { sort: { version: -1, createdAt: -1 } }
    );

    if (!previousPgRecord && !existingMongoDoc) {
      return res.status(404).json({
        success: false,
        description: `No OWI record found in PostgreSQL or MongoDB for '${lookupId}'.`,
      });
    }

    // If only a MongoDB doc was found without a Postgres row, fall back to a matching Postgres row by icnNo/skuId
    const basePg =
      previousPgRecord ??
      (existingMongoDoc?.icnNo
        ? await prisma.orderWorkingInstruction.findFirst({
            where: {
              icnNo: String(existingMongoDoc.icnNo),
              ...(existingMongoDoc.skuId
                ? { skuId: String(existingMongoDoc.skuId) }
                : {}),
            },
            orderBy: [{ version: "desc" }, { createdAt: "desc" }],
          })
        : null);

    if (!basePg) {
      return res.status(404).json({
        success: false,
        description: `No base PostgreSQL OrderWorkingInstruction found to clone for '${lookupId}'.`,
      });
    }

    // 3. Increment version by 1 (and stay above any existing version for icnNo + skuId)
    const highestVersionRow = await prisma.orderWorkingInstruction.findFirst({
      where: {
        icnNo: basePg.icnNo,
        skuId: basePg.skuId,
      },
      orderBy: { version: "desc" },
      select: { version: true },
    });

    const nextVersion =
      Math.max(basePg.version ?? 1, highestVersionRow?.version ?? 1) + 1;

    // 4. Reuse existing MongoDB record ID if present
    const existingMongoId = existingMongoDoc
      ? String(existingMongoDoc._id)
      : basePg.mongoPayloadId || "";

    // 5. Create new PostgreSQL record with previous record's data, incremented version, and isActive: true
    const newPgRecord = await prisma.orderWorkingInstruction.create({
      data: {
        icnNo:
          typeof source.icnNo === "string" && source.icnNo.trim()
            ? source.icnNo.trim()
            : basePg.icnNo,
        atxScIon:
          source.atxScIon !== undefined
            ? typeof source.atxScIon === "string"
              ? source.atxScIon.trim() || null
              : null
            : basePg.atxScIon,
        skuId:
          typeof source.skuId === "string" && source.skuId.trim()
            ? source.skuId.trim()
            : basePg.skuId,
        orderBomId:
          source.orderBomId !== undefined
            ? (source.orderBomId as string | null)
            : basePg.orderBomId,
        productFamily:
          source.productFamily !== undefined
            ? (source.productFamily as string | null)
            : basePg.productFamily,
        construction:
          source.construction !== undefined
            ? (source.construction as string | null)
            : basePg.construction,
        composition:
          source.composition !== undefined
            ? (source.composition as string | null)
            : basePg.composition,
        gsmOrWeight:
          source.gsmOrWeight !== undefined
            ? (source.gsmOrWeight as string | null)
            : basePg.gsmOrWeight,
        dimensions:
          source.dimensions !== undefined
            ? (source.dimensions as string | null)
            : basePg.dimensions,
        shadeOrColour:
          source.shadeOrColour !== undefined
            ? (source.shadeOrColour as string | null)
            : basePg.shadeOrColour,
        finish:
          source.finish !== undefined
            ? (source.finish as string | null)
            : basePg.finish,
        packingSpec:
          source.packingSpec !== undefined
            ? (source.packingSpec as string | null)
            : basePg.packingSpec,
        version: nextVersion,
        status: basePg.status,
        mongoPayloadId: existingMongoId,
        revisionReason:
          typeof source.revisionReason === "string" &&
          source.revisionReason.trim()
            ? source.revisionReason.trim()
            : basePg.revisionReason ??
              `Unlocked from v${basePg.version} (${basePg.id})`,
        createdById: userId,
        approvedById: basePg.approvedById,
        approvedAt: basePg.approvedAt,
        isActive: true,
      },
    });

    // Replace postgresOwiId on the existing MongoDB record with the new PostgreSQL record ID
    let updatedMongoDoc = existingMongoDoc;
    if (existingMongoDoc) {
      const mongoSet: Record<string, unknown> = {
        postgresOwiId: newPgRecord.id,
        version: nextVersion,
        isActive: true,
        updatedAt: new Date(),
      };

      if ("mongoPayloadId" in existingMongoDoc) {
        mongoSet.mongoPayloadId = existingMongoId;
      }

      await collection.updateOne(
        { _id: existingMongoDoc._id },
        { $set: mongoSet }
      );
      updatedMongoDoc = await collection.findOne({ _id: existingMongoDoc._id });
    }

    await LogOWIActivity(
      req,
      "CREATE" as AuditActionType,
      `Unlocked OWI from v${basePg.version} (${basePg.id}) to new v${nextVersion} (${newPgRecord.id}) with isActive=true; updated mongoId=${existingMongoId || "none"} postgresOwiId=${newPgRecord.id}`,
      userId
    );

    return res.status(201).json({
      success: true,
      description: `OWI unlocked as version ${nextVersion} with isActive=true.`,
      previousPostgresOwiId: basePg.id,
      previousVersion: basePg.version,
      postgresOwiId: newPgRecord.id,
      mongoId: existingMongoId || null,
      version: nextVersion,
      isActive: true,
      data: {
        postgresRecord: newPgRecord,
        mongoRecord: updatedMongoDoc ?? null,
      },
    });
  } catch (error: any) {
    console.error("Unlock OWI Error:", error);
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
      description: error?.message || "Failed to unlock OWI record.",
    });
  }
};