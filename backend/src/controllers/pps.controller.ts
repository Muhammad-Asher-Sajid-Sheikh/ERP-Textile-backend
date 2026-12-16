import type { Request } from "express";
import { actor } from "../middleware/auth.middleware.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as input from "../validators/pps.validator.js";
import * as pps from "../services/pps.service.js";

function context(req: Request) {
  const user = actor(req);
  return { actorId: user.id, role: user.role, requestId: req.correlationId };
}

export const create = asyncHandler(async (req, res) => {
  const result = await pps.createPps(input.createPpsInput.parse(req.body), context(req));
  res.status(201).json(new ApiResponse(201, result, "Pre-production sample registered"));
});
export const list = asyncHandler(async (req, res) => {
  const query = input.ppsQuery.parse(req.query);
  res.json(new ApiResponse(200, await pps.listPps(query.icnNo), "Pre-production samples retrieved"));
});
export const get = asyncHandler(async (req, res) => {
  const { id } = input.ppsParams.parse(req.params);
  res.json(new ApiResponse(200, await pps.getPps(id), "Pre-production sample retrieved"));
});
export const qc = asyncHandler(async (req, res) => {
  const { id } = input.ppsParams.parse(req.params);
  const body = input.qcInput.parse(req.body);
  res.json(new ApiResponse(200, await pps.recordPpsQc(id, body.result, body.notes, context(req)), "PPS internal QC recorded"));
});
export const retain = asyncHandler(async (req, res) => {
  const { id } = input.ppsParams.parse(req.params);
  res.status(201).json(new ApiResponse(201, await pps.retainPps(id, input.retentionInput.parse(req.body), context(req)), "PPS counter-sample retained"));
});
