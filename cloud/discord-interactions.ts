// GENERATED: paste this entire file into Supabase Edge Functions index.ts. No secrets belong here.

// supabase/functions/discord-interactions/portal.mjs
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var require_portal_model = __commonJS({
  "vendor/portal-model.js"(exports, module) {
    (function(root, factory) {
      if (typeof module === "object" && module.exports) module.exports = factory();
      else root.VocPortal = factory();
    })(typeof globalThis !== "undefined" ? globalThis : exports, function() {
      "use strict";
      const defaults = [
        { id: "core-worlds", label: "ЦЕНТРАЛЬНЫЕ МИРЫ" },
        { id: "society", label: "ОБЩЕСТВО" },
        { id: "army", label: "АРМИЯ" },
        { id: "politics", label: "ПОЛИТИКА" },
        { id: "holonet", label: "ГОЛОНЕТ" }
      ];
      function sections(state) {
        const result = new Map(state.sectionsVersion === 1 ? [] : defaults.map((s) => [s.id, { ...s }]));
        for (const item of state.navItems || []) if (!["main", "archive"].includes(item.id) && typeof item.id === "string" && item.id) result.set(item.id, { ...item });
        const list = [...result.values()].map((item) => ({ ...item, parentId: item.parentId || "" }));
        const index = new Map(list.map((item) => [item.id, item]));
        for (const item of list) {
          let parent = item.parentId;
          const seen = /* @__PURE__ */ new Set([item.id]);
          while (parent) {
            if (!index.has(parent) || seen.has(parent)) {
              item.parentId = "";
              break;
            }
            seen.add(parent);
            parent = index.get(parent).parentId;
          }
        }
        const ordered = [];
        function visit(parentId, depth) {
          for (const item of list) if (item.parentId === parentId) {
            ordered.push({ ...item, depth });
            visit(item.id, depth + 1);
          }
        }
        visit("", 0);
        return ordered;
      }
      function descendants(state, id) {
        const list = sections(state), ids = /* @__PURE__ */ new Set([id]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const item of list) if (ids.has(item.parentId) && !ids.has(item.id)) {
            ids.add(item.id);
            changed = true;
          }
        }
        return ids;
      }
      function saveSection(state, item) {
        const list = sections(state);
        const label = String(item.label || "").trim();
        if (!label || label.length > 80) throw new Error("Название раздела: от 1 до 80 символов.");
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ["main", "archive"].includes(item.id)) throw new Error("Некорректный ID раздела.");
        const parentId = item.parentId || "";
        if (parentId && !list.some((s) => s.id === parentId)) throw new Error("Родительский раздел не найден.");
        if (descendants(state, item.id).has(parentId)) throw new Error("Нельзя поместить раздел внутрь самого себя или своего подраздела.");
        if (list.some((s) => s.id !== item.id && s.parentId === parentId && s.label.toLowerCase() === label.toLowerCase())) throw new Error("Такое название уже есть на этом уровне.");
        const existing = list.find((s) => s.id === item.id);
        if (existing) Object.assign(existing, { label, parentId });
        else list.push({ id: item.id, label, parentId, mode: "section" });
        state.sectionsVersion = 1;
        state.navItems = [{ id: "main", label: "ГЛАВНАЯ", mode: "featured" }, ...list.map(({ depth, ...s }) => s), { id: "archive", label: "АРХИВ", mode: "archive" }];
      }
      function removeSection(state, id, target) {
        const list = sections(state), removed = descendants(state, id);
        if (!list.some((s) => s.id === id)) throw new Error("Раздел не найден.");
        if (!list.some((s) => s.id === target) || removed.has(target)) throw new Error("Выберите другой раздел для переноса публикаций.");
        for (const [key, art] of Object.entries(state.articles || {})) if (removed.has(sectionOf(state, { ...art, id: key }))) art.sectionId = target;
        state.sectionsVersion = 1;
        state.navItems = [{ id: "main", label: "ГЛАВНАЯ", mode: "featured" }, ...list.filter((s) => !removed.has(s.id)).map(({ depth, ...s }) => s), { id: "archive", label: "АРХИВ", mode: "archive" }];
      }
      function sectionOf(state, article) {
        const list = sections(state);
        if (list.some((s) => s.id === article.sectionId)) return article.sectionId;
        const legacy = list.find((s) => s.articleId === article.id);
        if (legacy) return legacy.id;
        const category = String(article.categoryLine || "").toLowerCase();
        const rules = [["army", /арми|клон|вар\b/], ["politics", /полит|сенат/], ["holonet", /голонет/], ["core-worlds", /центральн/]];
        const match = rules.find(([id, re]) => list.some((s) => s.id === id) && re.test(category));
        return match ? match[0] : list.some((s) => s.id === "society") ? "society" : list[0]?.id || "";
      }
      function latest(state, sectionId) {
        const articles = state.articles || {};
        const order = [.../* @__PURE__ */ new Set([...state.postOrder || [], ...Object.keys(articles)])].filter((id) => articles[id]);
        const included = sectionId ? descendants(state, sectionId) : null;
        return order.map((id, index) => ({ id, index, at: Number(articles[id].createdAt) || 0 })).filter((item) => !included || included.has(sectionOf(state, { ...articles[item.id], id: item.id }))).sort((a, b) => b.at - a.at || a.index - b.index).map((item) => item.id);
      }
      function poll(state, article) {
        if (!article) return null;
        const fallback = state.poll || {};
        return article.issuePoll || { ...fallback, id: "poll-" + article.id, baseLeft: 0, baseRight: 0 };
      }
      function results(votes, voter) {
        const values = Object.values(votes || {});
        const left = values.filter((x) => x === "left").length, right = values.filter((x) => x === "right").length;
        const total = left + right;
        const leftPct = total ? Math.round(left / total * 100) : 0;
        return { left, right, total, leftPct, rightPct: total ? 100 - leftPct : 0, mine: votes?.[voter] || null };
      }
      return { sections, descendants, saveSection, removeSection, sectionOf, latest, poll, results };
    });
  }
});
var import_portal_model = __toESM(require_portal_model(), 1);
var discord_model_entry_default = import_portal_model.default;

// supabase/functions/discord-interactions/handler.mjs
var encoder = new TextEncoder();
var snowflake = (value) => typeof value === "string" && /^[0-9]{17,22}$/.test(value);
var json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
var hex = (value) => Uint8Array.from(value.match(/../g), (part) => parseInt(part, 16));
var plain = (value) => String(value || "").replace(/<[^>]*>/g, " ").replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, " ").replace(/\s+/g, " ").trim();
var discordText = (value) => plain(value).replace(/([\\`*_{}\[\]()<>#+.!|~])/g, "\\$1").replace(/@/g, "＠");
var message = (content) => ({ content: String(content).slice(0, 1950), allowed_mentions: { parse: [] } });
function createHandler(config, deps = {}) {
  const network = deps.fetch || fetch, clock = deps.now || Date.now, webcrypto = deps.crypto || crypto;
  let publicKey;
  async function rpc(name, body, privileged = false) {
    const key = privileged ? config.serviceKey : config.anonKey;
    const response = await network(config.supabaseUrl + "/rest/v1/rpc/" + name, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(12e3) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "CLOUD_ERROR");
    return data;
  }
  const site = () => {
    const url = new URL(config.siteUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("INVALID_SITE_URL");
    return url;
  };
  const postUrl = (id) => {
    const url = site();
    url.searchParams.set("post", id);
    return url.href;
  };
  async function execute(interaction) {
    const sub = interaction.data?.options?.[0];
    if (interaction.data?.name !== "holonet" || !sub || sub.type !== 1) return message("Неизвестная команда. Используйте /holonet.");
    const value = (name) => sub.options?.find((option) => option.name === name)?.value;
    const discordId = interaction.member?.user?.id || interaction.user?.id;
    if (!snowflake(discordId) || !snowflake(interaction.id)) return message("Не удалось подтвердить автора команды.");
    if (sub.name === "site") return message(`Сайт: ${site().href}
Встроенная версия: запустите Activity приложения из меню Discord. Входите своим аккаунтом сайта; привязка бота — через /holonet link.`);
    if (["link", "unlink", "send"].includes(sub.name)) {
      const input = sub.name === "link" ? value("code") : sub.name === "send" ? value("text") : "";
      if (typeof input !== "string" || sub.name === "link" && !/^[0-9a-f]{32}$/.test(input) || sub.name === "send" && (!input.trim() || Array.from(input).length > 800)) return message("Проверьте код или длину сообщения (1–800 символов).");
      await rpc("voc_discord_action", { p_discord_id: discordId, p_interaction_id: interaction.id, p_action: sub.name, p_value: input }, true);
      return message(sub.name === "link" ? "Аккаунт привязан. Теперь /holonet send отправляет сообщения от вашего профиля сайта." : sub.name === "unlink" ? "Привязка удалена." : "Сообщение подтверждено облаком и добавлено в общий чат сайта.");
    }
    const snapshot = await rpc("voc_snapshot", { p_since: -1 }), state = snapshot.state || {};
    if (sub.name === "sections") return message("Разделы (ID после тире):\n" + discord_model_entry_default.sections(state).slice(0, 30).map((item) => "  ".repeat(Math.min(item.depth, 4)) + discordText(item.label) + " — " + discordText(item.id)).join("\n"));
    if (sub.name === "news") {
      const section = value("section");
      if (section && !discord_model_entry_default.sections(state).some((item) => item.id === section)) return message("Раздел не найден. Посмотрите /holonet sections.");
      const posts = discord_model_entry_default.latest(state, section).slice(0, 5);
      return message(posts.length ? posts.map((id) => `${discordText(state.articles[id].title).slice(0, 160)}
ID: ${discordText(id)}
${postUrl(id)}`).join("\n\n") : "В этом разделе пока нет публикаций.");
    }
    if (sub.name === "post") {
      const id = value("id"), article = Object.hasOwn(state.articles || {}, id) ? state.articles[id] : null;
      if (!article) return message("Публикация не найдена.");
      const body = article.lead || article.summary || article.subtitle || article.blocks?.filter((block) => ["text", "paragraph"].includes(block.type)).map((block) => block.text || block.content || "").join(" ") || "";
      return message(`${discordText(article.title).slice(0, 220)}

${discordText(body).slice(0, 1300)}

Полная публикация и медиа: ${postUrl(id)}`);
    }
    if (sub.name === "chat") {
      const chat = (snapshot.chat || []).slice(-8);
      return message(chat.length ? chat.map((item) => `${discordText(item.author).slice(0, 60)}: ${discordText(item.text).slice(0, 150)}`).join("\n") : "Общий чат пока пуст. Отправка: /holonet send.");
    }
    return message("Неизвестная команда.");
  }
  async function finish(interaction) {
    let result;
    try {
      result = await execute(interaction);
    } catch (error) {
      const known = { INVALID_DISCORD_CODE: "Код неверный, истёк или уже использован. Создайте новый в своём профиле сайта.", DISCORD_ALREADY_LINKED: "Аккаунт уже привязан. Сначала удалите старую привязку в профиле сайта или /holonet unlink.", DISCORD_LINK_REQUIRED: "Сначала привяжите аккаунт: создайте код в профиле сайта и выполните /holonet link.", DISCORD_RATE_LIMIT: "Слишком часто. Подождите 3 секунды.", BANNED: "Отправка запрещена модерацией сайта.", INVALID_MESSAGE: "Сообщение должно содержать от 1 до 800 символов." };
      const key = Object.keys(known).find((key2) => String(error.message).includes(key2));
      result = message(key ? known[key] : "Облако не подтвердило действие. Повторите позже. При отправке используйте /holonet chat, чтобы проверить результат.");
    }
    const response = await network(`https://discord.com/api/v10/webhooks/${config.applicationId}/${interaction.token}/messages/@original`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(result), signal: AbortSignal.timeout(12e3) });
    if (!response.ok) throw new Error("DISCORD_REPLY_FAILED");
  }
  return async function handle(request, context) {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (!/^[0-9a-f]{64}$/i.test(config.publicKey || "") || !snowflake(config.applicationId) || !snowflake(config.guildId) || !config.supabaseUrl || !config.anonKey || !config.serviceKey) return new Response("Discord app is not configured", { status: 503 });
    const stamp = request.headers.get("x-signature-timestamp") || "", signature = request.headers.get("x-signature-ed25519") || "";
    if (!/^[0-9]{10,12}$/.test(stamp) || Math.abs(clock() - Number(stamp) * 1e3) > 3e5 || !/^[0-9a-f]{128}$/i.test(signature)) return new Response("Invalid signature", { status: 401 });
    if (Number(request.headers.get("content-length")) > 32768) return new Response("Too large", { status: 413 });
    const reader = request.body?.getReader();
    if (!reader) return new Response("Invalid body", { status: 400 });
    const chunks = [];
    let size = 0;
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32768) {
        await reader.cancel();
        return new Response("Too large", { status: 413 });
      }
      chunks.push(value);
    }
    const raw = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      raw.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const payload = new Uint8Array(encoder.encode(stamp).length + raw.length);
    payload.set(encoder.encode(stamp));
    payload.set(raw, encoder.encode(stamp).length);
    try {
      publicKey = publicKey || await webcrypto.subtle.importKey("raw", hex(config.publicKey), "Ed25519", false, ["verify"]);
      if (!await webcrypto.subtle.verify("Ed25519", publicKey, hex(signature), payload)) return new Response("Invalid signature", { status: 401 });
    } catch (_) {
      return new Response("Invalid signature", { status: 401 });
    }
    let interaction;
    try {
      interaction = JSON.parse(new TextDecoder().decode(raw));
    } catch (_) {
      return new Response("Invalid JSON", { status: 400 });
    }
    if (interaction.application_id !== config.applicationId) return new Response("Wrong application", { status: 403 });
    if (interaction.type === 1) return json({ type: 1 });
    if (interaction.guild_id !== config.guildId) return json({ type: 4, data: { ...message("Команды доступны только на настроенном сервере сообщества."), flags: 64 } });
    if (interaction.type !== 2 || typeof interaction.token !== "string" || !/^[A-Za-z0-9._-]{1,2048}$/.test(interaction.token)) return new Response("Unsupported interaction", { status: 400 });
    if (!context?.waitUntil) return new Response("Background execution unavailable", { status: 503 });
    context.waitUntil(finish(interaction).catch(() => {
    }));
    return json({ type: 5, data: { flags: 64 } });
  };
}

// supabase/functions/discord-interactions/index.ts
var handler = createHandler({
  publicKey: Deno.env.get("DISCORD_PUBLIC_KEY"),
  applicationId: Deno.env.get("DISCORD_APPLICATION_ID"),
  guildId: Deno.env.get("DISCORD_GUILD_ID"),
  supabaseUrl: Deno.env.get("SUPABASE_URL"),
  anonKey: Deno.env.get("SUPABASE_ANON_KEY"),
  serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  siteUrl: Deno.env.get("VOC_SITE_URL")
});
Deno.serve((request) => handler(request, { waitUntil: (task) => EdgeRuntime.waitUntil(task) }));
