/**
 * Drives an installed Chrome or Edge over the DevTools protocol with Node's own WebSocket.
 * Every launch gets a new profile in the temporary folder; `close` ends the browser and deletes it.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Json = Record<string, unknown>;
interface Message { id?: number; method?: string; params?: Json; result?: Json; error?: { message: string }; sessionId?: string }

export interface PageRequest { url: string; method: string; body: string }
export interface Reply { status?: number; body: unknown }
/** Files that stand in for a site: every request to `origin`, its service worker's included, is answered with `file`. */
export interface Site { origin: string; file(name: string): { type: string; body: Buffer } | undefined }

const KNOWN: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  win32: [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].flatMap((base) => base
    ? [join(base, 'Google/Chrome/Application/chrome.exe'), join(base, 'Microsoft/Edge/Application/msedge.exe')] : []),
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/microsoft-edge',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  ],
};

export function findBrowser(): string {
  const chosen = process.env.BROWSER_PATH;
  if (chosen) {
    if (existsSync(chosen)) return chosen;
    throw new Error(`BROWSER_PATH points to a file that does not exist: ${chosen}`);
  }
  const found = KNOWN[process.platform]?.find((path) => existsSync(path));
  if (found) return found;
  throw new Error('No Chrome or Edge found. Install one, or set BROWSER_PATH to its executable.');
}

/**
 * How long a condition may take. It only bounds a run in which something is broken: a hosted runner can be many
 * times slower than a laptop, so a test waits for what it needs to see and never counts on when that comes.
 */
const PATIENCE = 45_000;

export async function until<T>(read: () => Promise<T | undefined | null | false> | T | undefined | null | false, what: string, timeout = PATIENCE): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeout} ms waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

class Connection {
  private readonly waiting = new Map<number, { resolve(value: Json): void; reject(error: Error): void }>();
  private next = 0;

  private constructor(private readonly socket: WebSocket, onEvent: (message: Message) => void) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as Message;
      if (message.id === undefined) return onEvent(message);
      const call = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error) call?.reject(new Error(message.error.message));
      else call?.resolve(message.result ?? {});
    });
    socket.addEventListener('close', () => {
      for (const call of this.waiting.values()) call.reject(new Error('The browser closed the connection'));
      this.waiting.clear();
    });
  }

  static async open(url: string, onEvent: (message: Message) => void): Promise<Connection> {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('Could not connect to the browser')), { once: true });
    });
    return new Connection(socket, onEvent);
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject: (error) => reject(new Error(`${method}: ${error.message}`)) });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
    });
  }

  close(): void { this.socket.close(); }
}

/** A selector, or the exact text of a button, link or label; `frame` selects the frame it is in. */
export type Match = ({ selector: string } | { text: string }) & { frame?: string };

export class Page {
  /** Uncaught exceptions on the page. */
  readonly errors: string[] = [];
  /** Real mouse clicks sent to this page. */
  clicks = 0;

  constructor(private readonly connection: Connection, private readonly session: string, readonly target: string) {}

  send(method: string, params: Json = {}): Promise<Json> { return this.connection.send(method, params, this.session); }

  async run<A extends unknown[], T>(fn: (...args: A) => T, ...args: A): Promise<Awaited<T>> {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }) as {
      result: { value: Awaited<T> }; exceptionDetails?: { text: string; exception?: { description?: string } };
    };
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  async goto(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
    await until(() => this.run((to) => location.href === to && document.readyState === 'complete', url).catch(() => false), url);
  }

  text(): Promise<string> { return this.run(() => document.body?.innerText ?? ''); }

  waitText(text: string, timeout?: number): Promise<boolean> {
    return until(() => this.text().then((all) => all.includes(text), () => false), `“${text}” on the page`, timeout);
  }

  /**
   * So long by the page's own clock and frames. On a busy machine the page runs behind the test; after this, all it
   * had planned to do by then is done.
   */
  wait(ms: number): Promise<void> {
    return this.run(async (time) => {
      const frames = async () => { for (let i = 0; i < 2 && !document.hidden; i++) await new Promise(requestAnimationFrame); };
      await frames();
      await new Promise((resolve) => setTimeout(resolve, time));
      await frames();
    }, ms);
  }

  /** Presses of the mouse on one spot, handed over together: the page gets them as one quick hand makes them. */
  async press(at: { x: number; y: number }, times = 1): Promise<void> {
    const timestamp = Date.now() / 1000;
    await Promise.all(Array.from({ length: times }, (_, i) => ['mousePressed', 'mouseReleased'].map((type) =>
      this.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: i + 1, timestamp }))).flat());
  }

  front(): Promise<unknown> { return this.send('Page.bringToFront'); }

  /**
   * Scroll to the first enabled match and click it. A page can move between the moment a place is measured and the
   * press; a press that lands on something else fails here, by name, and not in whatever waits for its effect.
   */
  async click(match: Match, timeout?: number, times = 1): Promise<void> {
    const find = () => this.run((m) => {
      const frame = m.frame ? document.querySelector<HTMLIFrameElement>(m.frame) : null;
      const page = m.frame ? frame?.contentDocument : document;
      if (!page) return { why: 'its frame is not there' };
      const found = 'selector' in m ? [...page.querySelectorAll<HTMLElement>(m.selector)]
        : [...page.querySelectorAll<HTMLElement>('button, a, label, summary')].filter((e) => e.innerText.trim() === m.text);
      const node = found.find((e) => e.getClientRects().length > 0 && !(e as HTMLButtonElement).disabled && getComputedStyle(e).pointerEvents !== 'none');
      if (!node) return { why: found.length ? 'it is hidden or disabled' : 'it is not on the page' };
      // A picture without its size yet pushes away what is under it when it comes.
      if ([...page.images].some((image) => image.loading !== 'lazy' && !image.complete)) return { why: 'a picture is still loading' };
      node.scrollIntoView({ block: 'center', behavior: 'instant' });
      const box = node.getBoundingClientRect();
      const point = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      const name = (e: Element | null) => (e ? `<${e.tagName.toLowerCase()} class="${e.getAttribute('class') ?? ''}">` : 'nothing');
      const hit = page.elementFromPoint(point.x, point.y);
      if (!hit || !(node.contains(hit) || hit.contains(node))) return { why: `${name(hit)} is over it` };
      const view = page.defaultView as unknown as { aim?: { meant(e: Element): boolean; landed?: string }; aimed?: true } & Window;
      // The same button drawn anew is still the one that was meant.
      view.aim = { meant: (e) => node.contains(e) || e === hit || ('selector' in m ? !!e.closest(m.selector)
        : e.closest<HTMLElement>('button, a, label, summary')?.innerText.trim() === m.text) };
      if (!view.aimed) {
        view.aimed = true;
        view.addEventListener('pointerdown', ({ target }) => {
          if (view.aim && view.aim.landed === undefined) view.aim.landed = view.aim.meant(target as Element) ? '' : name(target as Element);
        }, true);
      }
      if (!frame) return { at: point };
      const around = frame.getBoundingClientRect();
      const seen = { x: around.left + frame.clientLeft + point.x, y: around.top + frame.clientTop + point.y };
      const over = document.elementFromPoint(seen.x, seen.y);
      return over === frame ? { at: seen } : { why: `${name(over)} is over its frame` };
    }, match) as Promise<{ at?: { x: number; y: number }; why?: string }>;
    let last: { x: number; y: number } | undefined;
    let why: string | undefined;
    // Like a person, wait until the target stops moving before pressing it.
    const at = await until(async () => {
      const before = last;
      const now = await find();
      last = now.at;
      why = now.why ?? 'it keeps moving';
      return before && last && before.x === last.x && before.y === last.y ? last : undefined;
    }, `something to click: ${JSON.stringify(match)}`, timeout).catch((error: Error) => { throw new Error(`${error.message}: ${why}`); });
    await this.press(at, times);
    this.clicks++;
    // The press may have opened another page, which knows nothing of it.
    const landed = await this.run((selector) => {
      const view = selector ? document.querySelector<HTMLIFrameElement>(selector)?.contentWindow : window;
      return (view as unknown as { aim?: { landed?: string } } | null | undefined)?.aim?.landed ?? '';
    }, match.frame ?? null).catch(() => '');
    if (landed) throw new Error(`The press on ${JSON.stringify(match)} landed on ${landed}: the page moved under it`);
  }

  /** Two presses on the same spot, whatever the first one moved there. */
  doubleClick(match: Match): Promise<void> { return this.click(match, undefined, 2); }

  /** Enter pressed once and held down long enough to repeat. */
  async holdEnter(repeats: number): Promise<void> {
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' };
    for (let i = 0; i <= repeats; i++) await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, autoRepeat: i > 0 });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter, text: undefined });
  }

  /** Replace what the focused field holds, through the browser's own text input. */
  async type(selector: string, text: string): Promise<void> {
    await this.run((s) => {
      const field = document.querySelector<HTMLInputElement>(s)!;
      field.focus();
      field.select();
    }, selector);
    await this.send(text ? 'Input.insertText' : 'Input.dispatchKeyEvent', text ? { text }
      : { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
  }

  async screenshot(): Promise<Buffer> {
    return Buffer.from((await this.send('Page.captureScreenshot', { format: 'png' })).data as string, 'base64');
  }
}

export interface Browser {
  pages: Page[];
  /** Requests that `respond` did not answer. They were refused. */
  refused: string[];
  /** The page whose address contains `part`, once it is open. */
  page(part: string): Promise<Page>;
  close(): Promise<void>;
}

/**
 * With `respond`, the browser cannot reach any host except this machine: the resolver knows no
 * other name, and `respond` answers the pages' https requests. With `site`, one address is answered from files.
 * `flags` go to the browser as they are.
 */
export async function launch(respond?: (request: PageRequest) => Reply | undefined, site?: Site, flags: readonly string[] = []): Promise<Browser> {
  const executable = findBrowser();
  const profile = await mkdtemp(join(tmpdir(), 'farfield-browser-'));
  const child = spawn(executable, [
    `--user-data-dir=${profile}`, '--headless=new', '--disable-gpu', '--lang=en-US', '--remote-debugging-port=0',
    '--disable-sync', '--disable-extensions', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--window-size=1440,900',
    // A machine without a mouse, like a hosted runner, would get the pages of a touch screen. A test that wants one asks for it.
    '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
    ...(respond ? ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] : []),
    // The hosted CI runner may forbid the user namespaces the sandbox needs; it opens only our own pages.
    ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []),
    ...flags, 'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.once('error', () => resolve()); });
  const pages: Page[] = [];
  const refused: string[] = [];
  let connection: Connection | undefined;

  async function close(): Promise<void> {
    connection?.close();
    // The profile is thrown away, so there is nothing for an orderly shutdown to save.
    child.kill('SIGKILL');
    // Windows can list a killed browser for minutes. The run does not wait for that; the system clears the profile later.
    child.unref();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<boolean>((resolve) => { timer = setTimeout(resolve, 10_000, false); });
    const gone = await Promise.race([exited.then(() => true), late]);
    clearTimeout(timer);
    if (gone) await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }

  async function answer(session: string, params: Json): Promise<void> {
    const { requestId, request } = params as { requestId: string; request: { url: string; method: string; postData?: string } };
    const reply = request.method === 'OPTIONS' ? { status: 204, body: undefined }
      : respond!({ url: request.url, method: request.method, body: request.postData ?? '' });
    if (!reply) {
      refused.push(`${request.method} ${request.url}`);
      await connection!.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, session);
      return;
    }
    const body = reply.body === undefined ? '' : JSON.stringify(reply.body);
    await connection!.send('Fetch.fulfillRequest', {
      requestId, responseCode: reply.status ?? 200, body: Buffer.from(body).toString('base64'),
      responseHeaders: [
        { name: 'content-type', value: 'application/json' }, { name: 'access-control-allow-origin', value: '*' },
        { name: 'access-control-allow-headers', value: '*' }, { name: 'access-control-allow-methods', value: '*' },
      ],
    }, session);
  }

  /** The browser itself asks here, before any tab does, so a service worker gets its script from the files too. */
  async function serve(params: Json, session?: string): Promise<void> {
    const { requestId, request } = params as { requestId: string; request: { url: string } };
    const found = site!.file(decodeURIComponent(new URL(request.url).pathname).slice(1) || 'index.html');
    await connection!.send('Fetch.fulfillRequest', {
      requestId, responseCode: found ? 200 : 404, body: (found?.body ?? Buffer.alloc(0)).toString('base64'),
      responseHeaders: [{ name: 'content-type', value: found?.type ?? 'text/plain' }],
    }, session);
  }

  async function attached(session: string, info: { type: string; targetId: string }): Promise<void> {
    if (info.type === 'page') {
      const page = new Page(connection!, session, info.targetId);
      // A new tab waits before its first request until it is resumed; it may answer nothing before that.
      await Promise.all([
        page.send('Page.enable'), page.send('Runtime.enable'),
        ...(respond ? [
          page.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] }),
          // The answers are here, so the page is online, also on a machine that is not.
          page.send('Network.enable'),
          page.send('Network.overrideNetworkState', { offline: false, latency: 0, downloadThroughput: 0, uploadThroughput: 0, connectionType: 'wifi' }),
        ] : []),
        connection!.send('Runtime.runIfWaitingForDebugger', {}, session),
      ]);
      pages.push(page);
      return;
    }
    await connection!.send('Runtime.runIfWaitingForDebugger', {}, session);
  }

  function onEvent({ method, params = {}, sessionId }: Message): void {
    const quiet = () => { /* The page or the browser went away. */ };
    if (method === 'Target.attachedToTarget') {
      void attached(params.sessionId as string, params.targetInfo as { type: string; targetId: string }).catch(quiet);
    } else if (method === 'Target.detachedFromTarget' || method === 'Target.targetDestroyed') {
      const index = pages.findIndex((page) => page.target === params.targetId);
      if (index >= 0) pages.splice(index, 1);
    } else if (method === 'Fetch.requestPaused') {
      // With both `respond` and `site`, a tab asks for the site's files as well.
      const ours = site && (params as { request: { url: string } }).request.url.startsWith(`${site.origin}/`);
      void (sessionId && !ours ? answer(sessionId, params) : serve(params, sessionId)).catch(quiet);
    } else if (method === 'Runtime.exceptionThrown') {
      const { exceptionDetails: e } = params as { exceptionDetails: { text: string; exception?: { description?: string } } };
      void connection!.send('Target.getTargetInfo', {}, sessionId).then(({ targetInfo }) => {
        pages.find((page) => page.target === (targetInfo as { targetId: string }).targetId)?.errors.push(e.exception?.description ?? e.text);
      }).catch(quiet);
    }
  }

  try {
    const port = await until(() => {
      if (child.exitCode !== null) throw new Error(`${executable} exited with code ${child.exitCode}`);
      return readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((text) => text.split('\n').length > 1 && text.split('\n'), () => false as const);
    }, `${executable} to start`, 120_000);
    connection = await Connection.open(`ws://127.0.0.1:${port[0]}${port[1]}`, onEvent);
    if (site) await connection.send('Fetch.enable', { patterns: [{ urlPattern: `${site.origin}/*` }] });
    await connection.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await until(() => pages.length > 0, 'the first tab');
  } catch (error) {
    await close();
    throw error;
  }

  return {
    pages, refused, close,
    page: (part) => until(async () => {
      for (const page of [...pages]) if ((await page.run(() => location.href).catch(() => '')).includes(part)) return page;
      return undefined;
    }, `a tab at ${part}`),
  };
}
