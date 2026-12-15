import type { JSONSchema7 } from "json-schema";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

export interface SwaggerOperation {
  method: HttpMethod;
  path: string;
  operationId: string;
  tag?: string;
  responseStatus?: number;
  requestSchema?: string;
  requestBodyRequired?: boolean;
  requestBodyContent?: Record<string, { schema: JSONSchema7 }>;
  querySchema?: string;
  responseSchema?: string;
  responseIsArray?: boolean;
}

export interface SwaggerRouteContext {
  basePath: string;
}

class SwaggerRegistry {
  #operations: SwaggerOperation[] = [];
  #schemas = new Map<string, JSONSchema7>();

  register(operation: SwaggerOperation) {
    this.#operations.push(operation);
  }

  registerSchema(name: string, schema: JSONSchema7) {
    this.#schemas.set(name, schema);
  }

  registerAtBasePath(
    basePath: string,
    operation: Omit<SwaggerOperation, "path"> & {
      path: string;
    },
  ) {
    const normalizedBasePath = basePath.replace(/\/+$/, "");
    const normalizedPath = operation.path.replace(/^\/+/, "");

    this.register({
      ...operation,
      path:
        normalizedPath.length === 0
          ? normalizedBasePath
          : `${normalizedBasePath}/${normalizedPath}`,
    });
  }
  get operations(): readonly SwaggerOperation[] {
    return [...this.#operations];
  }

  get schemas(): Readonly<Record<string, JSONSchema7>> {
    return Object.fromEntries(this.#schemas);
  }

  getSchema(name: string): JSONSchema7 | undefined {
    return this.#schemas.get(name);
  }
}

export const swaggerRegistry = new SwaggerRegistry();

export function registerSwaggerOperation(
  context: SwaggerRouteContext | undefined,
  operation: Omit<SwaggerOperation, "path"> & { path: string },
): void {
  if (context === undefined) {
    return;
  }

  swaggerRegistry.registerAtBasePath(context.basePath, operation);
}

export function registerSwaggerSchema(name: string, schema: JSONSchema7): void {
  swaggerRegistry.registerSchema(name, schema);
}
