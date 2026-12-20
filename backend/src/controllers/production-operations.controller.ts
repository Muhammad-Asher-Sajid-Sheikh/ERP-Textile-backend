import type { Request } from "express";
import { actor } from "../middleware/auth.middleware.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as input from "../validators/production-operations.validator.js";
import * as ops from "../services/production-operations.service.js";
function context(req: Request) { const user = actor(req); return { actorId: user.id, role: user.role, requestId: req.correlationId }; }
export const dashboard = asyncHandler(async (req, res) => res.json(new ApiResponse(200, await ops.dashboard(input.lineQuery.parse(req.query)), "Production operations dashboard retrieved")));
export const schedule = asyncHandler(async (req, res) => { const lineId = input.lineQuery.parse({ erpOrderLineId: req.params.lineId }).erpOrderLineId!; res.status(201).json(new ApiResponse(201, await ops.createSchedule(lineId, input.scheduleInput.parse(req.body), context(req)), "Production schedule created")); });
export const transaction = asyncHandler(async (req, res) => { const lineId = input.lineQuery.parse({ erpOrderLineId: req.params.lineId }).erpOrderLineId!; res.status(201).json(new ApiResponse(201, await ops.recordStageTransaction(lineId, input.stageTransactionInput.parse(req.body), context(req)), "Production stage transaction recorded")); });
export const movement = asyncHandler(async (req, res) => { const lineId = input.lineQuery.parse({ erpOrderLineId: req.params.lineId }).erpOrderLineId!; res.status(201).json(new ApiResponse(201, await ops.recordProcessorMovement(lineId, input.processorMovementInput.parse(req.body), context(req)), "Processor material movement recorded")); });
export const reconcile = asyncHandler(async (req, res) => { const lineId = input.lineQuery.parse({ erpOrderLineId: req.params.lineId }).erpOrderLineId!; res.status(201).json(new ApiResponse(201, await ops.reconcileProcessor(lineId, input.reconciliationInput.parse(req.body), context(req)), "Processor balance reconciliation recorded")); });
