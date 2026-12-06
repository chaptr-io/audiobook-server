import { activityApi } from './api/activity';
import { adminApi } from './api/admin';
import { authApi } from './api/auth';
import { batchApi } from './api/batch';
import { booksApi } from './api/books';
import { browseApi } from './api/browse';
import {
  ApiError,
  apiRequest,
  ensureFreshSession,
  ensureFreshSessionDetailed,
  markSessionFresh,
  refreshAuthCookie,
  refreshAuthCookieDetailed,
  setAuthExpiredHandler,
  waitForInFlightAuthRefresh,
  type AuthRefreshResult,
} from './api/client';
import { inboxApi } from './api/inbox';
import { librariesApi } from './api/libraries';
import { playerApi } from './api/player';
import { schedulesApi } from './api/schedules';

export {
  ApiError,
  apiRequest,
  ensureFreshSession,
  ensureFreshSessionDetailed,
  markSessionFresh,
  refreshAuthCookie,
  refreshAuthCookieDetailed,
  setAuthExpiredHandler,
  waitForInFlightAuthRefresh,
  type AuthRefreshResult,
};

export const api = {
  ...authApi,
  ...librariesApi,
  ...booksApi,
  ...playerApi,
  ...browseApi,
  ...adminApi,
  ...activityApi,
  ...batchApi,
  ...inboxApi,
  ...schedulesApi,
};
