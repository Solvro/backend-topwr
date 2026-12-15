import vine from "@vinejs/vine";

import type { HttpContext } from "@adonisjs/core/http";
import router from "@adonisjs/core/services/router";
import type { Constructor, LazyImport } from "@adonisjs/core/types/http";
import db from "@adonisjs/lucid/services/db";

import User from "#app/models/user";
import {
  ConflictException,
  InternalServerException,
} from "#exceptions/http_exceptions";

import {
  registerSwaggerOperation,
  registerSwaggerSchema,
} from "../../../docs/autoswagger/registry.js";
import type { SwaggerRouteContext } from "../../../docs/autoswagger/registry.js";
import BaseController from "../base_controller.js";

//should check if email is unique and more conditions on password
const createUserValidator = vine.compile(
  vine.object({
    fullName: vine.string().optional(),
    email: vine.string().email(),
    password: vine.string().minLength(8),
  }),
);

const updateUserValidator = vine.compile(
  vine.object({
    fullName: vine.string().optional(),
    email: vine.string().email().optional(),
    password: vine.string().minLength(8).optional(),
  }),
);

const paginationValidator = vine.compile(
  vine.object({
    page: vine.number().min(1).optional(),
    limit: vine.number().min(1).max(100).optional(),
  }),
);

const userIdParamValidator = vine.compile(
  vine.object({
    params: vine.object({
      id: vine.number(),
    }),
  }),
);

export default class UsersController extends BaseController {
  $configureRoutes(
    controller: LazyImport<Constructor<UsersController>>,
    _configurationOptions?: unknown,
    swaggerContext?: SwaggerRouteContext,
  ) {
    registerSwaggerSchema(
      "UsersPaginationQuery",
      paginationValidator.toJSONSchema(),
    );
    registerSwaggerSchema(
      "UsersCreateRequest",
      createUserValidator.toJSONSchema(),
    );
    registerSwaggerSchema(
      "UsersUpdateRequest",
      updateUserValidator.toJSONSchema(),
    );

    router.get("/", [controller, "findAll"]).as("users.list");
    router.get("/:id", [controller, "findOne"]).as("users.show");
    router.delete("/:id", [controller, "delete"]).as("users.delete");
    router.patch("/:id", [controller, "update"]).as("users.update");
    router.post("/", [controller, "create"]).as("users.create");

    registerSwaggerOperation(swaggerContext, {
      method: "get",
      path: "/",
      operationId: "Users.list",
      tag: "Users",
      querySchema: "UsersPaginationQuery",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "get",
      path: "/:id",
      operationId: "Users.show",
      tag: "Users",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "delete",
      path: "/:id",
      operationId: "Users.delete",
      tag: "Users",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "patch",
      path: "/:id",
      operationId: "Users.update",
      tag: "Users",
      requestSchema: "UsersUpdateRequest",
      responseStatus: 200,
    });
    registerSwaggerOperation(swaggerContext, {
      method: "post",
      path: "/",
      operationId: "Users.create",
      tag: "Users",
      requestSchema: "UsersCreateRequest",
      responseStatus: 200,
    });
  }

  async findAll({ request, auth }: HttpContext) {
    await this.requireSuperUser(auth);

    const { page = 1, limit = 10 } =
      await request.validateUsing(paginationValidator);

    const users = await User.query()
      .select("id", "fullName", "email")
      .paginate(page, limit);

    return { data: users };
  }

  async findOne({ request, auth }: HttpContext) {
    const {
      params: { id },
    } = await request.validateUsing(userIdParamValidator);

    await this.requireSuperUser(auth);

    const targetUser = await User.query()
      .select("id", "fullName", "email")
      .where("id", id)
      .firstOrFail()
      .addErrorContext(() => `User with id ${id} not found`);

    return { data: targetUser };
  }

  async delete({ request, auth }: HttpContext) {
    const {
      params: { id },
    } = await request.validateUsing(userIdParamValidator);

    await this.requireSuperUser(auth);
    await db.transaction(async (trx) => {
      const targetUser = await User.findOrFail(id, {
        client: trx,
      }).addErrorContext(() => `User with id ${id} not found`);

      await targetUser.delete();
    });

    return { success: true };
  }

  async update({ request, auth }: HttpContext) {
    const {
      params: { id },
    } = await request.validateUsing(userIdParamValidator);

    await this.requireSuperUser(auth);
    const payload = await request.validateUsing(updateUserValidator);

    const updatedUser = await db.transaction(async (trx) => {
      const targetUser = await User.query({ client: trx })
        .where("id", id)
        .firstOrFail()
        .addErrorContext(() => `User with id ${id} not found`);

      targetUser.merge(payload);

      try {
        await targetUser.save();
      } catch (error: unknown) {
        const dbError = error as { code?: string };
        if (dbError.code === "23505") {
          throw new ConflictException("User with this email already exists");
        }
        throw new InternalServerException("Failed to save changes", {
          cause: error,
        });
      }

      return targetUser;
    });

    return {
      success: true,
      data: {
        id: updatedUser.id,
        fullName: updatedUser.fullName,
        email: updatedUser.email,
      },
    };
  }

  async create({ request, auth }: HttpContext) {
    await this.requireSuperUser(auth);

    const payload = await request.validateUsing(createUserValidator);

    const newUser = await db.transaction(async (trx) => {
      try {
        return await User.create(payload, { client: trx });
      } catch (error: unknown) {
        const dbError = error as { code?: string };
        if (dbError.code === "23505") {
          throw new ConflictException("User with this email already exists");
        }
        throw new InternalServerException("Failed to create the user", {
          cause: error,
        });
      }
    });
    return {
      success: true,
      data: {
        id: newUser.id,
        fullName: newUser.fullName,
        email: newUser.email,
      },
    };
  }
}
