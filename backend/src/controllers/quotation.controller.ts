import type { Request } from "express";
import { actor } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { idParams } from "../validators/common.validator.js";
import * as input from "../validators/quotation.validator.js";
import * as quotation from "../services/quotation.service.js";

function context(req: Request) {
  return { actorId: actor(req).id, requestId: req.correlationId };
}

export const create = asyncHandler(async (req, res) => {
  const { id } = idParams.parse(req.params);
  const result = await quotation.createQuotation(id, input.createQuotationInput.parse(req.body), context(req));
  res.status(201).json(new ApiResponse(201, result, "Quotation draft created"));
});

export const list = asyncHandler(async (req, res) => {
  const { id } = idParams.parse(req.params);
  const result = await quotation.listQuotations(id, input.quotationQuery.parse(req.query), context(req));
  res.json(new ApiResponse(200, result.data, "Quotations retrieved", result.meta));
});

export const get = asyncHandler(async (req, res) => {
  const params = input.quotationParams.parse(req.params);
  const result = await quotation.getQuotation(params.id, params.quotationId, context(req));
  res.json(new ApiResponse(200, result, "Quotation retrieved"));
});

export const versions = asyncHandler(async (req, res) => {
  const params = input.quotationParams.parse(req.params);
  const result = await quotation.listQuotationVersions(params.id, params.quotationId, input.quotationQuery.parse(req.query), context(req));
  res.json(new ApiResponse(200, result.data, "Quotation versions retrieved", result.meta));
});

export const getVersion = asyncHandler(async (req, res) => {
  const params = input.quotationVersionParams.parse(req.params);
  const result = await quotation.getQuotationVersion(params.id, params.quotationId, params.versionId, context(req));
  res.json(new ApiResponse(200, result, "Quotation version retrieved; approval and issue remain controlled"));
});

export const update = asyncHandler(async (req, res) => {
  const params = input.quotationVersionParams.parse(req.params);
  const result = await quotation.updateQuotationVersion(params.id, params.quotationId, params.versionId, input.updateQuotationInput.parse(req.body), context(req));
  res.json(new ApiResponse(200, result, "Quotation draft updated"));
});

export const revise = asyncHandler(async (req, res) => {
  const params = input.quotationVersionParams.parse(req.params);
  const result = await quotation.reviseQuotationVersion(params.id, params.quotationId, params.versionId, input.reviseQuotationInput.parse(req.body), context(req));
  res.status(201).json(new ApiResponse(201, result, "Controlled quotation revision created"));
});

export const submit = asyncHandler(async (req, res) => {
  const params = input.quotationVersionParams.parse(req.params);
  const result = await quotation.submitQuotationForApproval(params.id, params.quotationId, params.versionId, input.submitQuotationInput.parse(req.body), context(req));
  res.json(new ApiResponse(200, result, "Quotation approval request recorded"));
});

export const issue = asyncHandler(async (req, res) => {
  const params = input.quotationVersionParams.parse(req.params);
  const result = await quotation.issueQuotation(params.id, params.quotationId, params.versionId, input.issueQuotationInput.parse(req.body), context(req));
  res.json(new ApiResponse(200, result, "Quotation issued"));
});

export const negotiate = asyncHandler(async (req, res) => {
  const params = input.quotationVersionParams.parse(req.params);
  const result = await quotation.recordNegotiation(params.id, params.quotationId, params.versionId, input.negotiationInput.parse(req.body), context(req));
  res.json(new ApiResponse(200, result, "Quotation negotiation entry recorded"));
});

export const outcome = asyncHandler(async (req, res) => {
  const params = input.quotationVersionParams.parse(req.params);
  const result = await quotation.recordCustomerOutcome(params.id, params.quotationId, params.versionId, input.outcomeInput.parse(req.body), context(req));
  res.json(new ApiResponse(200, result, "Customer quotation outcome recorded"));
});
