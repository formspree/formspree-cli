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

/** A page of a form's submissions to ask for. */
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

/** What a create that honors an Idempotency-Key is given. */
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
 * The CLI's one way to ask Formspree for accounts, projects, forms,
 * submissions and exports. Each operation is named after the API's
 * operationId and resolves with the API body as it came, which --json
 * prints unchanged (docs/adr/0001).
 *
 * An operation that fails rejects: with Refused when Formspree says no,
 * with RequestFailed when no answer came back, with Stopped when a login
 * it offered was turned down, or with the login's own errors. Nothing is
 * printed and no exit code is set: `v1.run` reports what's left over.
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
  /** Checks a submission against the form's rules. Needs no login. */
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

/**
 * Formspree said no. `problem` is the RFC 9457 problem's name, the end of
 * its `type` URL, like `project-not-empty`. `body` is what came back, a
 * problem or not, for the report.
 */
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

/**
 * No answer came back from Formspree to act on: the request couldn't be
 * sent, timed out, or a login couldn't be refreshed. `cause` says why.
 */
export class RequestFailed extends Error {
  readonly endpoint: string;

  constructor(endpoint: string, cause: unknown) {
    super(`Request to ${endpoint} failed`, { cause });
    this.name = 'RequestFailed';
    this.endpoint = endpoint;
  }
}

/**
 * Thrown to end a command early, once why has been said and the exit code
 * set: a login that was offered and turned down, or that didn't work.
 */
export class Stopped extends Error {
  constructor() {
    super('Stopped');
    this.name = 'Stopped';
  }
}

/**
 * Resolves with what the request resolves with, or with null when it
 * fails: for a request the command can do without. A login turned down,
 * or a question abandoned with Ctrl+C, still ends the command.
 */
export const optional = async <T>(request: Promise<T>): Promise<T | null> => {
  try {
    return await request;
  } catch (error) {
    if (error instanceof Stopped || error instanceof Cancelled) throw error;
    return null;
  }
};
