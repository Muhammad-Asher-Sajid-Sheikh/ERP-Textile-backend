import type { Request } from "express";
import { actor } from "../middleware/auth.middleware.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as input from "../validators/erp-order.validator.js";
import * as orders from "../services/erp-order.service.js";
function context(req: Request) { const user = actor(req); return { actorId: user.id, role: user.role, department: user.department, requestId: req.correlationId }; }
export const createDraft = asyncHandler(async (req, res) => { const salesContractId = input.orderParams.shape.orderId.parse(req.params.salesContractId); res.status(201).json(new ApiResponse(201, await orders.createOrderDraft(salesContractId, input.createOrderInput.parse(req.body), context(req)), "WF-12 order activation draft created")); });
export const list = asyncHandler(async (req, res) => res.json(new ApiResponse(200, await orders.listOrders(context(req)), "ERP orders retrieved")));
export const get = asyncHandler(async (req, res) => { const { orderId } = input.orderParams.parse(req.params); res.json(new ApiResponse(200, await orders.getOrder(orderId, context(req)), "ERP order retrieved")); });
export const activate = asyncHandler(async (req, res) => { const { orderId } = input.orderParams.parse(req.params); const body = input.activationInput.parse(req.body); res.json(new ApiResponse(200, await orders.activateOrder(orderId, body.expectedRevision, body.reason, body.evidence, context(req)), "ERP order activated; bulk production remains blocked")); });
export const configureSequence = asyncHandler(async (req, res) => res.json(new ApiResponse(200, await orders.configureBbtIcnSequence(input.sequenceInput.parse(req.body), context(req)), "BBTI-only ICN sequence configured")));
