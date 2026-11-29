import {
  PrismaClient,
  AuditActionType,
  StoreInventoryStatus,
  StoreCustodianType,
} from "../../generated/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import "dotenv/config";
import { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { createAuditLog } from "../../utils/Audit.js";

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

const getParamId = (req: Request): string => {
  const { id } = req.params;
  if (typeof id !== "string" || !id.trim()) {
    throw new Error("Invalid record ID");
  }
  return id.trim();
};

const isValidStatus = (value: unknown): value is StoreInventoryStatus => {
  return (
    typeof value === "string" &&
    Object.values(StoreInventoryStatus).includes(
      value as StoreInventoryStatus
    )
  );
};

const isValidCustodianType = (value: unknown): value is StoreCustodianType => {
  return (
    typeof value === "string" &&
    Object.values(StoreCustodianType).includes(value as StoreCustodianType)
  );
};

const logStoreActivity = async (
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
    console.error("Store audit logging failed:", error);
  }
};

// ==========================================
// 1. CREATE STORE RECORD
// ==========================================

export const createStoreItem = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const {
      icnNo,
      materialType,
      itemName,
      specification,
      uom,
      quantity,
      status,
      location,
      custodianType,
      custodianId,
      challanRefId,
      remarks,
    } = req.body;

    if (!materialType || quantity === undefined) {
      return res.status(400).json({
        success: false,
        message: "materialType and quantity are required",
      });
    }

    const parsedQuantity = Number(quantity);
    if (Number.isNaN(parsedQuantity) || parsedQuantity < 0) {
      return res.status(400).json({
        success: false,
        message: "quantity must be a valid non-negative number",
      });
    }

    if (status !== undefined && !isValidStatus(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values: ${Object.values(
          StoreInventoryStatus
        ).join(", ")}`,
      });
    }

    if (custodianType !== undefined && !isValidCustodianType(custodianType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid custodianType. Allowed values: ${Object.values(
          StoreCustodianType
        ).join(", ")}`,
      });
    }

    const storeItem = await prisma.store.create({
      data: {
        ...(icnNo !== undefined && {
          icnNo: icnNo ? String(icnNo).trim() : null,
        }),
        materialType: String(materialType).trim(),
        ...(itemName !== undefined && { itemName }),
        ...(specification !== undefined && { specification }),
        ...(uom !== undefined && { uom: String(uom).trim() }),
        quantity: parsedQuantity,
        ...(status !== undefined && { status }),
        ...(location !== undefined && { location }),
        ...(custodianType !== undefined && { custodianType }),
        ...(custodianId !== undefined && { custodianId }),
        ...(challanRefId !== undefined && { challanRefId }),
        ...(remarks !== undefined && { remarks }),
        createdBy: userId,
      },
    });

    await logStoreActivity(
      req,
      "CREATE" as AuditActionType,
      `Created store record ${storeItem.id} (${storeItem.materialType}, qty: ${storeItem.quantity})`,
      userId
    );

    return res.status(201).json({
      success: true,
      message: "Store record created successfully",
      data: storeItem,
    });
  } catch (error: any) {
    console.error("Create Store Item Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to create store record",
    });
  }
};

// ==========================================
// 2. GET ALL STORE RECORDS
// ==========================================

export const getAllStoreItems = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);

    const { icnNo, materialType, status, custodianType } = req.query;

    if (status !== undefined && !isValidStatus(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status filter. Allowed values: ${Object.values(
          StoreInventoryStatus
        ).join(", ")}`,
      });
    }

    if (custodianType !== undefined && !isValidCustodianType(custodianType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid custodianType filter. Allowed values: ${Object.values(
          StoreCustodianType
        ).join(", ")}`,
      });
    }

    const where: any = {};
    if (typeof icnNo === "string" && icnNo.trim()) {
      where.icnNo = icnNo.trim();
    }
    if (typeof materialType === "string" && materialType.trim()) {
      where.materialType = materialType.trim();
    }
    if (status !== undefined) {
      where.status = status;
    }
    if (custodianType !== undefined) {
      where.custodianType = custodianType;
    }

    const storeItems = await prisma.store.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });

    await logStoreActivity(
      req,
      "READ" as AuditActionType,
      "Retrieved all store inventory records",
      userId
    );

    return res.status(200).json({
      success: true,
      count: storeItems.length,
      data: storeItems,
    });
  } catch (error: any) {
    console.error("Get All Store Items Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to retrieve store records",
    });
  }
};

// ==========================================
// 3. GET STORE RECORD BY ID (READ BY ID)
// ==========================================

export const getStoreItemById = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);
    const id = getParamId(req);

    const storeItem = await prisma.store.findUnique({
      where: { id },
    });

    if (!storeItem) {
      return res.status(404).json({
        success: false,
        message: "Store record not found",
      });
    }

    await logStoreActivity(
      req,
      "READ" as AuditActionType,
      `Retrieved store record ${id}`,
      userId
    );

    return res.status(200).json({
      success: true,
      data: storeItem,
    });
  } catch (error: any) {
    console.error("Get Store Item By ID Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to retrieve store record",
    });
  }
};

// ==========================================
// 4. UPDATE STORE RECORD
// ==========================================

export const updateStoreItem = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);
    const id = getParamId(req);

    const {
      icnNo,
      materialType,
      itemName,
      specification,
      uom,
      quantity,
      status,
      location,
      custodianType,
      custodianId,
      challanRefId,
      remarks,
    } = req.body;

    const existingItem = await prisma.store.findUnique({
      where: { id },
    });

    if (!existingItem) {
      return res.status(404).json({
        success: false,
        message: "Store record not found",
      });
    }

    if (status !== undefined && !isValidStatus(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values: ${Object.values(
          StoreInventoryStatus
        ).join(", ")}`,
      });
    }

    if (custodianType !== undefined && !isValidCustodianType(custodianType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid custodianType. Allowed values: ${Object.values(
          StoreCustodianType
        ).join(", ")}`,
      });
    }

    const updateData: any = {
      updatedBy: userId,
    };

    if (icnNo !== undefined) {
      updateData.icnNo = icnNo ? String(icnNo).trim() : null;
    }
    if (materialType !== undefined) {
      updateData.materialType = String(materialType).trim();
    }
    if (itemName !== undefined) updateData.itemName = itemName;
    if (specification !== undefined) updateData.specification = specification;
    if (uom !== undefined) updateData.uom = String(uom).trim();
    if (quantity !== undefined) {
      const parsedQuantity = Number(quantity);
      if (Number.isNaN(parsedQuantity) || parsedQuantity < 0) {
        return res.status(400).json({
          success: false,
          message: "quantity must be a valid non-negative number",
        });
      }
      updateData.quantity = parsedQuantity;
    }
    if (status !== undefined) updateData.status = status;
    if (location !== undefined) updateData.location = location;
    if (custodianType !== undefined) updateData.custodianType = custodianType;
    if (custodianId !== undefined) updateData.custodianId = custodianId;
    if (challanRefId !== undefined) updateData.challanRefId = challanRefId;
    if (remarks !== undefined) updateData.remarks = remarks;

    const updatedItem = await prisma.store.update({
      where: { id },
      data: updateData,
    });

    await logStoreActivity(
      req,
      "UPDATE" as AuditActionType,
      `Updated store record ${id} (status: ${updatedItem.status}, qty: ${updatedItem.quantity})`,
      userId
    );

    return res.status(200).json({
      success: true,
      message: "Store record updated successfully",
      data: updatedItem,
    });
  } catch (error: any) {
    console.error("Update Store Item Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to update store record",
    });
  }
};

// ==========================================
// 5. DELETE STORE RECORD
// ==========================================

export const deleteStoreItem = async (req: Request, res: Response) => {
  try {
    const accessToken = getAccessToken(req);
    const userId = getUserId(accessToken);
    const id = getParamId(req);

    const existingItem = await prisma.store.findUnique({
      where: { id },
    });

    if (!existingItem) {
      return res.status(404).json({
        success: false,
        message: "Store record not found",
      });
    }

    await prisma.store.delete({
      where: { id },
    });

    await logStoreActivity(
      req,
      "DELETE" as AuditActionType,
      `Deleted store record ${id} (${existingItem.materialType})`,
      userId
    );

    return res.status(200).json({
      success: true,
      message: "Store record deleted successfully",
    });
  } catch (error: any) {
    console.error("Delete Store Item Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to delete store record",
    });
  }
};