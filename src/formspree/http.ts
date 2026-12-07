import * as api from '../api.ts';
import type { ApiRequest, ApiResponse } from '../api.ts';
import * as failure from '../failure.ts';
import type { Formspree, Idempotent } from '../formspree.ts';
import { Refused, RequestFailed, Stopped } from '../formspree.ts';
import { logIn } from '../login.ts';
import * as messages from '../messages.ts';
import * as oauth from '../oauth.ts';
import * as prompt from '../prompt.ts';

/** What the HTTP adapter needs from the command line. */
export interface ConnectArgs {
  key?: string | undefined;
  json?: boolean | undefined;
}

/** A path segment for an id the user typed. */
const segment = (id: string): string => encodeURIComponent(id);

const idempotencyHeaders = ({ idempotencyKey }: Idempotent = {}):
  Record<string, string> | undefined =>
  idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined;

/**
 * Whether the response repeats an earlier request with the same
 * Idempotency-Key, so nothing new was created.
 */
const replayed = (response: ApiResponse): boolean =>
  String(response.headers?.['idempotent-replayed']).toLowerCase() === 'true';

/**
 * Offers to log in, for a command that found no login it can use, then
 * logs in. Resolves with true once there's a login to send the request
 * with, and with false when it's not the place to ask: with --json, off a
 * terminal, or on a server the CLI has no client id for. A login that's
 * turned down, or that fails, ends the command.
 */
const offerLogin = async (
  args: ConnectArgs,
  error: api.LoginRequired,
  endpoint: string,
): Promise<boolean> => {
  const clientId = oauth.clientIdFor(endpoint);
  if (args.json || !prompt.interactive() || !clientId) return false;

  const agreed = await prompt.session((p) =>
    p.confirm({ message: `${error.message}. Log in now?`, initialValue: true }),
  );
  if (!agreed) {
    messages.loginRequired(error.message);
    process.exitCode = failure.EXIT.auth;
    throw new Stopped();
  }

  // On stderr, with the question: stdout is the command's own output.
  if (!(await logIn({ endpoint, clientId, stderr: true }))) {
    throw new Stopped();
  }
  return true;
};

/**
 * The Formspree port over HTTP, for one command: it sends each request
 * with the API key or the stored login, refreshing the login when it has
 * expired.
 *
 * The command's first request, and only that one, offers to log in when
 * it finds no login it can use, then is sent again. By the time a spinner
 * runs, the first request is over, so the question never lands under one.
 * `offerLogin: false` is for a command whose answer is whether there's a
 * login.
 */
export const connect = (
  args: ConnectArgs,
  { offerLogin: offers = true }: { offerLogin?: boolean } = {},
): Formspree => {
  let first = true;

  const send = async <T>(
    request: ApiRequest,
    { anonymous = false }: { anonymous?: boolean } = {},
  ): Promise<ApiResponse<T>> => {
    const endpoint = oauth.endpoint();
    const asks = first && offers;
    if (first) messages.usingEndpoint(endpoint, { stderr: true });
    first = false;

    const attempt = (): Promise<ApiResponse<T>> =>
      anonymous
        ? api.anonymous<T>(endpoint, request)
        : api.request<T>(endpoint, request, { key: api.apiKey(args.key) });

    let response: ApiResponse<T>;
    try {
      try {
        response = await attempt();
      } catch (error) {
        const offered =
          asks &&
          error instanceof api.LoginRequired &&
          (await offerLogin(args, error, endpoint));
        if (!offered) throw error;
        response = await attempt();
      }
    } catch (error) {
      if (
        error instanceof api.LoginRequired ||
        error instanceof api.InvalidKey ||
        error instanceof Stopped ||
        error instanceof prompt.Cancelled
      ) {
        throw error;
      }
      throw new RequestFailed(endpoint, error);
    }

    if (response.status >= 200 && response.status < 300) return response;
    throw new Refused(response.status, response.data);
  };

  const body = async <T>(
    request: ApiRequest,
    options?: { anonymous?: boolean },
  ): Promise<T> => (await send<T>(request, options)).data;

  const created = async <T>(request: ApiRequest) => {
    const response = await send<T>(request);
    return { body: response.data, replayed: replayed(response) };
  };

  const none = async (request: ApiRequest): Promise<void> => {
    await send(request);
  };

  return {
    listAccounts: () => body({ method: 'get', path: '/api/v1/accounts' }),

    listProjects: ({ account } = {}) =>
      body({
        method: 'get',
        path: '/api/v1/projects',
        params: account ? { account_id: account } : undefined,
      }),
    getProject: (id) =>
      body({ method: 'get', path: `/api/v1/projects/${segment(id)}` }),
    createProject: (data, options) =>
      created({
        method: 'post',
        path: '/api/v1/projects',
        data,
        headers: idempotencyHeaders(options),
      }),
    updateProject: (id, data) =>
      body({ method: 'patch', path: `/api/v1/projects/${segment(id)}`, data }),
    deleteProject: (id) =>
      none({ method: 'delete', path: `/api/v1/projects/${segment(id)}` }),

    listForms: ({ project } = {}) =>
      body({
        method: 'get',
        path: '/api/v1/forms',
        params: project ? { project_id: project } : undefined,
      }),
    getForm: (id) =>
      body({ method: 'get', path: `/api/v1/forms/${segment(id)}` }),
    createForm: (data, options) =>
      created({
        method: 'post',
        path: '/api/v1/forms',
        data,
        headers: idempotencyHeaders(options),
      }),
    updateForm: (id, data) =>
      body({ method: 'patch', path: `/api/v1/forms/${segment(id)}`, data }),
    deleteForm: (id) =>
      none({ method: 'delete', path: `/api/v1/forms/${segment(id)}` }),
    validateSubmission: (form, data) =>
      body(
        {
          method: 'post',
          path: `/api/v1/forms/${segment(form)}/validate`,
          data,
        },
        { anonymous: true },
      ),

    listSubmissions: ({ form, limit, cursor, content, after, before }) =>
      body({
        method: 'get',
        path: '/api/v1/submissions',
        params: {
          form_id: form,
          limit: String(limit),
          ...(cursor ? { cursor } : {}),
          ...(content ? {} : { exclude: 'content' }),
          ...(after ? { created_after: after.toISOString() } : {}),
          ...(before ? { created_before: before.toISOString() } : {}),
        },
      }),
    getSubmission: (id) =>
      body({ method: 'get', path: `/api/v1/submissions/${segment(id)}` }),
    deleteSubmission: (id) =>
      none({ method: 'delete', path: `/api/v1/submissions/${segment(id)}` }),

    exportSubmissions: ({ form, format }, options) =>
      created({
        method: 'post',
        path: '/api/v1/exports',
        data: { form_id: form, format },
        headers: idempotencyHeaders(options),
      }),
    getExport: (id) =>
      body({ method: 'get', path: `/api/v1/exports/${segment(id)}` }),
  };
};
