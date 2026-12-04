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

// vendor/portal-model.js
var require_portal_model = __commonJS({
  "vendor/portal-model.js"(exports, module) {
    (function(root, factory) {
      if (typeof module === "object" && module.exports) module.exports = factory();
      else root.VocPortal = factory();
    })(typeof globalThis !== "undefined" ? globalThis : exports, function() {
      "use strict";
      const defaults = [
        { id: "core-worlds", label: "\u0426\u0415\u041D\u0422\u0420\u0410\u041B\u042C\u041D\u042B\u0415 \u041C\u0418\u0420\u042B" },
        { id: "society", label: "\u041E\u0411\u0429\u0415\u0421\u0422\u0412\u041E" },
        { id: "army", label: "\u0410\u0420\u041C\u0418\u042F" },
        { id: "politics", label: "\u041F\u041E\u041B\u0418\u0422\u0418\u041A\u0410" },
        { id: "holonet", label: "\u0413\u041E\u041B\u041E\u041D\u0415\u0422" }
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
        if (!label || label.length > 80) throw new Error("\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0440\u0430\u0437\u0434\u0435\u043B\u0430: \u043E\u0442 1 \u0434\u043E 80 \u0441\u0438\u043C\u0432\u043E\u043B\u043E\u0432.");
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ["main", "archive"].includes(item.id)) throw new Error("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u0440\u0430\u0437\u0434\u0435\u043B\u0430.");
        const parentId = item.parentId || "";
        if (parentId && !list.some((s) => s.id === parentId)) throw new Error("\u0420\u043E\u0434\u0438\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0439 \u0440\u0430\u0437\u0434\u0435\u043B \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D.");
        if (descendants(state, item.id).has(parentId)) throw new Error("\u041D\u0435\u043B\u044C\u0437\u044F \u043F\u043E\u043C\u0435\u0441\u0442\u0438\u0442\u044C \u0440\u0430\u0437\u0434\u0435\u043B \u0432\u043D\u0443\u0442\u0440\u044C \u0441\u0430\u043C\u043E\u0433\u043E \u0441\u0435\u0431\u044F \u0438\u043B\u0438 \u0441\u0432\u043E\u0435\u0433\u043E \u043F\u043E\u0434\u0440\u0430\u0437\u0434\u0435\u043B\u0430.");
        if (list.some((s) => s.id !== item.id && s.parentId === parentId && s.label.toLowerCase() === label.toLowerCase())) throw new Error("\u0422\u0430\u043A\u043E\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0443\u0436\u0435 \u0435\u0441\u0442\u044C \u043D\u0430 \u044D\u0442\u043E\u043C \u0443\u0440\u043E\u0432\u043D\u0435.");
        const existing = list.find((s) => s.id === item.id);
        if (existing) Object.assign(existing, { label, parentId });
        else list.push({ id: item.id, label, parentId, mode: "section" });
        state.sectionsVersion = 1;
        state.navItems = [{ id: "main", label: "\u0413\u041B\u0410\u0412\u041D\u0410\u042F", mode: "featured" }, ...list.map(({ depth, ...s }) => s), { id: "archive", label: "\u0410\u0420\u0425\u0418\u0412", mode: "archive" }];
      }
      function removeSection(state, id, target) {
        const list = sections(state), removed = descendants(state, id);
        if (!list.some((s) => s.id === id)) throw new Error("\u0420\u0430\u0437\u0434\u0435\u043B \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D.");
        if (!list.some((s) => s.id === target) || removed.has(target)) throw new Error("\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0434\u0440\u0443\u0433\u043E\u0439 \u0440\u0430\u0437\u0434\u0435\u043B \u0434\u043B\u044F \u043F\u0435\u0440\u0435\u043D\u043E\u0441\u0430 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439.");
        for (const [key, art] of Object.entries(state.articles || {})) if (removed.has(sectionOf(state, { ...art, id: key }))) art.sectionId = target;
        state.sectionsVersion = 1;
        state.navItems = [{ id: "main", label: "\u0413\u041B\u0410\u0412\u041D\u0410\u042F", mode: "featured" }, ...list.filter((s) => !removed.has(s.id)).map(({ depth, ...s }) => s), { id: "archive", label: "\u0410\u0420\u0425\u0418\u0412", mode: "archive" }];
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

// scripts/discord-model-entry.mjs
var import_portal_model = __toESM(require_portal_model(), 1);
var discord_model_entry_default = import_portal_model.default;
export {
  discord_model_entry_default as default
};
