// Serial link to the monitor: a transport that moves text lines, and a
// Link on top that sends one command at a time and waits for its echo.
import { BAUD, Message, parseLine } from './protocol';

export interface Transport {
  readonly label: string;
  open(onLine: (line: string) => void, onClose: (reason: string) => void): Promise<void>;
  write(text: string): Promise<void>;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** USB serial through the browser's Web Serial API (Chrome, Edge, Electron). */
export class WebSerialTransport implements Transport {
  label: string;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private closing = false;

  constructor(private port: SerialPort) {
    const info = port.getInfo();
    this.label = info.usbVendorId ? `USB ${info.usbVendorId.toString(16)}:${(info.usbProductId ?? 0).toString(16)}` : 'Serial port';
  }

  async open(onLine: (line: string) => void, onClose: (reason: string) => void): Promise<void> {
    await this.port.open({ baudRate: BAUD });
    this.writer = this.port.writable!.getWriter();
    this.reader = this.port.readable!.getReader();
    void this.pump(onLine, onClose);
  }

  private async pump(onLine: (line: string) => void, onClose: (reason: string) => void) {
    const decoder = new TextDecoder('ascii');
    let buf = '';
    let reason = 'closed';
    try {
      for (;;) {
        const { value, done } = await this.reader!.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          onLine(buf.slice(0, nl).replace(/\r/g, ''));
          buf = buf.slice(nl + 1);
        }
        if (buf.length > 4096) buf = ''; // noise with no line ends
      }
    } catch (err) {
      reason = this.closing ? 'closed' : String((err as Error).message || err);
    }
    if (!this.closing) {
      await this.close();
      onClose(reason);
    }
  }

  async write(text: string): Promise<void> {
    if (!this.writer) throw new Error('port is not open');
    await this.writer.write(new TextEncoder().encode(text));
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    try { await this.reader?.cancel(); } catch { /* already gone */ }
    try { this.reader?.releaseLock(); } catch { /* already gone */ }
    try { await this.writer?.close(); } catch { /* already gone */ }
    try { this.writer?.releaseLock(); } catch { /* already gone */ }
    try { await this.port.close(); } catch { /* already gone */ }
  }
}

export interface LinkTiming {
  wakeMs: number;    // pause after the wake byte so the LEDs are quiet
  replyMs: number;   // how long to wait for the echo
  tries: number;
}

export const DEFAULT_TIMING: LinkTiming = { wakeMs: 15, replyMs: 900, tries: 4 };

export class LinkError extends Error {}

/**
 * The monitor can drop serial bytes while it refreshes the LEDs, so every
 * command is: wake byte, short pause, command, then wait for an echo that
 * proves it was understood. No echo means send it again.
 */
export class Link {
  private chain: Promise<unknown> = Promise.resolve();
  private waiter: { accept: (m: Message) => boolean; resolve: (m: Message) => void } | null = null;
  private open = false;

  constructor(
    private transport: Transport,
    private onMessage: (m: Message) => void,
    private onRaw: (line: string, dir: 'in' | 'out') => void,
    private onClosed: (reason: string) => void,
    private timing: LinkTiming = DEFAULT_TIMING,
  ) {}

  get label(): string {
    return this.transport.label;
  }

  async start(): Promise<void> {
    await this.transport.open(
      (line) => this.handleLine(line),
      (reason) => {
        this.open = false;
        this.onClosed(reason);
      },
    );
    this.open = true;
  }

  private handleLine(line: string) {
    if (!line.trim()) return;
    this.onRaw(line, 'in');
    const m = parseLine(line);
    if (!m) return;
    this.onMessage(m);
    if (this.waiter && this.waiter.accept(m)) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve(m);
    }
  }

  /** Send a command and resolve with the first message `accept` approves. */
  request(command: string, accept: (m: Message) => boolean, timing: Partial<LinkTiming> = {}): Promise<Message> {
    const t = { ...this.timing, ...timing };
    const job = this.chain.then(async () => {
      for (let attempt = 0; attempt < t.tries; attempt++) {
        if (!this.open) throw new LinkError('Not connected');
        const reply = new Promise<Message | null>((resolve) => {
          this.waiter = { accept, resolve };
          setTimeout(() => resolve(null), t.wakeMs + t.replyMs);
        });
        this.onRaw(command, 'out');
        await this.transport.write('\n');
        await sleep(t.wakeMs);
        await this.transport.write(command + '\n');
        const m = await reply;
        this.waiter = null;
        if (m) return m;
      }
      throw new LinkError(`No answer to "${command}"`);
    });
    this.chain = job.catch(() => undefined);
    return job;
  }

  async close(): Promise<void> {
    this.open = false;
    await this.transport.close();
  }
}
