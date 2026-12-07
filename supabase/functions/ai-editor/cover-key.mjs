// Shared deterministic identity for selection history and Storage deduplication.
export async function coverObjectPath(upstream,extension){
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(upstream)));
 return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')+'.'+extension;
}
