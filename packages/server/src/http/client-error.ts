/** Client-facing write failure with a stable API code (not message-matched in routes). */
export class HttpClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "HttpClientError";
    this.code = code;
    this.status = status;
  }
}

export type MappedClientError = {
  status: number;
  code: string;
  message: string;
};

export function mapHttpClientError(error: unknown): MappedClientError | undefined {
  if (error instanceof HttpClientError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  return undefined;
}
