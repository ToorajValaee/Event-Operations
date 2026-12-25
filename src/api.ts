export function apiFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const target = new URL(input instanceof Request ? input.url : input.toString(), window.location.origin);
  const token = localStorage.getItem('event_ops_token');
  // Never attach our bearer token to an external URL.
  if (token && target.origin === window.location.origin) headers.set('Authorization','Bearer '+token);
  return globalThis.fetch(input,{...init,headers});
}

export async function downloadDocument(url: string, name: string) {
  try {
    const target = new URL(url,window.location.origin);
    if (!['http:','https:'].includes(target.protocol)) throw new Error('آدرس فایل نامعتبر است');
    if (target.origin !== window.location.origin) {
      // Legacy external document URLs are opened without sending credentials.
      window.open(target.href,'_blank','noopener,noreferrer');
      return;
    }
    const response = await apiFetch(target);
    if (!response.ok) throw new Error('خطا در دریافت فایل');
    const blob = URL.createObjectURL(await response.blob());
    const a = document.createElement('a');
    a.href=blob; a.download=name; a.click();
    setTimeout(()=>URL.revokeObjectURL(blob),1000);
  } catch (error) {
    alert((error as Error).message);
  }
}
