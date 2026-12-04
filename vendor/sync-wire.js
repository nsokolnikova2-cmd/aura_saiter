/* Small dependency-free MQTT wire framing. Shared by browser and regression tests. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VocSyncWire = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  function digest(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16);
  }
  function encode(text) {
    return typeof Buffer !== "undefined" ? Buffer.from(text, "utf8").toString("base64") : btoa(unescape(encodeURIComponent(text)));
  }
  function decode(text) {
    return typeof Buffer !== "undefined" ? Buffer.from(text, "base64").toString("utf8") : decodeURIComponent(escape(atob(text)));
  }
  function frame(packet) {
    const raw = JSON.stringify(packet);
    const data = encode(raw);
    const checksum = digest(raw);
    const transferId = checksum + "_" + data.length;
    const total = Math.ceil(data.length / 5000);
    if (data.length > 24 * 1024 * 1024) throw new Error("Sync packet exceeds 18 MiB");
    return Array.from({ length: total }, (_, idx) => JSON.stringify({
      type: "wire_chunk", transferId, checksum, total, idx,
      chunk: data.slice(idx * 5000, (idx + 1) * 5000)
    }));
  }
  function receiver() {
    const pending = new Map();
    return {
      push(packet) {
        const now = Date.now();
        for (const [key, entry] of pending) if (now - entry.at > 60000) pending.delete(key);
        if (!packet || packet.type !== "wire_chunk") return packet;
        const { transferId, checksum, total, idx, chunk } = packet;
        if (typeof transferId !== "string" || typeof checksum !== "string" ||
            !Number.isInteger(total) || total < 1 || total > 5100 ||
            !Number.isInteger(idx) || idx < 0 || idx >= total ||
            typeof chunk !== "string" || chunk.length > 5000) return null;
        let entry = pending.get(transferId);
        if (!entry) {
          if (pending.size >= 8) pending.delete(pending.keys().next().value);
          entry = { at: now, total, checksum, parts: new Map() };
          pending.set(transferId, entry);
        }
        if (entry.total !== total || entry.checksum !== checksum) return null;
        entry.parts.set(idx, chunk);
        if (entry.parts.size !== total) return null;
        pending.delete(transferId);
        try {
          const raw = decode(Array.from({ length: total }, (_, i) => entry.parts.get(i)).join(""));
          return digest(raw) === checksum ? JSON.parse(raw) : null;
        } catch (_) { return null; }
      }
    };
  }
  return { frame, receiver, digest };
});
