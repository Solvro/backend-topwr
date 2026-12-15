import { Acl } from "@holoyan/adonisjs-permissions";
import vine from "@vinejs/vine";

import type { HttpContext } from "@adonisjs/core/http";
import router from "@adonisjs/core/services/router";
import type { Constructor, LazyImport } from "@adonisjs/core/types/http";

import BaseController from "#controllers/base_controller";
import GuideArticle from "#models/guide_article";
import GuideArticleDraft from "#models/guide_article_draft";
import StudentOrganization from "#models/student_organization";
import StudentOrganizationDraft from "#models/student_organization_draft";
import User from "#models/user";

import {
  registerSwaggerOperation,
  registerSwaggerSchema,
} from "../../../docs/autoswagger/registry.js";
import type { SwaggerRouteContext } from "../../../docs/autoswagger/registry.js";

const resourceRegistry = {
  student_organization_drafts: StudentOrganizationDraft,
  guide_article_drafts: GuideArticleDraft,
  student_organizations: StudentOrganization,
  guide_articles: GuideArticle,
} as const;

const resourceRegistryKeys = Object.keys(
  resourceRegistry,
) as (keyof typeof resourceRegistry)[];

const actionSchema = vine.enum([
  "read",
  "create",
  "update",
  "destroy",
  "suggest_new",
  "suggest_edit",
]);

const permissionChangeValidator = vine.compile(
  vine.object({
    // user for which we're modifying perms
    userId: vine.number(),
    // the action to modify
    action: actionSchema,
    // name of the model to apply the perms to
    modelName: vine.enum(resourceRegistryKeys),
    // the id of the model instance for per-instance/row perms
    // undefined for per-model perms
    instanceId: vine.number().optional(),
  }),
);

const roleChangeValidator = vine.compile(
  vine.object({
    userId: vine.number(),
    roles: vine.array(vine.string()),
  }),
);

const listPermissionsValidator = vine.compile(
  vine.object({
    userId: vine.number(),
  }),
);

export default class PermissionsController extends BaseController {
  $configureRoutes(
    controller: LazyImport<Constructor<PermissionsController>>,
    _configurationOptions?: unknown,
    swaggerContext?: SwaggerRouteContext,
  ) {
    registerSwaggerSchema(
      "PermissionsChangeRequest",
      permissionChangeValidator.toJSONSchema(),
    );
    registerSwaggerSchema(
      "PermissionsListQuery",
      listPermissionsValidator.toJSONSchema(),
    );
    registerSwaggerSchema(
      "PermissionsRoleChangeRequest",
      roleChangeValidator.toJSONSchema(),
    );

    router.post("/allow", [controller, "allow"]).as("allow");
    router.post("/revoke", [controller, "revoke"]).as("revoke");
    router.get("/list", [controller, "listUserPermissions"]).as("list");
    router.post("/roles/assign", [controller, "assignRoles"]).as("assignRoles");
    router.post("/roles/revoke", [controller, "revokeRoles"]).as("revokeRoles");

    registerSwaggerOperation(swaggerContext, {
      method: "post",
      path: "/allow",
      operationId: "Permissions.allow",
      tag: "Permissions",
      requestSchema: "PermissionsChangeRequest",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "post",
      path: "/revoke",
      operationId: "Permissions.revoke",
      tag: "Permissions",
      requestSchema: "PermissionsChangeRequest",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "get",
      path: "/list",
      operationId: "Permissions.list",
      tag: "Permissions",
      querySchema: "PermissionsListQuery",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "post",
      path: "/roles/assign",
      operationId: "Permissions.assignRoles",
      tag: "Permissions",
      requestSchema: "PermissionsRoleChangeRequest",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "post",
      path: "/roles/revoke",
      operationId: "Permissions.revokeRoles",
      tag: "Permissions",
      requestSchema: "PermissionsRoleChangeRequest",
      responseStatus: 200,
    });
  }

  async allow({ request, auth }: HttpContext) {
    await this.requireSuperUser(auth);

    // Use vine validator
    const { userId, action, modelName, instanceId } =
      await request.validateUsing(permissionChangeValidator);

    // Use findOrFail with error context
    const targetUser = await User.findOrFail(userId).addErrorContext(
      () => `User with id ${userId} not found`,
    );

    const Model = resourceRegistry[modelName];

    if (instanceId === undefined) {
      await Acl.model(targetUser)
        .allow(action, Model)
        .addErrorContext("Failed to commit permission changes");
      return { success: true };
    }

    const instance = await Model.findOrFail(instanceId).addErrorContext(
      () => `${modelName} with id ${instanceId} not found`,
    );

    await Acl.model(targetUser)
      .allow(action, instance)
      .addErrorContext("Failed to commit permission changes");
    return { success: true };
  }

  async revoke({ request, auth }: HttpContext) {
    await this.requireSuperUser(auth);

    // Use vine validator
    const { userId, action, modelName, instanceId } =
      await request.validateUsing(permissionChangeValidator);

    // Use findOrFail with error context
    const targetUser = await User.findOrFail(userId).addErrorContext(
      () => `User with id ${userId} not found`,
    );

    const Model = resourceRegistry[modelName];
    const manager = Acl.model(targetUser);

    if (instanceId === undefined) {
      await manager
        .revoke(action, Model)
        .addErrorContext("Failed to commit permission changes");
      return { success: true };
    }

    const instance = await Model.findOrFail(instanceId).addErrorContext(
      () => `${modelName} with id ${instanceId} not found`,
    );

    await manager
      .revoke(action, instance)
      .addErrorContext("Failed to commit permission changes");
    return { success: true };
  }

  /**
   * List all permissions for a specific user
   */
  async listUserPermissions({ request, auth }: HttpContext) {
    await this.requireSuperUser(auth);

    const { userId } = await request.validateUsing(listPermissionsValidator);

    const targetUser = await User.findOrFail(userId).addErrorContext(
      () => `User with id ${userId} not found`,
    );
    const manager = Acl.model(targetUser);

    // Query roles
    const roleModels = await manager
      .roles()
      .exec()
      .addErrorContext("Failed to fetch user roles");
    const roles = roleModels.map((r) => ({
      title: r.title,
      slug: r.slug,
    }));

    // Query permissions
    const permissionModels = await manager
      .permissions()
      .addErrorContext("Failed to fetch user permissions");
    const permissions = permissionModels.map((p) => ({
      action: p.slug,
      modelName: p.entityType,
      instanceId: p.entityId,
    }));

    return {
      userId: targetUser.id,
      email: targetUser.email,
      roles,
      permissions,
    };
  }

  async assignRoles({ request, auth }: HttpContext) {
    await this.requireSuperUser(auth);

    const { userId, roles } = await request.validateUsing(roleChangeValidator);

    const targetUser = await User.findOrFail(userId).addErrorContext(
      () => `User with id ${userId} not found`,
    );

    const manager = Acl.model(targetUser);

    for (const role of roles) {
      await manager
        .assignRole(role)
        .addErrorContext(
          () => `Failed to assign role ${role} to user ${targetUser.id}`,
        );
    }

    return { success: true };
  }

  async revokeRoles({ request, auth }: HttpContext) {
    await this.requireSuperUser(auth);

    const { userId, roles } = await request.validateUsing(roleChangeValidator);

    const targetUser = await User.findOrFail(userId).addErrorContext(
      () => `User with id ${userId} not found`,
    );

    const manager = Acl.model(targetUser);

    for (const role of roles) {
      await manager
        .revokeRole(role)
        .addErrorContext(
          () => `Failed to revoke role ${role} from user ${targetUser.id}`,
        );
    }

    return { success: true };
  }
}
