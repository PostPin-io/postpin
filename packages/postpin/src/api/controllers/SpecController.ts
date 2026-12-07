// src/users/usersController.ts
import { Controller, Get, Route } from "@tsoa/runtime";
import spec from "../build/swagger.json";
import docsTemplate from "./docs.html?raw";
// Bundled into the build, so self-hosted installs serve Swagger UI without contacting a CDN
import swaggerUiCss from "swagger-ui-dist/swagger-ui.css?url";
import swaggerUiBundleJs from "swagger-ui-dist/swagger-ui-bundle.js?url";

const docsHtml = docsTemplate
	.replace("%swagger-ui.css%", swaggerUiCss)
	.replace("%swagger-ui-bundle.js%", swaggerUiBundleJs);

@Route("v1")
export class SpecController extends Controller {
	@Get("openapi.json")
	// Explicit return types: tsoa can't map the inferred JSON type (empty arrays become never[])
	public async getOpenApiSpec(): Promise<unknown> {
		return spec;
	}

	@Get("docs")
	public async getDocsHtml(): Promise<string> {
		return docsHtml;
	}
}
