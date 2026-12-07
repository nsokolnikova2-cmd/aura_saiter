// supabase/functions/ai-cover-check/handler.mjs
var FILE = "File:Insider34-Coruscant.png";
var CDN = "static.wikia.nocookie.net";
var OFFICIAL = "https://lumiere-a.akamaihd.net/v1/images/coruscant-main_d2fad5f2.jpeg?region=245%2C0%2C1430%2C804&width=1280";
function safeImage(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname === CDN && !u.port && !u.username && !u.password && /^\/starwars\/images\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.(jpe?g|png|webp)\/revision\/latest(?:\/scale-to-width-down\/\d{2,4})?$/i.test(u.pathname) && !/%(?:00|0a|0d|2f|5c)/i.test(u.pathname) && [...u.searchParams].every(([k, v]) => k === "cb" && /^\d{1,20}$/.test(v)) && !u.hash ? u : null;
  } catch (_) {
    return null;
  }
}
async function readBounded(response, max) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("empty_body");
  let size = 0;
  const chunks = [];
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw Error("size_limit");
      chunks.push(value);
    }
  } finally {
    try {
      await reader.cancel();
    } catch (_) {
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
function transportReason(error) {
  return error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "network_error";
}
function createCoverCheck(config, { network = fetch } = {}) {
  const base = new URL(config.supabaseUrl).origin;
  if (!base.startsWith("https://")) throw Error("HTTPS_REQUIRED");
  const json = (value, status = 200) => Response.json(value, { status, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization,apikey,content-type", "Access-Control-Allow-Methods": "POST,OPTIONS", "Cache-Control": "no-store" } });
  async function probe(value) {
    const u = config.checkOfficial && value === OFFICIAL ? new URL(OFFICIAL) : safeImage(value);
    if (!u) return { result: "unsafe_url_rejected" };
    try {
      const response = await network(u.href, { redirect: "manual", signal: AbortSignal.timeout(8e3), headers: { Accept: "image/jpeg,image/png,image/webp", "User-Agent": "VoiceOfCoruscant/1.0 editorial cover cache" } });
      const report = { http: response.status, type: (response.headers.get("content-type") || "").split(";")[0].slice(0, 80), declaredBytes: response.headers.get("content-length") };
      if (response.status >= 300 && response.status < 400) {
        let target = null;
        try {
          target = new URL(response.headers.get("location"), u);
        } catch (_) {
        }
        report.result = "redirect";
        report.redirectToSameAllowedCdn = Boolean(target && safeImage(target.href));
        await response.body?.cancel();
        return report;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return { ...report, result: "http_error" };
      }
      if (!["image/jpeg", "image/png", "image/webp"].includes(report.type)) {
        await response.body?.cancel();
        return { ...report, result: "unexpected_content_type" };
      }
      if (Number(report.declaredBytes) > 2097152) {
        await response.body?.cancel();
        return { ...report, result: "over_2_mib" };
      }
      let bytes;
      try {
        bytes = await readBounded(response, 2097152);
      } catch (error) {
        return { ...report, result: error.message === "size_limit" ? "over_2_mib" : transportReason(error) };
      }
      const png = bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
      const jpg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      const webp = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
      return { ...report, bytes: bytes.length, result: report.type === "image/png" && png || report.type === "image/jpeg" && jpg || report.type === "image/webp" && webp ? "raster_ok" : "signature_mismatch" };
    } catch (error) {
      return { result: transportReason(error) };
    }
  }
  return async (request) => {
    if (request.method === "OPTIONS") return json({ ok: true });
    if (request.method !== "POST") return json({ error: "POST required" }, 405);
    const token = request.headers.get("authorization") || "";
    if (!/^Bearer \S{10,8192}$/.test(token)) return json({ error: "Staff authorization required" }, 403);
    try {
      if (!config.serviceKey || token !== "Bearer " + config.serviceKey) {
        const headers = { apikey: config.anonKey, Authorization: token };
        const user = await network(base + "/auth/v1/user", { headers, redirect: "error", signal: AbortSignal.timeout(8e3) });
        if (!user.ok) {
          await user.body?.cancel();
          return json({ error: "Staff authorization required" }, 403);
        }
        const identity = JSON.parse(new TextDecoder().decode(await readBounded(user, 5e4)));
        if (!/^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(identity.id || "")) return json({ error: "Staff authorization required" }, 403);
        const access = await network(base + "/rest/v1/rpc/voc_access_me", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}", redirect: "error", signal: AbortSignal.timeout(8e3) });
        if (!access.ok) {
          await access.body?.cancel();
          return json({ error: "Staff authorization required" }, 403);
        }
        const role = JSON.parse(new TextDecoder().decode(await readBounded(access, 1e4)));
        if (!["owner", "deputy", "editor"].includes(role.accessRole)) return json({ error: "Staff authorization required" }, 403);
      }
    } catch (_) {
      return json({ error: "Authorization check unavailable" }, 503);
    }
    const api = new URL("https://starwars.fandom.com/api.php");
    api.search = new URLSearchParams({ action: "query", format: "json", titles: FILE, prop: "imageinfo", iiprop: "url|size|mime", iiurlwidth: "1280" }).toString();
    try {
      const response = await network(api.href, { redirect: "error", signal: AbortSignal.timeout(8e3), headers: { Accept: "application/json", "User-Agent": "VoiceOfCoruscant/1.0 editorial image search" } });
      if (!response.ok) {
        await response.body?.cancel();
        return json({ stage: "wiki_api", http: response.status });
      }
      const data = JSON.parse(new TextDecoder().decode(await readBounded(response, 5e5)));
      const info = Object.values(data.query?.pages || {}).find((p) => p.imageinfo?.[0])?.imageinfo[0];
      if (!info) return json({ stage: "wiki_api", result: "no_image" });
      const original = safeImage(info.thumburl || info.url);
      if (!original) return json({ stage: "wiki_api", result: "unsafe_url_rejected" });
      const normalized = new URL(original);
      normalized.search = "";
      normalized.pathname = normalized.pathname.replace(/\/scale-to-width-down\/\d{2,4}$/, "") + "/scale-to-width-down/1280";
      const [apiUrl, currentLoaderUrl, officialCdn] = await Promise.all([probe(original.href), probe(normalized.href), config.checkOfficial ? probe(OFFICIAL) : null]);
      return json({ diagnostic: "cover-check-v1", file: FILE, apiMime: String(info.mime || "").slice(0, 80), apiUrl, currentLoaderUrl, ...officialCdn ? { officialCdn } : {}, changesMade: false });
    } catch (error) {
      return json({ stage: "wiki_api", result: transportReason(error), changesMade: false });
    }
  };
}

// supabase/functions/ai-cover-check/index.ts
var handler = createCoverCheck({
  checkOfficial: true,
  supabaseUrl: Deno.env.get("SUPABASE_URL"),
  anonKey: Deno.env.get("SUPABASE_ANON_KEY"),
  serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
});
Deno.serve(handler);
