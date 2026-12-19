import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env.js";

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!env.smtpHost || !env.emailFrom) {
    throw new Error("SMTP email delivery is not configured.");
  }
  if (Boolean(env.smtpUser) !== Boolean(env.smtpPassword)) {
    throw new Error("SMTP credentials are incomplete.");
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpPort === 465,
      requireTLS: env.smtpPort !== 465,
      ...(env.smtpUser && env.smtpPassword
        ? { auth: { user: env.smtpUser, pass: env.smtpPassword } }
        : {}),
    });
  }
  return transporter;
}

export async function sendPasswordResetEmail(
  to: string,
  name: string,
  resetUrl: string
): Promise<void> {
  await getTransporter().sendMail({
    from: env.emailFrom,
    to,
    subject: "Reset your CaterPro password",
    text: [
      `Hello ${name || "there"},`,
      "",
      "We received a request to reset your CaterPro password.",
      "Use this one-time link within one hour to choose a new password:",
      resetUrl,
      "",
      "If you did not request this, you can ignore this email.",
    ].join("\n"),
  });
}
