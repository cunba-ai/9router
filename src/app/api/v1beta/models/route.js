import { PROVIDER_MODELS } from "@/shared/constants/models";
import { getDisabledProviders, isProviderInDisabledSet } from "@/sse/services/providerSwitch.js";

/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*"
    }
  });
}

/**
 * GET /v1beta/models - Gemini compatible models list
 * Returns models in Gemini API format
 */
export async function GET() {
  try {
    const models = [];
    const seen = new Set();

    function addModel({ name, displayName, description, methods = ["generateContent"] }) {
      if (seen.has(name)) return;
      seen.add(name);
      models.push({
        name,
        displayName,
        description,
        supportedGenerationMethods: methods,
        inputTokenLimit: 128000,
        outputTokenLimit: 8192,
      });
    }
    
    // Catalog keys are published prefixes (id or alias), so both sides go through
    // the shared comparison; a stored alias such as "oc" switches the provider off
    // here as well. With nothing switched off no key is resolved at all.
    const disabledProviders = await getDisabledProviders();
    const nothingSwitchedOff = disabledProviders.length === 0;
    for (const [provider, providerModels] of Object.entries(PROVIDER_MODELS)) {
      if (!nothingSwitchedOff && isProviderInDisabledSet(disabledProviders, provider)) continue;
      for (const model of providerModels) {
        addModel({
          name: `models/${provider}/${model.id}`,
          displayName: model.name || model.id,
          description: `${provider} model: ${model.name || model.id}`,
        });

        if (provider === "gemini") {
          addModel({
            name: `models/${model.id}`,
            displayName: model.name || model.id,
            description: `Gemini model: ${model.name || model.id}`,
            methods: ["generateContent", "streamGenerateContent"],
          });
        }
      }
    }

    return Response.json({ models });
  } catch (error) {
    console.log("Error fetching models:", error);
    return Response.json({ error: { message: error.message } }, { status: 500 });
  }
}
