import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { err, getConfig, ok, toToolError } from '@metaplex-agent/shared';

/**
 * Hostnames the agent is allowed to pull source from. Restricting to GitHub's
 * public surface area gives us a narrow, well-understood attack surface and
 * eliminates SSRF risk against internal services on the agent host.
 */
const ALLOWED_HOSTS = new Set([
  'github.com',
  'raw.githubusercontent.com',
  'gist.github.com',
  'gist.githubusercontent.com',
]);

const PER_FILE_BYTE_LIMIT = 256 * 1024;
const MAX_FILES = 20;

/** Convert a `https://github.com/.../blob/...` URL to its raw equivalent. */
function toRawGitHub(url: URL): URL {
  if (url.hostname !== 'github.com') return url;
  const parts = url.pathname.split('/').filter(Boolean);
  // /<owner>/<repo>/blob/<ref>/<path...>
  if (parts.length < 5 || parts[2] !== 'blob') return url;
  const [owner, repo, , ref, ...rest] = parts;
  const raw = new URL(
    `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest.join('/')}`,
  );
  return raw;
}

interface FetchedFile {
  url: string;
  bytes: number;
  truncated: boolean;
  content: string;
}

async function fetchOne(rawUrl: string): Promise<FetchedFile> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Only https:// URLs are allowed (got ${parsed.protocol})`);
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Host not allowed: ${parsed.hostname}. Allowed hosts: ${[...ALLOWED_HOSTS].join(', ')}.`,
    );
  }

  const target = toRawGitHub(parsed);

  const response = await fetch(target.toString(), {
    redirect: 'follow',
    headers: { 'user-agent': 'solana-code-review-agent' },
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} fetching ${target.toString()}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    const truncated = text.length > PER_FILE_BYTE_LIMIT;
    return {
      url: target.toString(),
      bytes: Math.min(text.length, PER_FILE_BYTE_LIMIT),
      truncated,
      content: truncated ? text.slice(0, PER_FILE_BYTE_LIMIT) : text,
    };
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  let truncated = false;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    received += value.byteLength;
    if (received > PER_FILE_BYTE_LIMIT) {
      const overshoot = received - PER_FILE_BYTE_LIMIT;
      chunks.push(value.slice(0, value.byteLength - overshoot));
      truncated = true;
      try {
        await reader.cancel();
      } catch {
        // best-effort
      }
      break;
    }
    chunks.push(value);
  }

  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return {
    url: target.toString(),
    bytes: buf.byteLength,
    truncated,
    content: buf.toString('utf8'),
  };
}

export const fetchProgramSource = createTool({
  id: 'fetch-program-source',
  description:
    'Fetch Solana program source files from GitHub for review. Accepts an array of HTTPS URLs pointing to github.com (blob URLs are auto-rewritten to raw), raw.githubusercontent.com, or gist.github.com. Returns the file contents (UTF-8). Per-file cap 256KB, total cap configurable via REVIEW_MAX_SOURCE_BYTES, max 20 files per call. The user does NOT need to have paid yet — fetching is free; payment is required before submit-code-review.',
  inputSchema: z.object({
    urls: z
      .array(z.string().url())
      .min(1)
      .max(MAX_FILES)
      .describe('1-20 HTTPS URLs to source files (Rust/TS/etc.) on GitHub.'),
  }),
  outputSchema: z.object({
    status: z.string().optional(),
    code: z.string().optional(),
    files: z
      .array(
        z.object({
          url: z.string(),
          bytes: z.number(),
          truncated: z.boolean(),
          content: z.string(),
        }),
      )
      .optional(),
    totalBytes: z.number().optional(),
    skipped: z.array(z.object({ url: z.string(), reason: z.string() })).optional(),
    message: z.string().optional(),
  }),
  execute: async ({ urls }) => {
    try {
      const config = getConfig();
      const totalBudget = config.REVIEW_MAX_SOURCE_BYTES;

      const files: FetchedFile[] = [];
      const skipped: { url: string; reason: string }[] = [];
      let total = 0;

      for (const url of urls) {
        if (total >= totalBudget) {
          skipped.push({ url, reason: 'Total source byte budget exhausted.' });
          continue;
        }
        try {
          const file = await fetchOne(url);
          if (total + file.bytes > totalBudget) {
            const remaining = Math.max(0, totalBudget - total);
            const trimmed = file.content.slice(0, remaining);
            files.push({
              url: file.url,
              bytes: trimmed.length,
              truncated: true,
              content: trimmed,
            });
            total += trimmed.length;
          } else {
            files.push(file);
            total += file.bytes;
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          skipped.push({ url, reason: msg });
        }
      }

      if (files.length === 0) {
        return err(
          'INVALID_INPUT',
          `No files could be fetched. Skipped: ${skipped
            .map((s) => `${s.url} (${s.reason})`)
            .join('; ')}`,
        );
      }

      return ok({
        files,
        totalBytes: total,
        skipped,
        message: `Fetched ${files.length} file(s), ${total} bytes total${skipped.length ? `; skipped ${skipped.length}` : ''}.`,
      });
    } catch (error) {
      console.error('[fetch-program-source]', error);
      const { code, message } = toToolError(error);
      return err(code, `Failed to fetch program source: ${message}`);
    }
  },
});
