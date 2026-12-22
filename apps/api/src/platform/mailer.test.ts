import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { MemoryMailer, SmtpMailer } from "./mailer.js";

describe("mailer", () => {
  it("memory mailer records messages", async () => {
    const m = new MemoryMailer();
    await m.send({ to: "a@example.test", subject: "s", text: "t" });
    expect(m.last()).toMatchObject({ to: "a@example.test" });
  });

  it("smtp mailer speaks the dialogue", async () => {
    const received: string[] = [];
    const server = createServer((s) => {
      s.setEncoding("utf8");
      s.write("220 hi\r\n");
      let data = false;
      let acc = "";
      s.on("data", (c: string) => {
        acc += c;
        if (data) {
          if (acc.endsWith("\r\n.\r\n")) {
            received.push(acc);
            acc = "";
            data = false;
            s.write("250 queued\r\n");
          }
          return;
        }
        for (const line of acc.split("\r\n").slice(0, -1)) {
          received.push(line);
          if (line === "DATA") {
            data = true;
            s.write("354 go\r\n");
          } else if (line.startsWith("EHLO")) s.write("250 ok\r\n");
          else if (line === "QUIT") s.end("221 bye\r\n");
          else s.write("250 ok\r\n");
        }
        if (!data) acc = "";
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      await new SmtpMailer({ url: `smtp://127.0.0.1:${port}`, from: "noreply@example.test" }).send({
        to: "x@example.test",
        subject: "Hello",
        text: "line\n.dot",
      });
    } finally {
      server.close();
    }
    expect(received).toContain("RCPT TO:<x@example.test>");
    expect(received.join("\n")).toContain("Subject: Hello");
    expect(received.join("\n")).toContain("..dot");
  });
});
