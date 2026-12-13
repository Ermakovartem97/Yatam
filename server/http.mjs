export const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://avatars.githubusercontent.com; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
};

export function json(data, status = 200) {
  const text=JSON.stringify(data);
  if (text.length<900000) return new Response(text,{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
  return streamBytes(new TextEncoder().encode(text),{'Content-Type':'application/json; charset=utf-8'},status);
}

export function streamBytes(bytes,extra,status=200) {
  let offset=0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset>=bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset,offset+65536));
      offset+=65536;
    }
  }),{status,headers:{...headers,...extra}});
}
