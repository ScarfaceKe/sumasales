/**
 * Branded transactional email via Resend, used by Convex Auth's Password
 * provider for email verification and password-reset codes.
 *
 * - RESEND_API_KEY unset (dev/sandbox): logs the code to the server console
 *   and returns an unsubscribed marker so auth flows still complete locally.
 * - RESEND_API_KEY set: sends real branded email and returns Resend's id.
 *
 * The API key is read with process.env inside this "use node" action module —
 * set it in the Freebuff Keys UI (and freebuff-deploy env for production).
 */
export const sendAuthEmail = async (params: {
  to: string;
  subject: string;
  heading: string;
  intro: string;
  code: string;
  expiresInMinutes: number;
  kind: "verify" | "reset";
}): Promise<{ delivered: boolean; id?: string }> => {
  const apiKey = process.env.RESEND_API_KEY;

  const body = `
  <div style="background:#f4f6f8;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
      <div style="background:linear-gradient(135deg,#059669,#0d9488);padding:28px 32px;text-align:center;">
        <div style="display:inline-block;width:48px;height:48px;border-radius:12px;background:rgba(255,255,255,0.2);line-height:48px;font-size:22px;">⚡</div>
        <h1 style="color:#ffffff;margin:12px 0 0;font-size:20px;">Sumasales AI Assistant</h1>
      </div>
      <div style="padding:32px;">
        <h2 style="color:#111827;font-size:18px;margin:0 0 8px;">${params.heading}</h2>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;margin:0 0 24px;">${params.intro}</p>
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:18px;text-align:center;">
          <div style="font-size:30px;font-weight:800;letter-spacing:6px;color:#065f46;">${params.code}</div>
        </div>
        <p style="color:#9ca3af;font-size:12px;margin:16px 0 0;">This code expires in ${params.expiresInMinutes} minutes. If you didn't request this, you can safely ignore this email.</p>
        <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />
        <p style="color:#9ca3af;font-size:12px;margin:0;">Sumasales AI Assistant — your 24/7 BF Suma sales partner.</p>
      </div>
    </div>
  </div>`;

  if (!apiKey) {
    console.warn(
      `[auth-email] RESEND_API_KEY not set — ${params.kind} code for ${params.to}: ${params.code}`,
    );
    return { delivered: false };
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.AUTH_EMAIL_FROM ?? "Sumasales <onboarding@resend.dev>",
      to: [params.to],
      subject: params.subject,
      html: body,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Resend error (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as { id?: string };
  return { delivered: true, id: data.id };
};
