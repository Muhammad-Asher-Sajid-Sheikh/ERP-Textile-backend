import { Router } from "express";
import { checktoken } from "../middleware/auth.middleware.js";
import { checkApproved, requireRole } from "../middleware/rbac.middleware.js";
import * as workflow from "../controllers/workflow.controller.js";
import * as feasibility from "../controllers/feasibility.controller.js";
import * as ecs from "../controllers/ecs.controller.js";
import * as ecsApproval from "../controllers/ecs-approval.controller.js";
import * as quotation from "../controllers/quotation.controller.js";
import * as technicalSpecification from "../controllers/technical-specification.controller.js";
import * as sdar from "../controllers/sdar.controller.js";
import * as developmentSample from "../controllers/development-sample.controller.js";
import * as purchaseOrders from "../controllers/purchase-order.controller.js";
const router = Router();
// Per-route guards keep the original WF-01 router's permissions unchanged.
const read = [
  checktoken,
  checkApproved,
  requireRole("MARKETING", "MERCHANDISE", "MANAGEMENT"),
];
const reviewRead = [
  checktoken,
  checkApproved,
  requireRole("MARKETING", "MERCHANDISE", "MANAGEMENT", "PRODUCTION"),
];
const marketing = [checktoken, checkApproved, requireRole("MARKETING")];
const merchandiser = [checktoken, checkApproved, requireRole("MERCHANDISE")];
const production = [checktoken, checkApproved, requireRole("PRODUCTION")];
const technicalSpecRead = [checktoken, checkApproved, requireRole("MARKETING", "MERCHANDISE", "MANAGEMENT", "PRODUCTION")];
const sdarRead = [checktoken, checkApproved, requireRole("MARKETING", "MERCHANDISE", "MANAGEMENT", "PRODUCTION")];
const poRead = [checktoken, checkApproved, requireRole("MARKETING", "MERCHANDISE", "MANAGEMENT", "PRODUCTION", "ACCOUNTS")];

const ecsRead = [checktoken, checkApproved, requireRole("MARKETING", "MANAGEMENT")];
const quotationRead = [checktoken, checkApproved, requireRole("MARKETING", "MANAGEMENT")];
router.post("/technical-specification-snapshots", ...production, technicalSpecification.create);
router.get("/technical-specification-snapshots/:id", ...technicalSpecRead, technicalSpecification.get);
router.get("/technical-specification-snapshots/subjects/:subjectType/:subjectId", ...technicalSpecRead, technicalSpecification.list);
router.post("/inquiries/:inquiryId/sample-development-requests", ...marketing, sdar.create);
router.get("/inquiries/:inquiryId/sample-development-requests", ...sdarRead, sdar.list);
router.get("/inquiries/:inquiryId/sample-development-requests/:requestId", ...sdarRead, sdar.get);
router.patch("/inquiries/:inquiryId/sample-development-requests/:requestId", ...marketing, sdar.update);
router.post("/inquiries/:inquiryId/sample-development-requests/:requestId/production-inputs", ...production, sdar.productionInputs);
router.post("/inquiries/:inquiryId/sample-development-requests/:requestId/submit", ...marketing, sdar.submit);
router.post("/inquiries/:inquiryId/sample-development-requests/:requestId/decision", checktoken, checkApproved, requireRole("MANAGEMENT"), sdar.decision);
router.post("/inquiries/:inquiryId/sample-development-requests/:requestId/revisions", ...marketing, sdar.revise);
router.post("/inquiries/:inquiryId/sample-development-requests/:requestId/hold", ...marketing, sdar.hold);
router.post("/inquiries/:inquiryId/sample-development-requests/:requestId/cancel", ...marketing, sdar.cancel);
router.post("/inquiries/:inquiryId/sample-development-requests/:requestId/versions/:versionId/samples", ...marketing, developmentSample.create);
router.get("/inquiries/:inquiryId/development-samples", ...sdarRead, developmentSample.list);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/start", ...production, developmentSample.start);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/material-transactions", ...production, developmentSample.material);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/complete", ...production, developmentSample.complete);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/cost-reviews/:phase", ...production, developmentSample.costReview);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/internal-validation", ...production, developmentSample.validate);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/counter-sample", ...production, developmentSample.retain);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/qa-release", checktoken, checkApproved, requireRole("MANAGEMENT"), developmentSample.qaRelease);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/dispatch", ...production, developmentSample.dispatch);
router.post("/inquiries/:inquiryId/development-samples/:sampleId/customer-response", ...marketing, developmentSample.response);
router.post("/purchase-orders", ...marketing, purchaseOrders.register);
router.get("/purchase-orders", ...poRead, purchaseOrders.list);
router.get("/purchase-orders/:poId", ...poRead, purchaseOrders.get);
router.post("/purchase-orders/:poId/revisions", ...marketing, purchaseOrders.amend);
router.post("/purchase-orders/:poId/revisions/:revisionId/verifications", checktoken, checkApproved, requireRole("MARKETING", "PRODUCTION", "MERCHANDISE", "ACCOUNTS"), purchaseOrders.verify);
router.post("/purchase-orders/:poId/revisions/:revisionId/discrepancies", ...marketing, purchaseOrders.discrepancy);
router.post("/purchase-orders/:poId/revisions/:revisionId/discrepancies/:discrepancyId/customer-query", ...marketing, purchaseOrders.customerQuery);
router.post("/purchase-orders/:poId/revisions/:revisionId/discrepancies/:discrepancyId/customer-response", ...marketing, purchaseOrders.customerResponse);
router.post("/purchase-orders/:poId/revisions/:revisionId/management-approval", checktoken, checkApproved, requireRole("MANAGEMENT"), purchaseOrders.approve);
router.post("/inquiries/:id/quotations", ...marketing, quotation.create);
router.get("/inquiries/:id/quotations", ...quotationRead, quotation.list);
router.get("/inquiries/:id/quotations/:quotationId", ...quotationRead, quotation.get);
router.get("/inquiries/:id/quotations/:quotationId/versions", ...quotationRead, quotation.versions);
router.get("/inquiries/:id/quotations/:quotationId/versions/:versionId", ...quotationRead, quotation.getVersion);
router.patch("/inquiries/:id/quotations/:quotationId/versions/:versionId", ...marketing, quotation.update);
router.post("/inquiries/:id/quotations/:quotationId/versions/:versionId/revise", ...marketing, quotation.revise);
router.post("/inquiries/:id/quotations/:quotationId/versions/:versionId/submit-for-approval", ...marketing, quotation.submit);
router.post("/inquiries/:id/quotations/:quotationId/versions/:versionId/issue", ...marketing, quotation.issue);
router.post("/inquiries/:id/quotations/:quotationId/versions/:versionId/negotiations", ...marketing, quotation.negotiate);
router.post("/inquiries/:id/quotations/:quotationId/versions/:versionId/outcomes", ...marketing, quotation.outcome);
router.post("/inquiries/:id/ecs", ...marketing, ecs.create);
router.get("/inquiries/:id/ecs", ...ecsRead, ecs.list);
router.get("/inquiries/:id/ecs/:ecsId", ...ecsRead, ecs.get);
router.get("/inquiries/:id/ecs/:ecsId/versions", ...ecsRead, ecs.listVersions);
router.get("/inquiries/:id/ecs/:ecsId/versions/:versionId", ...ecsRead, ecs.getVersion);
router.patch("/inquiries/:id/ecs/:ecsId/versions/:versionId", ...marketing, ecs.update);
router.post("/inquiries/:id/ecs/:ecsId/versions/:versionId/calculate", ...marketing, ecs.calculate);
router.post("/inquiries/:id/ecs/:ecsId/versions/:versionId/disposition", ...marketing, ecs.disposition);
router.post("/inquiries/:id/ecs/:ecsId/versions/:versionId/submit", ...marketing, ecs.submit);
router.post("/inquiries/:id/ecs/:ecsId/versions/:versionId/revise", ...marketing, ecs.revise);
router.post("/inquiries/:id/ecs/:ecsId/versions/:versionId/alternatives", ...marketing, ecs.alternative);
router.get("/inquiries/:id/ecs/:ecsId/versions/:versionId/cost-items", ...read, ecs.costItems);
router.post("/inquiries/:id/ecs/:ecsId/versions/:versionId/approval-requests", ...marketing, ecsApproval.request);
router.get("/inquiries/:id/ecs/:ecsId/versions/:versionId/approval", ...ecsRead, ecsApproval.getForVersion);
router.get("/inquiries/:id/ecs/:ecsId/versions/:versionId/approval-history", ...ecsRead, ecsApproval.history);

// WF-04 keeps Production's engineering conclusion separate from the completeness review.
router.post("/inquiries/:id/feasibilities", ...marketing, feasibility.create);
router.get("/inquiries/:id/feasibilities", ...reviewRead, feasibility.list);
router.get(
  "/inquiries/:id/feasibilities/:feasibilityId",
  ...reviewRead,
  feasibility.get,
);
router.patch(
  "/inquiries/:id/feasibilities/:feasibilityId",
  ...production,
  feasibility.update,
);
router.post(
  "/inquiries/:id/feasibilities/:feasibilityId/submit",
  ...production,
  feasibility.submit,
);
router.post(
  "/inquiries/:id/feasibilities/:feasibilityId/revise",
  ...marketing,
  feasibility.revise,
);
// WF-02: the assigned merchandiser submits the review; Production owns its findings.
router.post(
  "/inquiries/:id/technical-reviews",
  checktoken,
  checkApproved,
  requireRole("MARKETING", "MERCHANDISE"),
  workflow.createReview,
);
router.get(
  "/inquiries/:id/technical-reviews",
  ...reviewRead,
  workflow.listReviews,
);
router.get(
  "/inquiries/:id/technical-reviews/:reviewId",
  ...reviewRead,
  workflow.getReview,
);
router.patch(
  "/inquiries/:id/technical-reviews/:reviewId",
  ...merchandiser,
  workflow.updateReview,
);
router.post(
  "/inquiries/:id/technical-reviews/:reviewId/submit",
  ...merchandiser,
  workflow.submitReview,
);
router.post(
  "/inquiries/:id/technical-reviews/:reviewId/consultations",
  checktoken,
  checkApproved,
  requireRole("PRODUCTION"),
  workflow.consult,
);
// WF-03: the Marketing owner manages customer communications and baselines.
router.get(
  "/inquiries/:id/workflow-notices",
  ...read,
  workflow.listWorkflowNotices,
);
router.post(
  "/inquiries/:id/clarifications",
  ...marketing,
  workflow.createClarification,
);
router.get(
  "/inquiries/:id/clarifications",
  ...read,
  workflow.listClarifications,
);
router.get(
  "/inquiries/:id/clarifications/:clarificationId",
  ...read,
  workflow.getClarification,
);
router.patch(
  "/inquiries/:id/clarifications/:clarificationId",
  ...marketing,
  workflow.updateClarification,
);
router.post(
  "/inquiries/:id/clarifications/:clarificationId/responses",
  ...marketing,
  workflow.respond,
);
router.post(
  "/inquiries/:id/clarifications/:clarificationId/escalations",
  ...marketing,
  workflow.escalate,
);
router.post("/inquiries/:id/baselines", ...marketing, workflow.createBaseline);
router.get("/inquiries/:id/baselines", ...read, workflow.listBaselines);
router.get(
  "/inquiries/:id/baselines/:versionId",
  ...read,
  workflow.getBaseline,
);
router.patch(
  "/inquiries/:id/baselines/:versionId",
  ...marketing,
  workflow.updateBaseline,
);
router.post(
  "/inquiries/:id/baselines/:versionId/finalize",
  ...marketing,
  workflow.finalizeBaseline,
);
router.post(
  "/inquiries/:id/baselines/:versionId/revise",
  ...marketing,
  workflow.reviseBaseline,
);
router.post(
  "/inquiries/:id/provisional-review-requests",
  ...marketing,
  workflow.createProvisionalRequest,
);
export default router;
