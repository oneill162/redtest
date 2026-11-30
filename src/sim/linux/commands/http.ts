/** curl and wget (HTTP only, through `sim.httpGet`). */
import { isValidIpv4 } from '@/lib/ipv4';
import type { HttpResult } from '../../api';
import { strftime, wallClock } from '../identity';
import { getFilesystemPort, registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { resolveTarget } from './ping';
import { badOption, knownHostNames, parseOpts } from './util';

const REASONS: Record<number, string> = { 200: 'OK', 201: 'Created', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable' };

interface Url {
  scheme: 'http' | 'https';
  host: string;
  port: number;
  path: string;
  text: string;
}

function parseUrl(text: string): Url | undefined {
  const m = /^(?:(https?):\/\/)?([^/:?#]+)(?::(\d+))?([/?#].*)?$/i.exec(text);
  if (!m) return undefined;
  const scheme = (m[1]?.toLowerCase() ?? 'http') as 'http' | 'https';
  return { scheme, host: m[2], port: m[3] ? Number(m[3]) : scheme === 'https' ? 443 : 80, path: m[4] ?? '/', text: m[1] ? text : `http://${text}` };
}

function serverHeader(ctx: CommandContext): string {
  return ctx.os.get().httpDaemon === 'apache2' ? 'Apache/2.4.52 (Ubuntu)' : 'nginx/1.18.0 (Ubuntu)';
}

function httpDate(ctx: CommandContext): string {
  return strftime('%a, %d %b %Y %H:%M:%S GMT', wallClock(ctx.host.now()));
}

function responseHeaders(ctx: CommandContext, r: HttpResult): string[] {
  const code = r.httpCode ?? 200;
  const len = Buffer.byteLength(r.body ?? '', 'utf8');
  return [
    `HTTP/1.1 ${code} ${REASONS[code] ?? 'OK'}`,
    `Server: ${serverHeader(ctx)}`,
    `Date: ${httpDate(ctx)}`,
    'Content-Type: text/html',
    `Content-Length: ${len}`,
    'Connection: keep-alive',
  ];
}

const CURL_LONG: Record<string, string> = {
  '--head': '-I', '--silent': '-s', '--verbose': '-v', '--max-time': '-m', '--output': '-o', '--write-out': '-w', '--include': '-i', '--fail': '-f',
  '--location': '-L', '--insecure': '-k', '--show-error': '-S', '--header': '-H', '--request': '-X', '--data': '-d', '--user-agent': '-A', '--remote-name': '-O',
};

async function fetchOnce(ctx: CommandContext, address: string, url: Url, timeoutMs: number | undefined): Promise<HttpResult> {
  const task = ctx.host.httpGet(address, { port: url.port, path: url.path, timeoutMs });
  const onAbort = (): void => task.cancel();
  ctx.signal.addEventListener('abort', onAbort);
  try {
    return await task.promise;
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
  }
}

function failureText(status: HttpResult['status']): string {
  if (status === 'refused') return 'Connection refused';
  if (status === 'no-route') return 'Network is unreachable';
  if (status === 'unreachable') return 'No route to host';
  return 'Connection timed out';
}

async function curlCmd(ctx: CommandContext): Promise<number> {
  const argv = ctx.argv.slice(1).map((a) => CURL_LONG[a.split('=')[0]] ?? a);
  const parsed = parseOpts(argv, { flags: 'IsSvkLfiOgGaZ#', values: 'omHXdAwuebT', longValues: ['connect-timeout', 'retry'], longFlags: ['compressed', 'http1.1'] });
  if (parsed.error) return badOption(ctx, parsed.error, "curl: try 'curl --help' for more information");
  const urlText = parsed.rest[0];
  if (!urlText) {
    ctx.stderr.print("curl: try 'curl --help' or 'curl --manual' for more information");
    return 2;
  }
  const f = parsed.flags;
  const silent = f.has('s');
  const url = parseUrl(urlText);
  if (!url) {
    if (!silent || f.has('S')) ctx.stderr.print(`curl: (3) URL using bad/illegal format or missing URL`);
    return 3;
  }
  const maxTime = parsed.values.get('m');
  const timeoutMs = maxTime ? Math.round(Number(maxTime) * 1000) : undefined;
  const showErr = (text: string): void => {
    if (!silent || f.has('S')) ctx.stderr.print(text);
  };
  const resolved = await resolveTarget(ctx, url.host);
  if (!resolved.address) {
    showErr(`curl: (6) Could not resolve host: ${url.host}`);
    return 6;
  }
  const address = resolved.address;
  const t0 = ctx.host.now();
  if (f.has('v')) ctx.stderr.print(`*   Trying ${address}:${url.port}...`);
  const res = await fetchOnce(ctx, address, url, timeoutMs);
  const elapsed = ctx.host.now() - t0;
  if (res.status === 'refused' || res.status === 'timeout' || res.status === 'unreachable' || res.status === 'no-route' || res.status === 'unknown-host') {
    if (res.status === 'timeout' && timeoutMs !== undefined) showErr(`curl: (28) Connection timed out after ${timeoutMs} milliseconds`);
    else showErr(`curl: (7) Failed to connect to ${url.host} port ${url.port} after ${elapsed} ms: ${failureText(res.status)}`);
    return res.status === 'timeout' && timeoutMs !== undefined ? 28 : 7;
  }
  const code = res.httpCode ?? 200;
  const body = res.body ?? '';
  const headers = responseHeaders(ctx, res);
  if (f.has('f') && code >= 400) {
    showErr(`curl: (22) The requested URL returned error: ${code}`);
    return 22;
  }
  if (f.has('v')) {
    const err = ctx.stderr;
    err.print(`* Connected to ${url.host} (${address}) port ${url.port} (#0)`);
    err.print(`> GET ${url.path} HTTP/1.1`);
    err.print(`> Host: ${url.host}${url.port === 80 ? '' : `:${url.port}`}`);
    err.print('> User-Agent: curl/7.81.0');
    err.print('> Accept: */*');
    err.print('> ');
    err.print('* Mark bundle as not supporting multiuse');
    for (const h of headers) err.print(`< ${h}`);
    err.print('< ');
  }
  const out = parsed.values.get('o');
  if (f.has('I') || f.has('i')) {
    for (const h of headers) ctx.stdout.print(`${h}\r`);
    ctx.stdout.print('\r');
  }
  if (!f.has('I')) {
    if (out === '/dev/null') {
      if (!silent) {
        ctx.stderr.print('  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current');
        ctx.stderr.print('                                 Dload  Upload   Total   Spent    Left  Speed');
        const n = Buffer.byteLength(body);
        ctx.stderr.print(`100 ${String(n).padStart(5)}  100 ${String(n).padStart(5)}    0     0 ${String(Math.round(n / Math.max(elapsed, 1))).padStart(6)}k      0 --:--:-- --:--:-- --:--:-- ${String(Math.round(n / Math.max(elapsed, 1))).padStart(6)}k`);
      }
    } else if (out !== undefined || f.has('O')) {
      const path = out ?? (url.path.split('/').filter(Boolean).pop() ?? 'index.html');
      const port = getFilesystemPort();
      if (port) {
        const w = port.writeFile(ctx, path, body, { append: false });
        if (!w.ok) {
          showErr(`curl: (23) Failure writing output to destination`);
          return 23;
        }
      } else if (!silent) ctx.stderr.print('Aviso (simulador): el sistema de archivos aún no está disponible; el contenido no se guardó.');
    } else {
      ctx.stdout.write(body.endsWith('\n') || body === '' ? body : `${body}\n`);
    }
  }
  if (f.has('v')) ctx.stderr.print(`* Connection #0 to host ${url.host} left intact`);
  const w = parsed.values.get('w');
  if (w) {
    ctx.stdout.write(
      w
        .replace(/%\{http_code\}/g, String(code))
        .replace(/%\{time_total\}/g, (elapsed / 1000).toFixed(6))
        .replace(/%\{remote_ip\}/g, address)
        .replace(/%\{size_download\}/g, String(Buffer.byteLength(body)))
        .replace(/%\{url_effective\}/g, url.text)
        .replace(/\\n/g, '\n'),
    );
  }
  return 0;
}

registerCommand({
  name: 'curl',
  summary: 'hace una petición HTTP y muestra la respuesta (solo http en el simulador)',
  usage: 'curl [-I] [-s] [-v] [-m segundos] [-o archivo] [-w formato] URL',
  category: 'network',
  help: `OPCIONES
  -I        solo cabeceras (HEAD)        -i   cabeceras + cuerpo
  -s        silencioso (sin errores ni progreso)    -S  con -s, muestra errores
  -v        modo detallado (verbose): conexión, petición y cabeceras
  -m S      tiempo máximo en segundos    -o X  guarda en X (-o /dev/null descarta)
  -w FMT    imprime variables, p. ej. '%{http_code}'    -f  falla con códigos >= 400

CÓDIGOS DE SALIDA
  6 = no resuelve el nombre   7 = no pudo conectar (refused / sin ruta)   28 = tiempo agotado

EJEMPLOS
  curl http://192.168.1.20
  curl -I http://servidor/
  curl -s -o /dev/null -w "%{http_code}\\n" http://10.0.0.5/health`,
  run: curlCmd,
  complete: ({ host }) => knownHostNames({ host }),
});

// ───────────── wget
async function wgetCmd(ctx: CommandContext): Promise<number> {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'qvcrmpkdN', values: 'OTtPUi', longFlags: ['spider', 'no-check-certificate', 'quiet', 'no-verbose'], longValues: ['timeout', 'tries'] });
  if (parsed.error) return badOption(ctx, parsed.error, "Usage: wget [OPTION]... [URL]...\n\nTry `wget --help' for more options.");
  const urlText = parsed.rest[0];
  if (!urlText) {
    ctx.stderr.print('wget: missing URL');
    ctx.stderr.print('Usage: wget [OPTION]... [URL]...');
    ctx.stderr.print('');
    ctx.stderr.print("Try `wget --help' for more options.");
    return 1;
  }
  const quiet = parsed.flags.has('q') || parsed.flags.has('quiet');
  const url = parseUrl(urlText);
  if (!url) {
    ctx.stderr.print(`${urlText}: Invalid URL`);
    return 1;
  }
  const say = (t: string): void => {
    if (!quiet) ctx.stdout.print(t);
  };
  const stamp = (): string => strftime('%F %T', wallClock(ctx.host.now()));
  const timeoutS = parsed.values.get('T') ?? parsed.values.get('timeout');
  const timeoutMs = timeoutS ? Math.round(Number(timeoutS) * 1000) : undefined;
  say(`--${stamp()}--  ${url.text}`);
  const literal = isValidIpv4(url.host);
  let address: string;
  if (literal) address = url.host;
  else {
    say(`Resolving ${url.host} (${url.host})... `);
    const r = await resolveTarget(ctx, url.host);
    if (!r.address) {
      ctx.stderr.print(`wget: unable to resolve host address ‘${url.host}’`);
      return 4;
    }
    address = r.address;
    say(address);
  }
  const hostPort = literal ? `${address}:${url.port}` : `${url.host} (${url.host})|${address}|:${url.port}`;
  ctx.stdout.write(quiet ? '' : `Connecting to ${hostPort}... `);
  const t0 = ctx.host.now();
  const res = await fetchOnce(ctx, address, url, timeoutMs);
  if (res.status === 'refused' || res.status === 'timeout' || res.status === 'unreachable' || res.status === 'no-route' || res.status === 'unknown-host') {
    if (!quiet) ctx.stdout.print(`failed: ${failureText(res.status)}.`);
    return 4;
  }
  if (!quiet) ctx.stdout.print('connected.');
  const code = res.httpCode ?? 200;
  const reason = REASONS[code] ?? 'OK';
  say(`HTTP request sent, awaiting response... ${code} ${reason}`);
  if (code >= 400) {
    ctx.stderr.print(`${stamp()} ERROR ${code}: ${reason}.`);
    return 8;
  }
  const body = res.body ?? '';
  const size = Buffer.byteLength(body);
  const target = parsed.values.get('O');
  const name = target ?? (url.path.split('?')[0].split('/').filter(Boolean).pop() ?? 'index.html');
  say(`Length: ${size} [text/html]`);
  if (parsed.flags.has('spider') || parsed.values.has('spider')) {
    say('Remote file exists and could contain further links,');
    return 0;
  }
  if (target === '-') {
    ctx.stdout.write(body);
    return 0;
  }
  say(`Saving to: ‘${name}’`);
  say('');
  const bar = `${name.padEnd(19).slice(0, 19)} 100%[===================>] ${String(size).padStart(7)}  --.-KB/s    in ${Math.max(0, Math.round((ctx.host.now() - t0) / 1000))}s`;
  say(bar);
  say('');
  const fsPort = getFilesystemPort();
  if (target !== '/dev/null' && fsPort) {
    const w = fsPort.writeFile(ctx, name, body, { append: false });
    if (!w.ok) {
      ctx.stderr.print(`${name}: ${w.error}`);
      return 3;
    }
  }
  const speed = size / Math.max(1, ctx.host.now() - t0);
  say(`${stamp()} (${speed.toFixed(1)} MB/s) - ‘${name}’ saved [${size}/${size}]`);
  say('');
  return 0;
}

registerCommand({
  name: 'wget',
  summary: 'descarga un archivo por HTTP y muestra el resumen de la transferencia',
  usage: 'wget [-q] [-O archivo|-] [-T segundos] URL',
  category: 'network',
  help: `Muestra la resolución del nombre, la conexión, el código de respuesta HTTP y el resumen de lo descargado.

OPCIONES
  -q   silencioso    -O -  imprime el contenido en pantalla    -T S  tiempo de espera

CÓDIGOS DE SALIDA
  4 = fallo de red (nombre o conexión)    8 = el servidor respondió con error (404…)

EJEMPLOS
  wget http://192.168.1.20/
  wget -qO- http://servidor/estado`,
  run: wgetCmd,
  complete: ({ host }) => knownHostNames({ host }),
});
