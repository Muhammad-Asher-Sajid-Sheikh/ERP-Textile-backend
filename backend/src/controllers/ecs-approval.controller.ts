import type { Request } from "express";
import { actor } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { idParams } from "../validators/common.validator.js";
import * as input from "../validators/ecs-approval.validator.js";
import * as approval from "../services/ecs-approval.service.js";

function context(req: Request) {
  return { actorId: actor(req).id, requestId: req.correlationId };
}

export const request = asyncHandler(async (req, res) => {
  const params = input.ecsApprovalParams.parse(req.params);
  const result = await approval.requestApproval(
    params.id,
    params.ecsId,
    params.versionId,
    input.requestApprovalInput.parse(req.body),
    context(req),
  );
  res.status(201).json(new ApiResponse(201, result, "ECS commercial approval requested"));
});

export const getForVersion = asyncHandler(async (req, res) => {
  const params = input.ecsApprovalParams.parse(req.params);
  const result = await approval.getVersionApproval(
    params.id,
    params.ecsId,
    params.versionId,
    context(req),
  );
  res.json(new ApiResponse(200, result, "ECS commercial approval retrieved"));
});

export const history = asyncHandler(async (req, res) => {
  const params = input.ecsApprovalParams.parse(req.params);
  const page = input.approvalPageQuery.pick({ page: true, pageSize: true }).parse(req.query);
  const result = await approval.approvalHistory(
    params.id,
    params.ecsId,
    params.versionId,
    page,
    context(req),
  );
  res.json(new ApiResponse(200, result.data, "ECS commercial approval history retrieved", result.meta));
});

export const managementList = asyncHandler(async (req, res) => {
  const { id } = idParams.parse(req.params);
  const query = input.approvalPageQuery.parse(req.query);
  const result = await approval.listManagementApprovals(id, query, query.status, context(req));
  res.json(new ApiResponse(200, result.data, "Commercial approval requests retrieved", result.meta));
});

export const managementGet = asyncHandler(async (req, res) => {
  const { id, approvalId } = input.managementApprovalParams.parse(req.params);
  const result = await approval.getManagementApproval(id, approvalId, context(req));
  res.json(new ApiResponse(200, result, "Commercial approval request retrieved"));
});

export const decide = asyncHandler(async (req, res) => {
  const { id, approvalId } = input.managementApprovalParams.parse(req.params);
  const result = await approval.recordDecision(
    id,
    approvalId,
    input.approvalDecisionInput.parse(req.body),
    context(req),
  );
  res.json(new ApiResponse(200, result, "Commercial approval decision recorded"));
});
