import type { Request } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { actor } from "../middleware/auth.middleware.js";
import * as input from "../validators/sdar.validator.js";
import * as sdar from "../services/sdar.service.js";

function context(req: Request) {
  const user = actor(req);
  return { actorId: user.id, role: user.role, requestId: req.correlationId };
}
export const create = asyncHandler(async (req, res) => {
  const { inquiryId } = input.sdarParams.pick({ inquiryId: true }).parse(req.params);
  const result = await sdar.createSdar(inquiryId, input.createSdarInput.parse(req.body), context(req));
  res.status(201).json(new ApiResponse(201, result, "Sample development request created"));
});
export const list = asyncHandler(async (req, res) => {
  const { inquiryId } = input.sdarParams.pick({ inquiryId: true }).parse(req.params);
  const result = await sdar.listSdars(inquiryId, input.sdarQuery.parse(req.query), context(req));
  res.json(new ApiResponse(200, result.data, "Sample development requests retrieved", result.meta));
});
export const get = asyncHandler(async (req, res) => {
  const params = input.sdarParams.parse(req.params);
  res.json(new ApiResponse(200, await sdar.getSdar(params.inquiryId, params.requestId, context(req)), "Sample development request retrieved"));
});
export const update = asyncHandler(async (req, res) => {
  const params = input.sdarVersionParams.parse(req.params);
  res.json(new ApiResponse(200, await sdar.updateSdar(params.inquiryId, params.requestId, input.updateSdarInput.parse(req.body), context(req)), "Sample development draft updated"));
});
export const productionInputs = asyncHandler(async (req, res) => {
  const params = input.sdarVersionParams.parse(req.params);
  const body = input.productionInputsInput.parse(req.body);
  res.json(new ApiResponse(200, await sdar.recordProductionInputs(params.inquiryId, params.requestId, body.expectedVersion, body.productionInputs, context(req)), "Production inputs recorded"));
});
export const submit = asyncHandler(async (req, res) => {
  const params = input.sdarVersionParams.parse(req.params);
  const body = input.transitionReasonInput.parse(req.body);
  res.json(new ApiResponse(200, await sdar.submitSdar(params.inquiryId, params.requestId, body.expectedVersion, context(req)), "SDAR submitted for Management authorization"));
});
export const decision = asyncHandler(async (req, res) => {
  const params = input.sdarVersionParams.parse(req.params);
  const body = input.decisionInput.parse(req.body);
  res.json(new ApiResponse(200, await sdar.decideSdar(params.inquiryId, params.requestId, body.expectedVersion, body.decision, body.reason, context(req)), "Management decision recorded"));
});
export const revise = asyncHandler(async (req, res) => {
  const params = input.sdarVersionParams.parse(req.params);
  const body = input.reviseSdarInput.parse(req.body);
  res.status(201).json(new ApiResponse(201, await sdar.reviseSdar(params.inquiryId, params.requestId, body.expectedVersion, body.reason, context(req)), "New SDAR revision created"));
});
export const hold = asyncHandler(async (req, res) => {
  const params = input.sdarVersionParams.parse(req.params);
  const body = input.transitionReasonInput.parse(req.body);
  res.json(new ApiResponse(200, await sdar.transitionSdar(params.inquiryId, params.requestId, body.expectedVersion, "ON_HOLD", body.reason, context(req)), "SDAR placed on hold"));
});
export const cancel = asyncHandler(async (req, res) => {
  const params = input.sdarVersionParams.parse(req.params);
  const body = input.transitionReasonInput.parse(req.body);
  res.json(new ApiResponse(200, await sdar.transitionSdar(params.inquiryId, params.requestId, body.expectedVersion, "CANCELLED", body.reason, context(req)), "SDAR cancelled"));
});
