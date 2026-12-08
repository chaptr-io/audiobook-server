import { activityApi } from './api/activity';
import { adminApi } from './api/admin';
import { authApi } from './api/auth';
import { backupsApi } from './api/backups';
import { batchApi } from './api/batch';
import { booksApi } from './api/books';
import { browseApi } from './api/browse';
import {
  ApiError,
  type AuthRefreshResult,
  apiRequest,
  ensureFreshSession,
  ensureFreshSessionDetailed,
  markSessionFresh,
  refreshAuthCookie,
  refreshAuthCookieDetailed,
  setAuthExpiredHandler,
  waitForInFlightAuthRefresh,
} from './api/client';
import { collectionsApi } from './api/collections';
import { hardcoverApi } from './api/hardcover';
import { inboxApi } from './api/inbox';
import { librariesApi } from './api/libraries';
import { playerApi } from './api/player';
import { schedulesApi } from './api/schedules';
import { searchApi } from './api/search';
import { userDataSyncApi } from './api/user-data-sync';

export {
  ApiError,
  type AuthRefreshResult,
  apiRequest,
  ensureFreshSession,
  ensureFreshSessionDetailed,
  markSessionFresh,
  refreshAuthCookie,
  refreshAuthCookieDetailed,
  setAuthExpiredHandler,
  waitForInFlightAuthRefresh,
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
  ...searchApi,
  ...backupsApi,
  ...hardcoverApi,
  ...collectionsApi,
  ...userDataSyncApi,
};
