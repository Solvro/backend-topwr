import type { JSONSchema7 } from "json-schema";

import type { LucidModel } from "@adonisjs/lucid/types/model";

import { validateColumnDef } from "#app/decorators/typed_model";
import type { ValidatedColumnDef } from "#app/decorators/typed_model";
import { AutogenCacheEntry } from "#utils/model_autogen";

import { getExistingModels } from "./get_existing_models.js";
import { swaggerRegistry } from "./registry.js";
import type { SwaggerOperation } from "./registry.js";

export class AutoSwaggerService {
  private specTemplate = {
    openapi: "3.1.0",
    info: {
      title: "ToPWR API",
    },
    paths: {},
    components: {
      schemas: {} as Record<string, unknown>,
    },
  };

  public async generateSpec() {
    await this.generateSchemas();

    return {
      ...this.specTemplate,
      paths: this.generatePaths(),
    };
  }

  private async generateSchemas() {
    const models = await getExistingModels();

    for (const model of models) {
      const entry = AutogenCacheEntry.for(model);

      const createSchema = entry.storeValidator.toJSONSchema();
      const updateSchema = entry.updateValidator.toJSONSchema();

      this.applyColumnMetadata(model, createSchema);
      this.applyColumnMetadata(model, updateSchema);

      this.specTemplate.components.schemas[`${model.name}Create`] =
        createSchema;
      this.specTemplate.components.schemas[`${model.name}Update`] =
        updateSchema;
      this.specTemplate.components.schemas[`${model.name}Response`] =
        createSchema;
    }

    Object.assign(
      this.specTemplate.components.schemas,
      swaggerRegistry.schemas,
    );
  }

  private generatePaths() {
    const paths: Record<string, Record<string, unknown>> = {};

    for (const operation of swaggerRegistry.operations) {
      const openApiOperation: Record<string, unknown> = {
        operationId: operation.operationId,
        tags: [operation.tag ?? operation.operationId.split(".")[0]],
        responses: this.generateResponses(operation),
      };

      const parameters = this.generateParameters(operation);
      if (parameters.length > 0) {
        openApiOperation.parameters = parameters;
      }

      const requestBody = this.generateRequestBody(operation);
      if (requestBody !== undefined) {
        openApiOperation.requestBody = requestBody;
      }

      const openApiPath = operation.path.replace(/:([a-zA-Z0-9_]+)/g, "{$1}");

      paths[openApiPath] ??= {};
      paths[openApiPath][operation.method] = openApiOperation;
    }

    return paths;
  }

  private generateResponses(operation: SwaggerOperation) {
    const status =
      operation.responseStatus ??
      (operation.responseSchema === undefined ? 204 : 200);
    const response: Record<string, unknown> = {
      description: status === 204 ? "No content" : "Successful response",
    };

    if (operation.responseSchema !== undefined) {
      const schema =
        operation.responseIsArray === true
          ? {
              type: "array",
              items: {
                $ref: `#/components/schemas/${operation.responseSchema}`,
              },
            }
          : { $ref: `#/components/schemas/${operation.responseSchema}` };

      response.content = { "application/json": { schema } };
    }

    return { [String(status)]: response };
  }

  private generateParameters(operation: SwaggerOperation) {
    const pathParameters = [
      ...operation.path.matchAll(/:([A-Za-z0-9_]+)|\{([^}]+)\}/g),
    ].map((match) => match[1] || match[2]);
    const parameters: Record<string, unknown>[] = pathParameters.map(
      (name) => ({
        name,
        in: "path",
        required: true,
        schema: { type: "string" },
      }),
    );

    if (operation.querySchema === undefined) {
      return parameters;
    }

    const querySchema = swaggerRegistry.getSchema(operation.querySchema);
    if (querySchema === undefined) {
      throw new Error(
        `Query schema '${operation.querySchema}' is not registered`,
      );
    }

    const required = new Set(querySchema.required ?? []);

    for (const [name, schema] of Object.entries(querySchema.properties ?? {})) {
      if (typeof schema !== "boolean") {
        parameters.push({
          name,
          in: "query",
          required: required.has(name),
          schema,
        });
      }
    }

    return parameters;
  }

  private generateRequestBody(operation: SwaggerOperation) {
    if (
      operation.requestSchema === undefined &&
      operation.requestBodyContent === undefined
    ) {
      return undefined;
    }

    return {
      required: operation.requestBodyRequired ?? true,
      content: operation.requestBodyContent ?? {
        "application/json": {
          schema: {
            $ref: `#/components/schemas/${operation.requestSchema}`,
          },
        },
      },
    };
  }

  private applyColumnMetadata(model: LucidModel, schema: JSONSchema7) {
    const properties = schema.properties;

    if (properties === undefined) {
      return;
    }

    for (const [name, rawField] of model.$columnsDefinitions.entries()) {
      if (!validateColumnDef(rawField)) {
        continue;
      }

      if (!Object.hasOwn(properties, name)) {
        continue;
      }

      const property = properties[name];

      if (typeof property === "boolean") {
        continue;
      }

      const field = rawField as ValidatedColumnDef;
      const typing = field.meta.typing;

      if (typing.description !== undefined) {
        property.description = typing.description;
      }

      if (typing.dateFormat !== undefined) {
        const isNullable = Array.isArray(property.type)
          ? property.type.includes("null")
          : false;

        property.type = isNullable ? ["string", "null"] : "string";

        property.format =
          typing.dateFormat === "dateTime" ? "date-time" : typing.dateFormat;
      }
    }
  }
}
