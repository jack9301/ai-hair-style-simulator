// The one error type the generation code catches.
//
// A provider that fails can fail for a lot of reasons — a rejected key, an
// empty balance, a network problem, a picture that comes back unusable — and
// the caller needs to know two things about it: what to tell the user, and
// whether the credits should come back.
//
// The `provider` field says which backend failed, so the caller can log that
// without importing the backend itself.

export class GenerationError extends Error {
  constructor(
    message,
    {
      status = 502,
      code = "generation_failed",
      provider = null,
      providerCode = null,
      retryable = false,
    } = {}
  ) {
    super(message);
    this.name = "GenerationError";
    this.status = status;
    this.code = code;
    this.provider = provider;
    // The provider's own error code, when it gave one. It is kept
    // alongside the message because the message is written for the user and
    // the code is what the log needs.
    this.providerCode = providerCode;
    // True when the same request might succeed if it is sent again.
    this.retryable = retryable;
  }
}
