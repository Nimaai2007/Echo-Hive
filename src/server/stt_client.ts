import path from 'node:path';
import type { SttStatus } from '../shared/types';

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB

export const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
};

export interface SttConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export class SttProviderError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = 'SttProviderError';
  }
}

function loadSttConfig(): SttConfig {
  return {
    provider: (process.env.STT_PROVIDER || '').trim().toLowerCase(),
    baseUrl: (process.env.STT_BASE_URL || 'https://router.huggingface.co/hf-inference/models')
      .trim()
      .replace(/\/+$/, ''),
    apiKey: (process.env.STT_API_KEY || '').trim(),
    model: (process.env.STT_MODEL || '').trim(),
    timeoutMs: Math.max(5000, Number(process.env.STT_TIMEOUT_MS || 45000)),
  };
}

export function validateAudioFile(
  filename: string,
  sizeBytes: number,
): { ext: string; contentType: string } {
  if (sizeBytes <= 0) {
    throw new SttProviderError('Uploaded audio file is empty.', 400);
  }
  if (sizeBytes > MAX_AUDIO_BYTES) {
    throw new SttProviderError(
      `Audio file exceeds the ${MAX_AUDIO_BYTES / (1024 * 1024)}MB size limit.`,
      413,
    );
  }
  const ext = path.extname(filename).toLowerCase();
  const contentType = AUDIO_MIME_BY_EXT[ext];
  if (!contentType) {
    throw new SttProviderError(
      `Unsupported audio format "${ext}". Supported: ${Object.keys(AUDIO_MIME_BY_EXT).join(', ')}.`,
      400,
    );
  }
  return { ext, contentType };
}

export function buildSttEndpointUrl(cfg: SttConfig): string {
  const parsed = new URL(cfg.baseUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new SttProviderError('STT_BASE_URL must use http or https.', 400);
  }

  if (cfg.provider === 'huggingface') {
    // Allow either a dedicated Hugging Face Inference Endpoint (full URL)
    // or the Hugging Face router base URL + model repo ID (e.g. Trelis/whisper-small-llm-lingo).
    if (cfg.model && !cfg.baseUrl.endsWith(`/${cfg.model}`)) {
      return `${cfg.baseUrl}/${cfg.model}`;
    }
    return cfg.baseUrl;
  }

  return `${cfg.baseUrl}/audio/transcriptions`;
}

/**
 * Single Speech-to-Text adapter module.
 * Supports Hugging Face Inference API (e.g. Trelis/whisper-small-llm-lingo via
 * https://router.huggingface.co/hf-inference/models/<STT_MODEL>) and OpenAI-compatible
 * transcription endpoints, configured exclusively through backend environment variables.
 */
export class SttClient {
  public getStatus(): SttStatus {
    const cfg = loadSttConfig();
    const configured = Boolean(cfg.provider && cfg.apiKey && cfg.model);
    return {
      configured,
      provider: cfg.provider || 'unconfigured',
      model: cfg.model || '(set STT_MODEL in .env)',
      baseUrl: cfg.baseUrl,
      maxBytes: MAX_AUDIO_BYTES,
      supportedExtensions: Object.keys(AUDIO_MIME_BY_EXT),
    };
  }

  public isConfigured(): boolean {
    return this.getStatus().configured;
  }

  public async transcribeAudio(
    filename: string,
    buffer: Buffer,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ text: string; model: string; provider: string }> {
    const cfg = loadSttConfig();
    if (!cfg.provider || !cfg.apiKey || !cfg.model) {
      throw new SttProviderError(
        'Speech-to-text is not configured. Set STT_PROVIDER, STT_MODEL, and STT_API_KEY in backend .env.',
        503,
      );
    }

    const { contentType } = validateAudioFile(filename, buffer.length);
    const endpoint = buildSttEndpointUrl(cfg);

    const maxAttempts = 3;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

      try {
        let res: Response;
        if (cfg.provider === 'huggingface') {
          res = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfg.apiKey}`,
              'Content-Type': contentType,
              Accept: 'application/json',
            },
            body: new Uint8Array(buffer),
            signal: controller.signal,
          });
        } else {
          const form = new FormData();
          form.append('file', new Blob([new Uint8Array(buffer)], { type: contentType }), path.basename(filename));
          form.append('model', cfg.model);
          res = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfg.apiKey}`,
            },
            body: form,
            signal: controller.signal,
          });
        }
        clearTimeout(timer);

        if (res.status === 402 || res.status === 429) {
          throw new SttProviderError(
            `STT provider quota or rate limit exceeded (HTTP ${res.status}).`,
            res.status,
          );
        }

        // Hugging Face serverless cold-start returns 503 with estimated_time
        if (res.status === 503 && attempt < maxAttempts - 1) {
          let waitMs = 1500 * (attempt + 1);
          try {
            const body = (await res.json()) as { estimated_time?: number };
            if (typeof body.estimated_time === 'number') {
              waitMs = Math.min(8000, Math.max(1000, Math.round(body.estimated_time * 250)));
            }
          } catch {
            // ignore parse error
          }
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw new SttProviderError(
            `STT transcription failed (HTTP ${res.status}): ${errText.slice(0, 200)}`,
            res.status,
          );
        }

        const data = (await res.json()) as { text?: string };
        const text = (data.text || '').trim();
        if (!text) {
          throw new SttProviderError('STT provider returned an empty transcript.', 502);
        }

        return {
          text,
          model: cfg.model,
          provider: cfg.provider,
        };
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof SttProviderError && err.statusCode !== 503) {
          throw err;
        }
        lastError = err;
        if (attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
    }

    throw new SttProviderError(
      `STT transcription unavailable after ${maxAttempts} attempts: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
      503,
    );
  }
}

export const sttClient = new SttClient();
