/**
 * AUTO-GENERATED — DO NOT EDIT.
 * Generated from the server's OpenAPI 3.1 specification by web/scripts/generate-api-types.ts.
 * Run `./dev gen-api-types` to regenerate.
 */

export interface paths {
  "/api/activity/client-event": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            bookId?: string | null;
            bytesPerSec?: number;
            durationMs?: number;
            error?: string | null;
            itemCount?: number;
            kind: "download" | "upload";
            status: "completed" | "failed" | "cancelled";
            title: string;
            totalBytes?: number;
            transferredBytes?: number;
          };
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": {
              recorded: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/activity/playback-event": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            bookId: string;
            bookTitle: string;
            chapterTitle?: string | null;
            device?: "web" | "android";
            event: "play_started" | "play_paused" | "sleep_timer_set" | "sleep_timer_cancelled" | "sleep_timer_expired" | "sleep_timer_shake_reset" | "sleep_timer_warning";
            occurredAt?: string | null;
            overallPositionSec?: number | null;
            pauseReason?: "pause" | "pause_noisy" | "pause_audio_focus" | "pause_media_button" | "pause_sleep_timer" | "pause_remote" | "pause_keyboard" | null;
            positionSec?: number | null;
            remainingSecBeforeReset?: number | null;
            sleepTimerLabel?: string | null;
            trackId?: string | null;
          };
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": {
              recorded: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/android-clients": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              clients: {
                appVersion: string;
                deviceName: string | null;
                isOutdated: boolean;
                lastSeenAt: string;
                sessionId: string;
                username: string;
              }[];
              latestApkVersion: string | null;
              versions: {
                isOutdated: boolean;
                lastSeenAt: string;
                sessionCount: number;
                userCount: number;
                version: string;
              }[];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/audio-identify-settings": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AudioIdentifySettings'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      requestBody: {
        content: {
          "application/json": {
            apiKey?: string;
            autoFallbackInInbox?: boolean;
            clearApiKey?: boolean;
            enabled?: boolean;
            geminiModel?: string;
            introSeconds?: number;
            openaiBaseUrl?: string;
            openaiModel?: string;
            outroSeconds?: number;
            provider?: "gemini" | "openai_compatible";
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AudioIdentifySettings'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/audio-identify-settings/gemini-models": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            apiKey?: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              models: {
                displayName: string;
                id: string;
              }[];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/audio-identify-settings/test": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            apiKey?: string;
            geminiModel?: string;
            openaiBaseUrl?: string;
            openaiModel?: string;
            provider?: "gemini" | "openai_compatible";
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              message: string;
              ok: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/audio-identify-settings/whisper-containers": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['WhisperContainersResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/audio-identify-settings/whisper-containers/{id}/{action}": {
    post: {
      parameters: {
        path: {
          action: "start" | "stop";
          id: "cpu" | "nvidia" | "vulkan";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              available: boolean;
              changed: boolean;
              composeProject: string | null;
              container: components['schemas']['WhisperContainerStatus'];
              containers: components['schemas']['WhisperContainerStatus'][];
              reason: string | null;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/auto-match-settings": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              confidentMatchThreshold: number;
              ebookProviders: {
                enabled: boolean;
                id: "hardcover" | "itunes" | "google_books" | "open_library";
              }[];
              enrichAudibleWithAudnexus: boolean;
              minConfidence: number;
              providers: {
                enabled: boolean;
                id: "audible" | "itunes" | "google_books" | "open_library" | "hardcover" | "librivox" | "internet_archive";
              }[];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      requestBody: {
        content: {
          "application/json": {
            confidentMatchThreshold?: number;
            ebookProviders?: {
              enabled: boolean;
              id: "hardcover" | "itunes" | "google_books" | "open_library";
            }[];
            enrichAudibleWithAudnexus?: boolean;
            minConfidence?: number;
            providers?: {
              enabled: boolean;
              id: "audible" | "itunes" | "google_books" | "open_library" | "hardcover" | "librivox" | "internet_archive";
            }[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              confidentMatchThreshold: number;
              ebookProviders: {
                enabled: boolean;
                id: "hardcover" | "itunes" | "google_books" | "open_library";
              }[];
              enrichAudibleWithAudnexus: boolean;
              minConfidence: number;
              providers: {
                enabled: boolean;
                id: "audible" | "itunes" | "google_books" | "open_library" | "hardcover" | "librivox" | "internet_archive";
              }[];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/backups": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BackupsListResponse'];
          };
        };
      };
    };
    post: {
      requestBody?: {
        content: {
          "application/json": {
            includeCovers?: boolean;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "500": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/backups/{filename}": {
    delete: {
      parameters: {
        path: {
          filename: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              filename: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/backups/{filename}/download": {
    get: {
      parameters: {
        path: {
          filename: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "400": {
          content?: never;
        };
        "404": {
          content?: never;
        };
      };
    };
  };
  "/api/admin/backups/{filename}/restore": {
    post: {
      parameters: {
        path: {
          filename: string;
        };
      };
      requestBody?: {
        content: {
          "application/json": {
            clearSessions?: boolean;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['RestoreBackupResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/backups/{filename}/restore/start": {
    post: {
      parameters: {
        path: {
          filename: string;
        };
      };
      requestBody?: {
        content: {
          "application/json": {
            clearSessions?: boolean;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/backups/restore-upload": {
    post: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['RestoreBackupResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "413": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/backups/restore-upload/start": {
    post: {
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "413": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/backups/restore/{jobId}/result": {
    get: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['RestoreBackupResponse'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/book-history": {
    delete: {
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/filesystem": {
    get: {
      parameters: {
        query?: {
          path?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['FilesystemBrowseResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/google-books-settings": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              configured: boolean;
              hasApiKey: boolean;
              source: "db" | "env" | "none";
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      requestBody: {
        content: {
          "application/json": {
            apiKey?: string;
            clear?: boolean;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              configured: boolean;
              hasApiKey: boolean;
              source: "db" | "env" | "none";
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/history": {
    get: {
      parameters: {
        query?: {
          category?: "scan" | "job" | "convert" | "book" | "inbox" | "transfer" | "admin" | "auth" | "user" | "sync" | "playback";
          includeMeta?: "true" | "false";
          limit?: number;
          offset?: number | null;
          q?: string;
          status?: "completed" | "failed" | "cancelled" | "info";
          userId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              actors: {
                id: string;
                username: string;
              }[];
              categoryCounts: Record<string, number>;
              entries: {
                action: string;
                actorUserId: string | null;
                actorUsername: string | null;
                category: "scan" | "job" | "convert" | "book" | "inbox" | "transfer" | "admin" | "auth" | "user" | "sync" | "playback";
                createdAt: string;
                details: Record<string, unknown>;
                id: string;
                status: "completed" | "failed" | "cancelled" | "info";
                summary: string;
                targetId: string | null;
                targetLabel: string | null;
                targetType: string | null;
              }[];
              hasMore: boolean;
              total: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        query?: {
          olderThanDays?: number;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/library/missing": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              booksWithMissingTracks: {
                author: string | null;
                bookId: string;
                coverUrl: string | null;
                missingTracks: {
                  durationSec: number;
                  filename: string;
                  id: string;
                  missingAt: string;
                  relativePath: string;
                }[];
                title: string;
              }[];
              items: components['schemas']['MissingBookSummary'][];
              orphanedTracksCount: number;
              total: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              booksPruned: number;
              tracksPruned: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/library/missing/{id}": {
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              booksPruned: number;
              tracksPruned: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/library/missing/prune/start": {
    post: {
      parameters: {
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
      };
    };
  };
  "/api/admin/logs": {
    get: {
      parameters: {
        query?: {
          afterSeq?: number | null;
          level?: "debug" | "info" | "warn" | "error";
          limit?: number;
          q?: string;
          scope?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              entries: {
                level: "debug" | "info" | "warn" | "error";
                message: string;
                scope: string;
                seq: number;
                timestamp: string;
              }[];
              latestSeq: number;
              scopes: string[];
              totalBuffered: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      responses: {
        "200": {
          content: {
            "application/json": {
              cleared: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/logs/download": {
    get: {
      responses: {
        "200": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/organization-settings": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['LibraryOrganizationConfig'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      requestBody: {
        content: {
          "application/json": {
            bookNumberPadding?: components['schemas']['BookNumberPadding'];
            cleanEmptyFolders?: boolean;
            ebookFileTemplate?: string;
            ebookSeriesFolderTemplate?: string;
            ebookStandaloneFolderTemplate?: string;
            groupMultiAuthorSeries?: boolean;
            multiFileTemplate?: string;
            renameAudioFiles?: boolean;
            renameEbookFiles?: boolean;
            seriesFolderTemplate?: string;
            singleFileTemplate?: string;
            standaloneFolderTemplate?: string;
            useCustomEbookSchema?: boolean;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['LibraryOrganizationConfig'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
          limit?: number;
          offset?: number | null;
          source?: "library" | "inbox" | "version";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: {
                author: string | null;
                bookId?: string | null;
                bookTrashed?: boolean;
                coverHash: string | null;
                durationSec: number;
                expiresAt: string | null;
                filesMoved: boolean;
                hasCover: boolean;
                hasEbook?: boolean;
                id: string;
                libraryId: string | null;
                libraryName: string | null;
                mediaKind?: "audiobook" | "ebook";
                originalRelativePath: string;
                series: string | null;
                seriesIndex: string | null;
                sizeBytes: number | null;
                source: "library" | "inbox" | "version";
                sourceKind: "folder" | "file" | null;
                title: string;
                trashedAt: string;
                trashedBatchId: string | null;
                trashedBatchLabel: string | null;
                trashedByUserId: string | null;
                trashedByUsername: string | null;
                versionFormat?: string | null;
                versionLabel?: string | null;
                versionTrackCount?: number | null;
              }[];
              retentionDays: number;
              total: number;
              totalSizeBytes: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        query?: {
          libraryId?: string;
          limit?: number;
          offset?: number | null;
          source?: "library" | "inbox" | "version";
        };
      };
      requestBody?: {
        content: {
          "application/json": {
            bookIds?: string[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedBookIds: string[];
              deletedCount: number;
              filesDeletedCount: number;
              warnings: string[];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/books/{id}/ebook": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/delete/start": {
    post: {
      parameters: {
        query?: {
          libraryId?: string;
          source?: "library" | "inbox" | "version";
        };
      };
      requestBody?: {
        content: {
          "application/json": {
            bookIds?: string[];
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/inbox/{id}/cover": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/inbox/{id}/ebook": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/inbox/{id}/playback": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['RecycledPlaybackDetail'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/inbox/{id}/stream": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          track?: number | null;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
    head: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          track?: number | null;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
  };
  "/api/admin/recycle-bin/restore": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            batchId?: string;
            bookIds?: string[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              conflicts: {
                bookId: string;
                reason: string;
                title: string;
              }[];
              restoredBookIds: string[];
              restoredCount: number;
              warnings: string[];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/restore/start": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            batchId?: string;
            bookIds?: string[];
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/settings": {
    patch: {
      requestBody: {
        content: {
          "application/json": {
            retentionDays: number;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              retentionDays: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/versions": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['RecycledBookVersionItem'][];
              total: number;
              totalSizeBytes: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/versions/{id}/playback": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['RecycledPlaybackDetail'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/versions/{id}/stream": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          track?: number | null;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
    head: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          track?: number | null;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
  };
  "/api/admin/recycle-bin/versions/{versionId}": {
    delete: {
      parameters: {
        path: {
          versionId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedFiles: boolean;
              sizeBytes: number;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/recycle-bin/versions/{versionId}/restore": {
    post: {
      parameters: {
        path: {
          versionId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              version: components['schemas']['BookVersion'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/scan": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              isRunning: boolean;
              latestRun: components['schemas']['ScanRun'] | null;
              runningLibraryIds: string[];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        query?: {
          async?: "true" | "false";
          force?: "true" | "false";
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "202": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              run?: components['schemas']['ScanRun'];
            };
          };
        };
        "422": {
          content: {
            "application/json": {
              error: string;
              run: components['schemas']['ScanRun'];
            };
          };
        };
      };
    };
  };
  "/api/admin/scan/{runId}/cancel": {
    post: {
      parameters: {
        path: {
          runId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "202": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              run: components['schemas']['ScanRun'];
            };
          };
        };
      };
    };
  };
  "/api/admin/scan/{runId}/items": {
    get: {
      parameters: {
        path: {
          runId: string;
        };
        query?: {
          action?: "added" | "updated" | "missing";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ScanRunItemsResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/scan/history": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
          limit?: number;
          offset?: number | null;
          status?: "running" | "completed" | "failed" | "aborted" | "cancelled";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ScanHistoryResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/schedules": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              tasks: components['schemas']['ScheduledTask'][];
            };
          };
        };
      };
    };
    post: {
      requestBody: {
        content: {
          "application/json": {
            cronExpression?: string;
            enabled?: boolean;
            name: string;
            options?: {
              force?: boolean;
              includeCovers?: boolean;
              keepCount?: number;
              libraryId?: string | null;
              onlyMissing?: boolean;
              region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "jp" | "in" | "es" | "it";
              skipCheckedWithinDays?: number;
              skipRatingsCheckedWithinDays?: number;
            };
            scheduleConfig?: {
              daysOfWeek?: number[];
              hour?: number;
              intervalHours?: number;
              minute?: number;
              mode: "interval" | "daily" | "weekly" | "cron";
            } | null;
            taskType: "library_scan" | "audible_series_check" | "audible_authors_check" | "audible_series_and_ratings" | "loudness_analysis" | "refresh_ratings" | "recycle_bin_purge" | "database_backup";
          };
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": {
              task: components['schemas']['ScheduledTask'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/schedules/{id}": {
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            cronExpression?: string;
            enabled?: boolean;
            name?: string;
            options?: {
              force?: boolean;
              includeCovers?: boolean;
              keepCount?: number;
              libraryId?: string | null;
              onlyMissing?: boolean;
              region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "jp" | "in" | "es" | "it";
              skipCheckedWithinDays?: number;
              skipRatingsCheckedWithinDays?: number;
            };
            scheduleConfig?: {
              daysOfWeek?: number[];
              hour?: number;
              intervalHours?: number;
              minute?: number;
              mode: "interval" | "daily" | "weekly" | "cron";
            } | null;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              task: components['schemas']['ScheduledTask'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/schedules/{id}/run": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": {
              run: components['schemas']['ScheduledTaskRun'];
              started: boolean;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              run?: components['schemas']['ScheduledTaskRun'];
            };
          };
        };
      };
    };
  };
  "/api/admin/schedules/{id}/runs": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          limit?: number;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              runs: components['schemas']['ScheduledTaskRun'][];
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/schedules/preview-cron": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            cronExpression: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              error: string | null;
              nextRunAt: string | null;
              valid: boolean;
            };
          };
        };
      };
    };
  };
  "/api/admin/settings": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AdminSettings'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateAdminSettingsRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AdminSettings'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/sso/providers": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              providers: components['schemas']['AdminSsoProvider'][];
            };
          };
        };
      };
    };
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['CreateSsoProviderRequest'];
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": {
              provider: components['schemas']['AdminSsoProvider'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/sso/providers/{id}": {
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateSsoProviderRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              provider: components['schemas']['AdminSsoProvider'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/sso/providers/discover": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['DiscoverSsoProviderRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['DiscoverSsoProviderResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/system": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              container: {
                currentBytes: number | null;
                limitBytes: number | null;
                peakBytes: number | null;
              };
              history: {
                containerCurrentBytes: number | null;
                heapUsedBytes: number;
                rssBytes: number;
                timestamp: string;
              }[];
              host: {
                freeBytes: number;
                totalBytes: number;
              };
              process: {
                arrayBuffersBytes: number;
                externalBytes: number;
                heapTotalBytes: number;
                heapUsedBytes: number;
                peakRssBytes: number;
                rssBytes: number;
              };
              runtime: {
                arch: string;
                bunVersion: string;
                platform: string;
              };
              timestamp: string;
              uptimeSec: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/users": {
    get: {
      parameters: {
        query?: {
          limit?: number;
          offset?: number | null;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              total: number;
              users: components['schemas']['User'][];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['CreateAdminUserRequest'];
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": {
              user: components['schemas']['User'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/users/{id}": {
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateAdminUserRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              user: components['schemas']['User'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/admin/users/{id}/identities/{identityId}": {
    delete: {
      parameters: {
        path: {
          id: string;
          identityId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/change-password": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['ChangePasswordRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
              revokedOtherSessions: number;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/login": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['LoginRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AuthTokensResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "429": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/logout": {
    post: {
      requestBody?: {
        content: {
          "application/json": components['schemas']['LogoutRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
            };
          };
        };
      };
    };
  };
  "/api/auth/me": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              sessionId: string;
              user: components['schemas']['User'];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/refresh": {
    post: {
      requestBody?: {
        content: {
          "application/json": components['schemas']['RefreshRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AuthTokensResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/register": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['RegisterRequest'];
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": components['schemas']['AuthTokensResponse'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "429": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/saved-accounts/{userId}": {
    delete: {
      parameters: {
        path: {
          userId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
            };
          };
        };
      };
    };
  };
  "/api/auth/sessions": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              sessions: components['schemas']['Session'][];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/sessions/{id}": {
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/sso/{slug}/callback": {
    get: {
      parameters: {
        path: {
          slug: string;
        };
        query?: {
          code?: string;
          error?: string;
          state?: string;
        };
      };
      responses: {
        "302": {
          content?: never;
        };
        "429": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/sso/{slug}/start": {
    get: {
      parameters: {
        path: {
          slug: string;
        };
        query?: {
          client?: "web" | "android";
          code_challenge?: string;
          code_challenge_method?: "S256";
          deviceName?: string;
        };
      };
      responses: {
        "302": {
          content?: never;
        };
        "429": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/sso/exchange": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['SsoExchangeRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AuthTokensResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "429": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/auth/status": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AuthStatus'];
          };
        };
      };
    };
  };
  "/api/authors": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
          search?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['AuthorSummary'][];
            };
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/{id}": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AuthorDetail'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            bio?: string | null;
            name?: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              bio: string | null;
              id: string;
              imageUrl: string | null;
              name: string;
              updatedAt: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/{id}/audible-missing": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          libraryId?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AuthorAudibleMissingResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/{id}/audible-missing/refresh": {
    post: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          libraryId?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AuthorAudibleMissingResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/{id}/audnexus/apply": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            bio?: string | null;
            imageUrl?: string | null;
            name?: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              author: {
                bio: string | null;
                id: string;
                imageUrl: string | null;
                name: string;
                updatedAt: string;
              };
              imageError: string | null;
              imageUpdated: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/{id}/image": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          size?: "full" | "thumb" | "small";
          v?: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              imageUrl: string;
              updatedAt: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              updatedAt: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/audnexus/search": {
    get: {
      parameters: {
        query?: {
          asin?: string;
          name?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['AudnexusAuthorMatch'][];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/batch/check-audible": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            authorIds?: string[];
            libraryId?: string;
            onlyUnchecked?: boolean;
            region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/batch/match": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            authorIds?: string[];
            libraryId?: string;
            overwriteBio?: boolean;
            overwriteImage?: boolean;
            region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/merge": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            sourceAuthorIds: string[];
            targetAuthorId: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              affectedBookCount: number;
              mergedAuthorIds: string[];
              targetAuthorId: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/merge/batch": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            merges: {
              sourceAuthorIds: string[];
              targetAuthorId: string;
            }[];
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/authors/normalize-roles": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            dryRun?: boolean;
            removeTranslators?: boolean;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              affectedBookCount: number;
              changes: {
                action: "rename" | "merge" | "remove";
                bookCount: number;
                from: string;
                id: string;
                to: string;
              }[];
              dryRun: boolean;
              mergedCount: number;
              removedCount: number;
              renamedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books": {
    get: {
      parameters: {
        query?: {
          author?: string;
          authorId?: string;
          compact?: "true" | "false";
          fileMetadataSync?: "synced" | "out_of_sync" | "unchecked";
          format?: "all" | "audio" | "ebook" | "audio_only" | "ebook_only" | "hybrid";
          genre?: string;
          includeMissing?: "true" | "false";
          includeOrgStatus?: "true" | "false";
          inProgress?: "true" | "false";
          libraryId?: string;
          limit?: number;
          matched?: "true" | "false";
          narratorId?: string;
          offset?: number | null;
          organized?: "true" | "false";
          search?: string;
          seriesId?: string;
          sort?: "title" | "author" | "series" | "recent" | "duration" | "duration_asc" | "relevance";
          tag?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['BookSummary'][];
              limit: number;
              offset: number;
              total: number;
            };
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          versionId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BookDetail'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateBookMetadataRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              book: components['schemas']['BookSummary'];
              sidecarWritten: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/audible/apply": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['ApplyAudibleMatchRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              book: components['schemas']['BookSummary'];
              coverError: string | null;
              coverUpdated: boolean;
              embedJob: components['schemas']['EmbedJob'] | null;
              sidecarWritten: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/audible/search": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          asin?: string;
          author?: string;
          isbn?: string;
          mediaType?: "audiobook" | "ebook";
          mode?: "auto" | "manual";
          narrator?: string;
          provider?: components['schemas']['QuickMatchProvider'];
          publisher?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          series?: string;
          seriesIndex?: string;
          title?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              confidences: Record<string, components['schemas']['AudibleMatchConfidence']>;
              items: components['schemas']['AudibleBookMatch'][];
              searchInfo: components['schemas']['AudibleSearchInfo'];
              suggestedQueries: components['schemas']['SuggestedAudibleQuery'][];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/bookmarks": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          limit?: number;
          offset?: number | null;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['Bookmark'][];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['CreateBookmarkRequest'];
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": {
              bookmark: components['schemas']['Bookmark'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/bookmarks/{bookmarkId}": {
    delete: {
      parameters: {
        path: {
          bookmarkId: string;
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              id: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          bookmarkId: string;
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateBookmarkRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              bookmark: components['schemas']['Bookmark'];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/chapters": {
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            chapters: {
              endSec?: number;
              startSec: number;
              title: string;
            }[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              chapters: {
                chapterIndex: number;
                endSec: number;
                id: string;
                startSec: number;
                title: string;
                trackId: string;
              }[];
              sidecarUpdated: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/chapters/audible": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          asin?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              asin: string;
              chapters: {
                endSec: number;
                startSec: number;
                title: string;
              }[];
              region: string;
              runtimeLengthSec: number;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/chapters/detect-silence": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody?: {
        content: {
          "application/json": {
            minChapterSec?: number;
            minSilenceSec?: number;
            noiseDb?: number;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/chapters/detect-silence/{jobId}": {
    get: {
      parameters: {
        path: {
          id: string;
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              chapters: {
                endSec: number;
                startSec: number;
                title: string;
              }[];
              durationSec: number;
              silenceCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/chapters/detect-silence/latest": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              status: "none";
            } | {
              job: components['schemas']['BatchJob'];
              status: "running";
            } | {
              chapters: {
                endSec: number;
                startSec: number;
                title: string;
              }[];
              durationSec: number;
              jobId: string;
              silenceCount: number;
              status: "completed";
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/chapters/parse": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            content: string;
            format: "cue" | "text";
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              chapters: {
                endSec: number;
                startSec: number;
                title: string;
              }[];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/convert-info": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          versionId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ConvertSourceInfo'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "500": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/convert-preview": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            bitrate?: "auto" | "32k" | "48k" | "64k" | "96k" | "128k";
            format: "m4b" | "opus";
            mono?: boolean;
            sourceVersionId?: string;
          };
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "500": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/cover": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          size?: "full" | "thumb" | "small";
          v?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "image/jpeg": string;
            "image/png": string;
            "image/webp": string;
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          writeSidecar?: "true" | "false";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              coverPalette?: components['schemas']['CoverAmbientPalette'] | null;
              coverUrl: string;
              sidecarWritten: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/cover/from-url": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            url: string;
            writeSidecar?: boolean;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              coverPalette?: components['schemas']['CoverAmbientPalette'] | null;
              coverUrl: string;
              sidecarWritten: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/ebooks": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ebooks: {
                alignment?: {
                  cueCount: number;
                  durationMs: number | null;
                  ebookId: string;
                  ebookSha256: string;
                  matchedRatio: number;
                  status: "ready" | "failed";
                  updatedAt: string;
                  versionId: string;
                  whisperModel: string | null;
                } | null;
                bookId: string;
                createdAt: string;
                downloadUrl: string;
                filename: string;
                format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
                id: string;
                isPrimary: boolean;
                label: string | null;
                mimeType: string;
                readingProgress?: {
                  bookId: string;
                  cfi: string | null;
                  chapterFraction: number | null;
                  chapterIndex: number | null;
                  chapterTitle: string | null;
                  clientUpdatedAt: string;
                  ebookId: string;
                  ebookSha256: string | null;
                  fraction: number;
                  serverUpdatedAt: string;
                } | null;
                sha256: string;
                sizeBytes: number;
                source: "scan" | "upload" | "sync";
                storageKind: "library" | "managed";
                updatedAt: string;
              }[];
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ebook: {
                alignment?: {
                  cueCount: number;
                  durationMs: number | null;
                  ebookId: string;
                  ebookSha256: string;
                  matchedRatio: number;
                  status: "ready" | "failed";
                  updatedAt: string;
                  versionId: string;
                  whisperModel: string | null;
                } | null;
                bookId: string;
                createdAt: string;
                downloadUrl: string;
                filename: string;
                format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
                id: string;
                isPrimary: boolean;
                label: string | null;
                mimeType: string;
                readingProgress?: {
                  bookId: string;
                  cfi: string | null;
                  chapterFraction: number | null;
                  chapterIndex: number | null;
                  chapterTitle: string | null;
                  clientUpdatedAt: string;
                  ebookId: string;
                  ebookSha256: string | null;
                  fraction: number;
                  serverUpdatedAt: string;
                } | null;
                sha256: string;
                sizeBytes: number;
                source: "scan" | "upload" | "sync";
                storageKind: "library" | "managed";
                updatedAt: string;
              };
              ebooks: {
                alignment?: {
                  cueCount: number;
                  durationMs: number | null;
                  ebookId: string;
                  ebookSha256: string;
                  matchedRatio: number;
                  status: "ready" | "failed";
                  updatedAt: string;
                  versionId: string;
                  whisperModel: string | null;
                } | null;
                bookId: string;
                createdAt: string;
                downloadUrl: string;
                filename: string;
                format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
                id: string;
                isPrimary: boolean;
                label: string | null;
                mimeType: string;
                readingProgress?: {
                  bookId: string;
                  cfi: string | null;
                  chapterFraction: number | null;
                  chapterIndex: number | null;
                  chapterTitle: string | null;
                  clientUpdatedAt: string;
                  ebookId: string;
                  ebookSha256: string | null;
                  fraction: number;
                  serverUpdatedAt: string;
                } | null;
                sha256: string;
                sizeBytes: number;
                source: "scan" | "upload" | "sync";
                storageKind: "library" | "managed";
                updatedAt: string;
              }[];
              fellBackToManaged: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "413": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/ebooks/{ebookId}": {
    get: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              alignment?: {
                cueCount: number;
                durationMs: number | null;
                ebookId: string;
                ebookSha256: string;
                matchedRatio: number;
                status: "ready" | "failed";
                updatedAt: string;
                versionId: string;
                whisperModel: string | null;
              } | null;
              bookId: string;
              createdAt: string;
              downloadUrl: string;
              filename: string;
              format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
              id: string;
              isPrimary: boolean;
              label: string | null;
              mimeType: string;
              readingProgress?: {
                bookId: string;
                cfi: string | null;
                chapterFraction: number | null;
                chapterIndex: number | null;
                chapterTitle: string | null;
                clientUpdatedAt: string;
                ebookId: string;
                ebookSha256: string | null;
                fraction: number;
                serverUpdatedAt: string;
              } | null;
              sha256: string;
              sizeBytes: number;
              source: "scan" | "upload" | "sync";
              storageKind: "library" | "managed";
              updatedAt: string;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
        query?: {
          deleteLibraryFile?: "true" | "false";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              ebooks: {
                alignment?: {
                  cueCount: number;
                  durationMs: number | null;
                  ebookId: string;
                  ebookSha256: string;
                  matchedRatio: number;
                  status: "ready" | "failed";
                  updatedAt: string;
                  versionId: string;
                  whisperModel: string | null;
                } | null;
                bookId: string;
                createdAt: string;
                downloadUrl: string;
                filename: string;
                format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
                id: string;
                isPrimary: boolean;
                label: string | null;
                mimeType: string;
                readingProgress?: {
                  bookId: string;
                  cfi: string | null;
                  chapterFraction: number | null;
                  chapterIndex: number | null;
                  chapterTitle: string | null;
                  clientUpdatedAt: string;
                  ebookId: string;
                  ebookSha256: string | null;
                  fraction: number;
                  serverUpdatedAt: string;
                } | null;
                sha256: string;
                sizeBytes: number;
                source: "scan" | "upload" | "sync";
                storageKind: "library" | "managed";
                updatedAt: string;
              }[];
              fileDeleted: boolean;
              newPrimaryEbookId: string | null;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            isPrimary?: boolean;
            label?: string | null;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ebook: {
                alignment?: {
                  cueCount: number;
                  durationMs: number | null;
                  ebookId: string;
                  ebookSha256: string;
                  matchedRatio: number;
                  status: "ready" | "failed";
                  updatedAt: string;
                  versionId: string;
                  whisperModel: string | null;
                } | null;
                bookId: string;
                createdAt: string;
                downloadUrl: string;
                filename: string;
                format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
                id: string;
                isPrimary: boolean;
                label: string | null;
                mimeType: string;
                readingProgress?: {
                  bookId: string;
                  cfi: string | null;
                  chapterFraction: number | null;
                  chapterIndex: number | null;
                  chapterTitle: string | null;
                  clientUpdatedAt: string;
                  ebookId: string;
                  ebookSha256: string | null;
                  fraction: number;
                  serverUpdatedAt: string;
                } | null;
                sha256: string;
                sizeBytes: number;
                source: "scan" | "upload" | "sync";
                storageKind: "library" | "managed";
                updatedAt: string;
              };
              ebooks: {
                alignment?: {
                  cueCount: number;
                  durationMs: number | null;
                  ebookId: string;
                  ebookSha256: string;
                  matchedRatio: number;
                  status: "ready" | "failed";
                  updatedAt: string;
                  versionId: string;
                  whisperModel: string | null;
                } | null;
                bookId: string;
                createdAt: string;
                downloadUrl: string;
                filename: string;
                format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
                id: string;
                isPrimary: boolean;
                label: string | null;
                mimeType: string;
                readingProgress?: {
                  bookId: string;
                  cfi: string | null;
                  chapterFraction: number | null;
                  chapterIndex: number | null;
                  chapterTitle: string | null;
                  clientUpdatedAt: string;
                  ebookId: string;
                  ebookSha256: string | null;
                  fraction: number;
                  serverUpdatedAt: string;
                } | null;
                sha256: string;
                sizeBytes: number;
                source: "scan" | "upload" | "sync";
                storageKind: "library" | "managed";
                updatedAt: string;
              }[];
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/ebooks/{ebookId}/align": {
    post: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
      };
      requestBody?: {
        content: {
          "application/json": {
            mode?: "fast" | "full";
            model?: "tiny" | "base";
            versionId?: string | null;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": {
              jobId: string;
              status: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/ebooks/{ebookId}/align-estimates": {
    get: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
        query?: {
          versionId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              estimates: {
                fast: {
                  base: {
                    estimatedSec: number;
                    sampleCount: number;
                    speedX: number;
                  } | null;
                  tiny: {
                    estimatedSec: number;
                    sampleCount: number;
                    speedX: number;
                  } | null;
                };
                full: {
                  base: {
                    estimatedSec: number;
                    sampleCount: number;
                    speedX: number;
                  } | null;
                  tiny: {
                    estimatedSec: number;
                    sampleCount: number;
                    speedX: number;
                  } | null;
                };
              };
              totalAudioSec: number;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/ebooks/{ebookId}/alignment": {
    get: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
        query?: {
          versionId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": unknown;
          };
        };
        "304": {
          content?: never;
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
        query?: {
          versionId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/ebooks/{ebookId}/file": {
    get: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
        query?: {
          download?: "1" | "true";
          v?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/octet-stream": unknown;
          };
        };
        "304": {
          content?: never;
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/ebooks/{ebookId}/reading-progress": {
    get: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              readingProgress: {
                bookId: string;
                cfi: string | null;
                chapterFraction: number | null;
                chapterIndex: number | null;
                chapterTitle: string | null;
                clientUpdatedAt: string;
                ebookId: string;
                ebookSha256: string | null;
                fraction: number;
                serverUpdatedAt: string;
              } | null;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            cfi?: string | null;
            chapterFraction?: number | null;
            chapterIndex?: number | null;
            chapterTitle?: string | null;
            ebookSha256?: string | null;
            fraction: number;
            updatedAt?: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              applied: boolean;
              readingProgress: {
                bookId: string;
                cfi: string | null;
                chapterFraction: number | null;
                chapterIndex: number | null;
                chapterTitle: string | null;
                clientUpdatedAt: string;
                ebookId: string;
                ebookSha256: string | null;
                fraction: number;
                serverUpdatedAt: string;
              };
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          ebookId: string;
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/embed": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              job: components['schemas']['EmbedJob'] | null;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody?: {
        content: {
          "application/json": {
            embedChapters?: boolean;
            embedCover?: boolean;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['EmbedJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              job: components['schemas']['EmbedJob'];
            };
          };
        };
      };
    };
  };
  "/api/books/{id}/embed/cancel": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              job: components['schemas']['EmbedJob'];
              outcome: "cancelled" | "cancelling" | "not_running";
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/files": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BookLibraryFiles'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
        query: {
          path: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              relativePath: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/files/directory": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query: {
          path: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['LibraryParentDirectory'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/files/download": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query: {
          path: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/history": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          limit?: number;
          offset?: number | null;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BookHistoryResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/history/{entryId}/revert": {
    post: {
      parameters: {
        path: {
          entryId: string;
          id: string;
        };
      };
      requestBody?: {
        content: {
          "application/json": components['schemas']['RevertBookHistoryRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              book: components['schemas']['BookSummary'];
              revertedFields: string[];
              sidecarWritten: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/history/covers/{hash}": {
    get: {
      parameters: {
        path: {
          hash: string;
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "image/jpeg": string;
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/identify-audio/start": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/match": {
    delete: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          writeSidecar?: "true" | "false";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              book: components['schemas']['BookSummary'];
              sidecarWritten: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/match/manual": {
    post: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          writeSidecar?: "true" | "false";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              book: components['schemas']['BookSummary'];
              sidecarWritten: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/metadata-sources": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          trackId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['MetadataSourcesResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/metadata-sources/cover": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query: {
          source: "database" | "sidecar" | "file";
          trackId?: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/metadata-sources/import": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['ImportMetadataSourceRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              book: components['schemas']['BookSummary'];
              coverUpdated: boolean;
              sidecarWritten: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/metadata-sources/refresh": {
    post: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          trackId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['MetadataSourcesResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/next-in-series": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          includeDecimals?: "true" | "false";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              book: components['schemas']['NextInSeriesBook'] | null;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/path-history": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BookPathHistoryResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/playback-history": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['PlaybackPositionHistoryEntry'][];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            chapterTitle?: string | null;
            createdAt?: string | null;
            positionSec: number;
            reason?: "seek" | "chapter" | "skip" | "pause" | "pause_noisy" | "pause_audio_focus" | "pause_media_button" | "pause_sleep_timer" | "pause_remote" | "pause_keyboard" | "resume" | "resume_media_button" | "resume_audio_focus" | "resume_remote" | "resume_keyboard" | "sleep_timer_shake_reset" | "sleep_timer_warning" | "history_jump" | "remote_sync";
            trackId?: string | null;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deduplicated: boolean;
              entry: components['schemas']['PlaybackPositionHistoryEntry'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/progress": {
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpsertProgressRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UpsertProgressResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/reading-progress": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: {
                bookId: string;
                cfi: string | null;
                chapterFraction: number | null;
                chapterIndex: number | null;
                chapterTitle: string | null;
                clientUpdatedAt: string;
                ebookId: string;
                ebookSha256: string | null;
                fraction: number;
                serverUpdatedAt: string;
              }[];
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              deletedCount: number;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/reviews": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          page?: number;
          provider?: "audible" | "hardcover";
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          sort?: "helpful" | "recent";
          star?: number;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BookReviewsResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/user-rating": {
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpsertUserRatingRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserRatingResponse'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: true;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/versions": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              versions: components['schemas']['BookVersion'][];
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/versions/{versionId}": {
    delete: {
      parameters: {
        path: {
          id: string;
          versionId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              version: components['schemas']['BookVersion'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/versions/{versionId}/promote": {
    post: {
      parameters: {
        path: {
          id: string;
          versionId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              version: components['schemas']['BookVersion'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/versions/{versionId}/purge": {
    delete: {
      parameters: {
        path: {
          id: string;
          versionId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedFiles: boolean;
              sizeBytes: number;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/{id}/versions/{versionId}/restore": {
    post: {
      parameters: {
        path: {
          id: string;
          versionId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              version: components['schemas']['BookVersion'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/audible/search": {
    get: {
      parameters: {
        query?: {
          asin?: string;
          author?: string;
          narrator?: string;
          publisher?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          series?: string;
          seriesIndex?: string;
          title?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['AudibleBookMatch'][];
              searchInfo?: components['schemas']['AudibleSearchInfo'];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/analyze-loudness": {
    post: {
      requestBody?: {
        content: {
          "application/json": components['schemas']['BatchAnalyzeLoudnessRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/check-file-metadata": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchCheckFileMetadataRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/convert": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            bitrate?: "auto" | "32k" | "48k" | "64k" | "96k" | "128k";
            bookIds: string[];
            format: "m4b" | "opus";
            mono?: boolean;
            originalHandling?: "keep" | "recycle";
            perBookOptions?: Record<string, {
              bitrate?: "auto" | "32k" | "48k" | "64k" | "96k" | "128k";
              mono?: boolean;
            }>;
            sourceVersionId?: string;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/convert-info": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            bookIds: string[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: Record<string, components['schemas']['ConvertSourceInfo']>;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/delete/start": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            batchLabel?: string;
            bookIds: string[];
            deleteFiles?: boolean;
            mode?: "recycle_bin" | "db_only" | "delete_files" | "permanent";
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/download": {
    get: {
      parameters: {
        query: {
          ticket: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      responses: {
        "200": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/download/ticket": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            bookIds: string[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              expiresInSec: number;
              ticket: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/embed": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchEmbedRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/import-file-metadata": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchImportFileMetadataRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/jobs": {
    get: {
      parameters: {
        query?: {
          kind?: string;
          limit?: number;
          offset?: number | null;
          status?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              dismissedJobIds: string[];
              items: components['schemas']['BatchJob'][];
              total?: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/{jobId}": {
    get: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/{jobId}/audio-identify-result": {
    get: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BatchAudioIdentifyResult'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/{jobId}/cancel": {
    post: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              job: components['schemas']['BatchJob'];
            };
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/{jobId}/dismiss": {
    post: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              dismissed: true;
              jobId: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/{jobId}/pause": {
    post: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              job: components['schemas']['BatchJob'];
            };
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/{jobId}/resume": {
    post: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              job: components['schemas']['BatchJob'];
            };
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/{jobId}/retry": {
    post: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              job?: components['schemas']['BatchJob'];
            };
          };
        };
      };
    };
  };
  "/api/books/batch/jobs/dismiss-finished": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            jobIds?: string[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              dismissedJobIds: string[];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/manual-match": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchManualMatchRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['BookSummary'][];
              sidecarsWritten: number;
              skippedCount: number;
              updatedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/metadata": {
    patch: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchMetadataRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['BookSummary'][];
              sidecarsWritten: number;
              updatedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/progress": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchProgressRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['Progress'][];
              updatedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/quick-match": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchQuickMatchRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/refresh-ratings": {
    post: {
      requestBody?: {
        content: {
          "application/json": components['schemas']['BatchRefreshRatingsRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/batch/rescan": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['BatchRescanRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/cover-search": {
    get: {
      parameters: {
        query: {
          q: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              results: {
                height: number | null;
                imageUrl: string;
                sourceUrl: string | null;
                thumbnailUrl: string;
                title: string;
                width: number | null;
              }[];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/download-check": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['DownloadCheckRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['DownloadCheckResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/org-status": {
    get: {
      parameters: {
        query?: {
          includeMissing?: "true" | "false";
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              statuses: Record<string, boolean>;
            };
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/books/series-collage": {
    get: {
      parameters: {
        query: {
          ids: string;
          size?: "thumb" | "medium" | "small";
          v?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "image/jpeg": string;
            "image/webp": string;
          };
        };
        "304": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/changelog": {
    get: {
      parameters: {
        query?: {
          limit?: number;
          page?: number;
          platform?: "web" | "android";
          q?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['PaginatedChangelogResponse'];
          };
        };
      };
    };
  };
  "/api/collections": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['CollectionSummary'][];
            };
          };
        };
      };
    };
    post: {
      requestBody: {
        content: {
          "application/json": {
            description?: string | null;
            isShared?: boolean;
            isSmart?: boolean;
            name: string;
            smartRules?: components['schemas']['SmartCollectionRules'] | null;
          };
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": {
              collection: components['schemas']['CollectionSummary'];
            };
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/collections/{id}": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              collection: components['schemas']['CollectionDetail'];
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              id: string;
            };
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            description?: string | null;
            isShared?: boolean;
            name?: string;
            smartRules?: components['schemas']['SmartCollectionRules'];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              collection: {
                canEdit: boolean;
                createdAt: string;
                description: string | null;
                id: string;
                isShared: boolean;
                isSmart: boolean;
                name: string;
                smartRules: components['schemas']['SmartCollectionRules'] | null;
                updatedAt: string;
                userId: string;
              };
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/collections/{id}/books": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            bookIds: string[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              addedCount: number;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/collections/{id}/books/{bookId}": {
    delete: {
      parameters: {
        path: {
          bookId: string;
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              bookId: string;
              removed: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/collections/{id}/books/reorder": {
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            bookIds: string[];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              reordered: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/collections/preview": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            smartRules: components['schemas']['SmartCollectionRules'];
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['SmartCollectionPreview'];
          };
        };
      };
    };
  };
  "/api/collections/smart-options": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['SmartCollectionOptions'];
          };
        };
      };
    };
  };
  "/api/events": {
    get: {
      responses: {
        "200": {
          content: {
            "text/event-stream": string;
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/hardcover/books/{bookId}": {
    get: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              enabled: boolean;
              mapping: components['schemas']['HardcoverBookMapping'] | null;
              minProgressPercent?: number;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/hardcover/books/{bookId}/match": {
    put: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            editionAudioSeconds?: number | null;
            editionPages?: number | null;
            hardcoverBookId: number;
            hardcoverEditionId?: number | null;
            hardcoverSlug?: string | null;
            hardcoverTitle?: string | null;
            syncNow?: boolean;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              mapping: components['schemas']['HardcoverBookMapping'];
              syncMessage?: string;
              syncStatus?: "succeeded" | "skipped" | "failed";
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              removed: boolean;
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/hardcover/books/{bookId}/sync": {
    post: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              mapping: components['schemas']['HardcoverBookMapping'] | null;
              message: string;
              status: "succeeded" | "skipped" | "failed";
            };
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/hardcover/search": {
    get: {
      parameters: {
        query: {
          limit?: number;
          q: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: {
                authors: string[];
                coverUrl: string | null;
                editions: {
                  asin: string | null;
                  audioSeconds: number | null;
                  bookId: number;
                  editionFormat: string | null;
                  id: number;
                  isbn10: string | null;
                  isbn13: string | null;
                  pages: number | null;
                  title: string | null;
                }[];
                id: number;
                releaseYear: number | null;
                slug: string | null;
                title: string;
              }[];
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/hardcover/settings": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['HardcoverSettings'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateHardcoverSettingsRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['HardcoverSettings'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/hardcover/sync-all": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            force?: boolean;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": {
              jobId: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/hardcover/test": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            token?: string | null;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              error?: string;
              ok: boolean;
              user?: {
                id: number;
                username: string;
              };
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/audible-search": {
    get: {
      parameters: {
        query?: {
          asin?: string;
          author?: string;
          durationSec?: number | null;
          explicitNarrator?: "true" | "false";
          isbn?: string;
          mediaType?: "audiobook" | "ebook";
          narrators?: string;
          provider?: components['schemas']['QuickMatchProvider'];
          publisher?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          relativePath?: string;
          series?: string;
          seriesIndex?: string;
          title?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxAudibleSearchResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/config": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxConfigResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateInboxConfigRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxConfigResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/count": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxCountResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/cover": {
    get: {
      parameters: {
        query?: {
          sourceRelativePath?: string;
          trackRelativePath?: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/delete": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['InboxDeleteRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxDeleteResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/delete/start": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            batchLabel?: string;
            items: {
              author?: string | null;
              durationSec?: number;
              sourceKind: "folder" | "file";
              sourceRelativePath: string;
              title?: string;
            }[];
            mode?: "recycle_bin" | "permanent";
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/ebook": {
    get: {
      parameters: {
        query: {
          path: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/file-metadata": {
    get: {
      parameters: {
        query: {
          path: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxFileMetadataResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "500": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/history": {
    get: {
      parameters: {
        query?: {
          action?: "imported" | "failed" | "uploaded";
          limit?: number;
          offset?: number | null;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxHistoryResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      responses: {
        "200": {
          content: {
            "application/json": {
              deletedCount: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/identify-audio/start": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            durationSec?: number | null;
            itemKey?: string;
            title?: string;
            trackRelativePaths: string[];
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/import": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['InboxImportRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/preview": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['InboxPreviewRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxPreviewResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/scan": {
    post: {
      requestBody?: {
        content: {
          "application/json": components['schemas']['InboxScanRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxScanResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/scan/result": {
    get: {
      parameters: {
        query?: {
          jobId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['InboxScanResponse'];
          };
        };
        "204": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/scan/start": {
    post: {
      requestBody?: {
        content: {
          "application/json": components['schemas']['InboxScanRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/split/start": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['InboxSplitRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/stream": {
    get: {
      parameters: {
        query: {
          path: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
    head: {
      parameters: {
        query: {
          path: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
  };
  "/api/inbox/upload": {
    post: {
      parameters: {
        query: {
          relativePath: string;
          skipActivityLog?: "true" | "false";
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": components['schemas']['InboxUploadResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "507": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/inbox/upload/complete": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            durationMs?: number;
            failedCount?: number;
            files?: string[];
            targetFolder?: string | null;
            totalBytes?: number;
            uploadedCount: number;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/libraries": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['LibrarySummary'][];
            };
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['CreateLibraryRequest'];
        };
      };
      responses: {
        "201": {
          content: {
            "application/json": components['schemas']['LibrarySummary'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/libraries/{id}": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['LibrarySummary'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
              id: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateLibraryRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['LibrarySummary'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/libraries/{id}/scan": {
    post: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          async?: "true" | "false";
          force?: "true" | "false";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "202": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": {
              error: string;
              run?: components['schemas']['ScanRun'];
            };
          };
        };
        "422": {
          content: {
            "application/json": {
              error: string;
              run: components['schemas']['ScanRun'];
            };
          };
        };
      };
    };
  };
  "/api/libraries/{id}/scan/cancel": {
    post: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "202": {
          content: {
            "application/json": components['schemas']['ScanRun'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/libraries/reorder": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['ReorderLibrariesRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['LibrarySummary'][];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/missing-books/audible/{asin}": {
    get: {
      parameters: {
        path: {
          asin: string;
        };
        query?: {
          authorId?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          seriesId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['MissingBookDetailResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/missing-books/gap/{seriesId}/{sequence}": {
    get: {
      parameters: {
        path: {
          sequence: string;
          seriesId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['MissingBookDetailResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/missing-books/unmonitored": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UnmonitoredMissingBooksResponse'];
          };
        };
      };
    };
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['CreateUnmonitoredMissingBook'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UnmonitoredMissingBook'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/missing-books/unmonitored/{key}": {
    delete: {
      parameters: {
        path: {
          key: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              ok: boolean;
            };
          };
        };
      };
    };
  };
  "/api/missing-series/detail": {
    get: {
      parameters: {
        query: {
          author?: string;
          name: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['MissingSeriesDetailResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/mobile/android": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['AndroidApkInfo'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/mobile/android/apk": {
    get: {
      responses: {
        "200": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/narrators": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
          search?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['NarratorSummary'][];
            };
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/narrators/{id}": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['NarratorDetail'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            name: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              id: string;
              name: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/narrators/{id}/audible-missing": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          includeHardcover?: "0" | "1" | "true" | "false";
          libraryId?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['NarratorAudibleMissingResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/narrators/{id}/audible-missing/refresh": {
    post: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          includeHardcover?: "0" | "1" | "true" | "false";
          libraryId?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['NarratorAudibleMissingResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/narrators/batch/check-audible": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            libraryId?: string;
            narratorIds?: string[];
            onlyUnchecked?: boolean;
            region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/narrators/merge": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            sourceNarratorIds: string[];
            targetNarratorId: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              affectedBookCount: number;
              mergedNarratorIds: string[];
              targetNarratorId: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/narrators/merge/batch": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            merges: {
              sourceNarratorIds: string[];
              targetNarratorId: string;
            }[];
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/notes": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": {
              content: string;
              updatedAt: string | null;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    put: {
      requestBody: {
        content: {
          "application/json": {
            content: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              content: string;
              updatedAt: string | null;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/organize/execute": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['OrganizeExecuteRequest'];
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/organize/preview": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['OrganizePreviewRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['OrganizePlan'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/preferences": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['PlayerPreferences'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdatePlayerPreferencesRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['PlayerPreferences'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/progress": {
    get: {
      parameters: {
        query?: {
          limit?: number;
          offset?: number | null;
          since?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['Progress'][];
              serverTime: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/reading-progress": {
    get: {
      parameters: {
        query?: {
          limit?: number;
          offset?: number | null;
          since?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: {
                bookId: string;
                cfi: string | null;
                chapterFraction: number | null;
                chapterIndex: number | null;
                chapterTitle: string | null;
                clientUpdatedAt: string;
                ebookId: string;
                ebookSha256: string | null;
                fraction: number;
                serverUpdatedAt: string;
              }[];
              serverTime: string;
            };
          };
        };
      };
    };
  };
  "/api/releases/window": {
    get: {
      parameters: {
        query?: {
          futureDays?: "30" | "90" | "180" | "all";
          libraryId?: string;
          pastDays?: "30" | "90" | "180";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              authorMissing: {
                authorId: string;
                authorName: string;
                items: components['schemas']['AudibleAuthorMissingBook'][];
                libraryIds: string[];
              }[];
              books: components['schemas']['BookSummary'][];
              libraryNames: Record<string, string>;
              seriesMissing: {
                items: components['schemas']['AudibleSeriesMissingBook'][];
                libraryIds: string[];
                seriesId: string;
                seriesName: string;
              }[];
              trackedBooks?: components['schemas']['TrackedBookSummary'][];
            };
          };
        };
        "304": {
          content?: never;
        };
      };
    };
  };
  "/api/search": {
    get: {
      parameters: {
        query: {
          bookLimit?: number;
          entityLimit?: number;
          libraryId?: string;
          preferredLibraryId?: string;
          q: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['SearchResponse'];
          };
        };
        "304": {
          content?: never;
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/series": {
    get: {
      parameters: {
        query?: {
          compact?: "true" | "false";
          includeTracked?: "true" | "false";
          libraryId?: string;
          search?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['SeriesSummary'][];
            };
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/series/{id}": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['SeriesDetail'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              affectedBookCount: number;
              deleted: true;
              id: string;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": {
            description?: string | null;
            ignoreMissingReleased?: boolean;
            name?: string;
            tracked?: boolean;
            trackedAuthorHint?: string | null;
            trackedLibraryId?: string | null;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              description: string | null;
              id: string;
              ignoreMissingReleased: boolean;
              name: string;
              tracked: boolean;
              trackedAuthorHint: string | null;
              trackedLibraryId: string | null;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/series/{id}/audible-missing": {
    get: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          edition?: "standard" | "dramatized";
          libraryId?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['SeriesAudibleMissingResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/series/{id}/audible-missing/refresh": {
    post: {
      parameters: {
        path: {
          id: string;
        };
        query?: {
          edition?: "standard" | "dramatized";
          libraryId?: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['SeriesAudibleMissingResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/series/batch/check-audible": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            libraryId?: string;
            onlyUnchecked?: boolean;
            region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
            seriesIds?: string[];
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/series/discover": {
    get: {
      parameters: {
        query: {
          providers?: string;
          q: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['DiscoverSeriesResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/series/track": {
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['TrackSeriesRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['TrackSeriesResponse'];
          };
        };
        "201": {
          content: {
            "application/json": components['schemas']['TrackSeriesResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/stats/insights": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
          range?: "7d" | "30d" | "90d" | "year" | "all";
          tz?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['StatsInsightsResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/stats/library": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['LibraryStatsResponse'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/stats/me": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
          range?: "7d" | "30d" | "90d" | "year" | "all";
          tz?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserStatsResponse'];
          };
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/stats/server-year-in-review/{year}": {
    get: {
      parameters: {
        path: {
          year: "all" | number;
        };
        query?: {
          libraryId?: string;
          tz?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ServerYearInReview'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/stats/sessions": {
    get: {
      parameters: {
        query?: {
          bookId?: string;
          date?: string;
          libraryId?: string;
          limit?: number;
          minDurationSec?: number | null;
          offset?: number | null;
          q?: string;
          range?: "7d" | "30d" | "90d" | "year" | "all";
          tz?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              avgDurationSec: number;
              items: components['schemas']['ListeningSessionItem'][];
              total: number;
              totalDurationSec: number;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/stats/sessions/{id}": {
    put: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpsertListeningSessionRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              session: components['schemas']['ListeningSessionItem'];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/stats/year-in-review/{year}": {
    get: {
      parameters: {
        path: {
          year: "all" | number;
        };
        query?: {
          libraryId?: string;
          tz?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['PersonalYearInReview'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/tracked-books": {
    get: {
      parameters: {
        query?: {
          libraryId?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              items: components['schemas']['TrackedBookSummary'][];
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      requestBody: {
        content: {
          "application/json": components['schemas']['CreateTrackedBookRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['CreateTrackedBookResponse'];
          };
        };
        "201": {
          content: {
            "application/json": components['schemas']['CreateTrackedBookResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'] & {
              ownedBookId?: string;
            };
          };
        };
      };
    };
  };
  "/api/tracked-books/{id}": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['TrackedBookSummary'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              deleted: boolean;
            };
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    patch: {
      parameters: {
        path: {
          id: string;
        };
      };
      requestBody: {
        content: {
          "application/json": components['schemas']['UpdateTrackedBookRequest'];
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['TrackedBookSummary'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/tracked-books/discover": {
    get: {
      parameters: {
        query: {
          providers?: string;
          q: string;
          region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['DiscoverBooksResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/tracks/{id}/download": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
    head: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
  };
  "/api/tracks/{id}/stream": {
    get: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
    head: {
      parameters: {
        path: {
          id: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "206": {
          content?: never;
        };
        "304": {
          content?: never;
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "403": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "416": {
          content?: never;
        };
      };
    };
  };
  "/api/user-data/assets/author-image/{authorId}": {
    get: {
      parameters: {
        path: {
          authorId: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          authorId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              imageHash: string;
              ok: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/assets/book-cover/{bookId}": {
    get: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              coverHash: string;
              coverMime: string;
              ok: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/assets/book-ebook-alignment/{bookId}": {
    get: {
      parameters: {
        path: {
          bookId: string;
        };
        query?: {
          ebookSha256?: string;
          versionId?: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              cueCount: number;
              matchedRatio: number;
              ok: boolean;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/assets/book-ebook/{bookId}": {
    get: {
      parameters: {
        path: {
          bookId: string;
        };
        query?: {
          ebookId?: string;
          sha256?: string;
        };
      };
      responses: {
        "200": {
          content?: never;
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    post: {
      parameters: {
        path: {
          bookId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              filename: string;
              ok: boolean;
              sha256: string;
            };
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/auto-sync": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserAutoSyncSettings'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
    delete: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserAutoSyncSettings'];
          };
        };
      };
    };
    patch: {
      requestBody: {
        content: {
          "application/json": {
            autoSyncEnabled?: boolean;
            categories?: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
            direction?: "bidirectional" | "push" | "pull";
            intervalMinutes?: number;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserAutoSyncSettings'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "500": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/auto-sync/connect": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            autoSyncEnabled?: boolean;
            categories?: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
            direction?: "bidirectional" | "push" | "pull";
            intervalMinutes?: number;
            password: string;
            remoteUrl: string;
            username: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserAutoSyncSettings'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/auto-sync/run": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            categories?: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
            direction?: "bidirectional" | "push" | "pull";
            dryRun?: boolean;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['RunAutoSyncResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/auto-sync/run-async": {
    post: {
      requestBody?: {
        content: {
          "application/json": {
            categories?: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
            direction?: "bidirectional" | "push" | "pull";
            dryRun?: boolean;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/export": {
    get: {
      parameters: {
        query?: {
          categories?: string;
          download?: "0" | "1" | "true" | "false";
          since?: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserDataExportSnapshot'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/import": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            categories?: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
            dryRun?: boolean;
            expectAssetTransfers?: boolean;
            mode?: "merge" | "overwrite";
            snapshot: {
              archivedUserData?: {
                bookCollections?: {
                  addedAt: string;
                  archivedAt: string;
                  asin?: string | null;
                  collectionName: string;
                  durationSec?: number;
                  isbn?: string | null;
                  normalizedAuthor?: string | null;
                  normalizedTitle: string;
                  relativePath: string;
                  sortOrder?: number;
                }[];
                bookmarks?: {
                  archivedAt: string;
                  asin?: string | null;
                  createdAt: string;
                  durationSec?: number;
                  isbn?: string | null;
                  normalizedAuthor?: string | null;
                  normalizedTitle: string;
                  positionSec: number;
                  relativePath: string;
                  timeSec: number;
                  title: string;
                  trackIndex?: number | null;
                  updatedAt: string;
                }[];
                hardcoverBooks?: {
                  archivedAt: string;
                  asin?: string | null;
                  createdAt: string;
                  durationSec?: number;
                  editionAudioSeconds?: number | null;
                  editionPages?: number | null;
                  hardcoverBookId: number;
                  hardcoverEditionId?: number | null;
                  hardcoverReadId?: number | null;
                  hardcoverSlug?: string | null;
                  hardcoverTitle?: string | null;
                  hardcoverUserBookId?: number | null;
                  isbn?: string | null;
                  lastSyncedAt?: string | null;
                  lastSyncedFinished?: boolean;
                  lastSyncedPositionSec?: number | null;
                  lastSyncedRating?: number | null;
                  lastSyncedReview?: string | null;
                  matchMethod: string;
                  normalizedAuthor?: string | null;
                  normalizedTitle: string;
                  relativePath: string;
                  updatedAt: string;
                }[];
                progress?: {
                  archivedAt: string;
                  asin?: string | null;
                  autoNormalizeEnabled?: boolean | null;
                  clientUpdatedAt: string;
                  creditDuration?: boolean;
                  drcEnabled?: boolean | null;
                  durationSec?: number;
                  eqBands?: string | null;
                  eqPreset?: string | null;
                  finishedAt?: string | null;
                  isbn?: string | null;
                  isFinished: boolean;
                  normalizedAuthor?: string | null;
                  normalizedTitle: string;
                  overallPositionSec?: number | null;
                  playbackRate?: number | null;
                  positionSec: number;
                  relativePath: string;
                  serverUpdatedAt: string;
                  trackIndex?: number | null;
                  volumeBoostDb?: number | null;
                }[];
                readingProgress?: {
                  archivedAt: string;
                  asin?: string | null;
                  authorNorm?: string | null;
                  cfi?: string | null;
                  chapterFraction?: number | null;
                  chapterIndex?: number | null;
                  chapterTitle?: string | null;
                  clientUpdatedAt: string;
                  ebookFilename?: string | null;
                  ebookSha256?: string | null;
                  fraction?: number;
                  isbn?: string | null;
                  relativePathNorm?: string | null;
                  serverUpdatedAt: string;
                  titleNorm: string;
                }[];
                userRatings?: {
                  archivedAt: string;
                  asin?: string | null;
                  createdAt: string;
                  durationSec?: number;
                  isbn?: string | null;
                  normalizedAuthor?: string | null;
                  normalizedTitle: string;
                  rating?: number | null;
                  relativePath: string;
                  review?: string | null;
                  updatedAt: string;
                }[];
              };
              authorSeriesProfiles?: {
                authors?: {
                  bio?: string | null;
                  imageHash?: string | null;
                  imageMtimeMs?: number | null;
                  name: string;
                  nameLower: string;
                  sourceAuthorId: string;
                  updatedAt: string;
                }[];
                series?: {
                  description?: string | null;
                  name: string;
                  nameLower: string;
                  updatedAt: string;
                }[];
              };
              bookCovers?: {
                bookKey: string;
                coverHash: string;
                coverMime?: string | null;
                coverMtimeMs: number;
                coverUpdatedAt?: string | null;
              }[];
              bookEbookAlignments?: {
                bookKey: string;
                cueCount: number;
                durationMs?: number | null;
                ebookSha256: string;
                matchedRatio: number;
                updatedAt: string;
                versionId?: string;
                whisperModel?: string | null;
              }[];
              bookEbooks?: {
                bookKey: string;
                filename: string;
                isPrimary?: boolean;
                label?: string | null;
                mimeType?: string | null;
                sha256: string;
                sizeBytes: number;
                sourceEbookId?: string;
                updatedAt: string;
              }[];
              bookmarks?: {
                bookKey: string;
                createdAt: string;
                id?: string;
                positionSec: number;
                timeSec: number;
                title: string;
                trackKey?: string | null;
                updatedAt: string;
              }[];
              bookMetadata?: {
                abridged?: boolean;
                asin?: string | null;
                audioTranscript?: string | null;
                authors?: string[];
                bookKey: string;
                description?: string | null;
                dramatized?: boolean;
                explicit?: boolean;
                genres?: string[];
                isbn?: string | null;
                language?: string | null;
                matchedAt?: string | null;
                matchedMethod?: string | null;
                matchedSource?: string | null;
                matchedSourceUrl?: string | null;
                metadataUpdatedAt?: string | null;
                narrators?: string[];
                publishedDate?: string | null;
                publishedYear?: number | null;
                publisher?: string | null;
                series?: {
                  name: string;
                  sequence?: string | null;
                }[];
                subtitle?: string | null;
                tags?: string[];
                title: string;
                updatedAt: string;
              }[];
              books?: Record<string, {
                asin?: string | null;
                author?: string | null;
                durationSec?: number;
                ebookSha256?: string | null;
                ebookSha256s?: string[];
                isbn?: string | null;
                relativePath: string;
                title: string;
                trackFingerprints?: string[];
                tracks?: Record<string, {
                  filename: string;
                  fingerprint: string;
                  relativePath: string;
                  trackIndex: number;
                }>;
              }>;
              chapters?: {
                bookKey: string;
                chapters: {
                  endSec: number;
                  startSec: number;
                  title: string;
                }[];
                chaptersUpdatedAt?: string | null;
                updatedAt: string;
              }[];
              collections?: {
                books?: {
                  addedAt: string;
                  bookKey: string;
                  sortOrder: number;
                }[];
                createdAt: string;
                description?: string | null;
                id?: string;
                isShared?: boolean;
                isSmart?: boolean;
                name: string;
                smartRules?: components['schemas']['SmartCollectionRules'] | null;
                updatedAt: string;
              }[];
              exportedAt: string;
              format: "audiobook-server-user-data";
              hardcoverMappings?: {
                books?: {
                  bookKey: string;
                  createdAt: string;
                  editionAudioSeconds?: number | null;
                  editionPages?: number | null;
                  hardcoverBookId: number;
                  hardcoverEditionId?: number | null;
                  hardcoverReadId?: number | null;
                  hardcoverSlug?: string | null;
                  hardcoverTitle?: string | null;
                  hardcoverUserBookId?: number | null;
                  lastSyncedAt?: string | null;
                  lastSyncedFinished?: boolean;
                  lastSyncedPositionSec?: number | null;
                  lastSyncedRating?: number | null;
                  lastSyncedReview?: string | null;
                  matchMethod: string;
                  updatedAt: string;
                }[];
                prefs?: {
                  autoSync: boolean;
                  minMatchConfidence: number;
                  minProgressPercent: number;
                  syncReviews?: boolean;
                  updatedAt: string;
                } | null;
              };
              listeningSessions?: {
                bookAuthor?: string | null;
                bookKey?: string | null;
                bookTitle: string;
                createdAt: string;
                endedAt: string;
                endPositionSec: number;
                id?: string;
                playbackRate?: number;
                startedAt: string;
                startPositionSec: number;
                timeListeningSec: number;
                updatedAt: string;
              }[];
              loudness?: {
                bookKey: string;
                loudnessAnalyzedAt?: string | null;
                loudnessI: number;
                loudnessLra?: number | null;
                loudnessTp?: number | null;
              }[];
              missingAndUpcoming?: {
                authors?: {
                  audibleCheckedAt?: string | null;
                  audibleCheckedRegion?: string | null;
                  audibleMissingCount?: number | null;
                  audibleMissingJson?: string | null;
                  name: string;
                  nameLower: string;
                  updatedAt: string;
                }[];
                narrators?: {
                  audibleCheckedAt?: string | null;
                  audibleCheckedRegion?: string | null;
                  audibleIncludeHardcover?: boolean | null;
                  audibleMissingCount?: number | null;
                  audibleMissingJson?: string | null;
                  name: string;
                  nameLower: string;
                  updatedAt: string;
                }[];
                series?: {
                  audibleCheckedAt?: string | null;
                  audibleCheckedRegion?: string | null;
                  audibleMissingCount?: number | null;
                  audibleMissingJson?: string | null;
                  ignoreMissingReleased?: boolean;
                  name: string;
                  nameLower: string;
                  tracked?: boolean;
                  trackedAuthorHint?: string | null;
                  trackedLibraryName?: string | null;
                  updatedAt: string;
                }[];
                trackedBooks?: {
                  asin?: string | null;
                  audibleUrl?: string | null;
                  authors?: string[];
                  coverUrl?: string | null;
                  createdAt: string;
                  description?: string | null;
                  durationSec?: number | null;
                  externalId?: string | null;
                  isbn?: string | null;
                  libraryName?: string | null;
                  narrators?: string[];
                  publishedDate?: string | null;
                  publishedYear?: number | null;
                  rating?: number | null;
                  ratingCount?: number | null;
                  region?: string;
                  seriesName?: string | null;
                  seriesSequence?: string | null;
                  source?: "audible" | "hardcover" | "manual";
                  subtitle?: string | null;
                  title: string;
                  updatedAt: string;
                }[];
                unmonitored?: {
                  asin?: string | null;
                  authorLabel?: string | null;
                  createdAt: string;
                  key: string;
                  sequence?: string | null;
                  seriesName?: string | null;
                  title: string;
                }[];
              };
              notes?: {
                content: string;
                updatedAt: string;
              } | null;
              playbackHistory?: {
                bookKey: string;
                chapterTitle?: string | null;
                createdAt: string;
                id?: string;
                overallPositionSec?: number | null;
                positionSec: number;
                reason?: string;
                trackKey?: string | null;
              }[];
              preferences?: components['schemas']['UpdatePlayerPreferencesRequest'] & ({
                androidTheme?: string | null;
                eqPreset?: string;
                favoriteThemes?: string[];
                headsetRewindTonePreset?: string;
                sleepTimerResetTonePreset?: string;
                sleepTimerWarningTonePreset?: string;
                theme?: string;
                uiLocale?: string;
                updatedAt?: string | null;
              } | null);
              progress?: {
                autoNormalizeEnabled?: boolean | null;
                bookKey: string;
                clientUpdatedAt: string;
                creditDuration?: boolean;
                drcEnabled?: boolean | null;
                eqBands?: string | null;
                eqPreset?: string | null;
                finishedAt?: string | null;
                isFinished: boolean;
                overallPositionSec?: number | null;
                playbackRate?: number | null;
                positionSec: number;
                preferredVersion?: {
                  bitrate?: number | null;
                  codec?: string | null;
                  format: string;
                  isPrimary: boolean;
                  label: string;
                  mono?: boolean;
                } | null;
                serverUpdatedAt: string;
                trackKey?: string | null;
                volumeBoostDb?: number | null;
              }[];
              ratings?: {
                bookKey: string;
                rating?: number | null;
                ratingCheckedAt?: string | null;
                ratingCount?: number | null;
                ratingSource?: string | null;
              }[];
              readingProgress?: {
                bookKey: string;
                cfi?: string | null;
                chapterFraction?: number | null;
                chapterIndex?: number | null;
                chapterTitle?: string | null;
                clientUpdatedAt: string;
                ebookFilename?: string | null;
                ebookIsPrimary?: boolean;
                ebookSha256?: string | null;
                fraction: number;
                serverUpdatedAt: string;
              }[];
              serverConfig?: {
                appSettings?: Record<string, {
                  updatedAt: string;
                  valueJson: string;
                }>;
                audioIdentifySettings?: {
                  autoFallbackInInbox?: boolean;
                  geminiModel?: string;
                  introSeconds?: number;
                  openaiBaseUrl?: string;
                  openaiModel?: string;
                  outroSeconds?: number;
                  provider?: "gemini" | "openai_compatible";
                  updatedAt: string;
                } | null;
                inboxSettings?: {
                  analyzeLoudness?: boolean;
                  audibleRegion?: string;
                  autoQuickMatch?: boolean;
                  defaultLibraryName?: string | null;
                  excludeTranslators?: boolean;
                  routingRules?: {
                    enabled: boolean;
                    field: string;
                    id: string;
                    libraryName: string;
                    pattern: string;
                  }[];
                  updatedAt: string;
                } | null;
                libraryConfigs?: {
                  displayOrder?: number;
                  icon?: string;
                  libraryName: string;
                  organizationConfigJson?: string | null;
                  updatedAt: string;
                  usePathFallback?: boolean;
                }[];
                libraryOrganizerConfigs?: {
                  libraryName: string;
                  organizationConfigJson: string;
                  updatedAt: string;
                }[];
              };
              source: {
                username: string;
              };
              supportedCategories?: string[];
              userRatings?: {
                bookKey: string;
                createdAt: string;
                rating?: number | null;
                review?: string | null;
                updatedAt: string;
              }[];
              version: 1;
            };
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['UserDataImportResult'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/remote-sync": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            categories?: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
            direction: "bidirectional" | "push" | "pull";
            dryRun?: boolean;
            mode?: "merge" | "overwrite";
            password: string;
            remoteUrl: string;
            username: string;
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['RemoteUserDataSyncResponse'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "401": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "502": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/remote-sync/async": {
    post: {
      requestBody: {
        content: {
          "application/json": {
            categories?: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
            direction: "bidirectional" | "push" | "pull";
            dryRun?: boolean;
            mode?: "merge" | "overwrite";
            password: string;
            remoteUrl: string;
            username: string;
          };
        };
      };
      responses: {
        "202": {
          content: {
            "application/json": components['schemas']['BatchJob'];
          };
        };
        "400": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "409": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/api/user-data/sync-jobs/{jobId}/result": {
    get: {
      parameters: {
        path: {
          jobId: string;
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['ServerSyncJobResultResponse'];
          };
        };
        "404": {
          content: {
            "application/json": components['schemas']['Error'];
          };
        };
      };
    };
  };
  "/health": {
    get: {
      responses: {
        "200": {
          content: {
            "application/json": components['schemas']['HealthResponse'];
          };
        };
        "503": {
          content: {
            "application/json": components['schemas']['HealthResponse'];
          };
        };
      };
    };
  };
}

export interface components {
  schemas: {
    AdminSettings: {
      allowRegistration: boolean;
      bookHistoryEnabled: boolean;
      bookHistoryStats: components['schemas']['BookHistoryStats'];
      disableLocalLogin: boolean;
      scanUsePathFallback: boolean;
      writeSidecarCover: boolean;
      writeSidecarMetadata: boolean;
    };
    AdminSsoProvider: {
      allowedDomains: string[];
      allowedEmails: string[];
      allowedGroups: string[];
      autoRegister: boolean;
      callbackUrl: string;
      clientId: string;
      createdAt: string;
      displayName: string;
      displayOrder: number;
      enabled: boolean;
      groupsClaim: string;
      hasClientSecret: boolean;
      id: string;
      issuerUrl: string;
      preset: "google" | "pocket_id" | "authentik" | "generic";
      scopes: string;
      slug: string;
      updatedAt: string;
    };
    AndroidApkInfo: {
      available: boolean;
      filename: string | null;
      sizeBytes: number | null;
      updatedAt: string | null;
      version: string | null;
    };
    ApplyAudibleMatchRequest: components['schemas']['UpdateBookMetadataRequest'] & ({
      coverUrl?: string | null;
      embedAudio?: boolean;
      excludeTranslators?: boolean;
      rating?: number | null;
      ratingCount?: number | null;
      source?: components['schemas']['MetadataProvider'];
      sourceUrl?: string | null;
    });
    AudibleAuthorMissingBook: components['schemas']['AudibleSeriesMissingBook'] & ({
      seriesName: string | null;
      trackedBookId?: string | null;
    });
    AudibleBookMatch: {
      abridged: boolean;
      asin: string;
      authors: string[];
      coverUrl: string | null;
      description: string | null;
      dramatized?: boolean;
      durationSec: number | null;
      explicit: boolean;
      externalId?: string | null;
      genres: string[];
      isbn: string | null;
      language: string | null;
      narrators: string[];
      publishedDate: string | null;
      publishedYear: number | null;
      publisher: string | null;
      rating?: number | null;
      ratingCount?: number | null;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      seriesList: {
        name: string;
        sequence: string | null;
      }[];
      source: "audnexus" | "audible" | "itunes" | "google_books" | "open_library" | "hardcover" | "librivox" | "internet_archive";
      sourceUrl?: string | null;
      subtitle: string | null;
      tags: string[];
      title: string;
    };
    AudibleMatchConfidence: {
      breakdown: string;
      durationLabel: "exact match" | "close match" | null;
      score: number;
      sequenceStatus: "match" | "conflict" | "neutral";
    };
    AudibleSearchInfo: {
      appliedAuthor: string;
      appliedTitle: string;
      attempts: number;
      fallbackUsed: boolean;
      mode: "asin" | "title" | "keywords";
      note: string | null;
      requests?: components['schemas']['ProviderSearchRequest'][];
    };
    AudibleSeriesMissingBook: {
      asin: string;
      audibleUrl: string;
      authors: string[];
      coverUrl: string | null;
      dramatized?: boolean;
      durationSec: number | null;
      narrators: string[];
      publishedDate: string | null;
      rating?: number | null;
      ratingCount?: number | null;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      sequence: string | null;
      subtitle: string | null;
      title: string;
    };
    AudioIdentifySettings: {
      autoFallbackInInbox: boolean;
      configured: boolean;
      enabled: boolean;
      geminiModel: string;
      hasApiKey: boolean;
      hostGpu?: components['schemas']['HostGpuMemory'] | null;
      introSeconds: number;
      openaiBaseUrl: string;
      openaiModel: string;
      outroSeconds: number;
      provider: "gemini" | "openai_compatible";
      supportedWhisperBackends?: ("cpu" | "nvidia" | "vulkan")[] | null;
    };
    AudnexusAuthorMatch: {
      asin: string;
      description: string | null;
      imageUrl: string | null;
      name: string;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
    };
    AuthorAudibleMissingResponse: {
      authorId: string;
      authorName: string;
      checkedAt: string;
      items: components['schemas']['AudibleAuthorMissingBook'][];
      missingCount: number;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
    };
    AuthorDetail: {
      audibleCheckedAt: string | null;
      audibleCheckedRegion: string | null;
      audibleMissingBooks: components['schemas']['AudibleAuthorMissingBook'][] | null;
      audibleMissingCount: number | null;
      bio: string | null;
      bookCount: number;
      books: components['schemas']['BookSummary'][];
      completedCount: number;
      id: string;
      imageUrl: string | null;
      name: string;
      series: components['schemas']['AuthorSeries'][];
      totalDurationSec: number;
      updatedAt: string;
    };
    AuthorRef: {
      id: string;
      name: string;
    };
    AuthorSeries: {
      bookCount: number;
      books: (components['schemas']['BookSummary'] & ({
        sequence: string | null;
      }))[];
      completedCount: number;
      id: string;
      name: string;
      totalDurationSec: number;
    };
    AuthorSummary: {
      audibleMissingBooks?: components['schemas']['AudibleAuthorMissingBook'][] | null;
      bio: string | null;
      bookCount: number;
      completedCount: number;
      createdAt: string;
      hasBio?: boolean;
      id: string;
      imageUrl: string | null;
      name: string;
      previewBooks: components['schemas']['PreviewBook'][];
      totalDurationSec: number;
      updatedAt: string;
    };
    AuthStatus: {
      isInitialSetup: boolean;
      localLoginEnabled: boolean;
      registrationOpen: boolean;
      ssoProviders: components['schemas']['SsoProviderPublic'][];
    };
    AuthTokensResponse: {
      accessToken?: string;
      expiresIn: number;
      refreshToken?: string;
      sessionId: string;
      user: components['schemas']['User'];
    };
    BackupArchiveBreakdown: {
      compressedTotalBytes: number;
      coverCount: number;
      coversSizeBytes: number;
      dbCategories?: components['schemas']['BackupDbCategorySummary'][];
      dbSizeBytes: number;
      manifestSizeBytes: number;
      uncompressedTotalBytes: number;
    };
    BackupDbCategoryBreakdown: components['schemas']['BackupDbCategorySummary'] & {
      description: string;
      tables: components['schemas']['BackupDbTableBreakdown'][];
    };
    BackupDbCategorySummary: {
      id: "catalog" | "listening" | "history" | "users_settings" | "other";
      label: string;
      rowCount: number;
      sizeBytes: number;
    };
    BackupDbTableBreakdown: {
      name: string;
      rowCount: number;
      sizeBytes: number;
    };
    BackupItem: {
      breakdown?: components['schemas']['BackupArchiveBreakdown'];
      createdAt: string;
      filename: string;
      includeCovers: boolean | null;
      manifest: components['schemas']['BackupManifest'] | null;
      sizeBytes: number;
      trigger: "manual" | "scheduled" | "pre-restore";
    };
    BackupManifest: {
      coverCount: number;
      coversSizeBytes?: number;
      createdAt: string;
      dbBreakdown?: components['schemas']['BackupDbCategorySummary'][];
      dbSizeBytes: number;
      includeCovers: boolean;
      stats: {
        books: number;
        libraries: number;
        tracks: number;
        users: number;
      };
      trigger: "manual" | "scheduled" | "pre-restore";
      version: 1;
    };
    BackupsListResponse: {
      backups: components['schemas']['BackupItem'][];
      currentBreakdown?: components['schemas']['LiveBackupBreakdown'];
      totalSizeBytes: number;
    };
    BatchAnalyzeLoudnessRequest: {
      bookIds?: string[];
      force?: boolean;
      libraryId?: string;
    };
    BatchAudioIdentifyResult: {
      abridged: boolean | null;
      authors: string[];
      dramatized: boolean | null;
      elapsedMs: number;
      model: string;
      narrators: string[];
      provider: "gemini" | "openai_compatible";
      publishedYear: number | null;
      publisher: string | null;
      series: string | null;
      seriesIndex: string | null;
      subtitle: string | null;
      title: string | null;
      transcript: string;
    };
    BatchCheckFileMetadataRequest: {
      bookIds?: string[];
      libraryId?: string;
      onlyUnchecked?: boolean;
    };
    BatchConvertTelemetry: {
      activeWorkers?: number | null;
      bitrate: string;
      chapterCount: number;
      completedChunks?: number | null;
      encodedDurationSec: number;
      encodingSpeedX: number | null;
      format: "m4b" | "opus";
      isStreamCopy: boolean;
      mono: boolean;
      originalHandling: "keep" | "recycle";
      outputBytes: number | null;
      parallelWorkers?: number | null;
      phase: "preparing" | "encoding" | "muxing" | "copying" | "finalizing";
      sourceBytes: number;
      sourceTrackCount: number;
      totalChunks?: number | null;
      totalDurationSec: number;
    };
    BatchEmbedRequest: {
      bookIds: string[];
      embedCover?: boolean;
    };
    BatchImportFileMetadataRequest: {
      bookIds?: string[];
      importCover?: boolean;
      libraryId?: string;
      writeSidecar?: boolean;
    };
    BatchJob: {
      canPause?: boolean;
      canResume?: boolean;
      canRetry?: boolean;
      completedBooks: number;
      convertTelemetry?: components['schemas']['BatchConvertTelemetry'] | null;
      currentBookId: string | null;
      currentBookTitle: string | null;
      currentFile?: string | null;
      error: string | null;
      failedCount: number;
      finishedAt: string | null;
      jobId: string;
      kind: "embed" | "quick_match" | "rescan" | "match_authors" | "merge_authors" | "merge_narrators" | "check_series_audible" | "check_authors_audible" | "check_narrators_audible" | "import_file_metadata" | "check_file_metadata" | "organize" | "move_library" | "import" | "inbox_scan" | "inbox_split" | "analyze_loudness" | "detect_silence" | "identify_audio" | "align_ebook" | "backup" | "backup_restore" | "hardcover_sync" | "server_sync" | "batch_delete" | "recycle_restore" | "recycle_delete" | "inbox_delete" | "prune_missing" | "convert" | "refresh_ratings" | "scheduled_task";
      ownerUserId?: string | null;
      percent: number;
      queuePosition?: number | null;
      recycleBatchId?: string | null;
      recycleBatchLabel?: string | null;
      results: components['schemas']['BatchJobItemResult'][];
      skippedCount: number;
      stage?: string | null;
      startedAt: string;
      status: "queued" | "running" | "pausing" | "paused" | "cancelling" | "completed" | "cancelled" | "failed";
      succeededCount: number;
      totalBooks: number;
      totalBytes?: number | null;
      transferBytesPerSec?: number | null;
      transferredBytes?: number | null;
    };
    BatchJobItemDetail: {
      fullWidth?: boolean;
      label: string;
      mono?: boolean;
      tone?: "default" | "positive" | "warning" | "danger";
      value: string;
    };
    BatchJobItemResult: {
      bookId: string;
      details?: components['schemas']['BatchJobItemDetail'][];
      importedBookId?: string;
      message?: string;
      status: "succeeded" | "skipped" | "failed";
      title: string;
    };
    BatchManualMatchRequest: {
      action: "mark" | "clear";
      bookIds: string[];
      includeProviderMatched?: boolean;
      writeSidecar?: boolean;
    };
    BatchMetadataRequest: {
      bookIds: string[];
      fields: {
        abridged?: boolean;
        authors?: {
          mode: "replace" | "add" | "remove";
          values: string[];
        };
        dramatized?: boolean;
        explicit?: boolean;
        genres?: {
          mode: "replace" | "add" | "remove";
          values: string[];
        };
        language?: string | null;
        narrators?: {
          mode: "replace" | "add" | "remove";
          values: string[];
        };
        publishedDate?: string | null;
        publishedYear?: number | null;
        publisher?: string | null;
        series?: {
          mode: "replace" | "add" | "remove";
          name: string | null;
        };
        tags?: {
          mode: "replace" | "add" | "remove";
          values: string[];
        };
      };
      writeSidecar?: boolean;
    };
    BatchProgressRequest: {
      bookIds: string[];
      finishedAt?: string | null;
      isFinished: boolean;
    };
    BatchQuickMatchRequest: {
      bookIds: string[];
      excludeTranslators?: boolean;
      overwriteCover?: boolean;
      overwriteFieldList?: ("title" | "subtitle" | "authors" | "narrators" | "series" | "publisher" | "published" | "genres" | "tags" | "language" | "asin" | "isbn" | "explicit" | "abridged" | "dramatized" | "description")[];
      overwriteFields?: boolean;
      provider?: components['schemas']['QuickMatchProvider'];
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      skipIfAsin?: boolean;
      skipMatched?: boolean;
      writeSidecar?: boolean;
    };
    BatchRefreshRatingsRequest: {
      bookIds?: string[];
      libraryId?: string;
      onlyMissing?: boolean;
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      scopeLabel?: string;
      seriesIds?: string[];
    };
    BatchRescanRequest: {
      bookIds: string[];
      rescanMetadata?: boolean;
    };
    BookDetail: components['schemas']['BookSummary'] & ({
      activeVersionId?: string | null;
      bookmarks: components['schemas']['Bookmark'][];
      chapters: components['schemas']['Chapter'][];
      ebooks: {
        alignment?: {
          cueCount: number;
          durationMs: number | null;
          ebookId: string;
          ebookSha256: string;
          matchedRatio: number;
          status: "ready" | "failed";
          updatedAt: string;
          versionId: string;
          whisperModel: string | null;
        } | null;
        bookId: string;
        createdAt: string;
        downloadUrl: string;
        filename: string;
        format: "epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf";
        id: string;
        isPrimary: boolean;
        label: string | null;
        mimeType: string;
        readingProgress?: {
          bookId: string;
          cfi: string | null;
          chapterFraction: number | null;
          chapterIndex: number | null;
          chapterTitle: string | null;
          clientUpdatedAt: string;
          ebookId: string;
          ebookSha256: string | null;
          fraction: number;
          serverUpdatedAt: string;
        } | null;
        sha256: string;
        sizeBytes: number;
        source: "scan" | "upload" | "sync";
        storageKind: "library" | "managed";
        updatedAt: string;
      }[];
      folderFullPath: string;
      folderId: string | null;
      fullPath: string;
      pathKind: "folder" | "file";
      relativePath: string;
      tracks: components['schemas']['Track'][];
      versions?: components['schemas']['BookVersion'][];
    });
    BookHistoryChange: {
      after?: unknown;
      before?: unknown;
      field: string;
      revertible: boolean;
    };
    BookHistoryEntry: {
      action: string;
      actorUserId: string | null;
      actorUsername: string | null;
      bookId: string;
      changes: components['schemas']['BookHistoryChange'][];
      createdAt: string;
      id: string;
      scanRunId: string | null;
      source: string;
      summary: string;
    };
    BookHistoryResponse: {
      enabled: boolean;
      entries: components['schemas']['BookHistoryEntry'][];
      limit: number;
      offset: number;
      total: number;
    };
    BookHistoryStats: {
      booksWithHistory: number;
      totalEntries: number;
    };
    BookLibraryFiles: {
      libraryFiles: components['schemas']['LibraryFile'][];
      libraryParentDirectories: components['schemas']['LibraryParentDirectory'][];
      pathKind: "folder" | "file";
    };
    BookLoudness: {
      analyzedAt: string;
      integratedLufs: number;
      lra: number | null;
      truePeakDb: number;
    };
    Bookmark: {
      bookId: string;
      createdAt: string;
      id: string;
      positionSec: number;
      timeSec: number;
      title: string;
      trackId: string | null;
      updatedAt: string;
    };
    BookMatchSummary: {
      matchBreakdown: {
        asin: number;
        fingerprint: number;
        isbn: number;
        path: number;
        titleAuthor: number;
      };
      matchedBooks: number;
      totalSourceBooks: number;
      unmatchedBooks: number;
      unmatchedSamples: {
        author: string | null;
        relativePath: string;
        title: string;
      }[];
    };
    BookNumberPadding: "2" | "3" | "auto" | "none";
    BookPathHistoryEntry: {
      action: string;
      actorUsername: string | null;
      createdAt: string;
      id: string;
      newRelativePath: string;
      previousRelativePath: string | null;
      trackChanges: components['schemas']['BookPathHistoryTrackChange'][];
    };
    BookPathHistoryResponse: {
      currentRelativePath: string;
      currentTracks: {
        filename: string;
        relativePath: string;
      }[];
      entries: components['schemas']['BookPathHistoryEntry'][];
    };
    BookPathHistoryTrackChange: {
      after: string;
      before: string;
    };
    BookReviewsResponse: {
      availableProviders: ("audible" | "hardcover")[];
      hasMore: boolean;
      overallRating: number | null;
      page: number;
      performanceRating: number | null;
      ratingCount: number | null;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      reviews: {
        authorName: string;
        body: string;
        helpfulCount: number | null;
        id: string;
        overallRating: number | null;
        performanceRating: number | null;
        storyRating: number | null;
        submissionDate: string | null;
        title: string | null;
      }[];
      source: string | null;
      sourceUrl: string | null;
      starCounts: {
        "1": number;
        "2": number;
        "3": number;
        "4": number;
        "5": number;
      } | null;
      storyRating: number | null;
    };
    BookSeriesRef: {
      id: string;
      name: string;
      sequence: string | null;
    };
    BookSummary: {
      abridged: boolean;
      asin: string | null;
      audioCodec?: string | null;
      audioTranscript?: string | null;
      author: string | null;
      authors: components['schemas']['AuthorRef'][];
      chapterCount: number;
      coverPalette?: components['schemas']['CoverAmbientPalette'] | null;
      coverUrl: string | null;
      createdAt: string;
      description: string | null;
      dramatized?: boolean;
      durationSec: number;
      ebookCount?: number;
      ebookFormats?: ("epub" | "azw3" | "mobi" | "fb2" | "cbz" | "pdf")[];
      explicit: boolean;
      fileMetadataDiffCount: number | null;
      fileMetadataSynced: boolean | null;
      genres: string[];
      hardcover?: {
        enabled: boolean;
        mapping: {
          bookId: string;
          editionAudioSeconds: number | null;
          editionPages: number | null;
          hardcoverBookId: number;
          hardcoverEditionId: number | null;
          hardcoverSlug: string | null;
          hardcoverTitle: string | null;
          hardcoverUrl: string;
          lastError: string | null;
          lastSyncedAt: string | null;
          lastSyncedFinished: boolean;
          lastSyncedPositionSec: number | null;
          matchMethod: string;
        } | null;
        minProgressPercent?: number;
        syncReviews?: boolean;
      };
      hasAudio?: boolean;
      hasCover: boolean;
      hasDescription?: boolean;
      hasEbook?: boolean;
      id: string;
      isbn: string | null;
      isMatched: boolean;
      isOrganized: boolean | null;
      isSingleFile: boolean;
      language: string | null;
      libraryId: string | null;
      loudness: components['schemas']['BookLoudness'] | null;
      matchedAt: string | null;
      matchedMethod: components['schemas']['MatchMethod'] | null;
      matchedSource: string | null;
      matchedSourceUrl?: string | null;
      missingAt: string | null;
      narrator: string | null;
      narrators: components['schemas']['NarratorRef'][];
      organizedAt: string | null;
      progress: components['schemas']['Progress'] | null;
      publishedDate: string | null;
      publishedYear: number | null;
      publisher: string | null;
      rating: number | null;
      ratingCount: number | null;
      ratingSource: string | null;
      readingProgressSummary?: {
        chapterIndex: number | null;
        chapterTitle: string | null;
        ebookId: string;
        fraction: number;
        serverUpdatedAt: string;
      } | null;
      series: string | null;
      seriesIndex: string | null;
      seriesList: components['schemas']['BookSeriesRef'][];
      sizeBytes: number;
      subtitle: string | null;
      tags: string[];
      title: string;
      trackCount?: number;
      updatedAt: string;
      userRating?: number | null;
      userRatingUpdatedAt?: string | null;
      userReview?: string | null;
    };
    BookVersion: {
      bitrate: number | null;
      bookId: string;
      codec: string | null;
      createdAt: string;
      createdFrom: "scan" | "convert" | "restore";
      durationSec: number;
      expiresAt?: string | null;
      format: string;
      id: string;
      isPrimary: boolean;
      label: string;
      mono: boolean;
      sourceVersionId: string | null;
      storageSubdir: string | null;
      totalSizeBytes: number;
      trackCount: number;
      trashedAt: string | null;
      trashedByUserId: string | null;
      trashedRecycleDir: string | null;
      updatedAt: string;
    };
    BorderComponentOverrides: {
      cards?: components['schemas']['ComponentBorderPreset'];
      headers?: components['schemas']['ComponentBorderPreset'];
      inputs?: components['schemas']['ComponentBorderPreset'];
      modals?: components['schemas']['ComponentBorderPreset'];
      panels?: components['schemas']['ComponentBorderPreset'];
      popovers?: components['schemas']['ComponentBorderPreset'];
      sidebar?: components['schemas']['ComponentBorderPreset'];
    };
    BorderStylePreset: "default" | "subtle" | "minimal" | "none";
    CategorySyncStats: {
      created: number;
      skipped: number;
      unmatched: number;
      updated: number;
    };
    ChameleonMode: "off" | "accent" | "full";
    ChangelogEntry: {
      changes: string[];
      date: string;
      title: string;
      version: string;
    };
    ChangePasswordRequest: {
      currentPassword: string;
      newPassword: string;
    };
    Chapter: {
      bookId: string;
      chapterIndex: number;
      endSec: number;
      id: string;
      startSec: number;
      title: string;
      trackId: string;
    };
    ChromeStylePreset: "glass" | "classic";
    CollectionDetail: components['schemas']['CollectionSummary'] & {
      books: components['schemas']['ShelfBookItem'][];
    };
    CollectionSummary: {
      bookCount: number;
      bookIds: string[];
      canEdit: boolean;
      createdAt: string;
      description: string | null;
      id: string;
      isShared: boolean;
      isSmart: boolean;
      name: string;
      ownerUsername: string | null;
      previewCoverUrls: string[];
      smartRules: components['schemas']['SmartCollectionRules'] | null;
      updatedAt: string;
      userId: string;
    };
    ComponentBorderPreset: "none" | "subtle" | "default";
    ComponentShadowOverride: {
      shadows?: components['schemas']['ShadowStylePreset'];
      shadowStrength?: number;
      shadowTint?: components['schemas']['ShadowTint'];
    };
    ConvertSourceInfo: {
      channelLayout: string | null;
      channels: number | null;
      codecs: string[];
      effectiveBitrateKbps: number | null;
      extensions: string[];
      fileCount: number;
      maxBitrateKbps: number | null;
      minBitrateKbps: number | null;
      sampleRate: number | null;
      totalBytes: number;
      totalDurationSec: number;
    };
    CoverAmbientPalette: {
      accent: [number, number, number];
      glow: [number, number, number];
      primary: [number, number, number];
      secondary: [number, number, number];
    };
    CoverImageInfo: {
      exists: boolean;
      filename: string | null;
      format: string | null;
      height: number | null;
      mimeType: string | null;
      sha256: string | null;
      sizeBytes: number;
      url: string | null;
      width: number | null;
    };
    CreateAdminUserRequest: {
      allowedLibraryIds?: string[];
      canAccessAllLibraries?: boolean;
      canAccessExplicit?: boolean;
      canDownload?: boolean;
      email?: string | null;
      password?: string;
      role?: "admin" | "user";
      username: string;
    };
    CreateBookmarkRequest: {
      positionSec?: number | null;
      timeSec?: number | null;
      title?: string | null;
      trackId?: string | null;
    };
    CreateLibraryRequest: {
      folders: {
        clientPath?: string | null;
        fullPath: string;
      }[];
      icon?: "headphones" | "book" | "book-open" | "library" | "rocket" | "zap" | "radio" | "sparkles" | "sword" | "ghost" | "globe" | "compass" | "flame" | "heart" | "skull" | "crown" | "music" | "mic" | "folder" | "star" | "wand" | "brain" | "shield" | "scroll";
      name: string;
      organization?: components['schemas']['LibraryOrganizationConfigPatch'] | null;
      usePathFallback?: boolean;
    };
    CreateSsoProviderRequest: {
      allowedDomains?: string[];
      allowedEmails?: string[];
      allowedGroups?: string[];
      autoRegister?: boolean;
      clientId: string;
      clientSecret?: string;
      displayName: string;
      displayOrder?: number;
      enabled?: boolean;
      groupsClaim?: string;
      issuerUrl: string;
      preset?: "google" | "pocket_id" | "authentik" | "generic";
      scopes?: string;
      slug: string;
    };
    CreateTrackedBookRequest: {
      asin?: string | null;
      audibleUrl?: string | null;
      authors?: string[];
      coverUrl?: string | null;
      description?: string | null;
      durationSec?: number | null;
      externalId?: string | null;
      isbn?: string | null;
      libraryId?: string | null;
      narrators?: string[];
      publishedDate?: string | null;
      publishedYear?: number | null;
      rating?: number | null;
      ratingCount?: number | null;
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      seriesName?: string | null;
      seriesSequence?: string | null;
      source?: "audible" | "hardcover" | "manual";
      subtitle?: string | null;
      title: string;
    };
    CreateTrackedBookResponse: {
      alreadyTracked: boolean;
      book: components['schemas']['TrackedBookSummary'];
    };
    CreateUnmonitoredMissingBook: {
      asin?: string | null;
      authorLabel?: string | null;
      key: string;
      sequence?: string | null;
      seriesId?: string | null;
      seriesName?: string | null;
      title: string;
    };
    CustomSearchLink: {
      id: string;
      label: string;
      urlTemplate: string;
    };
    CustomVisualTheme: {
      accent: `#${string}`;
      accentSecondary?: `#${string}`;
      bg: `#${string}`;
      border: `#${string}`;
      mode: "dark" | "light";
      muted: `#${string}`;
      style?: components['schemas']['ThemeStyleOverride'];
      surface: `#${string}`;
      text: `#${string}`;
    };
    DiscoverBookCandidate: {
      alreadyOwnedBookId: string | null;
      alreadyTrackedBookId: string | null;
      alreadyTrackedBookLibraryId: string | null;
      asin: string | null;
      audibleUrl: string | null;
      authors: string[];
      coverUrl: string | null;
      description: string | null;
      durationSec: number | null;
      existingSeriesId: string | null;
      externalId: string | null;
      genres: string[];
      hardcoverUrl: string | null;
      isbn: string | null;
      isUpcoming: boolean;
      key: string;
      narrators: string[];
      providers: ("audible" | "hardcover")[];
      publishedDate: string | null;
      publishedYear: number | null;
      rating: number | null;
      ratingCount: number | null;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      seriesName: string | null;
      seriesSequence: string | null;
      source: "audible" | "hardcover";
      subtitle: string | null;
      suggestedLibraryId: string | null;
      suggestionMatchType: "rule" | "series" | "author" | "genre" | null;
      suggestionReason: string | null;
      tags: string[];
      title: string;
    };
    DiscoverBooksResponse: {
      candidates: components['schemas']['DiscoverBookCandidate'][];
      hasHardcover: boolean;
      providerErrors: {
        message: string;
        provider: "audible" | "hardcover";
      }[];
      query: string;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
    };
    DiscoverSeriesCandidate: {
      audibleUrl: string | null;
      authors: string[];
      bookCount: number;
      books: {
        asin: string | null;
        audibleUrl: string | null;
        authors: string[];
        coverUrl: string | null;
        hardcoverUrl?: string | null;
        isUpcoming: boolean;
        narrators: string[];
        publishedDate: string | null;
        sequence: string | null;
        source: "audible" | "hardcover";
        title: string;
      }[];
      coverUrls: string[];
      description: string | null;
      existingBookCount: number;
      existingSeriesId: string | null;
      existingTracked: boolean;
      existingTrackedLibraryId: string | null;
      genres: string[];
      hardcoverUrl: string | null;
      key: string;
      name: string;
      narrators: string[];
      primaryAuthor: string | null;
      providers: ("audible" | "hardcover")[];
      releasedCount: number;
      suggestedLibraryId: string | null;
      suggestionMatchType: "rule" | "series" | "author" | "genre" | null;
      suggestionReason: string | null;
      tags: string[];
      upcomingCount: number;
    };
    DiscoverSeriesResponse: {
      candidates: components['schemas']['DiscoverSeriesCandidate'][];
      hasHardcover: boolean;
      providerErrors: {
        message: string;
        provider: "audible" | "hardcover";
      }[];
      query: string;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
    };
    DiscoverSsoProviderRequest: {
      issuerUrl: string;
    };
    DiscoverSsoProviderResponse: {
      authorizationEndpoint: string;
      issuer: string;
      jwksUri: string;
      tokenEndpoint: string;
      userinfoEndpoint: string | null;
    };
    DownloadCheckEbook: {
      filename: string;
      id: string;
      sha256: string;
      sizeBytes: number;
    };
    DownloadCheckItem: {
      author: string | null;
      coverUrl: string | null;
      durationSec: number;
      ebooks?: components['schemas']['DownloadCheckEbook'][];
      status: "ok" | "missing";
      title: string | null;
      tracks: components['schemas']['DownloadCheckTrack'][];
      updatedAt: string | null;
    };
    DownloadCheckRequest: {
      bookIds: string[];
    };
    DownloadCheckResponse: {
      items: Record<string, components['schemas']['DownloadCheckItem']>;
    };
    DownloadCheckTrack: {
      durationSec: number;
      fingerprint: string;
      id: string;
      sizeBytes: number;
    };
    EmbedJob: {
      batchJobId: string | null;
      bookId: string;
      bookTitle: string;
      currentTrack: number;
      error: string | null;
      finishedAt: string | null;
      jobId: string;
      percent: number;
      stage: "preparing" | "remuxing" | "verifying" | "completed" | "cancelled" | "failed";
      startedAt: string;
      status: "running" | "completed" | "cancelled" | "failed";
      totalBytes?: number | null;
      totalTracks: number;
      trackFilename: string | null;
      transferBytesPerSec?: number | null;
      transferredBytes?: number | null;
    };
    Error: {
      error: string;
    };
    FilesystemBrowseResponse: {
      currentPath: string;
      defaultPath: string;
      directories: {
        fullPath: string;
        name: string;
      }[];
      parentPath: string | null;
    };
    FloatingMobileChromeShape: "pill" | "squircle";
    FolderLocation: {
      bookCount: number;
      bookIds?: string[];
      folderFullPath: string;
      folderId: string | null;
      fullPath: string;
      relativePath: string;
    };
    HardcoverBookMapping: {
      bookId: string;
      editionAudioSeconds: number | null;
      editionPages: number | null;
      hardcoverBookId: number;
      hardcoverEditionId: number | null;
      hardcoverSlug: string | null;
      hardcoverTitle: string | null;
      hardcoverUrl: string;
      lastError: string | null;
      lastSyncedAt: string | null;
      lastSyncedFinished: boolean;
      lastSyncedPositionSec: number | null;
      matchMethod: string;
    };
    HardcoverSettings: {
      autoSync: boolean;
      enabled: boolean;
      hardcoverUserId: number | null;
      hardcoverUsername: string | null;
      hasToken: boolean;
      lastError: string | null;
      lastSyncedAt: string | null;
      matchedBooksCount: number;
      minMatchConfidence: number;
      minProgressPercent: number;
      syncedBooksCount: number;
      syncReviews: boolean;
    };
    HealthResponse: {
      database: "ok" | "error";
      status: "ok" | "error";
      uptimeSec: number;
    };
    HomeSectionItem: {
      allLibraries?: boolean;
      id: string;
      visible: boolean;
    };
    HostGpuMemory: {
      gttFreeBytes: number | null;
      gttTotalBytes: number | null;
      name: string;
      vramFreeBytes: number;
      vramTotalBytes: number;
      vramUsedBytes: number;
    };
    ImportMetadataSourceRequest: {
      importCover?: boolean;
      source: "sidecar" | "file";
      trackId?: string;
      writeSidecar?: boolean;
    };
    InboxAudibleSearchResponse: {
      confidences?: Record<string, components['schemas']['AudibleMatchConfidence']>;
      items: components['schemas']['AudibleBookMatch'][];
      searchInfo: components['schemas']['AudibleSearchInfo'];
    };
    InboxConfigResponse: {
      analyzeLoudness: boolean;
      audibleRegion: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      autoQuickMatch: boolean;
      defaultLibraryId: string | null;
      error: string | null;
      excludeTranslators: boolean;
      exists: boolean;
      inboxPath: string | null;
      routingRules: components['schemas']['InboxRoutingRule'][];
      valid: boolean;
    };
    InboxConflictTarget: {
      bookId: string | null;
      kind: "book" | "inbox_item";
      libraryId: string | null;
      libraryName: string | null;
      missing?: boolean;
      peerItemId: string | null;
      relation?: "same" | "ancestor" | "descendant";
      relativePath?: string | null;
      title: string;
    };
    InboxCountResponse: {
      configured: boolean;
      count: number;
      valid: boolean;
    };
    InboxDeleteItemInput: {
      author?: string | null;
      durationSec?: number;
      sourceKind: "folder" | "file";
      sourceRelativePath: string;
      title?: string;
    };
    InboxDeleteRequest: {
      batchLabel?: string;
      items: components['schemas']['InboxDeleteItemInput'][];
      mode?: "recycle_bin" | "permanent";
    };
    InboxDeleteResponse: {
      deletedCount: number;
      deletedPaths: string[];
      mode: "recycle_bin" | "permanent";
      recycledIds: string[];
    };
    InboxDuplicateWarning: {
      author: string | null;
      bookId: string | "";
      libraryId: string | null;
      libraryName: string | null;
      peerItemId?: string | null;
      reason: string;
      title: string;
    };
    InboxEbookInfo: {
      filename: string;
      sizeBytes: number;
      sourceRelativePath: string;
      targetFilename: string;
    };
    InboxEmbeddedMetadata: {
      abridged: boolean;
      asin: string | null;
      authors: string[];
      description: string | null;
      dramatized: boolean;
      explicit: boolean;
      genres: string[];
      hasSidecar: boolean;
      isbn: string | null;
      language: string | null;
      narrators: string[];
      publishedDate: string | null;
      publishedYear: number | null;
      publisher: string | null;
      series: string | null;
      seriesIndex: string | null;
      subtitle: string | null;
      tags: string[];
      title: string;
    };
    InboxFileMetadataChapter: {
      endSec: number;
      index: number;
      startSec: number;
      title: string;
    };
    InboxFileMetadataResponse: {
      bitrate: number | null;
      channelLayout: string | null;
      channels: number | null;
      chapters: components['schemas']['InboxFileMetadataChapter'][];
      codec: string | null;
      durationSec: number;
      filename: string;
      hasEmbeddedCover: boolean;
      parsed: {
        abridged: boolean;
        album: string | null;
        albumArtist: string | null;
        artist: string | null;
        asin: string | null;
        authors?: string[];
        description: string | null;
        discNumber: number | null;
        explicit: boolean;
        genres: string[];
        isbn: string | null;
        language: string | null;
        narrator: string | null;
        publishedDate: string | null;
        publishedYear: number | null;
        publisher: string | null;
        series: string | null;
        seriesIndex: string | null;
        subtitle: string | null;
        tags: string[];
        title: string | null;
        trackNumber: number | null;
      };
      rawTags: Record<string, string>;
      relativePath: string;
      sampleRate: number | null;
      sizeBytes: number;
    };
    InboxFolderAnomaly: {
      kind: "duplicate_encodes" | "multiple_books";
      message: string;
      trackCount: number;
    };
    InboxHistoryEntry: {
      action: "imported" | "failed" | "uploaded";
      actorUserId: string | null;
      actorUsername: string | null;
      audibleMatched: boolean;
      author: string | null;
      bookId: string | null;
      createdAt: string;
      error: string | null;
      id: string;
      libraryId: string | null;
      libraryName: string | null;
      sourcePath: string;
      title: string;
    };
    InboxHistoryResponse: {
      entries: components['schemas']['InboxHistoryEntry'][];
      limit: number;
      offset: number;
      total: number;
    };
    InboxImportRequest: {
      analyzeLoudness?: boolean;
      items: components['schemas']['InboxPreviewItemInput'][];
    };
    InboxPreviewItemInput: {
      abridged?: boolean;
      asin?: string | null;
      audioTranscript?: string | null;
      authors: string[];
      coverUrl?: string | null;
      description?: string | null;
      dramatized?: boolean;
      durationSec?: number;
      ebook?: {
        filename: string;
        sizeBytes: number;
        sourceRelativePath: string;
        targetFilename?: string;
      } | null;
      embeddedMetadata?: components['schemas']['InboxEmbeddedMetadata'] | null;
      explicit?: boolean;
      folderAnomaly?: components['schemas']['InboxFolderAnomaly'] | null;
      forceCreateNew?: boolean;
      genres?: string[];
      hasLocalCover?: boolean;
      id: string;
      importAction?: "create" | "attach_ebook" | "merge_audio";
      isbn?: string | null;
      language?: string | null;
      manualTargetRelativePath?: string | null;
      matchBreakdown?: string | null;
      matchConfidence?: number | null;
      matchedAt?: string | null;
      matchedMethod?: components['schemas']['MatchMethod'] | null;
      matchedSource?: string | null;
      matchedSourceUrl?: string | null;
      matchStatus?: "matched" | "low_confidence" | "unmatched" | "manual";
      mediaKind?: "audiobook" | "ebook";
      narrators: string[];
      publishedDate?: string | null;
      publishedYear?: number | null;
      publisher?: string | null;
      replaceExistingEbook?: boolean;
      selected?: boolean;
      series?: string | null;
      seriesIndex?: string | null;
      sizeBytes?: number;
      sourceKind: "folder" | "file";
      sourceRelativePath: string;
      subtitle?: string | null;
      suggestedFolderId?: string;
      suggestedLibraryId?: string;
      suggestionMatchType?: "subfolder" | "rule" | "series" | "author" | "genre" | "default";
      suggestionReason?: string;
      tags?: string[];
      targetBookId?: string | null;
      targetFolderId?: string | null;
      targetLibraryId: string;
      title: string;
      tracks: {
        discNumber?: number | null;
        durationSec: number;
        filename: string;
        sizeBytes: number;
        sourceRelativePath: string;
        targetFilename?: string;
        title?: string | null;
        trackNumber?: number | null;
      }[];
    };
    InboxPreviewRequest: {
      expectedItemCount?: number;
      items?: components['schemas']['InboxPreviewItemInput'][];
      patches?: {
        abridged?: boolean;
        asin?: string | null;
        audioTranscript?: string | null;
        authors?: string[];
        coverUrl?: string | null;
        description?: string | null;
        dramatized?: boolean;
        durationSec?: number;
        ebook?: {
          filename: string;
          sizeBytes: number;
          sourceRelativePath: string;
          targetFilename?: string;
        } | null;
        embeddedMetadata?: components['schemas']['InboxEmbeddedMetadata'] | null;
        explicit?: boolean;
        folderAnomaly?: components['schemas']['InboxFolderAnomaly'] | null;
        forceCreateNew?: boolean;
        genres?: string[];
        hasLocalCover?: boolean;
        id: string;
        importAction?: "create" | "attach_ebook" | "merge_audio";
        isbn?: string | null;
        language?: string | null;
        manualTargetRelativePath?: string | null;
        matchBreakdown?: string | null;
        matchConfidence?: number | null;
        matchedAt?: string | null;
        matchedMethod?: components['schemas']['MatchMethod'] | null;
        matchedSource?: string | null;
        matchedSourceUrl?: string | null;
        matchStatus?: "matched" | "low_confidence" | "unmatched" | "manual";
        mediaKind?: "audiobook" | "ebook";
        narrators?: string[];
        publishedDate?: string | null;
        publishedYear?: number | null;
        publisher?: string | null;
        replaceExistingEbook?: boolean;
        selected?: boolean;
        series?: string | null;
        seriesIndex?: string | null;
        sizeBytes?: number;
        sourceKind?: "folder" | "file";
        sourceRelativePath?: string;
        subtitle?: string | null;
        suggestedFolderId?: string;
        suggestedLibraryId?: string;
        suggestionMatchType?: "subfolder" | "rule" | "series" | "author" | "genre" | "default";
        suggestionReason?: string;
        tags?: string[];
        targetBookId?: string | null;
        targetFolderId?: string | null;
        targetLibraryId?: string;
        title?: string;
        tracks?: {
          discNumber?: number | null;
          durationSec: number;
          filename: string;
          sizeBytes: number;
          sourceRelativePath: string;
          targetFilename?: string;
          title?: string | null;
          trackNumber?: number | null;
        }[];
      }[];
    };
    InboxPreviewResponse: {
      items: components['schemas']['InboxStagedItem'][];
    };
    InboxRoutingRule: {
      enabled: boolean;
      field: "title" | "subtitle" | "genre" | "tag" | "author" | "narrator" | "series" | "publisher" | "keyword";
      id: string;
      libraryId: string;
      pattern: string;
    };
    InboxScanRequest: {
      autoQuickMatch?: boolean;
      force?: boolean;
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      skipMatched?: boolean;
    };
    InboxScanResponse: {
      inboxPath: string;
      items: components['schemas']['InboxStagedItem'][];
      scannedAt: string;
    };
    InboxSplitRequest: {
      autoQuickMatch?: boolean;
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      sourceRelativePath: string;
      trackRelativePaths: string[];
    };
    InboxStagedItem: {
      abridged: boolean;
      asin: string | null;
      audioTranscript?: string | null;
      authors: string[];
      conflictReason: string | null;
      conflictTarget?: components['schemas']['InboxConflictTarget'] | null;
      coverUrl: string | null;
      description: string | null;
      dramatized?: boolean;
      duplicate: components['schemas']['InboxDuplicateWarning'] | null;
      durationSec: number;
      ebook?: components['schemas']['InboxEbookInfo'] | null;
      embeddedMetadata?: components['schemas']['InboxEmbeddedMetadata'] | null;
      existingSeriesId?: string | null;
      existingSeriesLibraryId?: string | null;
      explicit: boolean;
      folderAnomaly?: components['schemas']['InboxFolderAnomaly'] | null;
      forceCreateNew?: boolean;
      genres: string[];
      hasLocalCover: boolean;
      id: string;
      importAction?: "create" | "attach_ebook" | "merge_audio";
      isbn: string | null;
      language: string | null;
      manualTargetRelativePath: string | null;
      matchBreakdown: string | null;
      matchConfidence: number | null;
      matchedAt: string | null;
      matchedMethod: components['schemas']['MatchMethod'] | null;
      matchedSource: string | null;
      matchedSourceUrl?: string | null;
      matchStatus: "matched" | "low_confidence" | "unmatched" | "manual";
      mediaKind?: "audiobook" | "ebook";
      narrators: string[];
      potentialConflictTargets?: components['schemas']['InboxConflictTarget'][];
      publishedDate: string | null;
      publishedYear: number | null;
      publisher: string | null;
      replaceExistingEbook?: boolean;
      schemaTargetRelativePath: string;
      selected: boolean;
      series: string | null;
      seriesIndex: string | null;
      sizeBytes: number;
      sourceKind: "folder" | "file";
      sourceRelativePath: string;
      status: "ready" | "conflict";
      subtitle: string | null;
      suggestedFolderId: string;
      suggestedLibraryId: string;
      suggestionMatchType: "subfolder" | "rule" | "series" | "author" | "genre" | "default";
      suggestionReason: string;
      tags: string[];
      targetBookId?: string | null;
      targetBookSummary?: components['schemas']['InboxTargetBookSummary'] | null;
      targetFolderId: string;
      targetLibraryId: string;
      targetRelativePath: string;
      title: string;
      trackCount: number;
      tracks: components['schemas']['InboxTrackInfo'][];
      warnings: string[];
    };
    InboxTargetBookSummary: {
      author: string | null;
      hasAudio: boolean;
      hasEbook: boolean;
      id: string;
      libraryId: string | null;
      libraryName: string | null;
      relativePath: string;
      title: string;
    };
    InboxTrackInfo: {
      discNumber: number | null;
      durationSec: number;
      filename: string;
      sizeBytes: number;
      sourceRelativePath: string;
      targetFilename: string;
      title: string | null;
      trackNumber: number | null;
    };
    InboxUploadResponse: {
      filename: string;
      relativePath: string;
      sizeBytes: number;
    };
    LibraryDirectoryEntry: {
      fileType: components['schemas']['LibraryFileType'] | null;
      fullPath: string;
      kind: "directory" | "file";
      name: string;
      relativePath: string;
      sizeBytes: number | null;
    };
    LibraryFile: {
      downloadUrl: string;
      filename: string;
      fileType: components['schemas']['LibraryFileType'];
      fullPath?: string;
      relativePath: string;
      sizeBytes: number;
    };
    LibraryFileType: "audio" | "image" | "metadata" | "document" | "unknown";
    LibraryFolder: {
      clientPath: string | null;
      createdAt: string;
      fullPath: string;
      id: string;
    };
    LibraryOrganizationConfig: {
      bookNumberPadding: components['schemas']['BookNumberPadding'];
      cleanEmptyFolders: boolean;
      ebookFileTemplate?: string;
      ebookSeriesFolderTemplate?: string;
      ebookStandaloneFolderTemplate?: string;
      groupMultiAuthorSeries: boolean;
      multiFileTemplate: string;
      renameAudioFiles: boolean;
      renameEbookFiles?: boolean;
      seriesFolderTemplate: string;
      singleFileTemplate: string;
      standaloneFolderTemplate: string;
      useCustomEbookSchema?: boolean;
    };
    LibraryOrganizationConfigPatch: {
      bookNumberPadding?: components['schemas']['BookNumberPadding'];
      cleanEmptyFolders?: boolean;
      ebookFileTemplate?: string;
      ebookSeriesFolderTemplate?: string;
      ebookStandaloneFolderTemplate?: string;
      groupMultiAuthorSeries?: boolean;
      multiFileTemplate?: string;
      renameAudioFiles?: boolean;
      renameEbookFiles?: boolean;
      seriesFolderTemplate?: string;
      singleFileTemplate?: string;
      standaloneFolderTemplate?: string;
      useCustomEbookSchema?: boolean;
    };
    LibraryParentDirectory: {
      entries: components['schemas']['LibraryDirectoryEntry'][];
      fullPath: string;
      name: string;
      relativePath: string;
    };
    LibraryStatsResponse: {
      completion: {
        avgBookDurationSec: number;
        finishedCount: number;
        finishedDurationSec: number;
        inProgressCount: number;
        inProgressDurationSec: number;
        totalBooks: number;
        totalDurationSec: number;
        unstartedCount: number;
        unstartedDurationSec: number;
      };
      lengthDistribution: {
        count: number;
        key: "short" | "medium" | "long" | "epic";
        label: string;
        percentage: number;
        sublabel: string;
      }[];
      libraryId: string | null;
      seriesSummary: {
        completedSeries: number;
        inProgressSeries: number;
        topSeries: {
          bookCount: number;
          finishedCount: number;
          id: string;
          missingCount: number;
          name: string;
        }[];
        totalMissingAudibleBooks: number;
        totalSeries: number;
        unstartedSeries: number;
      };
      serverHealth: {
        avgBitrateKbps: number;
        codecs: {
          codec: string;
          percentage: number;
          sizeBytes: number;
          trackCount: number;
        }[];
        loudnessAnalyzedCount: number;
        metadataMatchedCount: number;
        metadataSources: {
          count: number;
          source: string;
        }[];
        multiUser: {
          activeUsers30d: number;
          serverListeningSec30d: number;
          serverSessionsCount30d: number;
          totalUsers: number;
        };
        organizedCount: number;
        totalDurationSec: number;
        totalSizeBytes: number;
        totalTracks: number;
      } | null;
      topGenres: {
        bookCount: number;
        finishedCount: number;
        name: string;
      }[];
    };
    LibrarySummary: {
      bookCount: number;
      createdAt: string;
      displayOrder: number;
      folders: components['schemas']['LibraryFolder'][];
      hasCustomOrganization?: boolean;
      icon: string;
      id: string;
      isScanning: boolean;
      name: string;
      organization: components['schemas']['LibraryOrganizationConfig'];
      updatedAt: string;
      usePathFallback: boolean;
    };
    ListeningSessionItem: {
      bookAuthor: string | null;
      bookId: string | null;
      bookTitle: string;
      coverUrl: string | null;
      endedAt: string;
      endPositionSec: number;
      id: string;
      libraryId: string | null;
      playbackRate: number;
      startedAt: string;
      startPositionSec: number;
      timeListeningSec: number;
    };
    LiveBackupBreakdown: {
      covers: {
        count: number;
        sizeBytes: number;
      };
      database: {
        categories: components['schemas']['BackupDbCategoryBreakdown'][];
        freelistBytes: number;
        sizeBytes: number;
        walBytes: number;
      };
      estimatedUncompressedDbOnlyBytes: number;
      estimatedUncompressedWithCoversBytes: number;
      excluded: {
        coverThumbsCount: number;
        coverThumbsSizeBytes: number;
      };
    };
    LoginRequest: {
      deviceName?: string;
      includeTokens?: boolean;
      password: string;
      setCookies?: boolean;
      username: string;
    };
    LogoutRequest: {
      refreshToken?: string;
    };
    MatchMethod: "quick" | "manual";
    MetadataProvider: "audible" | "itunes" | "google_books" | "open_library" | "hardcover" | "librivox" | "internet_archive";
    MetadataSnapshot: {
      abridged: boolean | null;
      asin: string | null;
      authors: string[];
      description: string | null;
      dramatized?: boolean | null;
      explicit: boolean | null;
      genres: string[];
      hasCover: boolean | null;
      isbn: string | null;
      language: string | null;
      narrators: string[];
      publishedDate: string | null;
      publishedYear: number | null;
      publisher: string | null;
      series: string[];
      subtitle: string | null;
      tags: string[];
      title: string | null;
    };
    MetadataSourcesResponse: {
      database: components['schemas']['MetadataSnapshot'];
      databaseCover: components['schemas']['CoverImageInfo'] | null;
      file: {
        bitrate: number | null;
        chapterCount: number;
        codec: string | null;
        cover: components['schemas']['CoverImageInfo'] | null;
        durationSec: number | null;
        error: string | null;
        exists: boolean;
        filename: string | null;
        fullPath: string | null;
        metadata: components['schemas']['MetadataSnapshot'] | null;
        rawTags: Record<string, string>;
        relativePath: string | null;
        trackId: string | null;
      };
      sidecar: {
        cover: components['schemas']['CoverImageInfo'] | null;
        error: string | null;
        exists: boolean;
        fullPath: string | null;
        metadata: components['schemas']['MetadataSnapshot'] | null;
        rawJson: string | null;
        relativePath: string | null;
      };
    };
    MissingBookDetailAuthorRef: {
      id: string | null;
      name: string;
    };
    MissingBookDetailLibraryRef: {
      id: string;
      name: string;
    };
    MissingBookDetailResponse: {
      asin: string | null;
      audibleUrl: string;
      authors: components['schemas']['MissingBookDetailAuthorRef'][];
      coverUrl: string | null;
      description: string | null;
      durationSec: number | null;
      genres: string[];
      isbn: string | null;
      isUnmonitored: boolean;
      isUpcoming: boolean;
      kind: "audible" | "gap";
      language: string | null;
      libraries: components['schemas']['MissingBookDetailLibraryRef'][];
      narrators: string[];
      origin: "series" | "author" | "both" | "gap";
      ownedBookId: string | null;
      publishedDate: string | null;
      publishedYear: number | null;
      publisher: string | null;
      rating: number | null;
      ratingCount: number | null;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      series: components['schemas']['MissingBookDetailSeriesRef'][];
      source: "audible" | "gap";
      subtitle: string | null;
      title: string;
      trackedBookId: string | null;
      unmonitorKey: string;
    };
    MissingBookDetailSeriesRef: {
      id: string | null;
      libraryId: string | null;
      name: string;
      sequence: string | null;
    };
    MissingBookSummary: components['schemas']['BookSummary'] & {
      missingTrackCount: number;
      relativePath: string;
    };
    MissingSeriesDetailBook: {
      asin: string | null;
      audibleUrl: string | null;
      authors: string[];
      coverUrl: string | null;
      isUnmonitored: boolean;
      isUpcoming: boolean;
      narrators: string[];
      ownedBookId: string | null;
      publishedDate: string | null;
      sequence: string | null;
      title: string;
      trackedBookId: string | null;
      unmonitorKey: string | null;
    };
    MissingSeriesDetailResponse: {
      authors: components['schemas']['MissingBookDetailAuthorRef'][];
      bookCount: number;
      books: components['schemas']['MissingSeriesDetailBook'][];
      coverUrls: string[];
      description: string | null;
      existingSeriesId: string | null;
      existingSeriesLibraryId: string | null;
      genres: string[];
      name: string;
      narrators: string[];
      primaryAuthor: string | null;
      publisher: string | null;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      releasedCount: number;
      tags: string[];
      upcomingCount: number;
    };
    NarratorAudibleMissingResponse: {
      checkedAt: string;
      includeHardcover?: boolean;
      items: components['schemas']['AudibleAuthorMissingBook'][];
      missingCount: number;
      narratorId: string;
      narratorName: string;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      upcomingCount: number;
    };
    NarratorDetail: {
      audibleCheckedAt: string | null;
      audibleCheckedRegion: string | null;
      audibleIncludeHardcover: boolean | null;
      audibleMissingBooks: components['schemas']['AudibleAuthorMissingBook'][] | null;
      audibleMissingCount: number | null;
      bookCount: number;
      books: components['schemas']['BookSummary'][];
      id: string;
      name: string;
      totalDurationSec: number;
    };
    NarratorRef: {
      id: string;
      name: string;
    };
    NarratorSummary: {
      bookCount: number;
      id: string;
      name: string;
      previewBooks: components['schemas']['PreviewBook'][];
      totalDurationSec: number;
    };
    NeededAuthorImageTransfer: {
      authorNameLower: string;
      expectedHash: string;
      expectedMtimeMs: number;
      sourceAuthorId: string;
      targetAuthorId: string;
    };
    NeededBookCoverTransfer: {
      expectedCoverUpdatedAt?: string | null;
      expectedHash: string;
      expectedMime: string | null;
      expectedMtimeMs: number;
      sourceBookKey: string;
      targetBookId: string;
    };
    NeededBookEbookAlignmentTransfer: {
      expectedDurationMs: number | null;
      expectedEbookSha256: string;
      expectedUpdatedAt: string;
      expectedVersionId: string;
      expectedWhisperModel: string | null;
      sourceBookKey: string;
      targetBookId: string;
    };
    NeededBookEbookTransfer: {
      expectedFilename: string;
      expectedIsPrimary?: boolean;
      expectedLabel?: string | null;
      expectedSha256: string;
      expectedUpdatedAt: string;
      sourceBookKey: string;
      sourceEbookId?: string;
      targetBookId: string;
    };
    NextInSeriesBook: {
      author: string | null;
      coverUrl: string | null;
      durationSec: number;
      id: string;
      isFinished: boolean;
      series: string | null;
      seriesIndex: string | null;
      title: string;
    };
    OrganizeBookOverride: {
      targetRelativePath?: string;
      trackFilenames?: Record<string, string>;
    };
    OrganizeBookPlanItem: {
      author: string | null;
      bookId: string;
      conflictBook?: components['schemas']['OrganizeConflictBookRef'] | null;
      currentPathKind: "folder" | "file";
      currentRelativePath: string;
      folderChanged: boolean;
      folderFullPath: string;
      folderId: string | null;
      hasManualOverride: boolean;
      isMatched?: boolean;
      libraryChanged: boolean;
      libraryId: string;
      reason: string | null;
      schemaTargetRelativePath: string;
      series: string | null;
      seriesId?: string | null;
      seriesIndex: string | null;
      status: "move" | "unchanged" | "conflict" | "skipped";
      targetFolderFullPath: string;
      targetFolderId: string | null;
      targetLibraryId: string;
      targetRelativePath: string;
      title: string;
      trackRenameCount: number;
      tracks: components['schemas']['OrganizeTrackChange'][];
      warnings: string[];
    };
    OrganizeConflictBookRef: {
      id: string;
      missing?: boolean;
      relation: "same" | "ancestor" | "descendant";
      relativePath: string;
      title: string;
    };
    OrganizeExecuteRequest: components['schemas']['OrganizePreviewRequest'] & {
      selectedBookIds?: string[];
    };
    OrganizePlan: {
      conflictCount: number;
      items: components['schemas']['OrganizeBookPlanItem'][];
      skippedCount: number;
      totalBooks: number;
      totalTrackRenames: number;
      unchangedCount: number;
      willMoveCount: number;
    };
    OrganizePreviewRequest: {
      bookId?: string;
      bookIds?: string[];
      bookOverrides?: Record<string, components['schemas']['OrganizeBookOverride']>;
      libraryId?: string;
      options?: {
        cleanEmptyFolders?: boolean;
        configOverride?: components['schemas']['LibraryOrganizationConfigPatch'];
        renameAudioFiles?: boolean;
      };
      scope: "library" | "series" | "book" | "books";
      seriesId?: string;
      targetFolderId?: string;
      targetLibraryId?: string;
    };
    OrganizeTrackChange: {
      changed: boolean;
      currentFilename: string;
      currentRelativePath: string;
      hasManualOverride: boolean;
      schemaTargetFilename: string;
      targetFilename: string;
      targetRelativePath: string;
      trackId: string;
    };
    PaginatedChangelogResponse: {
      items: components['schemas']['ChangelogEntry'][];
      latestAndroidVersion: string | null;
      latestWebVersion: string | null;
      limit: number;
      page: number;
      platform: "web" | "android";
      total: number;
      totalPages: number;
    };
    PersonalYearInReview: {
      booksFinished: number;
      booksListenedCount: number;
      collageCovers: string[];
      daysListened: number;
      finishedBooks: {
        author: string | null;
        coverUrl: string | null;
        durationSec: number;
        finishedAt: string;
        id: string;
        title: string;
      }[];
      finishedCreditSec: number;
      libraryId: string | null;
      longestStreakDays: number;
      monthlyBreakdown: {
        listeningSec: number;
        monthIndex: number;
        monthName: string;
      }[];
      sessionsCount: number;
      timeListeningSec: number;
      timeZone: string;
      topAuthor: {
        bookCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      } | null;
      topAuthors: {
        bookCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      }[];
      topGenre: {
        bookCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      } | null;
      topGenres: {
        bookCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      }[];
      topMonth: {
        listeningSec: number;
        monthIndex: number;
        monthName: string;
      } | null;
      topNarrator: {
        bookCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      } | null;
      topNarrators: {
        bookCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      }[];
      trackedListeningSec: number;
      year: number | "all";
    };
    PlaybackPositionHistoryEntry: {
      bookId: string;
      chapterTitle: string | null;
      createdAt: string;
      id: string;
      positionSec: number;
      reason: "seek" | "chapter" | "skip" | "pause" | "pause_noisy" | "pause_audio_focus" | "pause_media_button" | "pause_sleep_timer" | "pause_remote" | "pause_keyboard" | "resume" | "resume_media_button" | "resume_audio_focus" | "resume_remote" | "resume_keyboard" | "sleep_timer_shake_reset" | "sleep_timer_warning" | "history_jump" | "remote_sync";
      trackId: string | null;
    };
    PlayerPreferences: {
      androidTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}` | null;
      androidThemeStyle?: components['schemas']['ThemeStyle'] | null;
      annualBooksGoal: number;
      autoNormalizeEnabled: boolean;
      autoPlayNextIncludeDecimals: boolean;
      autoPlayNextInSeries: boolean;
      customSearchLinks: components['schemas']['CustomSearchLink'][];
      customThemes: components['schemas']['SavedCustomVisualTheme'][];
      dailyGoalMinutes: number;
      defaultPlaybackRate: number;
      defaultVolumeBoostDb: number;
      drcEnabled: boolean;
      eqBands: number[];
      eqPreset: "off" | "vocal_clarity" | "reduce_bass" | "treble_boost" | "warm" | "custom";
      favoriteThemes: ("oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`)[];
      forwardSec: number;
      headsetRewindToneDuckPercent: number;
      headsetRewindToneEnabled: boolean;
      headsetRewindToneLoudness: number | null;
      headsetRewindTonePreset: "soft_ping" | "warm_bell" | "wood_tap" | "crisp_blip" | "gentle_pulse" | "crystal_tick" | "music_box" | "deep_bowl";
      homeLayout: components['schemas']['HomeSectionItem'][] | null;
      longForwardSec: number;
      longRewindSec: number;
      narratorDiscoveryIncludeHardcover: boolean;
      pageTransitionMs: number;
      readerSettings?: components['schemas']['ReaderSettings'] | null;
      rewindSec: number;
      searchAllLibraries: boolean;
      searchLinksLayout: components['schemas']['SearchLinkLayoutItem'][] | null;
      shakeToResetIntensity: number;
      shakeToResetSleepTimer: boolean;
      shakeToResetWindowSec: number;
      showChapterSkipButtons: boolean;
      sleepTimerFadeOutEnabled: boolean;
      sleepTimerFadeOutSec: number;
      sleepTimerResetToneDuckPercent: number;
      sleepTimerResetToneEnabled: boolean;
      sleepTimerResetToneLoudness: number | null;
      sleepTimerResetTonePreset: "soft_chime" | "warm_bell" | "gentle_pulse" | "crystal_harp" | "wood_marimba" | "music_box" | "deep_gong" | "soft_triple";
      sleepTimerWarningLeadSec: number;
      sleepTimerWarningToneDuckPercent: number;
      sleepTimerWarningToneEnabled: boolean;
      sleepTimerWarningToneLoudness: number | null;
      sleepTimerWarningTonePreset: "soft_chime" | "warm_bell" | "gentle_pulse" | "crystal_harp" | "wood_marimba" | "music_box" | "deep_gong" | "soft_triple";
      smartRewindEnabled: boolean;
      smartRewindMaxSec: number;
      theme: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
      themeStyle: components['schemas']['ThemeStyle'];
      uiLocale: string;
      updatedAt: string | null;
      useChapterTrack: boolean;
    };
    PreviewBook: {
      coverUrl: string | null;
      durationSec: number;
      id: string;
      isFinished: boolean;
      sequence?: string | null;
      title: string;
    };
    Progress: {
      autoNormalizeEnabled?: boolean | null;
      bookId: string;
      clientUpdatedAt: string;
      drcEnabled?: boolean | null;
      eqBands?: number[] | null;
      eqPreset?: "off" | "vocal_clarity" | "reduce_bass" | "treble_boost" | "warm" | "custom" | null;
      finishedAt: string | null;
      isFinished: boolean;
      overallPositionSec?: number;
      playbackRate?: number | null;
      positionSec: number;
      serverUpdatedAt: string;
      trackId: string | null;
      volumeBoostDb?: number | null;
    };
    ProviderSearchRequest: {
      error?: string;
      mode?: "asin" | "title" | "keywords" | "isbn" | "graphql";
      params: Record<string, string>;
      provider: components['schemas']['MetadataProvider'];
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      resultCount: number;
      status: "ok" | "rate_limited" | "error";
      url?: string;
    };
    QuickMatchProvider: "auto" | "audible" | "itunes" | "google_books" | "open_library" | "hardcover" | "librivox" | "internet_archive";
    RadiusStylePreset: "sharp" | "default" | "rounded";
    ReaderSettings: {
      autoSync?: "off" | "forward" | "bidirectional";
      flow?: "paginated" | "scrolled";
      fontFamily?: "serif" | "sans" | "mono" | "publisher";
      fontSize?: number;
      lineHeight?: number;
      marginSize?: "narrow" | "medium" | "wide";
      themeMode?: "app" | "sepia" | "light" | "dark";
    };
    RecycledBookVersionItem: {
      bitrate: number | null;
      bookAuthor: string | null;
      bookId: string;
      bookTitle: string;
      codec: string | null;
      durationSec: number;
      format: string;
      id: string;
      label: string;
      mono: boolean;
      totalSizeBytes: number;
      trackCount: number;
      trashedAt: string | null;
      trashedByUserId: string | null;
      trashedByUsername: string | null;
    };
    RecycledPlaybackDetail: {
      abridged: boolean;
      asin: string | null;
      author: string | null;
      authors: unknown[];
      bookmarks: unknown[];
      chapterCount: number;
      chapters: {
        bookId: string;
        chapterIndex: number;
        endSec: number;
        id: string;
        startSec: number;
        title: string;
        trackId: string;
      }[];
      coverUrl: string | null;
      createdAt: string;
      description: string | null;
      durationSec: number;
      explicit: boolean;
      fileMetadataDiffCount: number | null;
      fileMetadataSynced: boolean | null;
      folderFullPath: string;
      folderId: string | null;
      fullPath: string;
      genres: string[];
      hasCover: boolean;
      id: string;
      isbn: string | null;
      isMatched: boolean;
      isOrganized: boolean | null;
      isSingleFile: boolean;
      language: string | null;
      libraryId: string | null;
      matchedAt: string | null;
      matchedMethod: string | null;
      matchedSource: string | null;
      matchedSourceUrl: string | null;
      missingAt: string | null;
      narrator: string | null;
      narrators: unknown[];
      pathKind: "file" | "folder";
      progress: unknown;
      publishedDate: string | null;
      publishedYear: number | null;
      publisher: string | null;
      relativePath: string | null;
      series: string | null;
      seriesIndex: string | null;
      seriesList: unknown[];
      sizeBytes: number;
      subtitle: string | null;
      tags: string[];
      title: string;
      tracks: {
        bitrate: number | null;
        bookId: string;
        codec: string | null;
        discNumber: number | null;
        downloadUrl: string;
        durationSec: number;
        filename: string;
        fullPath: string;
        id: string;
        mimeType: string;
        relativePath: string;
        sizeBytes: number;
        streamUrl: string;
        title: string | null;
        trackIndex: number;
        trackNumber: number | null;
      }[];
      updatedAt: string;
    };
    RefreshRequest: {
      refreshToken?: string;
      setCookies?: boolean;
      userId?: string;
    };
    RegisterRequest: {
      deviceName?: string;
      includeTokens?: boolean;
      password: string;
      setCookies?: boolean;
      username: string;
    };
    RemoteUserDataSyncResponse: {
      direction: "bidirectional" | "push" | "pull";
      pullResult?: components['schemas']['UserDataImportResult'];
      pushResult?: components['schemas']['UserDataImportResult'];
      remoteUrl: string;
      remoteUser: {
        username: string;
      };
      result: components['schemas']['UserDataImportResult'];
    };
    ReorderLibrariesRequest: {
      libraryIds: string[];
    };
    RestoreBackupResponse: {
      clearSessions: boolean;
      coverCount: number;
      restarting: boolean;
      safetyBackupFilename: string;
      stagedManifest: components['schemas']['BackupManifest'] | null;
    };
    RevertBookHistoryRequest: {
      fields?: string[];
      writeSidecar?: boolean;
    };
    RunAutoSyncResponse: components['schemas']['RemoteUserDataSyncResponse'] & {
      settings: components['schemas']['UserAutoSyncSettings'];
    };
    SavedCustomVisualTheme: components['schemas']['CustomVisualTheme'] & {
      id: string;
      name: string;
    };
    ScanChangedBook: {
      action: "added" | "updated" | "missing";
      author: string | null;
      bookId: string | null;
      changes?: components['schemas']['BookHistoryChange'][];
      libraryId: string | null;
      reasons: string[];
      title: string;
    };
    ScanHistoryEntry: components['schemas']['ScanRun'] & ({
      libraryName: string | null;
      triggeredByUsername: string | null;
    });
    ScanHistoryResponse: {
      limit: number;
      offset: number;
      runs: components['schemas']['ScanHistoryEntry'][];
      total: number;
    };
    ScanRun: {
      booksAdded: number;
      booksMissing: number;
      booksUpdated: number;
      error: string | null;
      finishedAt: string | null;
      id: string;
      libraryId: string | null;
      startedAt: string;
      status: "running" | "completed" | "failed" | "aborted" | "cancelled";
      tracksMoved: number;
      tracksScanned: number;
      tracksSkipped: number;
      triggeredBy: string | null;
    };
    ScanRunItemsResponse: {
      items: components['schemas']['ScanChangedBook'][];
      runId: string;
      total: number;
    };
    ScheduledTask: {
      createdAt: string;
      cronExpression: string;
      enabled: boolean;
      id: string;
      isRunning: boolean;
      lastRunAt: string | null;
      lastStatus: "running" | "completed" | "failed" | "skipped" | null;
      lastSummary: string | null;
      name: string;
      nextRunAt: string | null;
      options: {
        force?: boolean;
        includeCovers?: boolean;
        keepCount?: number;
        libraryId?: string | null;
        onlyMissing?: boolean;
        region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "jp" | "in" | "es" | "it";
        skipCheckedWithinDays?: number;
        skipRatingsCheckedWithinDays?: number;
      };
      scheduleConfig: {
        daysOfWeek?: number[];
        hour?: number;
        intervalHours?: number;
        minute?: number;
        mode: "interval" | "daily" | "weekly" | "cron";
      } | null;
      scheduleDescription: string;
      taskType: "library_scan" | "audible_series_check" | "audible_authors_check" | "audible_series_and_ratings" | "loudness_analysis" | "refresh_ratings" | "recycle_bin_purge" | "database_backup";
      updatedAt: string;
    };
    ScheduledTaskRun: {
      error: string | null;
      finishedAt: string | null;
      id: string;
      startedAt: string;
      status: "running" | "completed" | "failed" | "skipped";
      summary: string | null;
      taskId: string;
      trigger: "scheduled" | "manual";
    };
    SearchLinkLayoutItem: {
      enabled: boolean;
      id: string;
    };
    SearchResponse: {
      authors: (components['schemas']['AuthorSummary'] & ({
        libraryId: string | null;
      }))[];
      books: components['schemas']['BookSummary'][];
      missingBooks: {
        authorId: string | null;
        authorName: string | null;
        book: components['schemas']['AudibleAuthorMissingBook'];
        isUpcoming: boolean;
        key: string;
        libraryId: string | null;
        seriesId: string | null;
        seriesName: string | null;
        trackedBookId?: string | null;
      }[];
      narrators: (components['schemas']['NarratorSummary'] & ({
        libraryId: string | null;
      }))[];
      query: string;
      series: (components['schemas']['SeriesSummary'] & ({
        libraryId: string | null;
      }))[];
      totalAuthors: number;
      totalBooks: number;
      totalCount: number;
      totalMissingBooks: number;
      totalNarrators: number;
      totalSeries: number;
      totalUpcomingBooks: number;
      upcomingBooks: {
        authorId: string | null;
        authorName: string | null;
        book: components['schemas']['AudibleAuthorMissingBook'];
        isUpcoming: boolean;
        key: string;
        libraryId: string | null;
        seriesId: string | null;
        seriesName: string | null;
        trackedBookId?: string | null;
      }[];
    };
    SeriesAudibleMissingResponse: {
      items: components['schemas']['AudibleSeriesMissingBook'][];
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      seriesId: string;
      seriesName: string;
    };
    SeriesDetail: {
      audibleCheckedAt: string | null;
      audibleCheckedRegion: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp" | null;
      audibleMissingBooks: components['schemas']['AudibleSeriesMissingBook'][] | null;
      audibleMissingCount: number | null;
      bookCount: number;
      books: (components['schemas']['BookSummary'] & ({
        sequence: string | null;
      }))[];
      commonFolder: components['schemas']['FolderLocation'] | null;
      completedCount: number;
      description: string | null;
      distinctFolders: components['schemas']['FolderLocation'][];
      fallbackDescription: string | null;
      fallbackDescriptionBookTitle: string | null;
      id: string;
      ignoreMissingReleased: boolean;
      name: string;
      totalDurationSec: number;
      tracked?: boolean;
      trackedAuthorHint?: string | null;
      trackedBooks?: components['schemas']['TrackedBookSummary'][];
      trackedLibraryId?: string | null;
    };
    SeriesSummary: {
      audibleCheckedAt: string | null;
      audibleCheckedRegion: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp" | null;
      audibleMissingBooks: components['schemas']['AudibleSeriesMissingBook'][] | null;
      audibleMissingCount: number | null;
      bookCount: number;
      books: components['schemas']['PreviewBook'][];
      completedCount: number;
      createdAt: string;
      description: string | null;
      fallbackDescription: string | null;
      fallbackDescriptionBookTitle: string | null;
      hasSplitFolders?: boolean;
      id: string;
      ignoreMissingReleased: boolean;
      name: string;
      totalDurationSec: number;
      tracked?: boolean;
      trackedAuthorHint?: string | null;
      trackedLibraryId?: string | null;
      updatedAt: string;
    };
    ServerSyncJobResultResponse: components['schemas']['RemoteUserDataSyncResponse'] & {
      settings?: components['schemas']['UserAutoSyncSettings'];
    };
    ServerYearInReview: {
      activeUsersCount: number;
      addedDurationSec: number;
      addedSizeBytes: number;
      authorsAdded: number;
      booksAdded: number;
      collageCovers: string[];
      libraryId: string | null;
      sampleAdditions: {
        author: string | null;
        coverUrl: string | null;
        createdAt: string;
        durationSec: number;
        id: string;
        title: string;
      }[];
      sessionsCount: number;
      timeZone: string;
      topAuthors: {
        bookCount: number;
        id: string | null;
        name: string;
      }[];
      topGenres: {
        bookCount: number;
        id: string | null;
        name: string;
      }[];
      totalBooksCount: number;
      totalDurationSec: number;
      totalListeningSec: number;
      totalSizeBytes: number;
      year: number | "all";
    };
    Session: {
      createdAt: string;
      deviceName: string | null;
      expiresAt: string;
      id: string;
      isCurrent: boolean;
      lastUsedAt: string;
      userAgent: string | null;
    };
    ShadowComponentOverrides: {
      cards?: components['schemas']['ComponentShadowOverride'];
      covers?: components['schemas']['ComponentShadowOverride'];
      modals?: components['schemas']['ComponentShadowOverride'];
      popovers?: components['schemas']['ComponentShadowOverride'];
      sheets?: components['schemas']['ComponentShadowOverride'];
      toolbars?: components['schemas']['ComponentShadowOverride'];
    };
    ShadowStylePreset: "none" | "subtle" | "default" | "dramatic";
    ShadowTint: "default" | "accent" | `#${string}`;
    ShelfBookItem: {
      addedAt: string;
      author: string | null;
      coverPalette: components['schemas']['CoverAmbientPalette'] | null;
      coverUrl: string | null;
      durationSec: number;
      hasCover: boolean;
      id: string;
      libraryId: string | null;
      narrator: string | null;
      progress: {
        isFinished: boolean;
        overallPositionSec: number;
        positionSec: number;
        trackId: string | null;
      } | null;
      series: string | null;
      seriesIndex: string | null;
      sortOrder: number;
      subtitle: string | null;
      title: string;
      trackCount: number;
    };
    SmartCollectionCondition: {
      boolValue?: boolean;
      field: "status" | "genre" | "tag" | "author" | "narrator" | "series" | "seriesIndex" | "publisher" | "language" | "title" | "durationHours" | "addedAt" | "finishedAt" | "publishedYear" | "rating" | "myRating" | "abridged" | "explicit" | "dramatized" | "hasBookmarks" | "hasReview";
      numberValue?: number;
      numberValueMax?: number;
      operator: "is" | "is_not" | "any_of" | "none_of" | "contains" | "not_contains" | "is_empty" | "is_not_empty" | "eq" | "lt" | "lte" | "gt" | "gte" | "between" | "within_last_days" | "older_than_days";
      value?: string;
      values?: string[];
    };
    SmartCollectionOptions: {
      authors: string[];
      genres: string[];
      languages: string[];
      libraries: {
        id: string;
        name: string;
      }[];
      narrators: string[];
      publishers: string[];
      series: string[];
      tags: string[];
    };
    SmartCollectionPreview: {
      bookCount: number;
      bookIds: string[];
      previewBooks: components['schemas']['SmartCollectionPreviewItem'][];
    };
    SmartCollectionPreviewItem: {
      author: string | null;
      coverUrl: string | null;
      hasCover: boolean;
      id: string;
      title: string;
    };
    SmartCollectionRules: {
      conditions: components['schemas']['SmartCollectionCondition'][];
      libraryId?: string | null;
      libraryIds?: string[] | null;
      limit?: number | null;
      match?: "all" | "any";
      seriesMode?: "all" | "next_in_series";
      sortBy?: "recently_added" | "title" | "author" | "duration_asc" | "duration_desc" | "published_desc" | "published_asc" | "rating_desc" | "my_rating_desc" | "recently_played" | "random";
    };
    SsoExchangeRequest: {
      codeVerifier?: string;
      deviceName?: string;
      setCookies?: boolean;
      ticket: string;
    };
    SsoProviderPublic: {
      displayName: string;
      id: string;
      preset: "google" | "pocket_id" | "authentik" | "generic";
      slug: string;
    };
    StatsInsightsResponse: {
      avgPlaybackRate: number;
      avgSessionSec: number;
      effectiveBookListeningSec: number;
      hourlyBreakdown: {
        hour: number;
        label: string;
        percentage: number;
        seconds: number;
      }[];
      libraryId: string | null;
      pace: {
        avgBookDurationSec: number;
        avgDaysToFinish: number | null;
        completionRate: number;
        estimatedBacklogDays: number | null;
        finishedCount: number;
        inProgressCount: number;
        inProgressRemainingSec: number;
        recentDailyPaceSec: number;
      };
      range: "7d" | "30d" | "90d" | "year" | "all";
      sessionsCount: number;
      timeOfDayBreakdown: {
        key: "morning" | "afternoon" | "evening" | "night";
        label: string;
        percentage: number;
        seconds: number;
      }[];
      timeSavedSec: number;
      timeZone: string;
      topAuthors: {
        bookCount: number;
        finishedCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      }[];
      topGenres: {
        bookCount: number;
        finishedCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      }[];
      topNarrators: {
        bookCount: number;
        finishedCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      }[];
      topSeries: {
        bookCount: number;
        finishedCount: number;
        id: string | null;
        listeningSec: number;
        name: string;
      }[];
      trackedListeningSec: number;
      weekdayBreakdown: {
        avgSeconds: number;
        dayIndex: number;
        label: string;
        totalSeconds: number;
      }[];
    };
    SuggestedAudibleQuery: {
      asin?: string;
      author?: string;
      label: string;
      source: "asin" | "filename" | "folder" | "cleaned" | "series" | "db";
      sourceLabel: string;
      title: string;
    };
    SurfaceEffectPreset: "auto" | "none" | "scanlines" | "paper-grain" | "neon-glow" | "dot-matrix" | "blueprint-grid" | "film-grain";
    ThemeStyle: {
      ambientGlow: number;
      borderOverrides: components['schemas']['BorderComponentOverrides'];
      borders: components['schemas']['BorderStylePreset'];
      borderStrength: number;
      bottomChromeStyle?: "glass" | "classic";
      bottomGlassBlur?: number;
      bottomGlassBorder?: number;
      bottomGlassBrightness?: number;
      bottomGlassContrast?: number;
      bottomGlassFrost?: number;
      bottomGlassNoise?: number;
      bottomGlassOpacity?: number;
      bottomGlassSaturation?: number;
      bottomGlassSheen?: number;
      chameleonMode?: components['schemas']['ChameleonMode'];
      chromeStyle?: components['schemas']['ChromeStylePreset'];
      circadianDayStartHour?: number;
      circadianDayTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
      circadianEnabled?: boolean;
      circadianNightStartHour?: number;
      circadianNightTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
      classicBottomBackdrop?: "translucent" | "solid" | "hidden";
      classicPlayerBackdrop?: "translucent" | "solid";
      classicStickyHeaderBackdrop?: "translucent" | "solid" | "hidden";
      classicStickyHeaderBorder?: boolean;
      classicStickyHeaderShadow?: boolean;
      classicTopHeaderBackdrop?: "translucent" | "solid" | "hidden";
      classicTopHeaderBorder?: boolean;
      floatingMobileChrome?: boolean;
      floatingMobileChromeCompact?: boolean;
      floatingMobileChromeShape?: components['schemas']['FloatingMobileChromeShape'];
      headerChromeStyle?: "glass" | "classic";
      headerGlassBlur?: number;
      headerGlassBorder?: number;
      headerGlassBrightness?: number;
      headerGlassContrast?: number;
      headerGlassFrost?: number;
      headerGlassNoise?: number;
      headerGlassOpacity?: number;
      headerGlassPill?: boolean;
      headerGlassSaturation?: number;
      headerGlassSheen?: number;
      navMenuBorder?: boolean;
      pageAmbientBackdrop?: boolean;
      pageAmbientIntensity?: number;
      pageAmbientPosition?: number;
      pageAmbientSize?: number;
      playerChromeStyle?: "glass" | "classic";
      playerGlassBlur?: number;
      playerGlassBorder?: number;
      playerGlassBrightness?: number;
      playerGlassContrast?: number;
      playerGlassFrost?: number;
      playerGlassNoise?: number;
      playerGlassOpacity?: number;
      playerGlassSaturation?: number;
      playerGlassSheen?: number;
      playerShadow?: boolean;
      radius: components['schemas']['RadiusStylePreset'];
      shadowOverrides: components['schemas']['ShadowComponentOverrides'];
      shadows: components['schemas']['ShadowStylePreset'];
      shadowStrength: number;
      shadowTint: components['schemas']['ShadowTint'];
      surfaceEffect?: components['schemas']['SurfaceEffectPreset'];
      surfaceEffectStrength?: number;
    };
    ThemeStyleOverride: {
      ambientGlow?: number;
      borderOverrides?: components['schemas']['BorderComponentOverrides'];
      borders?: components['schemas']['BorderStylePreset'];
      borderStrength?: number;
      bottomChromeStyle?: "glass" | "classic";
      bottomGlassBlur?: number;
      bottomGlassBorder?: number;
      bottomGlassBrightness?: number;
      bottomGlassContrast?: number;
      bottomGlassFrost?: number;
      bottomGlassNoise?: number;
      bottomGlassOpacity?: number;
      bottomGlassSaturation?: number;
      bottomGlassSheen?: number;
      chameleonMode?: components['schemas']['ChameleonMode'];
      chromeStyle?: components['schemas']['ChromeStylePreset'];
      circadianDayStartHour?: number;
      circadianDayTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
      circadianEnabled?: boolean;
      circadianNightStartHour?: number;
      circadianNightTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
      classicBottomBackdrop?: "translucent" | "solid" | "hidden";
      classicPlayerBackdrop?: "translucent" | "solid";
      classicStickyHeaderBackdrop?: "translucent" | "solid" | "hidden";
      classicStickyHeaderBorder?: boolean;
      classicStickyHeaderShadow?: boolean;
      classicTopHeaderBackdrop?: "translucent" | "solid" | "hidden";
      classicTopHeaderBorder?: boolean;
      floatingMobileChrome?: boolean;
      floatingMobileChromeCompact?: boolean;
      floatingMobileChromeShape?: components['schemas']['FloatingMobileChromeShape'];
      headerChromeStyle?: "glass" | "classic";
      headerGlassBlur?: number;
      headerGlassBorder?: number;
      headerGlassBrightness?: number;
      headerGlassContrast?: number;
      headerGlassFrost?: number;
      headerGlassNoise?: number;
      headerGlassOpacity?: number;
      headerGlassPill?: boolean;
      headerGlassSaturation?: number;
      headerGlassSheen?: number;
      navMenuBorder?: boolean;
      pageAmbientBackdrop?: boolean;
      pageAmbientIntensity?: number;
      pageAmbientPosition?: number;
      pageAmbientSize?: number;
      playerChromeStyle?: "glass" | "classic";
      playerGlassBlur?: number;
      playerGlassBorder?: number;
      playerGlassBrightness?: number;
      playerGlassContrast?: number;
      playerGlassFrost?: number;
      playerGlassNoise?: number;
      playerGlassOpacity?: number;
      playerGlassSaturation?: number;
      playerGlassSheen?: number;
      playerShadow?: boolean;
      radius?: components['schemas']['RadiusStylePreset'];
      shadowOverrides?: components['schemas']['ShadowComponentOverrides'];
      shadows?: components['schemas']['ShadowStylePreset'];
      shadowStrength?: number;
      shadowTint?: components['schemas']['ShadowTint'];
      surfaceEffect?: components['schemas']['SurfaceEffectPreset'];
      surfaceEffectStrength?: number;
    };
    Track: {
      bitrate: number | null;
      bookId: string;
      channels: number | null;
      codec: string | null;
      discNumber: number | null;
      downloadUrl: string;
      durationSec: number;
      filename: string;
      fingerprint: string;
      fullPath: string;
      id: string;
      mimeType: string;
      relativePath: string;
      sampleRate: number | null;
      sizeBytes: number;
      streamUrl: string;
      title: string | null;
      trackIndex: number;
      trackNumber: number | null;
    };
    TrackedBookSummary: {
      asin: string | null;
      audibleUrl: string | null;
      authors: string[];
      coverUrl: string | null;
      createdAt: string;
      description: string | null;
      durationSec: number | null;
      existingSeriesId: string | null;
      externalId: string | null;
      id: string;
      isbn: string | null;
      isUpcoming: boolean;
      libraryId: string | null;
      narrators: string[];
      publishedDate: string | null;
      publishedYear: number | null;
      rating: number | null;
      ratingCount: number | null;
      region: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      seriesName: string | null;
      seriesSequence: string | null;
      source: "audible" | "hardcover" | "manual";
      subtitle: string | null;
      title: string;
      updatedAt: string;
    };
    TrackSeriesRequest: {
      authorHint?: string | null;
      description?: string | null;
      discoveredBooks?: {
        asin: string | null;
        audibleUrl: string | null;
        authors: string[];
        coverUrl: string | null;
        hardcoverUrl?: string | null;
        isUpcoming: boolean;
        narrators: string[];
        publishedDate: string | null;
        sequence: string | null;
        source: "audible" | "hardcover";
        title: string;
      }[];
      libraryId?: string | null;
      name: string;
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
    };
    TrackSeriesResponse: {
      audibleWarning: string | null;
      created: boolean;
      series: components['schemas']['SeriesDetail'];
    };
    UnmonitoredMissingBook: {
      asin: string | null;
      authorLabel: string | null;
      createdAt: string;
      key: string;
      sequence: string | null;
      seriesId: string | null;
      seriesName: string | null;
      title: string;
    };
    UnmonitoredMissingBooksResponse: {
      items: components['schemas']['UnmonitoredMissingBook'][];
      keys: string[];
    };
    UpdateAdminSettingsRequest: {
      allowRegistration?: boolean;
      bookHistoryEnabled?: boolean;
      disableLocalLogin?: boolean;
      scanUsePathFallback?: boolean;
      writeSidecarCover?: boolean;
      writeSidecarMetadata?: boolean;
    };
    UpdateAdminUserRequest: {
      allowedLibraryIds?: string[];
      canAccessAllLibraries?: boolean;
      canAccessExplicit?: boolean;
      canDownload?: boolean;
      clearPassword?: boolean;
      email?: string | null;
      isActive?: boolean;
      password?: string;
      role?: "admin" | "user";
    };
    UpdateBookmarkRequest: {
      title: string;
    };
    UpdateBookMetadataRequest: {
      abridged?: boolean;
      asin?: string | null;
      author?: string | null;
      authors?: string[];
      description?: string | null;
      dramatized?: boolean;
      explicit?: boolean;
      genres?: string[];
      isbn?: string | null;
      language?: string | null;
      narrator?: string | null;
      narrators?: string[];
      publishedDate?: string | null;
      publishedYear?: number | null;
      publisher?: string | null;
      series?: string | null;
      seriesIndex?: string | null;
      seriesList?: {
        name: string;
        sequence?: string | null;
      }[];
      subtitle?: string | null;
      tags?: string[];
      title?: string;
      writeSidecar?: boolean;
    };
    UpdateHardcoverSettingsRequest: {
      autoSync?: boolean;
      clearToken?: boolean;
      enabled?: boolean;
      minMatchConfidence?: number;
      minProgressPercent?: number;
      syncReviews?: boolean;
      token?: string | null;
    };
    UpdateInboxConfigRequest: {
      analyzeLoudness?: boolean;
      audibleRegion?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      autoQuickMatch?: boolean;
      defaultLibraryId?: string | null;
      excludeTranslators?: boolean;
      inboxPath?: string | null;
      routingRules?: components['schemas']['InboxRoutingRule'][];
    };
    UpdateLibraryRequest: {
      folders?: {
        clientPath?: string | null;
        fullPath: string;
        id?: string;
      }[];
      icon?: "headphones" | "book" | "book-open" | "library" | "rocket" | "zap" | "radio" | "sparkles" | "sword" | "ghost" | "globe" | "compass" | "flame" | "heart" | "skull" | "crown" | "music" | "mic" | "folder" | "star" | "wand" | "brain" | "shield" | "scroll";
      name?: string;
      organization?: components['schemas']['LibraryOrganizationConfigPatch'] | null;
      usePathFallback?: boolean;
    };
    UpdatePlayerPreferencesRequest: {
      androidTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}` | null;
      androidThemeStyle?: {
        ambientGlow?: number;
        borderOverrides?: components['schemas']['BorderComponentOverrides'] | null;
        borders?: components['schemas']['BorderStylePreset'];
        borderStrength?: number;
        bottomChromeStyle?: "glass" | "classic" | "solid";
        bottomGlassBlur?: number;
        bottomGlassBorder?: number;
        bottomGlassBrightness?: number;
        bottomGlassContrast?: number;
        bottomGlassFrost?: number;
        bottomGlassNoise?: number;
        bottomGlassOpacity?: number;
        bottomGlassSaturation?: number;
        bottomGlassSheen?: number;
        chameleonMode?: components['schemas']['ChameleonMode'];
        chromeStyle?: components['schemas']['ChromeStylePreset'];
        circadianDayStartHour?: number;
        circadianDayTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
        circadianEnabled?: boolean;
        circadianNightStartHour?: number;
        circadianNightTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
        classicBottomBackdrop?: "translucent" | "solid" | "hidden";
        classicPlayerBackdrop?: "translucent" | "solid";
        classicStickyHeaderBackdrop?: "translucent" | "solid" | "hidden";
        classicStickyHeaderBorder?: boolean;
        classicStickyHeaderShadow?: boolean;
        classicTopHeaderBackdrop?: "translucent" | "solid" | "hidden";
        classicTopHeaderBorder?: boolean;
        floatingMobileChrome?: boolean;
        floatingMobileChromeCompact?: boolean;
        floatingMobileChromeShape?: components['schemas']['FloatingMobileChromeShape'];
        headerChromeStyle?: "glass" | "classic" | "solid";
        headerGlassBlur?: number;
        headerGlassBorder?: number;
        headerGlassBrightness?: number;
        headerGlassContrast?: number;
        headerGlassFrost?: number;
        headerGlassNoise?: number;
        headerGlassOpacity?: number;
        headerGlassPill?: boolean;
        headerGlassSaturation?: number;
        headerGlassSheen?: number;
        navMenuBorder?: boolean;
        pageAmbientBackdrop?: boolean;
        pageAmbientIntensity?: number;
        pageAmbientPosition?: number;
        pageAmbientSize?: number;
        playerChromeStyle?: "glass" | "classic" | "solid";
        playerGlassBlur?: number;
        playerGlassBorder?: number;
        playerGlassBrightness?: number;
        playerGlassContrast?: number;
        playerGlassFrost?: number;
        playerGlassNoise?: number;
        playerGlassOpacity?: number;
        playerGlassSaturation?: number;
        playerGlassSheen?: number;
        playerShadow?: boolean;
        radius?: components['schemas']['RadiusStylePreset'];
        shadowOverrides?: components['schemas']['ShadowComponentOverrides'] | null;
        shadows?: components['schemas']['ShadowStylePreset'];
        shadowStrength?: number;
        shadowTint?: components['schemas']['ShadowTint'];
        surfaceEffect?: components['schemas']['SurfaceEffectPreset'];
        surfaceEffectStrength?: number;
      } | null;
      annualBooksGoal?: number;
      autoNormalizeEnabled?: boolean;
      autoPlayNextIncludeDecimals?: boolean;
      autoPlayNextInSeries?: boolean;
      customSearchLinks?: components['schemas']['CustomSearchLink'][];
      customThemes?: (components['schemas']['CustomVisualTheme'] & ({
        id: string;
        name: string;
        style?: {
          ambientGlow?: number;
          borderOverrides?: components['schemas']['BorderComponentOverrides'] | null;
          borders?: components['schemas']['BorderStylePreset'];
          borderStrength?: number;
          bottomChromeStyle?: "glass" | "classic" | "solid";
          bottomGlassBlur?: number;
          bottomGlassBorder?: number;
          bottomGlassBrightness?: number;
          bottomGlassContrast?: number;
          bottomGlassFrost?: number;
          bottomGlassNoise?: number;
          bottomGlassOpacity?: number;
          bottomGlassSaturation?: number;
          bottomGlassSheen?: number;
          chameleonMode?: components['schemas']['ChameleonMode'];
          chromeStyle?: components['schemas']['ChromeStylePreset'];
          circadianDayStartHour?: number;
          circadianDayTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
          circadianEnabled?: boolean;
          circadianNightStartHour?: number;
          circadianNightTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
          classicBottomBackdrop?: "translucent" | "solid" | "hidden";
          classicPlayerBackdrop?: "translucent" | "solid";
          classicStickyHeaderBackdrop?: "translucent" | "solid" | "hidden";
          classicStickyHeaderBorder?: boolean;
          classicStickyHeaderShadow?: boolean;
          classicTopHeaderBackdrop?: "translucent" | "solid" | "hidden";
          classicTopHeaderBorder?: boolean;
          floatingMobileChrome?: boolean;
          floatingMobileChromeCompact?: boolean;
          floatingMobileChromeShape?: components['schemas']['FloatingMobileChromeShape'];
          headerChromeStyle?: "glass" | "classic" | "solid";
          headerGlassBlur?: number;
          headerGlassBorder?: number;
          headerGlassBrightness?: number;
          headerGlassContrast?: number;
          headerGlassFrost?: number;
          headerGlassNoise?: number;
          headerGlassOpacity?: number;
          headerGlassPill?: boolean;
          headerGlassSaturation?: number;
          headerGlassSheen?: number;
          navMenuBorder?: boolean;
          pageAmbientBackdrop?: boolean;
          pageAmbientIntensity?: number;
          pageAmbientPosition?: number;
          pageAmbientSize?: number;
          playerChromeStyle?: "glass" | "classic" | "solid";
          playerGlassBlur?: number;
          playerGlassBorder?: number;
          playerGlassBrightness?: number;
          playerGlassContrast?: number;
          playerGlassFrost?: number;
          playerGlassNoise?: number;
          playerGlassOpacity?: number;
          playerGlassSaturation?: number;
          playerGlassSheen?: number;
          playerShadow?: boolean;
          radius?: components['schemas']['RadiusStylePreset'];
          shadowOverrides?: components['schemas']['ShadowComponentOverrides'] | null;
          shadows?: components['schemas']['ShadowStylePreset'];
          shadowStrength?: number;
          shadowTint?: components['schemas']['ShadowTint'];
          surfaceEffect?: components['schemas']['SurfaceEffectPreset'];
          surfaceEffectStrength?: number;
        };
      }))[];
      dailyGoalMinutes?: number;
      defaultPlaybackRate?: number;
      defaultVolumeBoostDb?: number;
      drcEnabled?: boolean;
      eqBands?: number[];
      eqPreset?: "off" | "vocal_clarity" | "reduce_bass" | "treble_boost" | "warm" | "custom";
      favoriteThemes?: ("oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`)[];
      forwardSec?: number;
      headsetRewindToneDuckPercent?: number;
      headsetRewindToneEnabled?: boolean;
      headsetRewindToneLoudness?: number | null;
      headsetRewindTonePreset?: "soft_ping" | "warm_bell" | "wood_tap" | "crisp_blip" | "gentle_pulse" | "crystal_tick" | "music_box" | "deep_bowl";
      homeLayout?: components['schemas']['HomeSectionItem'][] | null;
      longForwardSec?: number;
      longRewindSec?: number;
      narratorDiscoveryIncludeHardcover?: boolean;
      pageTransitionMs?: number;
      readerSettings?: components['schemas']['ReaderSettings'] | null;
      rewindSec?: number;
      searchAllLibraries?: boolean;
      searchLinksLayout?: components['schemas']['SearchLinkLayoutItem'][] | null;
      shakeToResetIntensity?: number;
      shakeToResetSleepTimer?: boolean;
      shakeToResetWindowSec?: number;
      showChapterSkipButtons?: boolean;
      sleepTimerFadeOutEnabled?: boolean;
      sleepTimerFadeOutSec?: number;
      sleepTimerResetToneDuckPercent?: number;
      sleepTimerResetToneEnabled?: boolean;
      sleepTimerResetToneLoudness?: number | null;
      sleepTimerResetTonePreset?: "soft_chime" | "warm_bell" | "gentle_pulse" | "crystal_harp" | "wood_marimba" | "music_box" | "deep_gong" | "soft_triple";
      sleepTimerWarningLeadSec?: number;
      sleepTimerWarningToneDuckPercent?: number;
      sleepTimerWarningToneEnabled?: boolean;
      sleepTimerWarningToneLoudness?: number | null;
      sleepTimerWarningTonePreset?: "soft_chime" | "warm_bell" | "gentle_pulse" | "crystal_harp" | "wood_marimba" | "music_box" | "deep_gong" | "soft_triple";
      smartRewindEnabled?: boolean;
      smartRewindMaxSec?: number;
      theme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
      themeStyle?: {
        ambientGlow?: number;
        borderOverrides?: components['schemas']['BorderComponentOverrides'] | null;
        borders?: components['schemas']['BorderStylePreset'];
        borderStrength?: number;
        bottomChromeStyle?: "glass" | "classic" | "solid";
        bottomGlassBlur?: number;
        bottomGlassBorder?: number;
        bottomGlassBrightness?: number;
        bottomGlassContrast?: number;
        bottomGlassFrost?: number;
        bottomGlassNoise?: number;
        bottomGlassOpacity?: number;
        bottomGlassSaturation?: number;
        bottomGlassSheen?: number;
        chameleonMode?: components['schemas']['ChameleonMode'];
        chromeStyle?: components['schemas']['ChromeStylePreset'];
        circadianDayStartHour?: number;
        circadianDayTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
        circadianEnabled?: boolean;
        circadianNightStartHour?: number;
        circadianNightTheme?: "oled-black" | "warm-stone" | "graphite" | "gunmetal" | "ash-amber" | "midnight-blue" | "deep-forest" | "nordic-frost" | "velvet-plum" | "crimson-study" | "sunset-copper" | "slate-dusk" | "warm-taupe" | "overcast" | "sandstone" | "warm-paper" | "clean-light" | "sage-mist" | "rose-quartz" | "lavender-cloud" | "coastal-breeze" | "solarized-cream" | "nordic-snow" | "dracula" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "one-dark" | "monokai-pro" | "solarized-dark" | "github-dark" | "rose-pine" | "kanagawa" | "vscode-dark" | "phosphor-terminal" | "catppuccin-latte" | "gruvbox-light" | "github-light" | "rose-pine-dawn" | "synthwave-84" | "cyberpunk" | "pipboy-amber" | "matrix" | "gameboy-dmg" | "vaporwave" | "espresso" | "kyoto-dusk" | "ocean-abyss" | "autumn-library" | "matcha" | "desert-mirage" | "nord" | "everforest-dark" | "ayu-mirage" | "catppuccin-macchiato" | "everforest-light" | "flexoki-light" | "walkman-sport" | "hifi-vinyl" | "teenage-op1" | "eink-paper" | "blueprint" | "risograph" | "chalkboard" | "manuscript" | "lcars" | "nostromo" | "arrakis" | "ghibli-meadow" | "oled-pitch" | "high-contrast-dark" | "high-contrast-light" | "cupertino-light" | "cupertino-dark" | "space-black" | "mac-aqua" | "ipod-classic" | "mac-classic" | "paperback" | "art-deco" | "bauhaus" | "braun" | "thinkpad" | "analog-synth" | "nothing-glyph" | "night-vision" | "fireside" | "aurora" | "rainy-cafe" | "win95" | "commodore" | "teletext" | "flexoki-dark" | "tokyo-night-day" | "fog" | "concrete" | "pewter" | "basalt" | "oat-milk" | "caramel-latte" | "kraft-paper" | "mocha-suede" | "sepia" | "mushroom" | "chai-cream" | "biscuit" | "adobe-clay" | "safari-khaki" | "raw-linen" | "toffee" | "almond-milk" | "starlight" | "natural-titanium" | "desert-titanium" | "space-gray" | "midnight-aluminum" | "bondi-blue" | "custom" | `custom:${string}`;
        classicBottomBackdrop?: "translucent" | "solid" | "hidden";
        classicPlayerBackdrop?: "translucent" | "solid";
        classicStickyHeaderBackdrop?: "translucent" | "solid" | "hidden";
        classicStickyHeaderBorder?: boolean;
        classicStickyHeaderShadow?: boolean;
        classicTopHeaderBackdrop?: "translucent" | "solid" | "hidden";
        classicTopHeaderBorder?: boolean;
        floatingMobileChrome?: boolean;
        floatingMobileChromeCompact?: boolean;
        floatingMobileChromeShape?: components['schemas']['FloatingMobileChromeShape'];
        headerChromeStyle?: "glass" | "classic" | "solid";
        headerGlassBlur?: number;
        headerGlassBorder?: number;
        headerGlassBrightness?: number;
        headerGlassContrast?: number;
        headerGlassFrost?: number;
        headerGlassNoise?: number;
        headerGlassOpacity?: number;
        headerGlassPill?: boolean;
        headerGlassSaturation?: number;
        headerGlassSheen?: number;
        navMenuBorder?: boolean;
        pageAmbientBackdrop?: boolean;
        pageAmbientIntensity?: number;
        pageAmbientPosition?: number;
        pageAmbientSize?: number;
        playerChromeStyle?: "glass" | "classic" | "solid";
        playerGlassBlur?: number;
        playerGlassBorder?: number;
        playerGlassBrightness?: number;
        playerGlassContrast?: number;
        playerGlassFrost?: number;
        playerGlassNoise?: number;
        playerGlassOpacity?: number;
        playerGlassSaturation?: number;
        playerGlassSheen?: number;
        playerShadow?: boolean;
        radius?: components['schemas']['RadiusStylePreset'];
        shadowOverrides?: components['schemas']['ShadowComponentOverrides'] | null;
        shadows?: components['schemas']['ShadowStylePreset'];
        shadowStrength?: number;
        shadowTint?: components['schemas']['ShadowTint'];
        surfaceEffect?: components['schemas']['SurfaceEffectPreset'];
        surfaceEffectStrength?: number;
      };
      uiLocale?: string;
      useChapterTrack?: boolean;
    };
    UpdateSsoProviderRequest: {
      allowedDomains?: string[];
      allowedEmails?: string[];
      allowedGroups?: string[];
      autoRegister?: boolean;
      clearClientSecret?: boolean;
      clientId?: string;
      clientSecret?: string;
      displayName?: string;
      displayOrder?: number;
      enabled?: boolean;
      groupsClaim?: string;
      issuerUrl?: string;
      preset?: "google" | "pocket_id" | "authentik" | "generic";
      scopes?: string;
      slug?: string;
    };
    UpdateTrackedBookRequest: {
      asin?: string | null;
      audibleUrl?: string | null;
      authors?: string[];
      coverUrl?: string | null;
      description?: string | null;
      durationSec?: number | null;
      isbn?: string | null;
      libraryId?: string | null;
      narrators?: string[];
      publishedDate?: string | null;
      publishedYear?: number | null;
      region?: "us" | "uk" | "ca" | "au" | "de" | "fr" | "es" | "it" | "in" | "jp";
      seriesName?: string | null;
      seriesSequence?: string | null;
      subtitle?: string | null;
      title?: string;
    };
    UpsertListeningSessionRequest: {
      bookId: string;
      endedAt: string;
      endPositionSec?: number;
      playbackRate?: number;
      startedAt: string;
      startPositionSec?: number;
      timeListeningSec: number;
    };
    UpsertProgressRequest: {
      autoNormalizeEnabled?: boolean | null;
      creditDuration?: boolean | null;
      drcEnabled?: boolean | null;
      eqBands?: number[] | null;
      eqPreset?: "off" | "vocal_clarity" | "reduce_bass" | "treble_boost" | "warm" | "custom" | null;
      finishedAt?: string | null;
      isFinished?: boolean;
      overallPositionSec?: number | null;
      playbackRate?: number | null;
      positionSec: number;
      preferredVersionId?: string | null;
      trackId?: string | null;
      updatedAt?: string;
      volumeBoostDb?: number | null;
    };
    UpsertProgressResponse: {
      applied: boolean;
      progress: components['schemas']['Progress'];
    };
    UpsertUserRatingRequest: {
      rating?: number | null;
      review?: string | null;
    };
    User: {
      createdAt: string;
      email?: string | null;
      hasPassword?: boolean;
      id: string;
      isActive: boolean;
      permissions: components['schemas']['UserPermissions'];
      role: "admin" | "user";
      ssoIdentities?: components['schemas']['UserSsoIdentity'][];
      username: string;
    };
    UserAutoSyncSettings: {
      autoSyncEnabled: boolean;
      categories: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
      connected: boolean;
      direction: "bidirectional" | "push" | "pull";
      intervalMinutes: number;
      isRunning: boolean;
      lastError: string | null;
      lastStatus: "completed" | "up_to_date" | "failed" | null;
      lastSummary: string | null;
      lastSyncedAt: string | null;
      nextSyncAt: string | null;
      remoteUrl: string | null;
      remoteUsername: string | null;
    };
    UserDataExportSnapshot: {
      archivedUserData?: {
        bookCollections?: {
          addedAt: string;
          archivedAt: string;
          asin?: string | null;
          collectionName: string;
          durationSec?: number;
          isbn?: string | null;
          normalizedAuthor?: string | null;
          normalizedTitle: string;
          relativePath: string;
          sortOrder?: number;
        }[];
        bookmarks?: {
          archivedAt: string;
          asin?: string | null;
          createdAt: string;
          durationSec?: number;
          isbn?: string | null;
          normalizedAuthor?: string | null;
          normalizedTitle: string;
          positionSec: number;
          relativePath: string;
          timeSec: number;
          title: string;
          trackIndex?: number | null;
          updatedAt: string;
        }[];
        hardcoverBooks?: {
          archivedAt: string;
          asin?: string | null;
          createdAt: string;
          durationSec?: number;
          editionAudioSeconds?: number | null;
          editionPages?: number | null;
          hardcoverBookId: number;
          hardcoverEditionId?: number | null;
          hardcoverReadId?: number | null;
          hardcoverSlug?: string | null;
          hardcoverTitle?: string | null;
          hardcoverUserBookId?: number | null;
          isbn?: string | null;
          lastSyncedAt?: string | null;
          lastSyncedFinished?: boolean;
          lastSyncedPositionSec?: number | null;
          lastSyncedRating?: number | null;
          lastSyncedReview?: string | null;
          matchMethod: string;
          normalizedAuthor?: string | null;
          normalizedTitle: string;
          relativePath: string;
          updatedAt: string;
        }[];
        progress?: {
          archivedAt: string;
          asin?: string | null;
          autoNormalizeEnabled?: boolean | null;
          clientUpdatedAt: string;
          creditDuration?: boolean;
          drcEnabled?: boolean | null;
          durationSec?: number;
          eqBands?: string | null;
          eqPreset?: string | null;
          finishedAt?: string | null;
          isbn?: string | null;
          isFinished: boolean;
          normalizedAuthor?: string | null;
          normalizedTitle: string;
          overallPositionSec?: number | null;
          playbackRate?: number | null;
          positionSec: number;
          relativePath: string;
          serverUpdatedAt: string;
          trackIndex?: number | null;
          volumeBoostDb?: number | null;
        }[];
        readingProgress?: {
          archivedAt: string;
          asin?: string | null;
          authorNorm?: string | null;
          cfi?: string | null;
          chapterFraction?: number | null;
          chapterIndex?: number | null;
          chapterTitle?: string | null;
          clientUpdatedAt: string;
          ebookFilename?: string | null;
          ebookSha256?: string | null;
          fraction?: number;
          isbn?: string | null;
          relativePathNorm?: string | null;
          serverUpdatedAt: string;
          titleNorm: string;
        }[];
        userRatings?: {
          archivedAt: string;
          asin?: string | null;
          createdAt: string;
          durationSec?: number;
          isbn?: string | null;
          normalizedAuthor?: string | null;
          normalizedTitle: string;
          rating?: number | null;
          relativePath: string;
          review?: string | null;
          updatedAt: string;
        }[];
      };
      authorSeriesProfiles?: {
        authors?: {
          bio?: string | null;
          imageHash?: string | null;
          imageMtimeMs?: number | null;
          name: string;
          nameLower: string;
          sourceAuthorId: string;
          updatedAt: string;
        }[];
        series?: {
          description?: string | null;
          name: string;
          nameLower: string;
          updatedAt: string;
        }[];
      };
      bookCovers?: {
        bookKey: string;
        coverHash: string;
        coverMime?: string | null;
        coverMtimeMs: number;
        coverUpdatedAt?: string | null;
      }[];
      bookEbookAlignments?: {
        bookKey: string;
        cueCount: number;
        durationMs?: number | null;
        ebookSha256: string;
        matchedRatio: number;
        updatedAt: string;
        versionId?: string;
        whisperModel?: string | null;
      }[];
      bookEbooks?: {
        bookKey: string;
        filename: string;
        isPrimary?: boolean;
        label?: string | null;
        mimeType?: string | null;
        sha256: string;
        sizeBytes: number;
        sourceEbookId?: string;
        updatedAt: string;
      }[];
      bookmarks?: {
        bookKey: string;
        createdAt: string;
        id?: string;
        positionSec: number;
        timeSec: number;
        title: string;
        trackKey?: string | null;
        updatedAt: string;
      }[];
      bookMetadata?: {
        abridged?: boolean;
        asin?: string | null;
        audioTranscript?: string | null;
        authors?: string[];
        bookKey: string;
        description?: string | null;
        dramatized?: boolean;
        explicit?: boolean;
        genres?: string[];
        isbn?: string | null;
        language?: string | null;
        matchedAt?: string | null;
        matchedMethod?: string | null;
        matchedSource?: string | null;
        matchedSourceUrl?: string | null;
        metadataUpdatedAt?: string | null;
        narrators?: string[];
        publishedDate?: string | null;
        publishedYear?: number | null;
        publisher?: string | null;
        series?: {
          name: string;
          sequence?: string | null;
        }[];
        subtitle?: string | null;
        tags?: string[];
        title: string;
        updatedAt: string;
      }[];
      books: Record<string, {
        asin?: string | null;
        author?: string | null;
        durationSec?: number;
        ebookSha256?: string | null;
        ebookSha256s?: string[];
        isbn?: string | null;
        relativePath: string;
        title: string;
        trackFingerprints?: string[];
        tracks?: Record<string, {
          filename: string;
          fingerprint: string;
          relativePath: string;
          trackIndex: number;
        }>;
      }>;
      chapters?: {
        bookKey: string;
        chapters: {
          endSec: number;
          startSec: number;
          title: string;
        }[];
        chaptersUpdatedAt?: string | null;
        updatedAt: string;
      }[];
      collections?: {
        books?: {
          addedAt: string;
          bookKey: string;
          sortOrder: number;
        }[];
        createdAt: string;
        description?: string | null;
        id?: string;
        isShared?: boolean;
        isSmart?: boolean;
        name: string;
        smartRules?: components['schemas']['SmartCollectionRules'] | null;
        updatedAt: string;
      }[];
      exportedAt: string;
      format: "audiobook-server-user-data";
      hardcoverMappings?: {
        books?: {
          bookKey: string;
          createdAt: string;
          editionAudioSeconds?: number | null;
          editionPages?: number | null;
          hardcoverBookId: number;
          hardcoverEditionId?: number | null;
          hardcoverReadId?: number | null;
          hardcoverSlug?: string | null;
          hardcoverTitle?: string | null;
          hardcoverUserBookId?: number | null;
          lastSyncedAt?: string | null;
          lastSyncedFinished?: boolean;
          lastSyncedPositionSec?: number | null;
          lastSyncedRating?: number | null;
          lastSyncedReview?: string | null;
          matchMethod: string;
          updatedAt: string;
        }[];
        prefs?: {
          autoSync: boolean;
          minMatchConfidence: number;
          minProgressPercent: number;
          syncReviews?: boolean;
          updatedAt: string;
        } | null;
      };
      listeningSessions?: {
        bookAuthor?: string | null;
        bookKey?: string | null;
        bookTitle: string;
        createdAt: string;
        endedAt: string;
        endPositionSec: number;
        id?: string;
        playbackRate?: number;
        startedAt: string;
        startPositionSec: number;
        timeListeningSec: number;
        updatedAt: string;
      }[];
      loudness?: {
        bookKey: string;
        loudnessAnalyzedAt?: string | null;
        loudnessI: number;
        loudnessLra?: number | null;
        loudnessTp?: number | null;
      }[];
      missingAndUpcoming?: {
        authors?: {
          audibleCheckedAt?: string | null;
          audibleCheckedRegion?: string | null;
          audibleMissingCount?: number | null;
          audibleMissingJson?: string | null;
          name: string;
          nameLower: string;
          updatedAt: string;
        }[];
        narrators?: {
          audibleCheckedAt?: string | null;
          audibleCheckedRegion?: string | null;
          audibleIncludeHardcover?: boolean | null;
          audibleMissingCount?: number | null;
          audibleMissingJson?: string | null;
          name: string;
          nameLower: string;
          updatedAt: string;
        }[];
        series?: {
          audibleCheckedAt?: string | null;
          audibleCheckedRegion?: string | null;
          audibleMissingCount?: number | null;
          audibleMissingJson?: string | null;
          ignoreMissingReleased?: boolean;
          name: string;
          nameLower: string;
          tracked?: boolean;
          trackedAuthorHint?: string | null;
          trackedLibraryName?: string | null;
          updatedAt: string;
        }[];
        trackedBooks?: {
          asin?: string | null;
          audibleUrl?: string | null;
          authors?: string[];
          coverUrl?: string | null;
          createdAt: string;
          description?: string | null;
          durationSec?: number | null;
          externalId?: string | null;
          isbn?: string | null;
          libraryName?: string | null;
          narrators?: string[];
          publishedDate?: string | null;
          publishedYear?: number | null;
          rating?: number | null;
          ratingCount?: number | null;
          region?: string;
          seriesName?: string | null;
          seriesSequence?: string | null;
          source?: "audible" | "hardcover" | "manual";
          subtitle?: string | null;
          title: string;
          updatedAt: string;
        }[];
        unmonitored?: {
          asin?: string | null;
          authorLabel?: string | null;
          createdAt: string;
          key: string;
          sequence?: string | null;
          seriesName?: string | null;
          title: string;
        }[];
      };
      notes?: {
        content: string;
        updatedAt: string;
      } | null;
      playbackHistory?: {
        bookKey: string;
        chapterTitle?: string | null;
        createdAt: string;
        id?: string;
        overallPositionSec?: number | null;
        positionSec: number;
        reason?: string;
        trackKey?: string | null;
      }[];
      preferences?: components['schemas']['UpdatePlayerPreferencesRequest'] & ({
        androidTheme?: string | null;
        eqPreset?: string;
        favoriteThemes?: string[];
        headsetRewindTonePreset?: string;
        sleepTimerResetTonePreset?: string;
        sleepTimerWarningTonePreset?: string;
        theme?: string;
        uiLocale?: string;
        updatedAt?: string | null;
      } | null);
      progress?: {
        autoNormalizeEnabled?: boolean | null;
        bookKey: string;
        clientUpdatedAt: string;
        creditDuration?: boolean;
        drcEnabled?: boolean | null;
        eqBands?: string | null;
        eqPreset?: string | null;
        finishedAt?: string | null;
        isFinished: boolean;
        overallPositionSec?: number | null;
        playbackRate?: number | null;
        positionSec: number;
        preferredVersion?: {
          bitrate?: number | null;
          codec?: string | null;
          format: string;
          isPrimary: boolean;
          label: string;
          mono?: boolean;
        } | null;
        serverUpdatedAt: string;
        trackKey?: string | null;
        volumeBoostDb?: number | null;
      }[];
      ratings?: {
        bookKey: string;
        rating?: number | null;
        ratingCheckedAt?: string | null;
        ratingCount?: number | null;
        ratingSource?: string | null;
      }[];
      readingProgress?: {
        bookKey: string;
        cfi?: string | null;
        chapterFraction?: number | null;
        chapterIndex?: number | null;
        chapterTitle?: string | null;
        clientUpdatedAt: string;
        ebookFilename?: string | null;
        ebookIsPrimary?: boolean;
        ebookSha256?: string | null;
        fraction: number;
        serverUpdatedAt: string;
      }[];
      serverConfig?: {
        appSettings?: Record<string, {
          updatedAt: string;
          valueJson: string;
        }>;
        audioIdentifySettings?: {
          autoFallbackInInbox?: boolean;
          geminiModel?: string;
          introSeconds?: number;
          openaiBaseUrl?: string;
          openaiModel?: string;
          outroSeconds?: number;
          provider?: "gemini" | "openai_compatible";
          updatedAt: string;
        } | null;
        inboxSettings?: {
          analyzeLoudness?: boolean;
          audibleRegion?: string;
          autoQuickMatch?: boolean;
          defaultLibraryName?: string | null;
          excludeTranslators?: boolean;
          routingRules?: {
            enabled: boolean;
            field: string;
            id: string;
            libraryName: string;
            pattern: string;
          }[];
          updatedAt: string;
        } | null;
        libraryConfigs?: {
          displayOrder?: number;
          icon?: string;
          libraryName: string;
          organizationConfigJson?: string | null;
          updatedAt: string;
          usePathFallback?: boolean;
        }[];
        libraryOrganizerConfigs?: {
          libraryName: string;
          organizationConfigJson: string;
          updatedAt: string;
        }[];
      };
      source: {
        username: string;
      };
      supportedCategories?: string[];
      userRatings?: {
        bookKey: string;
        createdAt: string;
        rating?: number | null;
        review?: string | null;
        updatedAt: string;
      }[];
      version: 1;
    };
    UserDataImportResult: {
      bookMatching: components['schemas']['BookMatchSummary'];
      categories: ("preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig")[];
      changes?: components['schemas']['UserDataSyncChangeItem'][];
      dryRun: boolean;
      mode: "merge" | "overwrite";
      neededAuthorImages?: components['schemas']['NeededAuthorImageTransfer'][];
      neededBookCovers?: components['schemas']['NeededBookCoverTransfer'][];
      neededBookEbookAlignments?: components['schemas']['NeededBookEbookAlignmentTransfer'][];
      neededBookEbooks?: components['schemas']['NeededBookEbookTransfer'][];
      stats: {
        archivedUserData: components['schemas']['CategorySyncStats'];
        authorSeriesProfiles: components['schemas']['CategorySyncStats'];
        bookCovers: components['schemas']['CategorySyncStats'];
        bookmarks: components['schemas']['CategorySyncStats'];
        bookMetadata: components['schemas']['CategorySyncStats'];
        chapters: components['schemas']['CategorySyncStats'];
        collections: components['schemas']['CategorySyncStats'];
        hardcoverMappings: components['schemas']['CategorySyncStats'];
        listeningSessions: components['schemas']['CategorySyncStats'];
        loudness: components['schemas']['CategorySyncStats'];
        missingAndUpcoming: components['schemas']['CategorySyncStats'];
        notes: components['schemas']['CategorySyncStats'];
        playbackHistory: components['schemas']['CategorySyncStats'];
        preferences: components['schemas']['CategorySyncStats'];
        progress: components['schemas']['CategorySyncStats'];
        ratings: components['schemas']['CategorySyncStats'];
        readingProgress: components['schemas']['CategorySyncStats'];
        serverConfig: components['schemas']['CategorySyncStats'];
        userRatings: components['schemas']['CategorySyncStats'];
      };
      totalChangeItems?: number;
    };
    UserDataSyncChangeItem: {
      action: "created" | "updated";
      bookId?: string;
      category: "preferences" | "progress" | "readingProgress" | "listeningSessions" | "bookmarks" | "playbackHistory" | "collections" | "notes" | "userRatings" | "archivedUserData" | "hardcoverMappings" | "missingAndUpcoming" | "ratings" | "loudness" | "bookMetadata" | "chapters" | "bookCovers" | "authorSeriesProfiles" | "serverConfig";
      detail?: string;
      label: string;
    };
    UserPermissions: {
      allowedLibraryIds: string[];
      canAccessAllLibraries: boolean;
      canAccessExplicit: boolean;
      canDownload: boolean;
    };
    UserRatingResponse: {
      bookId: string;
      createdAt: string | null;
      rating: number | null;
      review: string | null;
      updatedAt: string | null;
    };
    UserSsoIdentity: {
      createdAt: string;
      email: string | null;
      id: string;
      lastLoginAt: string;
      providerId: string;
      providerName: string;
      providerPreset: "google" | "pocket_id" | "authentik" | "generic";
      providerSlug: string;
      subject: string;
    };
    UserStatsResponse: {
      availableYears: number[];
      avgPlaybackRate: number;
      bestDayAllTimeSec: number;
      bestDaySec: number;
      booksFinishedThisYear: number;
      dailyAverageSec: number;
      daysInARow: number;
      daysListened: number;
      daysListenedLastYear: number;
      effectiveBookListeningSec: number;
      finishedCreditSec: number;
      heatmapDays: {
        date: string;
        seconds: number;
      }[];
      heatmapEndDate: string;
      heatmapStartDate: string;
      itemsFinished: number;
      last7Days: {
        date: string;
        label: string;
        minutes: number;
        seconds: number;
      }[];
      libraryId: string | null;
      longestStreakDays: number;
      range: "7d" | "30d" | "90d" | "year" | "all";
      rangeBestDaySec: number;
      rangeBooksFinished: number;
      rangeCreditedSec: number;
      rangeDailyAverageSec: number;
      rangeDaysListened: number;
      rangeListeningSec: number;
      rangeTrackedSec: number;
      recentSessions: components['schemas']['ListeningSessionItem'][];
      timeOfDayBreakdown: {
        key: "morning" | "afternoon" | "evening" | "night";
        label: string;
        percentage: number;
        seconds: number;
      }[];
      timeZone: string;
      todayListeningSec: number;
      totalListeningSec: number;
      trackedListeningSec: number;
      trendGranularity: "daily" | "weekly" | "monthly";
      trendPoints: {
        date: string;
        label: string;
        minutes: number;
        seconds: number;
      }[];
      weekdayBreakdown: {
        avgSeconds: number;
        dayIndex: number;
        label: string;
        totalSeconds: number;
      }[];
      weekListeningSec: number;
    };
    WhisperContainersResponse: {
      available: boolean;
      composeProject: string | null;
      containers: components['schemas']['WhisperContainerStatus'][];
      reason: string | null;
    };
    WhisperContainerStatus: {
      baseUrl: string;
      canStart: boolean;
      canStop: boolean;
      containerName: string | null;
      devFlag: string;
      dockerState: string | null;
      id: "cpu" | "nvidia" | "vulkan";
      label: string;
      profile: string;
      serviceName: string;
      state: "running" | "starting" | "stopped" | "not_created" | "error";
      statusText: string | null;
    };
  };
}
