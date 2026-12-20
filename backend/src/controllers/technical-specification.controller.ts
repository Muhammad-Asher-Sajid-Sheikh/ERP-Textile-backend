import type { Request } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { actor } from "../middleware/auth.middleware.js";
import * as input from "../validators/technical-specification.validator.js";
import * as specifications from "../services/technical-specification.service.js";

function context(req: Request) {
  return { actorId: actor(req).id, requestId: req.correlationId };
}
export const create = asyncHandler(async (req, res) => {
  const body = input.createSnapshotInput.parse(req.body);
  const result = await specifications.createTechnicalSnapshot(body, context(req));
  res.status(201).json(new ApiResponse(201, result, "Technical specification snapshot created"));
});
export const get = asyncHandler(async (req, res) => {
  const { id } = input.snapshotIdParams.parse(req.params);
  res.json(new ApiResponse(200, await specifications.getTechnicalSnapshot(id), "Technical specification snapshot retrieved"));
});
export const list = asyncHandler(async (req, res) => {
  const { subjectType, subjectId } = input.snapshotSubjectParams.parse(req.params);
  res.json(new ApiResponse(200, await specifications.listTechnicalSnapshots(subjectType, subjectId), "Technical specification snapshots retrieved"));
});
