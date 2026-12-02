// Peças pequenas repetidas nas páginas da fábrica.
export type Query = Promise<Record<string, string | string[] | undefined>>;

export function Messages({ query }: { query: Record<string, string | string[] | undefined> }) {
  return (
    <>
      {typeof query.ok === "string" && (
        <div className="alert alert-ok" role="status">
          {query.ok}
        </div>
      )}
      {typeof query.erro === "string" && (
        <div className="alert alert-error" role="alert">
          {query.erro}
        </div>
      )}
    </>
  );
}

export const usd = (value: number) => `US$ ${value.toFixed(value && value < 1 ? 4 : 2)}`;

export const AUDIT_LABEL: Record<string, string> = { passou: "Auditoria passou", alerta: "Com alerta", bloqueado: "Bloqueada", pendente: "Auditoria pendente" };

export const STATUS_LABEL: Record<string, string> = {
  pendente: "Na fila",
  gerando: "Gerando",
  rascunho: "Rascunho",
  reprovado: "Reprovado",
  aprovado: "Aprovado",
  publicado: "Publicado",
  erro: "Erro",
  fila: "Na fila",
  rodando: "Rodando",
  pausado: "Pausado",
  concluido: "Concluído",
  cancelado: "Cancelado",
};

export function AuditPill({ status }: { status: string }) {
  const color = status === "bloqueado" ? "var(--bad)" : status === "passou" ? "var(--ok)" : status === "alerta" ? "var(--gold)" : undefined;
  return (
    <span className="pill" style={{ color }}>
      {AUDIT_LABEL[status] ?? status}
    </span>
  );
}
