import "server-only";
import nodemailer, { type Transporter } from "nodemailer";

/**
 * Letters from the app (sign-up and password codes) go through an SMTP account set in Vercel:
 * SMTP_USER (the sender address, e.g. a Gmail address) and SMTP_PASS (for Gmail: an app password).
 * SMTP_HOST / SMTP_PORT default to Gmail (smtp.gmail.com:465). SMTP_FROM_NAME is the sender name.
 */
export function mailConfigured(): boolean {
  return Boolean(process.env.SMTP_USER && (process.env.SMTP_PASS || process.env.SMTP_HOST));
}

let transport: Transporter | null = null;

function transporter(): Transporter {
  if (transport) return transport;
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT) || 465;
  const pass = process.env.SMTP_PASS?.replace(/\s+/g, "");
  transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: pass ? { user: process.env.SMTP_USER!, pass } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transport;
}

export interface Letter {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export async function sendMail(letter: Letter): Promise<void> {
  if (!mailConfigured()) throw new Error("mail_not_configured");
  const name = (process.env.SMTP_FROM_NAME || "Health").replace(/["<>]/g, "");
  await transporter().sendMail({
    from: `"${name}" <${process.env.SMTP_USER}>`,
    to: letter.to,
    subject: letter.subject,
    text: letter.text,
    html: letter.html,
  });
}
