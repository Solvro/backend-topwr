import router from "@adonisjs/core/services/router";
import type { Constructor, LazyImport } from "@adonisjs/core/types/http";

import BaseController from "#controllers/base_controller";
import { aboutUsLinkTypeOrder, compareLinkTypes } from "#enums/link_type";
import AboutUsGeneral from "#models/about_us_general";
import AboutUsGeneralLink from "#models/about_us_general_link";

import { registerSwaggerOperation } from "../../../docs/autoswagger/registry.js";
import type { SwaggerRouteContext } from "../../../docs/autoswagger/registry.js";

export default class AboutUsController extends BaseController {
  $configureRoutes(
    controller: LazyImport<Constructor<AboutUsController>>,
    _configurationOptions?: unknown,
    swaggerContext?: SwaggerRouteContext,
  ) {
    router.get("/", [controller, "show"]).as("show");
    registerSwaggerOperation(swaggerContext, {
      method: "get",
      path: "/",
      operationId: "AboutUs.show",
      tag: "AboutUs",
      responseStatus: 200,
    });
  }

  async show() {
    const aboutUs = await AboutUsGeneral.query()
      .where("id", 1)
      .orderBy("created_at", "asc")
      .preload("coverPhoto")
      .firstOrFail()
      .addErrorContext("No about us data found in database");
    const solvroSocialLinks = await AboutUsGeneralLink.all();
    return {
      data: {
        aboutUs,
        solvroSocialLinks: solvroSocialLinks.sort((a, b) =>
          compareLinkTypes(a.linkType, b.linkType, aboutUsLinkTypeOrder),
        ),
      },
    };
  }
}
