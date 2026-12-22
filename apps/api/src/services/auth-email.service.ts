export function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]!);
}

export function renderAuthEmail(title: string, greeting: string, message: string, actionUrl: string, actionLabel: string, expiry: string, mobileUrl?: string) {
  const safeTitle = escapeEmailHtml(title);
  const safeGreeting = escapeEmailHtml(greeting);
  const safeMessage = escapeEmailHtml(message);
  const safeUrl = escapeEmailHtml(actionUrl);
  const safeAction = escapeEmailHtml(actionLabel);
  const safeExpiry = escapeEmailHtml(expiry);
  const mobileAction = mobileUrl
    ? `<p style="font-size:13px;color:#667085">Using CODEMIND Mobile? <a href="${escapeEmailHtml(mobileUrl)}" style="color:#315cf5">Open this link in the app</a>.</p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f7f8fc;font-family:Arial,sans-serif;color:#172033"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e6e9f0;border-radius:16px"><tr><td style="padding:32px"><div style="font-size:13px;font-weight:700;letter-spacing:2px;color:#315cf5">◆ CODEMIND</div><h1 style="font-size:24px;margin:24px 0 12px">${safeTitle}</h1><p style="font-size:16px">Hello ${safeGreeting},</p><p style="font-size:15px;line-height:1.6">${safeMessage}</p><p style="margin:28px 0"><a href="${safeUrl}" style="display:inline-block;background:#315cf5;color:#fff;text-decoration:none;padding:13px 20px;border-radius:10px;font-weight:700">${safeAction}</a></p><p style="font-size:13px;color:#667085">This link expires in ${safeExpiry}. If the button does not work, copy this link into your browser:<br><a href="${safeUrl}" style="color:#315cf5;word-break:break-all">${safeUrl}</a></p>${mobileAction}<p style="font-size:13px;color:#667085;margin-top:24px">If you did not request this, you can safely ignore this email. Your account will not be changed.</p></td></tr></table><p style="font-size:12px;color:#667085;margin-top:16px">CODEMIND · Understand your codebase. Build smarter.</p></td></tr></table></body></html>`;
}

export async function sendAuthEmail(to: string, subject: string, text: string, html?: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || process.env.AUTH_EMAIL_FROM;
  if (!apiKey || !from) {
    throw new Error("Email delivery is not configured. Set RESEND_API_KEY and EMAIL_FROM on the API server.");
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text, ...(html ? { html } : {}) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Email provider rejected the request (${response.status}).`);
}
