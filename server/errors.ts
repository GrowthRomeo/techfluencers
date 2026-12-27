/** An error the person can act on. `action` becomes a button on the notification. */
export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: 400 | 401 | 403 | 404 | 409 | 423 | 429 | 502 = 400,
    public action?: { label: string; to: string },
  ) { super(message); }
}

export const notFound = (what: string) => new AppError('not_found', `${what} was not found. It may have been deleted.`, 404);

export const missingKey = (id: string, label: string, why: string) =>
  new AppError('missing_key', `${why} needs a ${label} API key.`, 400, { label: `Add ${label} key in Settings`, to: `/settings/integrations?focus=${id}` });
