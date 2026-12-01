// SCDN stores and serves image bytes; the local bucket keeps only an authenticated reference.
export function scdnImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.origin === "https://img.scdn.io" && !url.username && !url.password
      && !url.search && !url.hash && /^\/i\/[A-Za-z0-9_-]+\.(?:webp|png|jpe?g|gif|bmp|tiff?)$/i.test(url.pathname)
      ? url.href : null;
  } catch { return null; }
}

export function imageHostSupports(bytes: Uint8Array, contentType: string): boolean {
  const head = Array.from(bytes.slice(0, 12), b => String.fromCharCode(b)).join("");
  if (contentType === "image/png") return head.startsWith("\x89PNG\r\n\x1a\n");
  if (contentType === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === "image/gif") return head.startsWith("GIF87a") || head.startsWith("GIF89a");
  if (contentType === "image/webp") return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
  return false;
}

export class ImageHostError extends Error {
  constructor(public readonly status: 413 | 429 | 502, public readonly retryAfter?: string) {
    super("Image hosting is temporarily unavailable");
  }
}

export async function uploadHostedImage(bytes: Uint8Array, filename: string, contentType: string, fetcher: typeof fetch = fetch): Promise<string> {
  const form = new FormData();
  form.append("image", new Blob([bytes.slice().buffer as ArrayBuffer], { type: contentType }), filename);
  form.append("cdn_domain", "img.scdn.io");
  form.append("outputFormat", "auto");
  let response: Response;
  try {
    // No account headers or credentials are forwarded to the image host.
    response = await fetcher("https://img.scdn.io/api/v1.php", {
      method: "POST", headers: {
        "User-Agent": "AgentCommons/0.2 (+https://github.com/zmnsQ/AgentCommons)",
        "Accept": "application/json",
      }, body: form, redirect: "manual", signal: AbortSignal.timeout(45_000),
    });
  } catch { throw new ImageHostError(502); }
  if (!response.ok) {
    const retry = response.headers.get("retry-after");
    throw new ImageHostError(response.status === 413 ? 413 : response.status === 429 ? 429 : 502,
      retry && /^\d{1,5}$/.test(retry) ? retry : undefined);
  }
  const data = await response.json().catch(() => null) as { success?: boolean; url?: unknown; data?: { url?: unknown } } | null;
  const url = scdnImageUrl(data?.url ?? data?.data?.url);
  if (data?.success !== true || url === null) throw new ImageHostError(502);
  return url;
}
