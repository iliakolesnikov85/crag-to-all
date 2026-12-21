import type { CragDocument } from '@crag-to-all/shared-firebase';
import type { AuthCaller } from './auth';

declare global {
  namespace Express {
    interface Request {
      /** Set after a verified ID token. Absent on anonymous requests. */
      caller?: AuthCaller;
      /**
       * Set by the crag access middleware after the caller is allowed to change
       * this crag: its content, or on gallery routes only what the app manages.
       */
      writableCrag?: CragDocument;
    }

    interface Locals {
      /** Set by `errorHandler`. Written on the request's log line. */
      errorCode?: string;
      /** Set by `recordAudit`. A saved change without it logs a warning. */
      auditRecorded?: boolean;
      /** Set by a route that changes nothing, so it needs no audit entry. */
      auditExempt?: boolean;
    }
  }
}

export {};
