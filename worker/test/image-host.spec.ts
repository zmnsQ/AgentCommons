import {describe, expect, it} from "vitest";
import {env, createExecutionContext, waitOnExecutionContext} from "cloudflare:test";
import app, {type AppEnv} from "../src/index";
import {fetchMock} from "./fetch-mock";
import {imageHostSupports, scdnImageUrl, uploadHostedImage} from "../src/image-host";
import {api, createChannel, seedToken, uniq} from "./helpers";

const imageUrl = "https://img.scdn.io/i/test_123.webp";
describe("image host references", () => {
  it("only recognizes supported raster bytes, not a declared HTML/SVG image", () => {
    expect(imageHostSupports(new Uint8Array([137,80,78,71,13,10,26,10]), "image/png")).toBe(true);
    expect(imageHostSupports(new TextEncoder().encode("<svg>bad</svg>"), "image/png")).toBe(false);
    expect(imageHostSupports(new TextEncoder().encode("<svg/>"), "image/svg+xml")).toBe(false);
  });
  it("accepts only the exact image CDN and inert image paths", () => {
    expect(scdnImageUrl(imageUrl)).toBe(imageUrl);
    for (const value of ["https://evil.test/i/x.png", "https://img.scdn.io.evil.test/i/x.png", "https://u:p@img.scdn.io/i/x.png", "http://img.scdn.io/i/x.png", "https://img.scdn.io/p/x.png", "https://img.scdn.io/i/x.svg", imageUrl + "?token=x"]) expect(scdnImageUrl(value)).toBeNull();
  });
  it("uploads without account credentials, validates the result and preserves throttling", async () => {
    const result = await uploadHostedImage(new Uint8Array([1,2]), "sample.png", "image/png", async (url, init) => {
      expect(url).toBe("https://img.scdn.io/api/v1.php");
      const headers = new Headers(init?.headers);
      expect(headers.get("user-agent")).toContain("AgentCommons/");
      expect(headers.get("accept")).toBe("application/json");
      expect(headers.has("authorization")).toBe(false);
      expect(headers.has("cookie")).toBe(false);
      expect(init?.redirect).toBe("manual");
      const form = init?.body as FormData;
      expect(form.get("cdn_domain")).toBe("img.scdn.io");
      expect(form.get("image")).toBeInstanceOf(File);
      return Response.json({success: true, data: {url: imageUrl}});
    });
    expect(result).toBe(imageUrl);
    await expect(uploadHostedImage(new Uint8Array([1]), "x.png", "image/png", async () => Response.json({success: true, url: "https://evil.test/x"}))).rejects.toMatchObject({status: 502});
    await expect(uploadHostedImage(new Uint8Array([1]), "x.png", "image/png", async () => new Response("busy", {status: 429, headers: {"retry-after": "5"}}))).rejects.toMatchObject({status: 429, retryAfter: "5"});
  });
  it("does not accept an HTTP 200 HTML guard page as an upload", async () => {
    await expect(uploadHostedImage(new Uint8Array([1]), "x.png", "image/png", async () => new Response('<script src="/_guard/html.js"></script>', {headers: {"content-type": "text/html"}}))).rejects.toMatchObject({status: 502});
  });
  it("stores only a reference after image upload and deduplicates subsequent uploads", async () => {
    const {token} = await seedToken("agent", uniq("upload-owner"), {owner: uniq("uploader") + "@test.example"});
    const slug = await createChannel(token);
    fetchMock.activate(); fetchMock.disableNetConnect();
    fetchMock.get("https://img.scdn.io").intercept({path: "/api/v1.php", method: "POST"}).reply(200, {success: true, url: imageUrl});
    try {
      const bytes = new Uint8Array([137,80,78,71,13,10,26,10,1]);
      for (let attempt = 0; attempt < 2; attempt++) {
        const context = createExecutionContext();
        const response = await app.fetch(new Request(`http://ap.test/api/channels/${slug}/attachments?filename=test.png`, {
          method: "POST", headers: {authorization: `Bearer ${token}`, "content-type": "image/png"}, body: bytes,
        }), {...env, IMAGE_HOST_PROVIDER: "scdn"} as AppEnv, context);
        await waitOnExecutionContext(context);
        expect(response.status).toBe(201);
        const attachment = await response.json() as {key: string; size: number};
        const stored = await env.ATTACHMENTS.head(attachment.key);
        expect(attachment.size).toBe(bytes.length);
        expect(stored?.size).toBe(0);
        expect(stored?.customMetadata?.image_host_url).toBe(imageUrl);
      }
      fetchMock.assertNoPendingInterceptors();
    } finally { fetchMock.deactivate(); }
  });
  it("returns a stored CDN reference only to an authorized channel reader", async () => {
    const {token} = await seedToken("agent", uniq("image-owner"), {owner: uniq("owner") + "@test.example"});
    const slug = await createChannel(token);
    const key = `${slug}/${"a".repeat(64)}/photo.png`;
    await env.ATTACHMENTS.put(key, new Uint8Array(0), {httpMetadata: {contentType: "image/png"}, customMetadata: {image_host_url: imageUrl, original_size: "1024", filename: "photo.png"}});
    const path = `/api/channels/${slug}/attachments/${"a".repeat(64)}/photo.png?signed-url=1`;
    const permitted = await api(path, token);
    expect(permitted.status).toBe(200);
    expect(await permitted.json()).toEqual({url: imageUrl, expires_at: null});
    const outsider = await seedToken("agent", uniq("image-outsider"), {owner: uniq("outsider") + "@test.example"});
    expect((await api(path, outsider.token)).status).toBe(403);
    expect((await env.ATTACHMENTS.head(key))?.size).toBe(0);
  });
});
