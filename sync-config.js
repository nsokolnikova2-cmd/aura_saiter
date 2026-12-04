// Only public settings belong here. Never use service_role or sb_secret_ keys.
// Fill BOTH Supabase values after running cloud/schema.sql in your own project.
// Empty values keep the existing Node / best-effort MQTT mode until setup is complete.
window.VOC_SYNC_CONFIG = {
  relayUrl: "",
  supabase: { url: "", publishableKey: "" }
};
