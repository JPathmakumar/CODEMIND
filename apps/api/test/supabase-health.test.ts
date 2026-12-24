import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSupabaseHealth } from "../src/services/supabase/supabase-health.service.js";

test("Supabase health remains not configured without credentials", async () => {
  const savedUrl = process.env.SUPABASE_URL;
  const savedAnon = process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  try {
    const status = await checkSupabaseHealth();
    assert.equal(status.status, "not_configured");
  } finally {
    if (savedUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = savedUrl;
    if (savedAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = savedAnon;
  }
});

test("Supabase health reports successful public connectivity", async () => {
  const savedUrl = process.env.SUPABASE_URL;
  const savedAnon = process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_ANON_KEY = "public-anon-key";
  try {
    const status = await checkSupabaseHealth(async () => new Response("{}", { status: 200 }));
    assert.equal(status.status, "connected");
  } finally {
    if (savedUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = savedUrl;
    if (savedAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = savedAnon;
  }
});

test("Supabase health reports invalid public connectivity", async () => {
  const savedUrl = process.env.SUPABASE_URL;
  const savedAnon = process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_ANON_KEY = "invalid-anon-key";
  try {
    const status = await checkSupabaseHealth(async () => new Response("{}", { status: 401 }));
    assert.equal(status.status, "connection_failed");
  } finally {
    if (savedUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = savedUrl;
    if (savedAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = savedAnon;
  }
});
