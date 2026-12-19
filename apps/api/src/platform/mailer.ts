import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Outgoing email port (T-ADM-11). Adapters: `SmtpMailer` (`SMTP_URL`) and `MemoryMailer` (tests, dev). */
export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}

/** Records messages instead of sending them; tests read `sent`. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  private failNextSend = false;

  async send(msg: MailMessage): Promise<void> {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error("mailer: simulated failure");
    }
    this.sent.push({ ...msg });
  }

  last(): MailMessage | undefined {
    return this.sent[this.sent.length - 1];
  }

  failNext(): void {
    this.failNextSend = true;
  }

  clear(): void {
    this.sent.length = 0;
  }
}

export interface SmtpOptions {
  url: string;
  from: string;
  timeoutMs?: number;
}

const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");
const stuff = (s: string) => crlf(s).replace(/^\./gm, "..");
const header = (s: string) => s.replace(/[\r\n]+/g, " ");

/**
 * Minimal SMTP client: `smtp://host:port` (plain, optional AUTH LOGIN from the URL's user and password) or
 * `smtps://host:port` (implicit TLS). One message per connection; enough for staff invites.
 */
export class SmtpMailer implements Mailer {
  constructor(private readonly opts: SmtpOptions) {}

  async send(msg: MailMessage): Promise<void> {
    const url = new URL(this.opts.url);
    const secure = url.protocol === "smtps:";
    const port = Number(url.port || (secure ? 465 : 25));
    const sock: Socket = secure
      ? tlsConnect({ host: url.hostname, port, servername: url.hostname })
      : netConnect({ host: url.hostname, port });
    sock.setTimeout(this.opts.timeoutMs ?? 15_000);
    sock.setEncoding("utf8");

    let buf = "";
    const waiters: ((line: string) => void)[] = [];
    let failure: Error | null = null;
    const fail = (e: Error) => {
      failure = e;
      for (const w of waiters.splice(0)) w(`000 ${e.message}`);
    };
    sock.on("error", fail);
    sock.on("timeout", () => {
      fail(new Error("smtp timeout"));
      sock.destroy();
    });
    sock.on("close", () => fail(new Error("smtp connection closed")));
    sock.on("data", (chunk: string) => {
      buf += chunk;
      // A reply ends at a line whose fourth character is a space ("250 ok"); "250-" continues.
      const lines = buf.split("\r\n");
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i]!)) {
          buf = lines.slice(i + 1).join("\r\n");
          waiters.shift()?.(lines[i]!);
          return;
        }
      }
    });
    const reply = () =>
      new Promise<string>((resolve) => {
        if (failure) resolve(`000 ${failure.message}`);
        else waiters.push(resolve);
      });
    const expect = async (code: string) => {
      const line = await reply();
      if (!line.startsWith(code)) throw new Error(`smtp: expected ${code}, got ${line.slice(0, 80)}`);
    };
    const cmd = async (line: string, code: string) => {
      sock.write(`${line}\r\n`);
      await expect(code);
    };

    try {
      await expect("220");
      await cmd("EHLO amar-poribar", "250");
      if (url.username) {
        const b64 = (s: string) => Buffer.from(decodeURIComponent(s)).toString("base64");
        await cmd("AUTH LOGIN", "334");
        await cmd(b64(url.username), "334");
        await cmd(b64(url.password), "235");
      }
      await cmd(`MAIL FROM:<${header(this.opts.from)}>`, "250");
      await cmd(`RCPT TO:<${header(msg.to)}>`, "250");
      await cmd("DATA", "354");
      const body = [
        `From: ${header(this.opts.from)}`,
        `To: ${header(msg.to)}`,
        `Subject: ${header(msg.subject)}`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: 8bit",
        "",
        stuff(msg.text),
      ].join("\r\n");
      sock.write(`${body}\r\n.\r\n`);
      await expect("250");
      sock.write("QUIT\r\n");
    } finally {
      sock.removeAllListeners("close");
      sock.on("error", () => undefined);
      sock.end();
    }
  }
}
