import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const status = execSync("npx supabase status -o env", { encoding: "utf8" });
const value = (name) => status.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, "m"))?.[1];
const url = value("API_URL");
if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("Use o Supabase local.");
const db = createClient(url, value("SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const email = "editor-local@enaquest.test";
const created = await db.auth.admin.createUser({ email, email_confirm: true, app_metadata: { editorial_local: true } });
if (created.error && !["email_exists", "user_already_exists"].includes(created.error.code)) throw created.error;
const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
if (error) throw error;
if (!data.user.app_metadata.editorial_local) throw new Error("O endereço local já pertence a outra conta.");
const profile = await db.from("profiles").update({ role: "editor" }).eq("id", data.user.id).select("id").single();
if (profile.error) throw profile.error;
console.log(`Código de uso único para o painel local: ${data.properties.email_otp}`);
