import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import {
  getAudioIdentifyResolvedConfig,
  getAudioIdentifySettings,
  setAudioIdentifySettings,
} from '../lib/app-settings';
import {
  listGeminiModels,
  testAudioIdentifyConnection,
  validateAudioIdentifyBaseUrlSyntax,
} from '../lib/audio-identify';
import { detectHostGpuMemory, detectSupportedWhisperBackends } from '../lib/host-gpu';
import {
  controlWhisperContainer,
  listWhisperContainers,
  WhisperDockerError,
} from '../lib/whisper-docker';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import { recordActivity } from '../services/activity-log';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema, nullableRef } from './schemas';

const AudioIdentifyProviderSchema = z.enum(['gemini', 'openai_compatible']);

const HostGpuMemorySchema = z
  .object({
    name: z.string(),
    vramTotalBytes: z.number(),
    vramUsedBytes: z.number(),
    vramFreeBytes: z.number(),
    gttTotalBytes: z.number().nullable(),
    gttFreeBytes: z.number().nullable(),
  })
  .openapi('HostGpuMemory');

const AudioIdentifySettingsSchema = z
  .object({
    enabled: z.boolean(),
    provider: AudioIdentifyProviderSchema,
    geminiModel: z.string(),
    openaiBaseUrl: z.string(),
    openaiModel: z.string(),
    introSeconds: z.number().int(),
    outroSeconds: z.number().int(),
    autoFallbackInInbox: z.boolean(),
    hasApiKey: z.boolean(),
    configured: z.boolean(),
    hostGpu: nullableRef(HostGpuMemorySchema).optional(),
    supportedWhisperBackends: z
      .array(z.enum(['cpu', 'nvidia', 'vulkan']))
      .nullable()
      .optional(),
  })
  .openapi('AudioIdentifySettings');

const getAudioIdentifySettingsRoute = createRoute({
  method: 'get',
  path: '/audio-identify-settings',
  tags: ['Admin'],
  summary: 'Get Audio Intro/Outro Identification settings (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Audio identification settings (API key redacted)',
      content: { 'application/json': { schema: AudioIdentifySettingsSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateAudioIdentifySettingsRoute = createRoute({
  method: 'put',
  path: '/audio-identify-settings',
  tags: ['Admin'],
  summary: 'Update Audio Intro/Outro Identification settings (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            enabled: z.boolean().optional(),
            provider: AudioIdentifyProviderSchema.optional(),
            geminiModel: z.string().trim().min(1).max(120).optional(),
            openaiBaseUrl: z.string().trim().max(300).optional(),
            openaiModel: z.string().trim().min(1).max(120).optional(),
            introSeconds: z.number().int().min(15).max(180).optional(),
            outroSeconds: z.number().int().min(0).max(120).optional(),
            autoFallbackInInbox: z.boolean().optional(),
            apiKey: z.string().max(500).optional(),
            clearApiKey: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated audio identification settings',
      content: { 'application/json': { schema: AudioIdentifySettingsSchema } },
    },
    400: {
      description: 'Invalid settings',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const testAudioIdentifySettingsRoute = createRoute({
  method: 'post',
  path: '/audio-identify-settings/test',
  tags: ['Admin'],
  summary: 'Test connectivity for Audio Intro/Outro Identification backend (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z
            .object({
              provider: AudioIdentifyProviderSchema.optional(),
              geminiModel: z.string().trim().max(120).optional(),
              openaiBaseUrl: z.string().trim().max(300).optional(),
              openaiModel: z.string().trim().max(120).optional(),
              apiKey: z.string().max(500).optional(),
            })
            .optional(),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Connection test result',
      content: {
        'application/json': {
          schema: z.object({ ok: z.boolean(), message: z.string() }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const listAudioIdentifyGeminiModelsRoute = createRoute({
  method: 'post',
  path: '/audio-identify-settings/gemini-models',
  tags: ['Admin'],
  summary: 'List available Gemini models for Audio Intro Identification (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z
            .object({
              apiKey: z.string().max(500).optional(),
            })
            .optional(),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Available Gemini models',
      content: {
        'application/json': {
          schema: z.object({
            models: z.array(z.object({ id: z.string(), displayName: z.string() })),
          }),
        },
      },
    },
    400: {
      description: 'API key missing',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to list models',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const WhisperContainerIdSchema = z.enum(['cpu', 'nvidia', 'vulkan']);
const WhisperContainerActionSchema = z.enum(['start', 'stop']);
const WhisperContainerStateSchema = z.enum([
  'running',
  'starting',
  'stopped',
  'not_created',
  'error',
]);

const WhisperContainerStatusSchema = z
  .object({
    id: WhisperContainerIdSchema,
    serviceName: z.string(),
    label: z.string(),
    baseUrl: z.string(),
    profile: z.string(),
    devFlag: z.string(),
    state: WhisperContainerStateSchema,
    dockerState: z.string().nullable(),
    statusText: z.string().nullable(),
    containerName: z.string().nullable(),
    canStart: z.boolean(),
    canStop: z.boolean(),
  })
  .openapi('WhisperContainerStatus');

const WhisperContainersResponseSchema = z
  .object({
    available: z.boolean(),
    reason: z.string().nullable(),
    composeProject: z.string().nullable(),
    containers: z.array(WhisperContainerStatusSchema),
  })
  .openapi('WhisperContainersResponse');

const getWhisperContainersRoute = createRoute({
  method: 'get',
  path: '/audio-identify-settings/whisper-containers',
  tags: ['Admin'],
  summary: 'List local Whisper Docker container statuses (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Status of the local Whisper Docker containers',
      content: { 'application/json': { schema: WhisperContainersResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const controlWhisperContainerRoute = createRoute({
  method: 'post',
  path: '/audio-identify-settings/whisper-containers/{id}/{action}',
  tags: ['Admin'],
  summary: 'Start or stop a local Whisper Docker container (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: WhisperContainerIdSchema,
      action: WhisperContainerActionSchema,
    }),
  },
  responses: {
    200: {
      description: 'Updated Whisper Docker container statuses',
      content: {
        'application/json': {
          schema: z.object({
            changed: z.boolean(),
            container: WhisperContainerStatusSchema,
            available: z.boolean(),
            reason: z.string().nullable(),
            composeProject: z.string().nullable(),
            containers: z.array(WhisperContainerStatusSchema),
          }),
        },
      },
    },
    400: {
      description: 'Invalid container ID or action',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Whisper container has not been created yet',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Docker proxy error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    503: {
      description: 'Docker proxy unavailable or disabled',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAdminAudioIdentifyRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(getAudioIdentifySettingsRoute, (c) => {
    return c.json(
      {
        ...getAudioIdentifySettings(deps.db, deps.config),
        hostGpu: detectHostGpuMemory(),
        supportedWhisperBackends: detectSupportedWhisperBackends(),
      },
      200
    );
  });

  router.openapi(updateAudioIdentifySettingsRoute, (c) => {
    const body = c.req.valid('json');
    if (body.openaiBaseUrl !== undefined && body.openaiBaseUrl.trim().length > 0) {
      try {
        validateAudioIdentifyBaseUrlSyntax(body.openaiBaseUrl);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Invalid OpenAI-compatible base URL' },
          400
        );
      }
    }
    const updated = setAudioIdentifySettings(deps.db, deps.config, body);
    return c.json(
      {
        ...updated,
        hostGpu: detectHostGpuMemory(),
        supportedWhisperBackends: detectSupportedWhisperBackends(),
      },
      200
    );
  });

  router.openapi(testAudioIdentifySettingsRoute, async (c) => {
    const body = c.req.valid('json') ?? {};
    const current = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    const provider = body.provider ?? current.provider;
    const requestedBaseUrl = body.openaiBaseUrl?.trim() || current.openaiBaseUrl;

    if (provider === 'openai_compatible' && requestedBaseUrl) {
      try {
        validateAudioIdentifyBaseUrlSyntax(requestedBaseUrl);
      } catch (err) {
        return c.json(
          {
            ok: false,
            message: err instanceof Error ? err.message : 'Invalid OpenAI-compatible base URL',
          },
          200
        );
      }
    }

    // Never forward the stored encrypted API key to a different provider or different base URL.
    const normalizedCurrentBase = current.openaiBaseUrl.trim().replace(/\/+$/, '');
    const normalizedRequestedBase = requestedBaseUrl.trim().replace(/\/+$/, '');
    const canReuseStoredKey =
      provider === current.provider &&
      (provider === 'gemini' || normalizedRequestedBase === normalizedCurrentBase);
    const apiKey = body.apiKey?.trim()
      ? body.apiKey.trim()
      : canReuseStoredKey
        ? current.apiKey
        : null;

    const result = await testAudioIdentifyConnection({
      provider,
      geminiModel: body.geminiModel?.trim() || current.geminiModel,
      openaiBaseUrl: requestedBaseUrl,
      openaiModel: body.openaiModel?.trim() || current.openaiModel,
      apiKey,
      fetchFn: deps.fetchFn,
      signal: c.req.raw.signal,
    });
    return c.json(result, 200);
  });

  router.openapi(listAudioIdentifyGeminiModelsRoute, async (c) => {
    const body = c.req.valid('json') ?? {};
    const current = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    const apiKey = body.apiKey?.trim()
      ? body.apiKey.trim()
      : current.provider === 'gemini'
        ? current.apiKey
        : null;
    if (!apiKey) {
      return c.json({ error: 'Gemini API key is required to load models' }, 400);
    }
    try {
      const models = await listGeminiModels({
        apiKey,
        fetchFn: deps.fetchFn,
        signal: c.req.raw.signal,
      });
      return c.json({ models }, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to load Gemini models' },
        502
      );
    }
  });

  router.openapi(getWhisperContainersRoute, async (c) => {
    const result = await listWhisperContainers(deps.config, {
      fetchFn: deps.fetchFn,
      signal: c.req.raw.signal,
    });
    return c.json(result, 200);
  });

  router.openapi(controlWhisperContainerRoute, async (c) => {
    const { id, action } = c.req.valid('param');
    const auth = c.get('auth');
    try {
      const result = await controlWhisperContainer(deps.config, id, action, {
        fetchFn: deps.fetchFn,
        signal: c.req.raw.signal,
      });
      recordActivity(deps.db, {
        category: 'admin',
        action: `whisper_container_${action}`,
        status: 'completed',
        summary: `${action === 'start' ? 'Started' : 'Stopped'} Whisper container (${result.container.label})`,
        actorUserId: auth?.userId ?? null,
        actorUsername: auth?.username ?? null,
        targetType: 'whisper_container',
        targetId: result.container.serviceName,
        targetLabel: result.container.label,
        details: {
          containerId: id,
          serviceName: result.container.serviceName,
          containerName: result.container.containerName,
          changed: result.changed,
          state: result.container.state,
        },
      });
      return c.json(
        {
          changed: result.changed,
          container: result.container,
          available: result.list.available,
          reason: result.list.reason,
          composeProject: result.list.composeProject,
          containers: result.list.containers,
        },
        200
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : `Failed to ${action} Whisper container`;
      const status = err instanceof WhisperDockerError ? err.statusCode : 502;
      recordActivity(deps.db, {
        category: 'admin',
        action: `whisper_container_${action}`,
        status: 'failed',
        summary: `Failed to ${action} Whisper container (${id}): ${message}`,
        actorUserId: auth?.userId ?? null,
        actorUsername: auth?.username ?? null,
        targetType: 'whisper_container',
        targetId: id,
        details: { containerId: id, action, error: message },
      });
      return c.json({ error: message }, status);
    }
  });
}
