// Kept apart from access.ts so modules that access.ts imports can use it.
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
