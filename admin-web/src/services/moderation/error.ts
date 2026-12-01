export class ForbiddenError extends Error {
  constructor() {
    super("forbidden");
    this.name = "ForbiddenError";
  }
}

export class BadRequestError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "BadRequestError";
  }
}