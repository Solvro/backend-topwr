import { Acl } from "@holoyan/adonisjs-permissions";
import type { AclModel } from "@holoyan/adonisjs-permissions/types";
import { assertExhaustive } from "@solvro/utils/misc";
import vine from "@vinejs/vine";
import assert from "node:assert";

import type { HttpContext } from "@adonisjs/core/http";
import router from "@adonisjs/core/services/router";
import type { Constructor, LazyImport } from "@adonisjs/core/types/http";
import db from "@adonisjs/lucid/services/db";
import type { LucidModel, ModelAttributes } from "@adonisjs/lucid/types/model";

import { validateColumnDef } from "#app/decorators/typed_model";
import type { ValidatedColumnDef } from "#app/decorators/typed_model";
import {
  deletePermissionsForEntity,
  getMorphMapAlias,
  thinModel,
} from "#app/utils/permissions";
import AutoCrudController from "#controllers/auto_crud_controller";
import type {
  ControllerAction,
  HookContext,
  RouteConfigurationOptions,
  Scopes,
} from "#controllers/auto_crud_controller";
import BaseController from "#controllers/base_controller";
import { ForbiddenException } from "#exceptions/http_exceptions";
import GuideArticleDraft from "#models/guide_article_draft";
import StudentOrganizationDraft from "#models/student_organization_draft";

import {
  registerSwaggerOperation,
  registerSwaggerSchema,
} from "../../../docs/autoswagger/registry.js";
import type { SwaggerRouteContext } from "../../../docs/autoswagger/registry.js";

type ResourceType = "organization_draft" | "article_draft";

const resourceTypeEnum = vine.enum([
  "organization_draft",
  "article_draft",
] as ResourceType[]);

const listDraftsValidator = vine.compile(
  vine.object({
    resourceType: resourceTypeEnum.optional(),
  }),
);

export default class DraftsController extends BaseController {
  $configureRoutes(
    controller: LazyImport<Constructor<DraftsController>>,
    _configurationOptions?: unknown,
    swaggerContext?: SwaggerRouteContext,
  ) {
    registerSwaggerSchema(
      "DraftsListQuery",
      listDraftsValidator.toJSONSchema(),
    );

    router.get("/", [controller, "index"]).as("index");
    registerSwaggerOperation(swaggerContext, {
      method: "get",
      path: "/",
      operationId: "Drafts.index",
      tag: "Drafts",
      querySchema: "DraftsListQuery",
      responseStatus: 200,
    });
  }

  private async ensureAuthenticated(auth: HttpContext["auth"]) {
    if (!auth.isAuthenticated) {
      await auth.authenticate();
    }
  }

  private async hasReadAccess(
    auth: HttpContext["auth"],
    resourceType: ResourceType | undefined,
  ): Promise<boolean> {
    await this.ensureAuthenticated(auth);
    const user = auth.user;
    assert(user !== undefined);

    // Admin roles bypass
    if (await this.isSuperUser(auth)) {
      return true;
    }

    // Check class-level read on either draft type
    const canReadOrgDrafts = await user.hasPermission(
      "read",
      StudentOrganizationDraft,
    );
    const canReadArticleDrafts = await user.hasPermission(
      "read",
      GuideArticleDraft,
    );

    switch (resourceType) {
      case "organization_draft":
        return canReadOrgDrafts === true;
      case "article_draft":
        return canReadArticleDrafts === true;
      case undefined:
        return canReadOrgDrafts === true || canReadArticleDrafts === true;
      default:
        assertExhaustive(resourceType);
    }
  }

  /**
   * List drafts of both types with optional resource_type filter
   * GET /api/v1/drafts?resourceType=organization_draft|article_draft
   */
  async index({ request, auth }: HttpContext) {
    await this.ensureAuthenticated(auth);

    const { resourceType } = await request.validateUsing(listDraftsValidator);

    const hasAccess = await this.hasReadAccess(auth, resourceType);
    if (!hasAccess) {
      throw new ForbiddenException();
    }

    const results: {
      resourceType: ResourceType;
      data: unknown;
    }[] = [];

    const shouldFetchOrg =
      resourceType === undefined || resourceType === "organization_draft";
    const shouldFetchArticle =
      resourceType === undefined || resourceType === "article_draft";

    if (shouldFetchOrg) {
      const orgDrafts = await StudentOrganizationDraft.query()
        .preload("logo")
        .preload("cover")
        .preload("department")
        .preload("original")
        .exec();
      results.push(
        ...orgDrafts.map((draft) => ({
          resourceType: "organization_draft" as const,
          data: draft.toJSON(),
        })),
      );
    }

    if (shouldFetchArticle) {
      const articleDrafts = await GuideArticleDraft.query()
        .preload("image")
        .preload("original")
        .preload("createdBy")
        .exec();
      results.push(
        ...articleDrafts.map((draft) => ({
          resourceType: "article_draft" as const,
          data: draft.toJSON(),
        })),
      );
    }

    return { data: results };
  }
}

// =========================
// GENERIC DRAFTS CONTROLLER
// =========================

interface BaseDraft {
  createdByUserId: number;
  originalId: number | null;
}
interface BaseApproved {
  id: number;
}

export abstract class GenericDraftController<
  Approved extends LucidModel,
  Draft extends LucidModel & Scopes<LucidModel>,
  ApprovedInstance extends ModelAttributes<InstanceType<Approved>> &
    BaseApproved,
  DraftInstance extends ModelAttributes<InstanceType<Draft>> &
    ApprovedInstance &
    BaseDraft,
> extends AutoCrudController<Draft> {
  // protected readonly queryRelations = ["image", "original", "createdBy"];
  protected readonly crudRelations: string[] = [];
  protected abstract readonly model: Draft;
  protected abstract readonly approvedModel: Approved;
  protected superUserRoles: string[] = ["solvro_admin", "admin"];

  protected requiredPermissionFor(action: ControllerAction): string {
    switch (action) {
      // actions with instance-level checks - require authentication, don't check perms
      case "show":
      case "update":
      case "destroy":
      case "relationIndex":
      case "oneToOneRelationStore":
      case "oneToManyRelationStore":
      case "manyToManyRelationAttach":
      case "manyToManyRelationDetach":
      case "manyToManyRelationUpdatePivot":
        return "authOnly";
      // other actions
      case "index":
        return "read";
      case "store":
        return "create";
      default:
        assertExhaustive(action);
    }
  }

  private trimDraft(
    draft: DraftInstance,
  ): ModelAttributes<InstanceType<Approved>> {
    const result = {} as ModelAttributes<InstanceType<Approved>>;
    for (const [
      column,
      def,
    ] of this.approvedModel.$columnsDefinitions.entries()) {
      if (!validateColumnDef(def)) {
        continue;
      }
      const validatedDef = def as ValidatedColumnDef;
      if (
        !validatedDef.meta.typing.autoGenerated &&
        // @ts-expect-error -- adonis moment - column in draft doesn't work
        draft[column] !== undefined
      ) {
        // @ts-expect-error -- aaaaaaaa
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        result[column] = draft[column];
      }
    }
    return result;
  }

  protected async authorizeById(
    http: HttpContext,
    action: ControllerAction,
    ids: { localId: number },
  ) {
    // AutoCrudController's authenticate() should've ensured the user is logged in
    assert(http.auth.user !== undefined);
    const user = http.auth.user;

    if (await this.isSuperUser(http.auth)) {
      return;
    }

    // Map controller action to permission slug
    const slugMap: Record<ControllerAction, string> = {
      index: "read",
      show: "read",
      store: "create",
      update: "update",
      destroy: "destroy",
      relationIndex: "read",
      oneToOneRelationStore: "update",
      oneToManyRelationStore: "update",
      manyToManyRelationAttach: "update",
      manyToManyRelationDetach: "update",
      manyToManyRelationUpdatePivot: "update",
    };
    const slug = slugMap[action];

    // check resource- and instance-scoped permissions (yes, this checks both, i've checked the source code)
    const allowed = await user.hasPermission(
      slug,
      thinModel(this.model, ids.localId),
    );
    if (!allowed) {
      throw new ForbiddenException();
    }
  }

  /**
   * If linking to an existing article, user must be assigned to that article (per-model permission).
   *
   * typings here are a bit off, but i can't figure out a better way to type this - adonis moment
   */
  protected storeHook = async function (
    this: GenericDraftController<
      Approved,
      Draft,
      ApprovedInstance,
      DraftInstance
    >,
    ctx: {
      http: HttpContext;
      request: Partial<DraftInstance>;
    },
  ) {
    const { http, request } = ctx;

    // authenticate() should've authenticated the user already
    assert(http.auth.user !== undefined);
    const user = http.auth.user;

    request.createdByUserId = user.id as DraftInstance["createdByUserId"];

    if (await this.isSuperUser(http.auth)) {
      return;
    }

    const originalId = request.originalId;

    // For completely new drafts (no original article), require suggest_new permission on GuideArticle
    if (originalId === null || originalId === undefined) {
      const allowed = await user.hasPermission(
        "suggest_new",
        this.approvedModel,
      );
      if (!allowed) {
        throw new ForbiddenException(
          `You are not allowed to suggest new ${this.approvedModel.name} items`,
        );
      }
      return;
    }

    // For drafts editing existing articles, require suggest_edit permission on the original article
    const allowed = await user.hasPermission(
      "suggest_edit",
      thinModel(this.approvedModel, originalId),
    );
    if (!allowed) {
      throw new ForbiddenException(
        `You are not allowed to suggest edits to ${this.approvedModel.name} with id ${originalId}`,
      );
    }
  } as unknown as AutoCrudController<Draft>["storeHook"];

  protected async postStoreHook(ctx: HookContext<Draft>): Promise<void> {
    // authenticate() should've authenticated the user already
    assert(ctx.http.auth.user !== undefined);

    // grant the current user full permissions on the new draft
    await Acl.model(ctx.http.auth.user)
      .allowAll(["read", "update", "destroy"], ctx.record as AclModel)
      .addErrorContext(
        "Failed to assign permissions on the new draft instance",
      );
  }

  $configureRoutes(
    controller: LazyImport<
      Constructor<
        GenericDraftController<Approved, Draft, ApprovedInstance, DraftInstance>
      >
    >,
    configurationOptions?: RouteConfigurationOptions,
    swaggerContext?: SwaggerRouteContext,
  ) {
    super.$configureRoutes(controller, configurationOptions, swaggerContext);
    router.post("/:id/approve", [controller, "approve"]).as("approve");
    registerSwaggerOperation(swaggerContext, {
      method: "post",
      path: "/:id/approve",
      operationId: `${this.model.name}.approve`,
      tag: this.model.name,
      responseStatus: 200,
    });
  }

  async approve({ request, auth }: HttpContext) {
    return await db.transaction(async (trx) => {
      if (!auth.isAuthenticated) {
        await auth.authenticate();
      }
      assert(auth.user !== undefined);
      // Only solvro_admin can approve drafts
      const isSolvroAdmin = await auth.user.hasRole("solvro_admin");
      if (!isSolvroAdmin) {
        throw new ForbiddenException();
      }

      // Use autogenerated validator for ID
      const {
        params: { id: draftId },
      } = (await request.validateUsing(this.pathIdValidator, {
        meta: { trx },
      })) as {
        params: { id: number };
      };

      // Use findOrFail with error context
      const draft = (await this.model
        .findOrFail(draftId, { client: trx })
        .addErrorContext(
          () => `${this.model.name} with id ${draftId} not found`,
        )) as DraftInstance & InstanceType<Draft>;

      let approved: ApprovedInstance & InstanceType<Approved>;

      if (draft.originalId === null) {
        approved = (await this.approvedModel
          .create(this.trimDraft(draft), {
            client: trx,
          })
          .addErrorContext(
            () => `Failed to create new ${this.approvedModel.name}`,
          )) as ApprovedInstance & InstanceType<Approved>;
      } else {
        const existingEntry = await this.approvedModel
          .findOrFail(draft.originalId, { client: trx })
          .addErrorContext(
            () =>
              `${this.approvedModel.name} with id ${draft.originalId} not found`,
          );

        // manual merge based on solvronis data
        existingEntry.merge(this.trimDraft(draft));

        await existingEntry
          .useTransaction(trx)
          .save()
          .addErrorContext(
            () => `Failed to save updated ${this.approvedModel.name}`,
          );
        approved = existingEntry as ApprovedInstance & InstanceType<Approved>;
      }

      await draft
        .useTransaction(trx)
        .delete()
        .addErrorContext("Failed to delete GuideArticleDraft after approval");

      // Clean up any permissions scoped to the deleted instance
      const morphAlias = getMorphMapAlias(this.model);
      if (morphAlias !== null) {
        await deletePermissionsForEntity(morphAlias, draftId, trx);
      }

      return { success: true, approvedId: approved.id };
    });
  }
}
