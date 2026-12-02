import { enterLocalEditor, localEditorEnabled } from "@/lib/server/local-editor";
import type { Metadata } from "next";
import { GoogleButton } from "@/components/GoogleButton";

export const metadata: Metadata = { title: "Entrar" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; erro?: string }> }) {
  const { next, erro } = await searchParams;
  if ((next === "/admin" || next?.startsWith("/admin/")) && await localEditorEnabled()) {
    return (
      <form action={enterLocalEditor} style={{ display: "grid", gap: 14 }}>
        <h1>Acesso ao painel local</h1>
        <p className="muted">Gere seu código no terminal do projeto com <code>npm run dev:editor</code>.</p>
        <input type="hidden" name="next" value={next} />
        <label className="label">Código de uso único
          <input className="input" name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
        </label>
        {erro === "codigo" && <p className="alert alert-error" role="alert">Código inválido ou expirado. Gere outro e tente novamente.</p>}
        <button className="btn btn-primary">Abrir painel</button>
      </form>
    );
  }
  return (
    <>
      <h1 style={{ fontSize: 26, marginBottom: 14 }}>Bom plantão</h1>
      {erro === "google" && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 12 }}>
          Não foi possível entrar com o Google. Tente de novo.
        </div>
      )}
      <GoogleButton next={next} />
    </>
  );
}
