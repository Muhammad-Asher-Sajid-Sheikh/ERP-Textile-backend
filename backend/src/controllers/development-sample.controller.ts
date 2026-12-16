import type { Request } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { actor } from "../middleware/auth.middleware.js";
import * as input from "../validators/development-sample.validator.js";
import * as samples from "../services/development-sample.service.js";
function context(req: Request) { const user = actor(req); return { actorId: user.id, role: user.role, requestId: req.correlationId }; }

export const create = asyncHandler(async (req, res) => {
  const params = input.sampleVersionParams.parse(req.params);
  res.status(201).json(new ApiResponse(201, await samples.createSample(params.inquiryId, params.versionId, input.createSampleInput.parse(req.body), context(req)), "Sample production record created"));
});
export const list = asyncHandler(async (req, res) => {
  const { inquiryId } = input.sampleParams.pick({ inquiryId: true }).parse(req.params);
  res.json(new ApiResponse(200, await samples.listSamples(inquiryId), "Sample records retrieved"));
});
export const start = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  res.json(new ApiResponse(200, await samples.startSample(params.inquiryId, params.sampleId, context(req)), "Sample production started"));
});
export const material = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  res.status(201).json(new ApiResponse(201, await samples.recordMaterial(params.inquiryId, params.sampleId, input.materialTransactionInput.parse(req.body), context(req)), "Material transaction recorded"));
});
export const complete = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  const body = input.completionInput.parse(req.body);
  res.json(new ApiResponse(200, await samples.completeSample(params.inquiryId, params.sampleId, body.route, body.productionNotes, body.rejectedQuantity, context(req)), "Sample production completed"));
});
export const costReview = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  const phase = req.params.phase;
  if (phase !== "initial" && phase !== "final") throw new Error("Invalid cost review phase");
  res.json(new ApiResponse(200, await samples.recordCostReview(params.inquiryId, params.sampleId, phase.toUpperCase() as "INITIAL" | "FINAL", input.costReviewInput.parse(req.body), context(req)), "Sample cost review recorded"));
});
export const validate = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  const body = input.validationInput.parse(req.body);
  res.json(new ApiResponse(200, await samples.recordValidation(params.inquiryId, params.sampleId, body.outcome, body.technicalDifferences, body.notes, context(req)), "Internal sample validation recorded"));
});
export const retain = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  res.json(new ApiResponse(200, await samples.retainCounterSample(params.inquiryId, params.sampleId, input.counterSampleInput.parse(req.body), context(req)), "Counter-sample retention recorded"));
});
export const qaRelease = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  const body = input.qaReleaseInput.parse(req.body);
  res.json(new ApiResponse(200, await samples.qaRelease(params.inquiryId, params.sampleId, body.physicalSampleId, body.sampleRevision, body.reason, context(req)), "Management QA release recorded"));
});
export const dispatch = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  res.json(new ApiResponse(200, await samples.dispatchSample(params.inquiryId, params.sampleId, input.dispatchInput.parse(req.body), context(req)), "Sample dispatch recorded"));
});
export const response = asyncHandler(async (req, res) => {
  const params = input.sampleParams.parse(req.params);
  res.json(new ApiResponse(200, await samples.recordCustomerResponse(params.inquiryId, params.sampleId, input.customerResponseInput.parse(req.body), context(req)), "Customer sample response recorded"));
});
