import { Refused } from '../../src/formspree.ts';
import type {
  Created,
  Formspree,
  Idempotent,
  SubmissionsQuery,
} from '../../src/formspree.ts';
import type {
  Account,
  ActionInput,
  CreateFormBody,
  CreateProjectBody,
  ExportFormat,
  FormAction,
  FormBody,
  FormDetail,
  FormSummary,
  NextStep,
  Project,
  Submission,
  SubmissionExport,
  ValidationResult,
} from '../../src/types.ts';
import * as v1 from '../../src/v1.ts';

const API = 'https://formspree.io/api/v1';

export type Operation = keyof Formspree;

/** The problem Formspree answers with for an id it has nothing under. */
export const notFound = {
  type: 'https://help.formspree.io/problems/not-found',
  title: 'Not found',
  status: 404,
  detail: 'Nothing with that id exists.',
  retryable: false,
};

/** The problem Formspree answers with for a project that still has forms. */
export const projectNotEmpty = {
  type: 'https://help.formspree.io/problems/project-not-empty',
  title: 'Project not empty',
  status: 409,
  detail: 'The project has forms. Delete them first.',
  retryable: false,
};

const summary = ({
  fields: _fields,
  captcha: _captcha,
  actions: _actions,
  submission_url: _url,
  ...rest
}: FormDetail): FormSummary => rest;

/**
 * An action as Formspree reports it once it's saved: an email address
 * waits to be verified and an app to be connected.
 */
const reported = (action: ActionInput): FormAction => {
  if ('app' in action) return { app: action.app, status: 'needs_connection' };
  if (action.type === 'email') {
    return {
      type: 'email',
      to: [action.to].flat(),
      status: 'pending_verification',
    };
  }
  return { type: action.type, status: 'active' };
};

/**
 * Formspree in memory, for command tests: the Formspree port over records
 * a test puts in and reads back. It answers as the API does: lists narrow
 * to their account, project or form, submissions come newest first a page
 * at a time, an id it has nothing under is refused with a 404, and a
 * project with forms in it can't be deleted. It changes a record by
 * replacing it, so the objects a test puts in stay as they were.
 *
 * What a test can't put in a record, it scripts: `fail` for a refusal or
 * an error, `progress` for an export that finishes, `validation` for what
 * a submission check finds.
 */
export class FakeFormspree implements Formspree {
  accounts: Account[] = [
    { id: 'acct_aaaaaaaaaaaaaaaaaaaa', name: null, kind: 'personal' },
  ];
  projects: Project[] = [];
  forms: FormDetail[] = [];
  submissions: Submission[] = [];
  exports: SubmissionExport[] = [];

  /** The next steps Formspree adds to a form or project it answers with. */
  nextSteps: NextStep[] | undefined;
  /** What a check of a submission finds. */
  validation: ValidationResult = { valid: true, errors: [] };
  /** What each check on an export finds, in turn. */
  progress: Partial<SubmissionExport>[] = [];

  /** Every operation called, in order, without trailing undefined arguments. */
  readonly calls: { operation: Operation; args: unknown[] }[] = [];

  #failures: { operation: Operation; error: Error; id?: string }[] = [];
  #replays = new Map<string, unknown>();
  #made = 0;

  /**
   * Makes the next call to `operation` reject with `error`, or the next
   * `times` calls. With `id`, only calls for that id count. After that,
   * the operation answers as usual again.
   */
  fail(
    operation: Operation,
    error: Error,
    { id, times = 1 }: { id?: string; times?: number } = {},
  ): void {
    for (let i = 0; i < times; i++) {
      this.#failures.push({ operation, error, ...(id ? { id } : {}) });
    }
  }

  /** The arguments of each call to `operation`, in order. */
  sent(operation: Operation): unknown[][] {
    return this.calls
      .filter((call) => call.operation === operation)
      .map((call) => call.args);
  }

  async listAccounts() {
    this.#call('listAccounts');
    return { accounts: structuredClone(this.accounts) };
  }

  async listProjects(query?: { account?: string | undefined }) {
    this.#call('listProjects', query);
    const projects = this.projects.filter(
      (project) => !query?.account || project.account_id === query.account,
    );
    return { projects: structuredClone(projects) };
  }

  async getProject(id: string) {
    this.#call('getProject', id);
    return this.#answer({ project: this.#project(id) });
  }

  async createProject(body: CreateProjectBody, options?: Idempotent) {
    this.#call('createProject', body, options);
    return this.#idempotent('createProject', options, () => {
      const project = this.#newProject(body.name ?? null, body.account_id);
      return this.#answer({ project });
    });
  }

  async updateProject(id: string, body: { name: string }) {
    this.#call('updateProject', id, body);
    const project = { ...this.#project(id), name: body.name };
    this.projects = this.projects.map((p) => (p.id === id ? project : p));
    return this.#answer({ project });
  }

  async deleteProject(id: string) {
    this.#call('deleteProject', id);
    this.#project(id);
    if (this.forms.some((form) => form.project_id === id)) {
      throw new Refused(409, projectNotEmpty);
    }
    this.projects = this.projects.filter((project) => project.id !== id);
  }

  async listForms(query?: { project?: string | undefined }) {
    this.#call('listForms', query);
    if (query?.project) this.#project(query.project);
    const forms = this.forms.filter(
      (form) => !query?.project || form.project_id === query.project,
    );
    return { forms: structuredClone(forms.map(summary)) };
  }

  async getForm(id: string) {
    this.#call('getForm', id);
    return this.#answer({ form: this.#form(id) });
  }

  async createForm(body: CreateFormBody, options?: Idempotent) {
    this.#call('createForm', body, options);
    return this.#idempotent('createForm', options, () => {
      const project = body.project_id
        ? this.#project(body.project_id)
        : body.project
          ? this.#newProject(body.project, body.account_id)
          : null;
      const hashid = `f${String(++this.#made).padStart(7, '0')}`;
      const form = this.#changed(
        {
          id: `form_${this.#made}`,
          name: null,
          project_id: project?.id ?? null,
          hashid,
          url: `https://formspree.io/f/${hashid}`,
          key: null,
          links: { dashboard: `https://formspree.io/forms/${hashid}` },
        },
        body,
      );
      this.forms.push(form);
      return this.#answer({ form });
    });
  }

  async updateForm(id: string, body: FormBody) {
    this.#call('updateForm', id, body);
    const old = this.#form(id);
    const form = this.#changed(old, body);
    this.forms = this.forms.map((f) => (f === old ? form : f));
    return this.#answer({ form });
  }

  async deleteForm(id: string) {
    this.#call('deleteForm', id);
    const form = this.#form(id);
    this.forms = this.forms.filter((other) => other !== form);
    this.submissions = this.submissions.filter((s) => s.form_id !== form.id);
  }

  async validateSubmission(form: string, submission: Record<string, unknown>) {
    this.#call('validateSubmission', form, submission);
    this.#form(form);
    return structuredClone(this.validation);
  }

  async listSubmissions(query: SubmissionsQuery) {
    this.#call('listSubmissions', query);
    const form = this.#form(query.form);
    const matching = this.submissions
      .filter((submission) => {
        const at = new Date(submission.created_at);
        return (
          submission.form_id === form.id &&
          (!query.after || at >= query.after) &&
          (!query.before || at < query.before)
        );
      })
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const start = Number(query.cursor ?? 0);
    const end = start + query.limit;
    const page = matching
      .slice(start, end)
      .map(({ fields, ...rest }) =>
        query.content && fields ? { ...rest, fields } : rest,
      );
    const hasMore = end < matching.length;
    return structuredClone({
      submissions: page,
      total_count: matching.length,
      has_more: hasMore,
      next_cursor: hasMore ? String(end) : null,
      links: {
        self: `${API}/submissions?form_id=${form.id}`,
        form: `${API}/forms/${form.id}`,
      },
    });
  }

  async getSubmission(id: string) {
    this.#call('getSubmission', id);
    return { submission: structuredClone(this.#submission(id)) };
  }

  async deleteSubmission(id: string) {
    this.#call('deleteSubmission', id);
    const submission = this.#submission(id);
    this.submissions = this.submissions.filter((s) => s !== submission);
  }

  async exportSubmissions(
    body: { form: string; format: ExportFormat },
    options?: Idempotent,
  ) {
    this.#call('exportSubmissions', body, options);
    return this.#idempotent('exportSubmissions', options, () => {
      const form = this.#form(body.form);
      const id = `exp_${++this.#made}`;
      const started: SubmissionExport = {
        id,
        form_id: form.id,
        status: 'pending',
        url: null,
        links: {
          self: `${API}/exports/${id}`,
          form: `${API}/forms/${form.id}`,
        },
      };
      this.exports.push(started);
      return { export: structuredClone(started) };
    });
  }

  async getExport(id: string) {
    this.#call('getExport', id);
    const found = this.exports.find((e) => e.id === id);
    if (!found) throw new Refused(404, notFound);
    const checked = { ...found, ...this.progress.shift() };
    this.exports = this.exports.map((e) => (e === found ? checked : e));
    return { export: structuredClone(checked) };
  }

  /** Records the call, then fails it if a test said to. */
  #call(operation: Operation, ...args: unknown[]): void {
    while (args.length && args.at(-1) === undefined) args.pop();
    this.calls.push({ operation, args: structuredClone(args) });
    const failure = this.#failures.find(
      (f) => f.operation === operation && (!f.id || f.id === args[0]),
    );
    if (!failure) return;
    this.#failures = this.#failures.filter((f) => f !== failure);
    throw failure.error;
  }

  /** A copy of a form or project, with the next steps a test set. */
  #answer<T extends object>(body: T): T & { next_steps?: NextStep[] } {
    return structuredClone(
      this.nextSteps ? { ...body, next_steps: this.nextSteps } : body,
    );
  }

  /** The first create's answer again for a reused Idempotency-Key. */
  #idempotent<T>(
    operation: Operation,
    options: Idempotent | undefined,
    create: () => T,
  ): Created<T> {
    const key =
      options?.idempotencyKey && `${operation} ${options.idempotencyKey}`;
    if (key && this.#replays.has(key)) {
      return {
        body: structuredClone(this.#replays.get(key) as T),
        replayed: true,
      };
    }
    const body = create();
    if (key) this.#replays.set(key, structuredClone(body));
    return { body, replayed: false };
  }

  #newProject(name: string | null, account?: string): Project {
    const id = `proj_${++this.#made}`;
    const project: Project = {
      id,
      account_id: account ?? this.accounts[0]?.id ?? 'acct_none',
      kind: 'cli',
      name,
      timezone: null,
      domain_whitelist: null,
      links: { dashboard: `https://formspree.io/projects/${id}` },
    };
    this.projects.push(project);
    return project;
  }

  /** The form with what `body` sets. */
  #changed(form: FormDetail, body: FormBody): FormDetail {
    const { name, key, fields, captcha, actions } = body;
    return {
      ...form,
      ...(name !== undefined ? { name } : {}),
      ...(key !== undefined ? { key } : {}),
      ...(fields !== undefined ? { fields } : {}),
      ...(captcha !== undefined ? { captcha } : {}),
      ...(actions !== undefined ? { actions: actions.map(reported) } : {}),
    };
  }

  #project(id: string): Project {
    const project = this.projects.find((p) => p.id === id);
    if (!project) throw new Refused(404, notFound);
    return project;
  }

  /** A form by its id or its hashid. */
  #form(id: string): FormDetail {
    const form = this.forms.find((f) => f.id === id || f.hashid === id);
    if (!form) throw new Refused(404, notFound);
    return form;
  }

  #submission(id: string): Submission {
    const submission = this.submissions.find((s) => s.id === id);
    if (!submission) throw new Refused(404, notFound);
    return submission;
  }
}

/**
 * Puts a new FakeFormspree behind every command the test runs, and
 * returns it. Call it in `beforeEach`, so no test sees another's records.
 */
export const fakeFormspree = (): FakeFormspree => {
  const fake = new FakeFormspree();
  v1.connectWith(() => fake);
  return fake;
};
