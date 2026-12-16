import type { Request } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { actor } from "../middleware/auth.middleware.js";
import * as input from "../validators/purchase-order.validator.js";
import * as orders from "../services/purchase-order.service.js";
function context(req: Request) { const user = actor(req); return { actorId: user.id, role: user.role, requestId: req.correlationId }; }

export const register = asyncHandler(async (req, res) => res.status(201).json(new ApiResponse(201, await orders.registerPo(input.registerPoInput.parse(req.body), context(req)), "Purchase order receipt registered")));
export const list = asyncHandler(async (req, res) => { const parsed = input.poQuery.parse(req.query); const result = await orders.listPos(parsed, context(req), parsed.status); res.json(new ApiResponse(200, result.data, "Purchase orders retrieved", result.meta)); });
export const get = asyncHandler(async (req, res) => { const { poId } = input.poParams.parse(req.params); res.json(new ApiResponse(200, await orders.getPo(poId, context(req)), "Purchase order retrieved")); });
export const amend = asyncHandler(async (req, res) => { const { poId } = input.poParams.parse(req.params); res.status(201).json(new ApiResponse(201, await orders.amendPo(poId, input.amendPoInput.parse(req.body), context(req)), "PO amendment revision registered")); });
export const verify = asyncHandler(async (req, res) => { const { poId, revisionId } = input.revisionParams.parse(req.params); res.json(new ApiResponse(200, await orders.verifyPoRevision(poId, revisionId, input.verificationInput.parse(req.body), context(req)), "Departmental PO verification recorded")); });
export const discrepancy = asyncHandler(async (req, res) => { const { poId, revisionId } = input.revisionParams.parse(req.params); const body = input.discrepancyInput.parse(req.body); res.status(201).json(new ApiResponse(201, await orders.createPoDiscrepancy(poId, revisionId, body.lineId, body.category, body.description, context(req)), "PO discrepancy recorded")); });
export const customerQuery = asyncHandler(async (req, res) => { const params = input.revisionParams.extend({ discrepancyId: input.poParams.shape.poId }).parse(req.params); const body = input.customerQueryInput.parse(req.body); res.json(new ApiResponse(200, await orders.sendPoCustomerQuery(params.poId, params.revisionId, params.discrepancyId, body.question, context(req)), "Customer clarification query recorded")); });
export const customerResponse = asyncHandler(async (req, res) => { const params = input.revisionParams.extend({ discrepancyId: input.poParams.shape.poId }).parse(req.params); const body = input.customerResponseInput.parse(req.body); res.json(new ApiResponse(200, await orders.recordPoCustomerResponse(params.poId, params.revisionId, params.discrepancyId, body.responseReference, body.resolution, context(req)), "Customer clarification response recorded")); });
export const approve = asyncHandler(async (req, res) => { const { poId, revisionId } = input.revisionParams.parse(req.params); const body = input.managementApprovalInput.parse(req.body); res.json(new ApiResponse(200, await orders.approvePo(poId, revisionId, body.reason, body.releaseConditions, context(req)), "PO verified for Sales Contract and Payment Clearance readiness")); });
