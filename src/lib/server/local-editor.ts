import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safePath } from "@/lib/safe-path";
import { createClient } from "@/lib/supabase/server";

export async function localEditorEnabled() {
  if (process.env.NODE_ENV !== "development") return false;
  const db = URL.canParse(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!) : null;
  const host = (await headers()).get("host") ?? "";
  return !!db && ["127.0.0.1", "localhost"].includes(db.hostname) && /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
}

export async function enterLocalEditor(form: FormData) {
  "use server";
  if (!(await localEditorEnabled())) redirect("/entrar");
  const next = safePath(form.get("next"), "/admin");
  const code = String(form.get("codigo") ?? "").trim();
  if (/^\d{6}$/.test(code)) {
    const db = await createClient();
    const { error } = await db.auth.verifyOtp({ email: "editor-local@enaquest.test", token: code, type: "email" });
    if (!error) redirect(next);
  }
  redirect(`/entrar?${new URLSearchParams({ next, erro: "codigo" })}`);
}
