/**
 * HTTP server. Minimal but real: the pages of `services.http` are served over the kernel's TCP exchange, so
 * `httpGet` already crosses the network (routing, ACL/NAT hooks, firewalls) like any other connection.
 *
 * Next phase (owner: services): richer responses (headers, redirects, virtual hosts, access logs for the Linux
 * shell) and generic banners for `services.tcpListeners`.
 */
import type { SimModule } from '../hooks';
import type { AppPayload } from '../packets';
import type { HttpRequestData, HttpResponseData } from '../traffic';

function respond(status: number, reason: string, body: string): AppPayload {
  const data: HttpResponseData = { status, body };
  return { app: 'HTTP', info: `HTTP/1.1 ${status} ${reason}`, data, sizeBytes: 90 + body.length };
}

export const httpModule: SimModule = {
  id: 'http',
  reconcile(ctx, device) {
    const http = device.config.services.http;
    if (!http.enabled) return;
    ctx.listenTcp(device.id, http.port, 'http', {
      name: 'http',
      app: 'HTTP',
      onRequest: (req) => {
        const request = req.payload.data as Partial<HttpRequestData> | undefined;
        const path = typeof request?.path === 'string' ? request.path.split('?')[0] : '/';
        const pages = req.device.config.services.http.pages;
        const body = pages[path] ?? (path.endsWith('/') ? pages[`${path}index.html`] : undefined);
        if (body === undefined) return respond(404, 'Not Found', '<h1>404 Not Found</h1>');
        return respond(200, 'OK', body);
      },
    });
  },
};
