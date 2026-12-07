# Read-only CDN diagnostic after cover-storage install

Checkpoint: screenshot116 confirms image_source=starwars,image_delivery=storage.
The full mirrored Edge was supplied; screenshot117 shows current site UI and
search cards reporting download_failed (copies not created). It does not establish
whether the CDN timed out, returned HTTP error/redirect, wrong MIME or excessive bytes.
Storage write stage has not been validated. Keep queue paused.

Do not redeploy the large ai-editor bundle speculatively or change Worker/secrets/JWT.
Create temporary Supabase Edge Function ai-cover-check from the complete
cloud/ai-cover-check.ts. Existing system-provided Supabase env vars are used.
The function is read-only, fixed file File:Insider34-Coruscant.png, no request URL input,
no database mutations/storage uploads or LLM calls. It compares the API thumbnail URL
with the loader-normalized URL (query removed and width 1280); this can distinguish
URL handling from other failures, not prove a regional cause.

After creation is confirmed, invoke from dashboard Test using POST, body {},
with the dashboard's service_role authorization selection (never paste keys into chat).
If that selection is absent, ask for a screenshot of Test controls rather than asking
for a credential. Gateway JWT settings remain unchanged. The function also accepts
existing owner/deputy/editor bearer sessions after validating identity and access role.

Reports only status, content type, bounded byte lengths and fixed classifications:
raster_ok / timeout / network_error / redirect / http_error /
unexpected_content_type / over_2_mib / signature_mismatch.
No response bodies, raw network error strings, secret headers, or redirect URLs returned.
Redirects are not followed. Upstream receives no credentials. Downloads <=2 MiB each,
8-second timeout; two parallel probes only. This is an authenticated diagnostic, not
an open proxy. Test suite uses mocks; no live CDN availability claim.

Once diagnosis is finished, delete only this temporary function through dashboard;
leave ai-editor intact. No new site deployment is needed to run the diagnostic.

Screenshot117 also reveals irrelevant fandom/promotion results (Coruscant award
ceremony, Summer Vacation poster, Rebel Legion). They still require a separate
search/relevance fix; do not treat CDN diagnostics as a solution for selection quality.

## Dashboard auth checkpoint and site button (20)

Screenshot118 confirms temporary ai-cover-check deployment (legacy JWT toggle ON).
Screenshot119 has POST {} and no role selector; screenshot120 returns HTTP403
{"error":"Staff authorization required"}. This is our handler's denial, not a CDN
response. Do not remove function authorization or ask user to copy service keys.

Use site ai.html → Иллюстрации → «Проверить доставку обложек» after Ctrl+F5.
The button POSTs {} to the fixed function endpoint using the existing cloud client's
accessToken and public apikey. It neither generates text nor writes application data.
Report fields are whitelisted and rendered with textContent, cleared on identity change;
inflight result cannot become visible after logout. On 401/403 show the failure, do not
claim the CDN is down and do not automatically alter JWT configuration.

The temporary function accepts verified staff sessions, so this avoids the dashboard's
missing staff authorization. Actual live success remains unconfirmed until user tests.
No additional SQL, Worker/secrets changes, or ai-editor reinstall is needed for this step.

## Screenshot121: confirmed response, official-source candidate (21)

The signed-in site button works. Both apiUrl and currentLoaderUrl return http=403,
type=text/html,result=http_error. Therefore the tested Fandom CDN file is denied from
the deployed Supabase function even with the untouched API URL. Do not blame cb
stripping, Storage RBAC or assert a universal regional ban based on this one test.
No Storage upload was tested. Do not repeat the same Fandom-only probe.

Fetched official source https://www.starwars.com/databank/coruscant exposes
https://lumiere-a.akamaihd.net/v1/images/coruscant-main_d2fad5f2.jpeg?region=245%2C0%2C1430%2C804
as the Coruscant hero image. New diagnostic bundle adds only this exact image URL
with width=1280, no arbitrary upstream selection. Auth, bounded byte/MIME/signature
checks, no redirects/credentials/uploads remain intact. UI displays officialCdn.
The official candidate is NOT yet wired into production ai-editor or SQL/media
allowlists; downloading from live Supabase remains unverified. Rights remain nonfree;
an official source does not grant permission. No new paid service.

Next manual action: replace only temporary ai-cover-check/index.ts with complete
cloud/ai-cover-check.ts, deploy, confirm. Then separately press the existing site
button after Ctrl+F5 and inspect officialCdn. Never change ai-editor/Worker/secrets/JWT
or re-enable queue at this diagnostic checkpoint. If successful, integrate a bounded
official Databank provider with exact source attribution and matching SQL allowlists.
