/**
 * Error types shared by the whole server.
 *
 * `AppError` is the only error the HTTP layer maps to a JSON error envelope;
 * `ImportError` is raised by the bookmarks reader and the importer and is turned
 * into `422 IMPORT_FAILED` by the imports route.
 */

export class AppError extends Error {
  /**
   * @param {string} code machine-readable code, e.g. VALIDATION_ERROR
   * @param {string} message human-readable message (shown to the user as-is)
   * @param {{ status?: number, field?: string | null }} [options]
   */
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? 500;
    this.field = options.field ?? null;
  }
}

export class ImportError extends AppError {
  /**
   * @param {string} code BOOKMARKS_NOT_FOUND | BOOKMARKS_UNREADABLE | BOOKMARKS_BAD_SHAPE | FOLDER_NOT_FOUND
   *   | GMAIL_NOT_CONFIGURED | GMAIL_AUTH_FAILED | ALERTS_FEED_NOT_FOUND | ALERTS_FEED_INVALID | IMPORT_FAILED
   * @param {string} message human-readable message (shown in the import banner)
   */
  constructor(code, message) {
    super(code, message, { status: 422 });
    this.name = 'ImportError';
    /** @type {Record<string, unknown> | null} the failed run report, attached by the importer */
    this.run = null;
  }
}
