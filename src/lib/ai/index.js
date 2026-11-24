// The image provider registry.
//
// SERVER ONLY — the providers hold credentials, so this module must never be
// imported from a Client Component. The browser-safe part of the provider
// story lives in `capabilities.js`.
//
// This is the only module the rest of the app talks to. It never names a
// provider: the active one is chosen by configuration, so adding a second
// backend is a new file plus one environment variable, not a refactor.

import config from "../config";
import * as minimax from "./providers/minimax";
import { GenerationError } from "./errors";
import { PROVIDER_IDS } from "./capabilities";

const PROVIDERS = {
  minimax,
};

/** The provider the app is configured to use. */
function active() {
  const id = config.ai.provider;
  const provider = PROVIDERS[id];

  if (!provider) {
    throw new GenerationError(
      `Unknown AI provider "${id}". Set AI_PROVIDER to one of: ${PROVIDER_IDS.join(", ")}.`,
      { status: 500, code: "unknown_provider", provider: id }
    );
  }

  return provider;
}

/** What the active provider supports. */
export const capabilities = () => active().capabilities;

/**
 * True when the server has a usable credential for the active provider.
 *
 * When this is false there is nothing real to call, and the app serves its
 * stock fallback instead of a generated picture.
 */
export const isGenerationConfigured = () => active().isConfigured();

/**
 * Generate one image. The provider reads its own credential — no key is ever
 * accepted as an argument.
 */
export const generateHairstyleImage = (request) =>
  active().generateHairstyleImage(request);

export { GenerationError };
