import { randomUUID } from "node:crypto";
import { Prisma, type Inquiry, type Role } from "../generated/client.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit } from "./business-audit.service.js";
import { ecsVersionInclude, type EcsRecord } from "./ecs-calculation.service.js";
import { versionResponse } from "./ecs.service.js";
import { requireMarketingOwner, requireOpenInquiry, requireRevision, withWorkflow, type WorkflowContext } from "./workflow-access.service.js";
import { requestApproval } from "./ecs-approval.service.js";
import type { Page } from "../validators/workflow.validator.js";
import type { CreateQuotation, IssueQuotation, Negotiation, RecordOutcome, ReviseQuotation, SubmitQuotation, UpdateQuotation } from "../validators/quotation.validator.js";

const quotationInclude = {
  versions: {
    orderBy: { version: "desc" },
    include: {
      articles: { orderBy: { articleCode: "asc" } },
      commercialApproval: { select: { id: true, status: true, ecsRevision: true, submittedAt: true, reviewedAt: true } },
    },
  },
} satisfies Prisma.QuotationInclude;

const versionInclude = {
  articles: { orderBy: { articleCode: "asc" } },
  negotiationEntries: { orderBy: { negotiatedAt: "desc" }, include: { responsibleUser: { select: { id: true, name: true } } } },
  commercialApproval: true,
  ecsVersion: {
    include: {
      ...ecsVersionInclude,
      baselineVersion: true,
      feasibility: { select: { id: true, version: true, revision: true, outcome: true } },
      ecs: { select: { id: true, inquiryId: true } },
    },
  },
} satisfies Prisma.QuotationVersionInclude;

type QuoteVersionRecord = Prisma.QuotationVersionGetPayload<{ include: typeof versionInclude }>;

function requireMarketing(inquiry: Inquiry, user: { id: string; role: Role }) {
  requireMarketingOwner(inquiry, user);
  requireOpenInquiry(inquiry);
}

function requireRead(inquiry: Inquiry, user: { id: string; role: Role }) {
  if (user.role === "MARKETING") {
    requireMarketingOwner(inquiry, user);
    return;
  }
  if (user.role !== "MANAGEMENT") {
    throw new ApiError(403, "Quotation access is not permitted", "PERMISSION_DENIED");
  }
}

function requireEditable(version: QuoteVersionRecord, expectedRevision: number) {
  requireRevision(version.revision, expectedRevision);
  if (!["DRAFT", "REVISED"].includes(version.status)) {
    throw new ApiError(409, "Only an editable quotation draft can be changed", "QUOTATION_VERSION_IMMUTABLE");
  }
  if (version.commercialApproval) {
    throw new ApiError(409, "A quotation under Management review cannot be changed", "QUOTATION_APPROVAL_PENDING");
  }
}

async function findEcsVersion(tx: Prisma.TransactionClient, inquiryId: string, versionId: string) {
  const version = await tx.ecsVersion.findFirst({
    where: { id: versionId, ecs: { inquiryId } },
    include: ecsVersionInclude,
  });
  if (!version) throw new ApiError(404, "ECS version not found for inquiry", "ECS_VERSION_NOT_FOUND");
  return version;
}

async function findQuotation(tx: Prisma.TransactionClient, inquiryId: string, quotationId: string) {
  const quotation = await tx.quotation.findFirst({ where: { id: quotationId, inquiryId }, include: quotationInclude });
  if (!quotation) throw new ApiError(404, "Quotation not found", "QUOTATION_NOT_FOUND");
  return quotation;
}

async function findVersion(tx: Prisma.TransactionClient, inquiryId: string, quotationId: string, versionId: string) {
  const version = await tx.quotationVersion.findFirst({
    where: { id: versionId, quotationId, quotation: { inquiryId } },
    include: versionInclude,
  });
  if (!version) throw new ApiError(404, "Quotation version not found", "QUOTATION_VERSION_NOT_FOUND");
  return version;
}

function articleCreateData(ecs: EcsRecord) {
  return ecs.articles.map((article) => ({
    ecsArticle: { connect: { id: article.id } },
    articleCode: article.articleCode,
    productName: article.productName,
    quantity: article.quantity,
    quantityUnit: article.quantityUnit,
    currency: ecs.quotationCurrency,
    specificationBasis: auditValues(article.engineeringSnapshot),
  }));
}

function quotationResponse(inquiry: Inquiry, quotation: { id: string; quotationNumber: string; inquiryId: string; versions?: unknown[] }) {
  return { ...quotation, inquiry: { id: inquiry.id, irn: inquiry.irn, customerId: inquiry.customerId } };
}

export async function createQuotation(inquiryId: string, input: CreateQuotation, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketing(inquiry, user);
    const ecs = await findEcsVersion(tx, inquiryId, input.ecsVersionId);
    const readiness = await versionResponse(tx, inquiry, ecs);
    if (!readiness.feasibility.isCurrent || !readiness.feasibility.usableAsPreliminaryCostingBasis) {
      throw new ApiError(409, "Quotation draft requires a current feasibility basis usable for preliminary costing", "QUOTATION_ENGINEERING_BASIS_UNAVAILABLE", readiness.feasibility.blockingReasons);
    }

    const quotationId = randomUUID();
    const quotationNumber = `QT-${inquiry.irn}-${quotationId.slice(0, 8).toUpperCase()}`;
    const quotation = await tx.quotation.create({
      data: {
        id: quotationId,
        inquiryId,
        quotationNumber,
        createdById: user.id,
        versions: { create: {
          version: 1,
          ecsVersionId: ecs.id,
          quotationCurrency: ecs.quotationCurrency,
          quotationDate: input.quotationDate,
          createdById: user.id,
          changeReason: input.changeReason,
          articles: { create: articleCreateData(ecs) },
        } },
      },
      include: quotationInclude,
    });
    await businessAudit(tx, context, "QUOTATION_CREATED", "Quotation", quotation.id, undefined, auditValues(quotation), input.changeReason);
    return quotationResponse(inquiry, quotation);
  });
}

export async function listQuotations(inquiryId: string, page: Page, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireRead(inquiry, user);
    const where = { inquiryId };
    const [total, records] = await Promise.all([
      tx.quotation.count({ where }),
      tx.quotation.findMany({ where, include: quotationInclude, orderBy: { createdAt: "desc" }, skip: (page.page - 1) * page.pageSize, take: page.pageSize }),
    ]);
    return { data: records.map((record) => quotationResponse(inquiry, record)), meta: { ...page, total, totalPages: Math.ceil(total / page.pageSize) } };
  });
}

export async function getQuotation(inquiryId: string, quotationId: string, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireRead(inquiry, user);
    return quotationResponse(inquiry, await findQuotation(tx, inquiryId, quotationId));
  });
}

export async function listQuotationVersions(inquiryId: string, quotationId: string, page: Page, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireRead(inquiry, user);
    const where = { quotationId, quotation: { inquiryId } };
    const [total, records] = await Promise.all([
      tx.quotationVersion.count({ where }),
      tx.quotationVersion.findMany({ where, include: versionInclude, orderBy: { version: "desc" }, skip: (page.page - 1) * page.pageSize, take: page.pageSize }),
    ]);
    const data = await Promise.all(records.map((record) => versionResponseDto(tx, inquiry, record)));
    return { data, meta: { ...page, total, totalPages: Math.ceil(total / page.pageSize) } };
  });
}

async function versionResponseDto(tx: Prisma.TransactionClient, inquiry: Inquiry, version: QuoteVersionRecord) {
  const ecsReadiness = await versionResponse(tx, inquiry, version.ecsVersion);
  const readiness = {
    formalCostingAllowed: false,
    quotationIssuanceAllowed: false,
    frozenRateEligible: false,
    blockers: ["ECS_CONTROLLING_FORMULA_VALIDATION_PENDING", "COMMERCIAL_APPROVAL_AUTHORITY_NOT_CONFIGURED"],
  };
  return {
    ...version,
    inquiry: { id: inquiry.id, irn: inquiry.irn, customerId: inquiry.customerId },
    baselineVersion: version.ecsVersion.baselineVersion,
    feasibility: version.ecsVersion.feasibility,
    ecs: { id: version.ecsVersion.ecsId, versionId: version.ecsVersionId, version: version.ecsVersion.version, revision: version.ecsVersion.revision },
    isCurrent: ecsReadiness.feasibility.isCurrent,
    ecsReadiness,
    readiness,
  };
}

export async function getQuotationVersion(inquiryId: string, quotationId: string, versionId: string, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireRead(inquiry, user);
    return versionResponseDto(tx, inquiry, await findVersion(tx, inquiryId, quotationId, versionId));
  });
}

export async function updateQuotationVersion(inquiryId: string, quotationId: string, versionId: string, input: UpdateQuotation, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketing(inquiry, user);
    const before = await findVersion(tx, inquiryId, quotationId, versionId);
    requireEditable(before, input.expectedRevision);
    const ecsReadiness = await versionResponse(tx, inquiry, before.ecsVersion);
    if (!ecsReadiness.feasibility.isCurrent || !ecsReadiness.feasibility.usableAsPreliminaryCostingBasis) {
      throw new ApiError(409, "The linked engineering basis is no longer eligible", "QUOTATION_ENGINEERING_BASIS_UNAVAILABLE");
    }
    if (input.priceValidity && input.priceValidity <= (input.quotationDate ?? before.quotationDate)) {
      throw new ApiError(422, "Price validity must be after the quotation date", "INVALID_PRICE_VALIDITY");
    }
    const provisionalPrice = input.provisionalPrice ?? before.provisionalPrice;
    const provisionalAssumptions = input.provisionalAssumptions ?? before.provisionalAssumptions;
    const revalidationConditions = input.revalidationConditions ?? before.revalidationConditions;
    if (provisionalPrice && (provisionalAssumptions.length === 0 || revalidationConditions.length === 0)) {
      throw new ApiError(422, "Provisional pricing requires assumptions and explicit revalidation conditions", "PROVISIONAL_PRICE_DETAILS_REQUIRED");
    }
    const currentArticles = new Map(before.articles.map((article) => [article.ecsArticleId, article]));
    const articleUpdates = input.articles ?? [];
    for (const article of articleUpdates) {
      const existing = currentArticles.get(article.ecsArticleId);
      if (!existing) throw new ApiError(422, "Quotation article must belong to its exact ECS version", "QUOTATION_ARTICLE_MISMATCH");
      if (article.currency && article.currency !== before.quotationCurrency) {
        throw new ApiError(422, "Article price currency must match the quotation currency", "QUOTATION_CURRENCY_MISMATCH");
      }
      await tx.quotationArticle.update({
        where: { id: existing.id },
        data: {
          minimumOrderQuantity: article.minimumOrderQuantity,
          unitPrice: article.unitPrice,
          currency: article.currency,
          sampleReferenceBasis: article.sampleReferenceBasis,
          packingScope: article.packingScope,
        },
      });
    }
    const { expectedRevision, reason, articles, ...fields } = input;
    const version = await tx.quotationVersion.update({
      where: { id: versionId },
      data: { ...fields, revision: before.revision + 1 },
      include: versionInclude,
    });
    await businessAudit(tx, context, "QUOTATION_UPDATED", "QuotationVersion", version.id, auditValues(before), auditValues(version), reason);
    return versionResponseDto(tx, inquiry, version);
  });
}

export async function reviseQuotationVersion(inquiryId: string, quotationId: string, versionId: string, input: ReviseQuotation, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketing(inquiry, user);
    const source = await findVersion(tx, inquiryId, quotationId, versionId);
    const ecs = await findEcsVersion(tx, inquiryId, input.ecsVersionId ?? source.ecsVersionId);
    const readiness = await versionResponse(tx, inquiry, ecs);
    if (!readiness.feasibility.isCurrent || !readiness.feasibility.usableAsPreliminaryCostingBasis) {
      throw new ApiError(409, "The selected ECS version does not have a current applicable feasibility basis", "QUOTATION_ENGINEERING_BASIS_UNAVAILABLE", readiness.feasibility.blockingReasons);
    }
    const latest = await tx.quotationVersion.findFirst({ where: { quotationId }, orderBy: { version: "desc" }, select: { version: true } });
    const keepArticleValues = ecs.id === source.ecsVersionId;
    const sourceByArticleCode = new Map(source.articles.map((article) => [article.articleCode, article]));
    const quote = await tx.quotationVersion.create({
      data: {
        quotationId,
        version: (latest?.version ?? 0) + 1,
        revision: 1,
        previousVersionId: source.id,
        ecsVersionId: ecs.id,
        status: "REVISED",
        quotationCurrency: ecs.quotationCurrency,
        createdById: user.id,
        changeReason: input.changeReason,
        incoterm: source.incoterm,
        freightBasis: source.freightBasis,
        priceValidity: source.priceValidity,
        paymentMethod: source.paymentMethod,
        deliveryBasis: source.deliveryBasis,
        testingInspection: source.testingInspection,
        exclusions: source.exclusions,
        commercialAssumptions: source.commercialAssumptions,
        provisionalPrice: source.provisionalPrice,
        provisionalAssumptions: source.provisionalAssumptions,
        revalidationConditions: source.revalidationConditions,
        sampleReferenceBasis: source.sampleReferenceBasis,
        packingScope: source.packingScope,
        articles: { create: articleCreateData(ecs).map((article) => {
          const previous = sourceByArticleCode.get(article.articleCode);
          return {
            ...article,
            minimumOrderQuantity: keepArticleValues ? previous?.minimumOrderQuantity : null,
            unitPrice: keepArticleValues ? previous?.unitPrice : null,
            sampleReferenceBasis: keepArticleValues ? previous?.sampleReferenceBasis : null,
            packingScope: keepArticleValues ? previous?.packingScope : null,
          };
        }) },
      },
      include: versionInclude,
    });
    await businessAudit(tx, context, "QUOTATION_REVISED", "QuotationVersion", quote.id,
      auditValues({ versionId: source.id, ecsVersionId: source.ecsVersionId }), auditValues(quote), input.changeReason);
    return versionResponseDto(tx, inquiry, quote);
  });
}

export async function submitQuotationForApproval(inquiryId: string, quotationId: string, versionId: string, input: SubmitQuotation, context: WorkflowContext) {
  const validated = await withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketing(inquiry, user);
    const quote = await findVersion(tx, inquiryId, quotationId, versionId);
    requireEditable(quote, input.expectedRevision);
    const ecsReadiness = await versionResponse(tx, inquiry, quote.ecsVersion);
    const blockers = [...ecsReadiness.approvalBlockers];
    if (!quote.incoterm) blockers.push("QUOTATION_INCOTERM_REQUIRED");
    if (!quote.paymentMethod) blockers.push("QUOTATION_PAYMENT_METHOD_REQUIRED");
    if (!quote.deliveryBasis) blockers.push("QUOTATION_DELIVERY_BASIS_REQUIRED");
    if (!quote.priceValidity || quote.priceValidity <= new Date()) blockers.push("QUOTATION_VALID_PRICE_PERIOD_REQUIRED");
    if (quote.provisionalPrice && (quote.provisionalAssumptions.length === 0 || quote.revalidationConditions.length === 0)) {
      blockers.push("PROVISIONAL_PRICE_DETAILS_REQUIRED");
    }
    for (const article of quote.articles) {
      if (!article.unitPrice) blockers.push(`${article.articleCode}: QUOTATION_UNIT_PRICE_REQUIRED`);
      if (article.currency !== quote.quotationCurrency) blockers.push(`${article.articleCode}: QUOTATION_CURRENCY_MISMATCH`);
    }
    if (blockers.length > 0) {
      throw new ApiError(409, "Quotation cannot be submitted while its costing or commercial dependencies are unresolved", "QUOTATION_SUBMISSION_BLOCKED", [...new Set(blockers)]);
    }
    return { ecsId: quote.ecsVersion.ecsId, ecsVersionId: quote.ecsVersionId };
  });
  return requestApproval(inquiryId, validated.ecsId, validated.ecsVersionId, {
    ...input,
    quotationVersionId: versionId,
  }, context);
}

export async function issueQuotation(inquiryId: string, quotationId: string, versionId: string, input: IssueQuotation, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketing(inquiry, user);
    const before = await findVersion(tx, inquiryId, quotationId, versionId);
    requireRevision(before.revision, input.expectedRevision);
    const blockers = ["ECS_CONTROLLING_FORMULA_VALIDATION_PENDING", "COMMERCIAL_APPROVAL_AUTHORITY_NOT_CONFIGURED"];
    if (before.status !== "APPROVED_FOR_ISSUE" || before.commercialApproval?.status !== "APPROVED") blockers.push("EXACT_QUOTATION_APPROVAL_REQUIRED");
    if (before.priceValidity && before.priceValidity <= input.issueDate) blockers.push("QUOTATION_PRICE_VALIDITY_EXPIRED");
    if (blockers.length > 0) throw new ApiError(409, "Quotation issue is blocked", "QUOTATION_ISSUE_BLOCKED", blockers);
    const version = await tx.quotationVersion.update({ where: { id: versionId }, data: {
      status: "ISSUED", issueDate: input.issueDate, issueEvidence: input.issueEvidence, revision: before.revision + 1,
    }, include: versionInclude });
    await businessAudit(tx, context, "QUOTATION_ISSUED", "QuotationVersion", version.id, auditValues(before), auditValues(version), input.reason);
    return versionResponseDto(tx, inquiry, version);
  });
}

export async function recordNegotiation(inquiryId: string, quotationId: string, versionId: string, input: Negotiation, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketing(inquiry, user);
    const before = await findVersion(tx, inquiryId, quotationId, versionId);
    requireRevision(before.revision, input.expectedRevision);
    if (!["ISSUED", "NEGOTIATION"].includes(before.status)) throw new ApiError(409, "Negotiation entries require an issued quotation version", "QUOTATION_NOT_ISSUED");
    if ((input.targetPrice === null) !== (input.currency === null)) throw new ApiError(422, "Supply both customer target price and currency, or leave both unknown", "INVALID_NEGOTIATION_TARGET");
    if (input.currency && input.currency !== before.quotationCurrency) throw new ApiError(422, "Customer target must use the quotation currency", "QUOTATION_CURRENCY_MISMATCH");
    const entry = await tx.quotationNegotiationEntry.create({ data: {
      quotationVersionId: versionId,
      targetPrice: input.targetPrice,
      currency: input.currency,
      customerComments: input.customerComments,
      concessionsRequested: input.concessionsRequested,
      negotiatedAt: input.negotiatedAt,
      responsibleUserId: user.id,
      outcome: input.outcome,
    } });
    const version = await tx.quotationVersion.update({ where: { id: versionId }, data: { status: "NEGOTIATION", revision: before.revision + 1 }, include: versionInclude });
    await businessAudit(tx, context, "QUOTATION_NEGOTIATION_RECORDED", "QuotationNegotiationEntry", entry.id,
      undefined, auditValues(entry), input.customerComments);
    return versionResponseDto(tx, inquiry, version);
  });
}

export async function recordCustomerOutcome(inquiryId: string, quotationId: string, versionId: string, input: RecordOutcome, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketing(inquiry, user);
    const before = await findVersion(tx, inquiryId, quotationId, versionId);
    requireRevision(before.revision, input.expectedRevision);
    if (!["ISSUED", "NEGOTIATION"].includes(before.status)) throw new ApiError(409, "Customer outcomes require an issued quotation", "QUOTATION_NOT_ISSUED");
    if (input.outcome === "COMMERCIALLY_ACCEPTED_IN_PRINCIPLE" && !input.customerOutcomeNotes.trim()) {
      throw new ApiError(422, "Acceptance in principle requires recorded customer context", "CUSTOMER_OUTCOME_DETAILS_REQUIRED");
    }
    const version = await tx.quotationVersion.update({ where: { id: versionId }, data: {
      status: input.outcome,
      customerOutcomeAt: input.customerOutcomeAt,
      customerOutcomeNotes: input.customerOutcomeNotes,
      revision: before.revision + 1,
    }, include: versionInclude });
    await businessAudit(tx, context, "QUOTATION_CUSTOMER_OUTCOME_RECORDED", "QuotationVersion", version.id, auditValues(before), auditValues(version), input.customerOutcomeNotes);
    return versionResponseDto(tx, inquiry, version);
  });
}
