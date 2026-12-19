# Frontend API Guide — WF-01 to WF-14

This guide is reconciled to `docs/BBTI_ERP_Final.pdf` (Controlled Release V1.1, 27 Oct 2026) and the mounted backend routes/services. It describes the workflow first, then the frontend-callable endpoints. Requirement approval is not UAT or go-live approval. Use the coverage notes at the end to distinguish implemented behavior, gaps and pending client decisions.

## Common integration rules

- API prefix: `/api`; use the deployed API origin as `BASE_URL`.
- JSON requests use `Content-Type: application/json`. Authenticated endpoints require the access token in `Authorization: Bearer <token>`; browser clients should also send credentials where refresh cookies are used.
- Successful responses use `{ statusCode, data, message }`. Errors use `{ statusCode, code, message, errors, requestId }` (some legacy auth endpoints also retain legacy top-level fields).
- IDs in paths are opaque database IDs, except business identifiers such as inquiry IRN and order ICN. Use IDs returned in `data`; do not construct them.
- Protected endpoints require a currently approved account as well as the listed role. `401` means authenticate/refresh; `403` means role/account/scope denial; `404` means inaccessible or missing record; `409` means stale version or invalid workflow transition; `422` means validation/business-rule failure. On `409`, reload the current record before retrying.
- Paginated workflow list endpoints generally accept `page` and `pageSize`; use response metadata rather than assuming all results fit on one page.
- Mutations are audited and many workflow records are versioned/append-only. Do not retry a mutation blindly after a timeout; reload the resource first.

## Workflow map

| WF | Business flow | Typical frontend sequence | API availability |
|---|---|---|---|
| WF-01 | Customer inquiry receipt and registration | Find/create customer → register inquiry → attach source evidence → acknowledge → assign/maintain status → inspect history | Implemented |
| WF-02 | Technical review | Open review for inquiry → assigned Merchandiser completes and submits → Production adds consultation/findings → read review outcome | Implemented |
| WF-03 | Clarification and requirement baseline | Record customer question → capture response/escalation → update/finalize baseline → revise baseline when inputs change | Implemented, provisional review request is non-authorizing |
| WF-04 | Feasibility review | Create review → Production completes readiness/technical assessment → submit → Marketing requests revision if needed; risk decisions are Management-gated | Implemented with authority constraints |
| WF-05 | Estimated Cost Sheet (ECS) | Create/version ECS → edit/calculate cost → record disposition/alternatives → submit approval request → Management decision → inspect approval history | Implemented |
| WF-06 | ECS approval | Usually entered through WF-05 approval request; Management reviews request and records decision | Implemented through management routes |
| WF-07 | Quotation and negotiation | Create quotation/version → edit/revise → submit for approval → issue → record negotiation/outcome | Implemented; quote approval is not implied by ECS alone |
| WF-08 | Sample development authorization and planning | Marketing requests sample development → Management decision → approved request/planning handoff | Implemented through sample-development-request routes; distinct from WF-09 sample production |
| WF-09 | Sample production, internal validation, dispatch and customer approval | Create sample against authorized request → Production records work/validation/retention → Management QA release → Production dispatch → Marketing records response | Implemented across sample-development routes |
| WF-10 | Purchase-order receipt and verification | Register customer PO → version exact revisions → departmental verification/discrepancies → Management progression approval | Implemented through purchase-order routes |
| WF-11 | Sales contract and payment clearance | Create from cleared PO → issue/revise → acceptance/payment-term check → payment advice verification/exception handling | Implemented |
| WF-12 | ERP order activation | Draft from cleared contract → Management activates → retrieve order/ICN | Implemented; activation does not start bulk production |
| WF-13 | Order-specific BOM | Draft BOM for activated line → technical/spec/financial review → Management approval → first-batch/custody records | Implemented |
| WF-14 | Controlled trial, PPS, and bulk readiness gates | Gate A scoped trial proposal/approval/activity → Gate B PPS and QA/customer response → Gate C cross-functional confirmations and Management authorization | Implemented across WF-14, PPS and WF-13 routes |

## WF-01 — Inquiry registration

**Workflow.** Marketing creates or selects a customer, registers the inquiry, preserves the original communication as evidence, records acknowledgements, and uses explicit lifecycle operations for duplicate linking and status transitions. The inquiry history is the audit trail. Management can read/oversight; Merchandising access is assignment-scoped. Inquiry registration alone grants no quotation, financial, order, or production authority.

Base path: `/api/marketing`; customer path: `/api/customers`.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/customers` | Marketing, Management | Create customer; JSON schema in `backend/src/validators/customer.validator.ts` |
| `GET /api/customers` | Marketing, Management, Merchandising | Search/list customers; query filters supported by validator |
| `GET /api/customers/:id` | Marketing, Management, Merchandising | Customer detail |
| `PATCH /api/customers/:id` | Marketing, Management | Update customer fields |
| `POST /api/marketing/inquiries` | Marketing | Register inquiry; body schema: `inquiryCreate` |
| `GET /api/marketing/inquiries` | Marketing, Management, assigned Merchandising | List/filter inquiries; query schema `inquiryList` |
| `GET /api/marketing/inquiries/:id` | same | Inquiry detail |
| `PATCH /api/marketing/inquiries/:id` | Marketing | Update editable inquiry fields |
| `POST /api/marketing/inquiries/:id/evidence` | Marketing | Add evidence/attachment metadata and content per `evidenceCreate` |
| `GET /api/marketing/inquiries/:id/evidence` | Inquiry readers | List evidence |
| `GET /api/marketing/inquiries/:id/evidence/:evidenceId/attachment` | Inquiry readers | Download evidence attachment (binary response) |
| `POST /api/marketing/inquiries/:id/acknowledgements` | Marketing | Record acknowledgement; body `acknowledgementCreate` |
| `GET /api/marketing/inquiries/:id/acknowledgements` | Inquiry readers | List acknowledgements |
| `POST /api/marketing/inquiries/:id/link-duplicate` | Marketing | Link a duplicate inquiry; body `duplicateLink` |
| `POST /api/marketing/inquiries/:id/status` | Marketing | Request valid lifecycle transition; body `statusTransition` |
| `GET /api/marketing/inquiries/:id/history` | Inquiry readers | Read lifecycle/audit history |

## WF-02 — Technical review

**Workflow.** Start a review for an inquiry. The assigned Merchandiser owns the editable review and submission; Production records consultations against the review revision. Editing invalidates earlier consultations for submission. Read the review after submission to display current outcome and Production support.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/marketing/inquiries/:id/technical-reviews` | Marketing or Merchandising | Create review; body `technicalReviewCreate` |
| `GET /api/marketing/inquiries/:id/technical-reviews` | Marketing, Merchandising, Management, Production | List reviews; `page`, `pageSize` |
| `GET /api/marketing/inquiries/:id/technical-reviews/:reviewId` | same | Review detail |
| `PATCH /api/marketing/inquiries/:id/technical-reviews/:reviewId` | Assigned Merchandiser | Edit draft; body `technicalReviewUpdate` |
| `POST /api/marketing/inquiries/:id/technical-reviews/:reviewId/submit` | Assigned Merchandiser | Submit review; body `technicalReviewSubmit` |
| `POST /api/marketing/inquiries/:id/technical-reviews/:reviewId/consultations` | Production | Add consultation/finding; body `technicalConsultation` |

## WF-03 — Clarification and baseline

**Workflow.** Marketing records customer clarification requests and responses. Escalations support Management visibility. Marketing then maintains a versioned requirement baseline and finalizes it when inputs are sufficient. Changed answers/review versions may require a new baseline. Provisional review requests are explicitly non-authorizing.

| Method and path | Role | Purpose / request |
|---|---|---|
| `GET /api/marketing/inquiries/:id/workflow-notices` | Marketing, Merchandising, Management | Read customer-response notices |
| `POST /api/marketing/inquiries/:id/clarifications` | Marketing | Create clarification; body `clarificationCreate` |
| `GET /api/marketing/inquiries/:id/clarifications` | Marketing, Merchandising, Management | List clarifications |
| `GET /api/marketing/inquiries/:id/clarifications/:clarificationId` | same | Clarification detail |
| `PATCH /api/marketing/inquiries/:id/clarifications/:clarificationId` | Marketing | Edit clarification draft |
| `POST /api/marketing/inquiries/:id/clarifications/:clarificationId/responses` | Marketing | Record customer response; body `clarificationResponse` |
| `POST /api/marketing/inquiries/:id/clarifications/:clarificationId/escalations` | Marketing | Escalate; body `clarificationEscalation` |
| `POST /api/marketing/inquiries/:id/baselines` | Marketing | Create baseline version; body `baselineCreate` |
| `GET /api/marketing/inquiries/:id/baselines` | Marketing, Merchandising, Management | List baseline versions |
| `GET /api/marketing/inquiries/:id/baselines/:versionId` | same | Baseline detail |
| `PATCH /api/marketing/inquiries/:id/baselines/:versionId` | Marketing | Update draft baseline |
| `POST /api/marketing/inquiries/:id/baselines/:versionId/finalize` | Marketing | Finalize baseline; body `baselineFinalize` |
| `POST /api/marketing/inquiries/:id/baselines/:versionId/revise` | Marketing | Create revision; body `baselineRevise` |
| `POST /api/marketing/inquiries/:id/provisional-review-requests` | Marketing | Submit a non-authorizing request; body `provisionalRequestCreate` |

## WF-04 — Feasibility

**Workflow.** Marketing opens feasibility. Production owns technical completeness and conclusion, then submits. Marketing may request a revision. Management risk-decision route exists, but the service blocks unsupported top-management authority; do not render it as a generally available approval action.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/marketing/inquiries/:id/feasibilities` | Marketing | Create; body `feasibilityCreate` |
| `GET /api/marketing/inquiries/:id/feasibilities` | Marketing, Merchandising, Management, Production | List; pagination |
| `GET /api/marketing/inquiries/:id/feasibilities/:feasibilityId` | same | Detail |
| `PATCH /api/marketing/inquiries/:id/feasibilities/:feasibilityId` | Production | Update technical assessment; body `feasibilityUpdate` |
| `POST /api/marketing/inquiries/:id/feasibilities/:feasibilityId/submit` | Production | Submit assessment; body `feasibilitySubmit` |
| `POST /api/marketing/inquiries/:id/feasibilities/:feasibilityId/revise` | Marketing | Request revision; body `feasibilityRevise` |
| `POST /api/management/inquiries/:id/feasibilities/:feasibilityId/risk-decisions` | Management | Risk decision attempt; authority may be rejected until top-management mapping is configured |

## WF-05 / WF-06 — ECS and approval

**Workflow.** Marketing creates a cost sheet and version, edits cost assumptions, runs server calculation, records disposition/alternatives, and submits an approval request. Management decides that request separately. Show calculated values returned by the server; do not treat a client-side total as authoritative. Only approved/current ECS data can satisfy downstream gates.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/marketing/inquiries/:id/ecs` | Marketing | Create ECS; body `ecsCreate` |
| `GET /api/marketing/inquiries/:id/ecs` | Marketing, Management | List ECS |
| `GET /api/marketing/inquiries/:id/ecs/:ecsId` | same | ECS detail |
| `GET /api/marketing/inquiries/:id/ecs/:ecsId/versions` | same | List versions |
| `GET /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId` | same | Version detail |
| `PATCH /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId` | Marketing | Update draft version; body `ecsVersionUpdate` |
| `POST /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/calculate` | Marketing | Calculate server-side; body `ecsCalculate` |
| `POST /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/disposition` | Marketing | Record disposition; body `ecsDisposition` |
| `POST /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/submit` | Marketing | Submit version; body `ecsSubmit` |
| `POST /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/revise` | Marketing | Create revision; body `ecsRevise` |
| `POST /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/alternatives` | Marketing | Add alternative; body `ecsAlternative` |
| `GET /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/cost-items` | Marketing, Merchandising, Management | Read cost items |
| `POST /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/approval-requests` | Marketing | Request approval; body `ecsApprovalRequest` |
| `GET /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/approval` | Marketing, Management | Current approval |
| `GET /api/marketing/inquiries/:id/ecs/:ecsId/versions/:versionId/approval-history` | same | Approval history |
| `GET /api/management/inquiries/:id/ecs-approvals` | Management | Approval inbox |
| `GET /api/management/inquiries/:id/ecs-approvals/:approvalId` | Management | Approval request detail |
| `POST /api/management/inquiries/:id/ecs-approvals/:approvalId/decision` | Management | Record decision; body `ecsApprovalDecision` |

## WF-07 — Quotation

**Workflow.** Marketing creates a quotation against an inquiry, manages immutable versions, submits the current version for approval, issues it, then captures negotiation and outcome. Use returned version IDs and reload after every transition. Reads are limited to Marketing and Management.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/marketing/inquiries/:id/quotations` | Marketing | Create quotation; body `quotationCreate` |
| `GET /api/marketing/inquiries/:id/quotations` | Marketing, Management | List |
| `GET /api/marketing/inquiries/:id/quotations/:quotationId` | same | Detail |
| `GET /api/marketing/inquiries/:id/quotations/:quotationId/versions` | same | Version list |
| `GET /api/marketing/inquiries/:id/quotations/:quotationId/versions/:versionId` | same | Version detail |
| `PATCH /api/marketing/inquiries/:id/quotations/:quotationId/versions/:versionId` | Marketing | Edit draft; body `quotationVersionUpdate` |
| `POST /api/marketing/inquiries/:id/quotations/:quotationId/versions/:versionId/revise` | Marketing | Create revision; body `quotationRevise` |
| `POST /api/marketing/inquiries/:id/quotations/:quotationId/versions/:versionId/submit-for-approval` | Marketing | Submit; body `quotationSubmit` |
| `POST /api/marketing/inquiries/:id/quotations/:quotationId/versions/:versionId/issue` | Marketing | Issue approved quotation; body `quotationIssue` |
| `POST /api/marketing/inquiries/:id/quotations/:quotationId/versions/:versionId/negotiations` | Marketing | Record negotiation; body `quotationNegotiation` |
| `POST /api/marketing/inquiries/:id/quotations/:quotationId/versions/:versionId/outcomes` | Marketing | Record customer outcome; body `quotationOutcome` |

## WF-08 — Sample development authorization and planning

**Workflow.** Marketing prepares and submits a versioned sample-development request. Production provides scoped inputs; Management records the request decision. Revisions, holds and cancellation are explicit. Approval authorizes the request scope only; it does not replace sample production, internal QA release or customer approval.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests` | Marketing | Create request; schema `sdarCreate` |
| `GET /api/marketing/inquiries/:inquiryId/sample-development-requests` | Marketing, Merchandising, Management, Production | List versions |
| `GET /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId` | same | Request detail/history |
| `PATCH /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId` | Marketing | Update draft |
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId/production-inputs` | Production | Add production inputs |
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId/submit` | Marketing | Submit for Management decision |
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId/decision` | Management | Record decision |
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId/revisions` | Marketing | Create revision |
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId/hold` | Marketing | Hold request |
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId/cancel` | Marketing | Cancel request |

## WF-09 — Sample production, validation, dispatch and customer approval

**Workflow.** Production starts a sample only from its authorized request, records stage/material activity and completion, then performs internal validation and retains a counter-sample. Management QA release is required before Production dispatch. Marketing records customer response; dispatch is not customer approval.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/marketing/inquiries/:inquiryId/sample-development-requests/:requestId/versions/:versionId/samples` | Marketing | Create sample |
| `GET /api/marketing/inquiries/:inquiryId/development-samples` | Marketing, Merchandising, Management, Production | List samples |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/start` | Production | Start authorized sample |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/material-transactions` | Production | Record material activity |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/complete` | Production | Record completion |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/cost-reviews/:phase` | Production | Record cost review |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/internal-validation` | Production | Record internal validation |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/counter-sample` | Production | Retain counter-sample |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/qa-release` | Management | Final QA release |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/dispatch` | Production | Dispatch after QA release |
| `POST /api/marketing/inquiries/:inquiryId/development-samples/:sampleId/customer-response` | Marketing | Record customer disposition |

## WF-10 — Purchase-order receipt and verification

**Workflow.** Marketing registers a PO and manages revisions. Relevant departments verify the exact revision; discrepancies can be documented and sent to the customer. Management approval progresses the current verified revision to contract-ready clearance. The API route group is mounted under `/api/marketing` despite the PO resource name.

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/marketing/purchase-orders` | Marketing | Register PO; body `purchaseOrderRegister` |
| `GET /api/marketing/purchase-orders` | Marketing, Merchandising, Management, Production, Accounts | List; pagination |
| `GET /api/marketing/purchase-orders/:poId` | same | Detail/current revision |
| `POST /api/marketing/purchase-orders/:poId/revisions` | Marketing | Amend; body `purchaseOrderRevision` |
| `POST /api/marketing/purchase-orders/:poId/revisions/:revisionId/verifications` | Marketing, Production, Merchandising, Accounts | Record verification; body `purchaseOrderVerification` |
| `POST /api/marketing/purchase-orders/:poId/revisions/:revisionId/discrepancies` | Marketing | Record discrepancy; body `purchaseOrderDiscrepancy` |
| `POST /api/marketing/purchase-orders/:poId/revisions/:revisionId/discrepancies/:discrepancyId/customer-query` | Marketing | Send/log customer query; body `customerQuery` |
| `POST /api/marketing/purchase-orders/:poId/revisions/:revisionId/discrepancies/:discrepancyId/customer-response` | Marketing | Record response; body `customerResponse` |
| `POST /api/marketing/purchase-orders/:poId/revisions/:revisionId/management-approval` | Management | Approve progression; body `managementApproval` |

## WF-11 — Sales contract and payment clearance

**Workflow.** Marketing creates contract from a verified, Management-approved PO. Contract revisions, issue, acceptance and payment-term verification are separate transitions. Accounts verifies credited advice; Management may approve or revoke a time-bounded financial exception. Only current contract + current PO revision and valid payment clearance are eligible for WF-12 activation.

| Method and path | Role | Purpose / request |
|---|---|---|
| `GET /api/marketing/sales-contracts` | Marketing, Merchandising, Management, Accounts | List contracts |
| `GET /api/marketing/sales-contracts/:contractId` | same | Contract detail |
| `POST /api/marketing/sales-contracts/purchase-orders/:poId` | Marketing | Create contract from PO; body `salesContractCreate` |
| `POST /api/marketing/sales-contracts/:contractId/revisions` | Marketing | Create revision; body `salesContractRevision` |
| `POST /api/marketing/sales-contracts/:contractId/issue` | Marketing | Issue contract; body `salesContractIssue` |
| `POST /api/marketing/sales-contracts/:contractId/payment-terms-verification` | Accounts | Verify payment terms; body `paymentTermsVerification` |
| `POST /api/marketing/sales-contracts/:contractId/acceptance` | Marketing | Record acceptance; body `salesContractAcceptance` |
| `POST /api/marketing/sales-contracts/:contractId/followups` | Marketing, Merchandising | Record follow-up; body `salesContractFollowup` |
| `POST /api/marketing/sales-contracts/milestones/:milestoneId/advice` | Marketing, Merchandising | Record payment advice; body `paymentAdvice` |
| `POST /api/marketing/sales-contracts/payment-advice/:adviceId/verify-credit` | Accounts | Verify credit; body `creditVerification` |
| `POST /api/marketing/sales-contracts/payment-advice/:adviceId/bank-credit-pending` | Accounts | Record pending bank credit; body `bankCreditPending` |
| `POST /api/marketing/sales-contracts/payment-advice/:adviceId/remitter-approval` | Management | Approve remitter; body `remitterApproval` |
| `POST /api/marketing/sales-contracts/:contractId/financial-exceptions` | Management | Grant exception; body `financialException` |
| `POST /api/marketing/sales-contracts/:contractId/financial-exceptions/:exceptionId/revoke` | Management | Revoke exception; body `exceptionRevocation` |

## WF-12 — ERP order activation

**Workflow.** Marketing prepares an activation draft against a cleared contract. Management activates the exact draft after the service revalidates current WF-10/11 source revisions and clearances. Read the generated ICN and line items after activation. An activated order remains bulk-production-blocked until subsequent gates.

| Method and path | Role | Purpose / request |
|---|---|---|
| `GET /api/marketing/erp-orders` | Marketing, Merchandising, Management, Accounts, Production | List orders |
| `GET /api/marketing/erp-orders/:orderId` | same | Order detail |
| `POST /api/marketing/erp-orders/sales-contracts/:salesContractId/activation-drafts` | Marketing | Create draft; body `createOrderInput` |
| `POST /api/marketing/erp-orders/:orderId/activate` | Management | Activate; body `orderActivation` |
| `PUT /api/marketing/erp-orders/icn-sequence/bbti-only` | Management | Configure BBTI ICN sequence; body `icnSequence` |

## WF-13 — Order BOM

**Workflow.** Production creates a BOM version only for an activated order line and uses the exact latest technical snapshots. Production performs technical validation; Merchandising confirms specifications/custody; Accounts reviews financials; Management approves. Production records first-batch consumption only after the explicitly authorized trial scope. Reload after each review/version transition.

| Method and path | Role | Purpose / request |
|---|---|---|
| `GET /api/production/order-bom/order-lines/:lineId` | Production, Merchandising, Management, Accounts, Marketing | List versions |
| `GET /api/production/order-bom/:versionId` | same | Version detail |
| `POST /api/production/order-bom/order-lines/:lineId/versions` | Production | Create version; body `createOrderBom` |
| `POST /api/production/order-bom/:versionId/technical-validation` | Production | Validate; body `technicalBomValidation` |
| `POST /api/production/order-bom/:versionId/specification-confirmation` | Merchandising | Confirm specs; body `specificationConfirmation` |
| `POST /api/production/order-bom/:versionId/financial-review` | Accounts | Review financials; body `financialBomReview` |
| `POST /api/production/order-bom/:versionId/management-approval` | Management | Approve version; body `bomApproval` |
| `POST /api/production/order-bom/:versionId/first-batches` | Production | Record scoped first batch; body `firstBatch` |
| `POST /api/production/order-bom/:versionId/custody-snapshot` | Merchandising | Capture custody snapshot; body `custodySnapshot` |

## WF-14 — Trial, PPS, and production readiness

**Workflow.** Gate A is a scoped trial proposal and requires Management authorization before authorized activity. Gate B records a PPS, Production QA review and Marketing's customer response. Gate C opens bulk readiness, gathers PPC/QA/Merchandising/PD-SCM confirmations, then requires Management authorization. Gate C authorization is the explicit release gate; do not infer it from Gate A/B or an approved BOM.

### Gate A, B, C

| Method and path | Role | Purpose / request |
|---|---|---|
| `POST /api/production/wf14/order-lines/:lineId/gate-a` | Production | Propose trial scope; body `createGateA` |
| `POST /api/production/wf14/gate-a/:gateId/management-approval` | Management | Approve or reject scope; body `{ "reason": "...", "disposition": "APPROVED" | "REJECTED" }` |
| `POST /api/production/wf14/gate-a/:gateId/activities` | Production, Merchandising | Record scoped activity; body `gateAActivity` |
| `POST /api/production/wf14/order-lines/:lineId/gate-b` | Production | Create PPS gate; body `createGateB` |
| `GET /api/production/wf14/gate-b/:gateId` | Production, Merchandising, Management, Marketing | Gate B detail |
| `POST /api/production/wf14/gate-b/:gateId/qa-review` | Production | Record internal QA tests/disposition; body `qaTests` |
| `POST /api/production/wf14/gate-b/:gateId/customer-response` | Marketing | Record customer response; body `customerResponse` |
| `POST /api/production/wf14/order-lines/:lineId/gate-c` | Production | Open readiness review; body `createGateC` |
| `GET /api/production/wf14/gate-c/:gateId` | Production, Merchandising, Management, Marketing | Gate C detail/status |
| `POST /api/production/wf14/gate-c/:gateId/confirm/:area` | Production or Merchandising | Record `CONFIRMED`, `REJECTED`, or `OUTSTANDING`; `area` is `PPC`, `QA`, `MERCHANDISING`, or `PD_SCM`; body `{ "reason": "...", "disposition": "CONFIRMED" }` |
| `POST /api/production/wf14/gate-c/:gateId/management-authorization` | Management | Final scoped authorization after all four confirmations and current PPS/BOM checks; body `{ "reason": "..." }` |

### PPS records

| Method and path | Role | Purpose / request |
|---|---|---|
| `GET /api/production/pps` | Production, Merchandising, Marketing, Management | List PPS records |
| `GET /api/production/pps/:id` | same | PPS detail |
| `POST /api/production/pps` | Production | Create PPS; body `ppsCreate` |
| `POST /api/production/pps/:id/qc` | Production | Record QC; body `ppsQc` |
| `POST /api/production/pps/:id/retention` | Production, Merchandising | Record retained sample; body `ppsRetention` |

## Request schemas and implementation references

Request body names above refer to Zod schemas parsed by the controllers; send the fields defined by those schemas, not the schema name as a wrapper. This compact guide intentionally avoids duplicating every field constraint, which changes with backend validation. For exact request/response fields, inspect the route's validator/controller pair:

- Workflow schemas: `backend/src/validators/workflow.validator.ts`, `backend/src/validators/quotation.validator.ts`, `backend/src/validators/ecs.validator.ts`, `backend/src/validators/feasibility.validator.ts`, `backend/src/validators/sdar.validator.ts`, `backend/src/validators/purchase-order.validator.ts`.
- WF-11–14 schemas: `backend/src/validators/sales-contract.validator.ts`, `backend/src/validators/erp-order.validator.ts`, `backend/src/validators/order-bom.validator.ts`, `backend/src/validators/wf14.validator.ts`, `backend/src/validators/pps.validator.ts`.
- Existing auth/customer/WF-01 background: [API_REFERENCE.md](./API_REFERENCE.md), [FRONTEND_INTEGRATION.md](./FRONTEND_INTEGRATION.md), and [POSTMAN_VERIFICATION.md](./POSTMAN_VERIFICATION.md).

The declared business-flow numbers for WF-09/WF-10 and WF-05/WF-06 are grouped where the code implements the concern together. Validate naming against the approved process document before showing workflow numbers as customer-facing labels.

## Management and Marketing requirement audit (BBTI Controlled Release V1.1)

The source document authorizes implementation and testing; it expressly does not certify UAT or production readiness. This table checks the workflow gates and main authority/ownership boundaries against the source. A green API row means code paths are present, not that a business scenario has passed UAT.

| Requirement | Current implementation evidence | Status / limitation |
|---|---|---|
| WF-01 inquiry identity, ownership, immutable history; inquiry alone grants no quotation/production authority | Customer/inquiry endpoints, evidence/history and ICN registration | Implemented; inquiry code mapping/punctuation is a client decision still required before production activation |
| WF-02 assigned technical review and Production consultation | Technical review submit and consultation routes | Implemented; test assignment-owner denials in UAT |
| WF-03 clarification history and versioned baseline | Append-only responses and baseline version routes | Implemented; finalization is internal readiness, not customer approval |
| WF-04 technical feasibility and MD risk authority | Feasibility and Management risk-decision routes | Implemented; client F01–F10 technical mapping/UAT remains progressive; this is not purchasing approval |
| WF-05/06 costing and separate Management commercial approval | Server-side ECS calculation and separate approval request/decision | Implemented; RF formulas/outputs remain unapproved until controlled workbooks and examples are released |
| WF-07 quotation approval/issue independent from ECS | Quotation versions and approval/issue transitions | Implemented; ECS approval does not imply quote approval |
| WF-08 sample-development authorization/planning | Versioned sample-development requests and Management decision | Implemented; request authorization is distinct from sample QA release |
| WF-09 sample production, validation, Management QA release, dispatch and customer response | Sample production routes and release/dispatch/customer-response checks | Implemented; UAT must prove dispatch denial without release |
| WF-10 exact PO revision verification and Management progression | PO revisions, verifications, discrepancies and approval | Implemented; UAT must prove stale revision denial |
| WF-11 contract/payment clearance before activation | Sales Contract and Accounts payment-clearance routes; WF-12 source revision revalidation | Implemented for customer-side payment clearance; supplier payment processing is a separate, currently absent workflow |
| WF-12 operational SC/ION and order activation; activation does not release bulk | Contract-linked order activation and ICN | Implemented; document requires ATX SC/ION to remain distinct from inquiry, PO and export identifiers |
| WF-13 order BOM/FBS and scoped first batch | Versioned BOM reviews and WF-14-gated trial activity | Implemented in code; FBS and cost workbook calculations require released RF-01–05 reference workbooks |
| WF-14 distinct scoped Gate A/B/C and Management bulk gate | Gate A Management decision; Gate B QA/customer response; four Gate C confirmations and Management authorization | Implemented in code; separate PD-PPC planning, PD-SCM supply and PD-IH execution releases described by Section E are not replaced by Gate C |
| Management authority / least privilege | Explicit route roles and service-side state checks on implemented workflows | Partial: generic Management role exists; detailed operative delegation and specialized roles remain a client governance dependency |
| Commercial confidentiality from PD-SCM | Sales Contract read service and API reject `PD-SCM` department; ECS/quotation read roles are limited | Partial: validate all indirect reads and legacy endpoints before release; backend currently represents PD-SCM as Merchandise + department, not a separate role |
| Final check, carton records and PPL | `/api/production/final-packing` records piece checks/cartons and derives PPL | Implemented configurable record shape; client PPL template/reference is pending. Final-check coverage against an authoritative finished quantity needs operational UAT |
| QA/Compliance hold and shipment boundary | QA case and readiness endpoints; readiness endpoint always reports `shipmentReleased: false` | Partial: Export/Logistics release owner and role/workflow do not exist in this backend; do not treat readiness as shipment authorization |
| Supplier terms, physical vendor reconciliation and F&A payment separation | Processor material movements/reconciliation; Sales Contract Accounts routes | Partial: vendor contract/PO and supplier invoice/payment/accounting modules were not found in scope. Processor reconciliation is not vendor payment approval |

### Production-side APIs now mounted

These operational APIs are not Management/Marketing approvals and do not change their authority boundaries:

| Method and path | Role | Purpose |
|---|---|---|
| `POST /api/production/operations/order-lines/:lineId/schedules` | Production | Create scoped schedule under valid Gate C |
| `POST /api/production/operations/order-lines/:lineId/stage-transactions` | Production | Record stage input/output/loss/rejection/rework and source evidence |
| `POST /api/production/operations/order-lines/:lineId/processor-movements` | Production | Record material sent/returned |
| `POST /api/production/operations/order-lines/:lineId/processor-reconciliations` | Production, Merchandising | Reconcile internal and processor balance; never authorizes payment |
| `GET /api/production/operations/dashboard` | Production, Merchandising, Management | Read schedules, transactions, derived same-unit WIP and processor reconciliation |
| `POST /api/production/final-packing/order-lines/:lineId/final-checks` | Production (PD-IH department) | Record individual final check/recheck |
| `POST /api/production/final-packing/order-lines/:lineId/packing-profiles` | Production (PD-IH department) | Create versioned configurable packing ratios |
| `POST /api/production/final-packing/order-lines/:lineId/cartons` | Production (PD-IH department) | Pack accepted checked pieces into a verified carton |
| `GET /api/production/final-packing/order-lines/:lineId/ppl` | Production, Merchandising, Management | Build PPL from carton records |
| `POST /api/production/final-packing/order-lines/:lineId/qa-cases` | Production (Quality department) | Open quality/compliance case or hold |
| `POST /api/production/final-packing/qa-cases/:caseId/disposition` | Production (Quality department) | Record QA disposition/retest references |
| `GET /api/production/final-packing/order-lines/:lineId/shipment-readiness` | Production, Merchandising, Management | Informational readiness only; no shipment release |

## Cross-workflow regression and dependencies

- WF-01 registration is not a quotation or production grant; WF-04 feasibility is not purchasing authority; WF-05/06 ECS approval is not WF-07 quote approval.
- WF-10/11 exact current PO/contract and payment clearance gate WF-12 activation. WF-12 activation and WF-13 BOM approval remain bulk-blocked; only valid scoped WF-14 Gate C Management authorization releases bulk readiness.
- WF-08 sample authorization, WF-09 Management QA release, WF-14 Gate B QA, final checking, QA/Compliance release and shipment release are distinct states. Do not infer one from another.
- `backend/docs/BBTI_ERP_Final.pdf` Sections A–J plus the appended WF-01–WF-14 framework are the source for this audit. Management authority is generic in the current role enum; no custom delegation/Export/Logistics/F&A supplier-payment role matrix is implemented.
- The requirement document says source approvals, role/action boundaries, partial-lot scopes, unit-level evidence and UAT cases must be demonstrated. Typecheck/schema validation alone is not acceptance evidence. RF-01–05 workbooks, final PPL format, confirmed operative role-by-action delegations, UAT execution and go-live approval remain dependencies.
