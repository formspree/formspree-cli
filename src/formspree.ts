import { Cancelled } from './prompt.ts';
import type {
  AccountsResponse,
  CreateFormBody,
  CreateProjectBody,
  ExportFormat,
  ExportResponse,
  FormBody,
  FormResponse,
  FormsResponse,
  ProjectResponse,
  ProjectsResponse,
  SubmissionResponse,
  SubmissionsResponse,
  ValidationResult,
} from './types.ts';
import { isObject } from './util.ts';

export interface SubmissionsQuery {
  /** The form, by its id or hashid. */
  form: string;
  limit: number;
  /** Where the page starts: an earlier page's `next_cursor`. */
  cursor?: string | undefined;
  /** False leaves out each submission's fields. */
  content: boolean;
  /** Only submissions from this time on. */
  after?: Date | undefined;
  /** Only submissions before this time, not at it. */
  before?: Date | undefined;
}

export interface Idempotent {
  idempotencyKey?: string | undefined;
}

/**
 * What a create answers with: the API body, and whether it repeats an
 * earlier create with the same Idempotency-Key, so nothing new was made.
 */
export interface Created<T> {
  body: T;
  replayed: boolean;
}

/**
 * Each operation is named after the API's operationId and resolves with
 * the API body as it came, which --json prints unchanged (docs/adr/0001).
 *
 * An operation that fails rejects: with Refused when Formspree says no,
 * with RequestFailed when no answer came back, with api.LoginRequired or
 * api.InvalidKey when the credential is missing or refused, with
 * AlreadyReported when a login it offered was turned down or failed, or
 * with prompt.Cancelled when that offer was abandoned.
 */
export interface Formspree {
  listAccounts(): Promise<AccountsResponse>;

  listProjects(query?: {
    account?: string | undefined;
  }): Promise<ProjectsResponse>;
  getProject(id: string): Promise<ProjectResponse>;
  createProject(
    body: CreateProjectBody,
    options?: Idempotent,
  ): Promise<Created<ProjectResponse>>;
  updateProject(id: string, body: { name: string }): Promise<ProjectResponse>;
  deleteProject(id: string): Promise<void>;

  listForms(query?: { project?: string | undefined }): Promise<FormsResponse>;
  getForm(id: string): Promise<FormResponse>;
  createForm(
    body: CreateFormBody,
    options?: Idempotent,
  ): Promise<Created<FormResponse>>;
  updateForm(id: string, body: FormBody): Promise<FormResponse>;
  deleteForm(id: string): Promise<void>;
  /** Needs no login. */
  validateSubmission(
    form: string,
    submission: Record<string, unknown>,
  ): Promise<ValidationResult>;

  listSubmissions(query: SubmissionsQuery): Promise<SubmissionsResponse>;
  getSubmission(id: string): Promise<SubmissionResponse>;
  deleteSubmission(id: string): Promise<void>;

  exportSubmissions(
    body: { form: string; format: ExportFormat },
    options?: Idempotent,
  ): Promise<Created<ExportResponse>>;
  getExport(id: string): Promise<ExportResponse>;
}

export class Refused extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly problem: string | undefined;
  readonly retryable: boolean;

  constructor(status: number, body: unknown) {
    super(`Refused (${status})`);
    this.name = 'Refused';
    this.status = status;
    this.body = body;
    const type = isObject(body) ? body.type : undefined;
    this.problem =
      typeof type === 'string' ? type.split('/').pop() || undefined : undefined;
    this.retryable = isObject(body) && body.retryable === true;
  }
}

export class RequestFailed extends Error {
  readonly endpoint: string;

  constructor(endpoint: string, cause: unknown) {
    super(`Request to ${endpoint} failed`, { cause });
    this.name = 'RequestFailed';
    this.endpoint = endpoint;
  }
}

export class AlreadyReported extends Error {
  constructor() {
    super('AlreadyReported');
    this.name = 'AlreadyReported';
  }
}

export const optional = async <T>(request: Promise<T>): Promise<T | null> => {
  try {
    return await request;
  } catch (error) {
    if (error instanceof AlreadyReported || error instanceof Cancelled)
      throw error;
    return null;
  }
};
