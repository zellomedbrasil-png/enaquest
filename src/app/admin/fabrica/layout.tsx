import Link from "next/link";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";

export const metadata = { title: "Fábrica de questões" };

const LINKS = [
  ["/admin/fabrica", "Lotes e custos"],
  ["/admin/fabrica/novo", "Novo lote"],
  ["/admin/fabrica/conhecimento", "Conhecimento"],
  ["/admin/fabrica/bancas", "Bancas"],
  ["/admin/fabrica/entrada", "Colar e importar"],
] as const;

export default async function FactoryLayout({ children }: { children: React.ReactNode }) {
  await requireEditor();
  // Em um banco sem a migração da fábrica, explica em vez de quebrar.
  const { error } = await admin().from("factory_settings").select("id").limit(1);
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <h1 style={{ fontSize: 24 }}>EnaQuest Factory</h1>
      <nav aria-label="Fábrica" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} className="btn btn-ghost btn-sm">
            {label}
          </Link>
        ))}
      </nav>
      {error ? (
        <div className="alert alert-error">
          Este banco ainda não tem as tabelas da fábrica (migração 20261128000100_fabrica.sql). Veja docs/fabrica.md.
        </div>
      ) : (
        children
      )}
    </div>
  );
}
