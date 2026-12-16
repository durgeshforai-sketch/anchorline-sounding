import nodemailer from "nodemailer";

export interface Letter { uid: number; messageId: string; from: string; subject: string; body: string; at: number; verified: boolean; proof: string; automatic: boolean }
export interface Post { to: string; subject: string; text: string; html?: string; replyTo?: string }
export interface Mailbox { readonly address: string; fetch(afterUid: number | null): Promise<{ letters: Letter[]; lastUid: number }>; send(p: Post): Promise<void> }

/**
 * The From line alone proves nothing. Gmail writes its own findings into Authentication-Results when a
 * message arrives; only the topmost one, written by Gmail, is believed.
 */
export function proveSender(from: string, results: string[], expected: string): { ok: boolean; proof: string } {
  if (from.toLowerCase() !== expected.toLowerCase()) return { ok: false, proof: "not from Karthik's address" };
  const top = results[0] ?? "", domain = expected.split("@")[1]!.toLowerCase();
  if (!/^\s*mx\.google\.com\s*;/i.test(top)) return { ok: false, proof: "no check by Gmail on this message" };
  if (/\bdmarc=fail\b/i.test(top)) return { ok: false, proof: "failed the sender check (DMARC)" };
  const org = domain.split(".").slice(-2).join("\\.");
  const aligned = new RegExp(`\\bdkim=pass\\b[^;]*header\\.[id]=@?(?:[\\w.-]+\\.)?${org}\\b`, "i").test(top) || new RegExp(`\\bspf=pass\\b[^;]*smtp\\.mailfrom=(?:[^\\s;@]+@)?(?:[\\w.-]+\\.)?${org}\\b`, "i").test(top);
  if (/\bdmarc=pass\b/i.test(top) || aligned) return { ok: true, proof: "sender checked by Gmail" };
  return { ok: false, proof: "the sender could not be proved" };
}

export class Gmail implements Mailbox {
  constructor(readonly address: string, private password: string, private karthik: string) {}

  async fetch(afterUid: number | null) {
    const [{ ImapFlow }, { simpleParser }] = await Promise.all([import("imapflow"), import("mailparser")]);
    const c = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: this.address, pass: this.password }, logger: false, connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000 });
    const letters: Letter[] = []; let lastUid = afterUid ?? 0;
    await c.connect();
    try {
      // All Mail includes anything a filter archived. Spam is left alone: mail there failed Gmail's own checks.
      const box = (await c.list()).find((b) => b.specialUse === "\\All")?.path ?? "INBOX";
      const lock = await c.getMailboxLock(box);
      try {
        if (afterUid === null) lastUid = Math.max(0, Number((c.mailbox as { uidNext?: number }).uidNext ?? 1) - 1);
        const range = afterUid === null ? { since: new Date(Date.now() - 2 * 86_400_000) } : { uid: `${afterUid + 1}:*` };
        const heads: { uid: number; from: string; subject: string }[] = [];
        for await (const m of c.fetch(range, { uid: true, envelope: true })) {
          if (afterUid !== null && m.uid <= afterUid) continue;
          lastUid = Math.max(lastUid, m.uid);
          heads.push({ uid: m.uid, from: m.envelope?.from?.[0]?.address ?? "", subject: m.envelope?.subject ?? "" });
        }
        for (const h of heads) {
          if (h.from.toLowerCase() === this.address.toLowerCase()) continue;
          // Personal mail in the same mailbox is never opened or stored.
          if (h.from.toLowerCase() !== this.karthik.toLowerCase() && !/anchorline|pilot|karthik/i.test(h.subject)) continue;
          const raw = await c.fetchOne(String(h.uid), { source: true }, { uid: true });
          if (!raw || !raw.source) continue;
          const p = await simpleParser(raw.source), headers = p.headerLines.filter((x) => x.key === "authentication-results").map((x) => x.line.replace(/^[^:]+:\s*/, "").replace(/\s+/g, " "));
          const proof = proveSender(h.from, headers, this.karthik), auto = p.headers.get("auto-submitted");
          letters.push({ uid: h.uid, messageId: p.messageId ?? `uid-${h.uid}`, from: h.from, subject: h.subject, body: p.text ?? "", at: (p.date ?? new Date()).getTime(), verified: proof.ok, proof: proof.proof, automatic: !!auto && String(auto) !== "no" });
        }
      } finally { lock.release(); }
    } finally { await c.logout().catch(() => {}); }
    return { letters, lastUid };
  }

  async send(p: Post) {
    const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000, auth: { user: this.address, pass: this.password } });
    await t.sendMail({ from: `Anchorline Pilot <${this.address}>`, to: p.to, subject: p.subject, text: p.text, html: p.html, ...(p.replyTo ? { inReplyTo: p.replyTo, references: p.replyTo } : {}) });
  }
}
