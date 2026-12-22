import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeEmailHtml, renderAuthEmail, sendAuthEmail } from "../src/services/auth-email.service.js";

test("auth email escapes user-provided HTML and URL attributes", () => {
  assert.equal(escapeEmailHtml(`<script a="'">&`), "&lt;script a=&quot;&#39;&quot;&gt;&amp;");
  const html = renderAuthEmail("<Welcome>", "Ada <script>", "Verify & continue", "https://example.test/?x=1&y=2", "Verify", "24 hours");
  assert.match(html, /&lt;Welcome&gt;/);
  assert.match(html, /Ada &lt;script&gt;/);
  assert.match(html, /https:\/\/example\.test\/\?x=1&amp;y=2/);
  assert.doesNotMatch(html, /<script>/);
});

test("mobile auth emails include a safely escaped app deep link", () => {
  const html = renderAuthEmail("Verify", "Ada", "Confirm your address", "https://example.test/verify-email", "Verify", "24 hours", "codemind:///verify-email?token=a&b");
  assert.match(html, /href="codemind:\/\/\/verify-email\?token=a&amp;b"/);
});

test("auth email delivery fails explicitly when provider credentials are absent", async () => {
  const originalKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  const originalLegacyEmailFrom = process.env.AUTH_EMAIL_FROM;
  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.AUTH_EMAIL_FROM;
    await assert.rejects(sendAuthEmail("person@example.test", "Test", "Test"), /Email delivery is not configured/);
  } finally {
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = originalEmailFrom;
    if (originalLegacyEmailFrom === undefined) delete process.env.AUTH_EMAIL_FROM;
    else process.env.AUTH_EMAIL_FROM = originalLegacyEmailFrom;
  }
});

test("auth email delivery rejects provider errors instead of claiming success", async () => {
  const originalKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  const originalFetch = globalThis.fetch;
  try {
    process.env.RESEND_API_KEY = "test-key-not-a-real-credential";
    process.env.EMAIL_FROM = "CODEMIND <auth@example.test>";
    globalThis.fetch = async () => new Response(null, { status: 422 });
    await assert.rejects(sendAuthEmail("person@example.test", "Test", "Test"), /provider rejected the request \(422\)/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = originalEmailFrom;
  }
});
