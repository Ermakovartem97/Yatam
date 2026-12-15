export const partBytes=1000000;
export const unpackedLimit=120000000;
export async function checksum(content) {
  const bytes=new TextEncoder().encode(JSON.stringify(content));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
