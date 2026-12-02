// Fila única de revisão: questões geradas, comentários de questões de prova e classificações em dúvida.
import { enqueue } from "./jobs";
import { FactoryError, must, publishItem, reviewItem, type Db } from "./store";

export type QueueKind = "item" | "banco";
export type QueueEntry = { kind: QueueKind; id: string; label: string; reason: string };

/** Ordem de urgência: o que o conferente questionou vem primeiro. */
export async function reviewQueue(db: Db, limit = 300): Promise<QueueEntry[]> {
  const bank = (column: "comment_status" | "class_status", value: string, reason: string, extra?: { commentless: boolean }) => {
    let query = db.from("factory_bank").select("id, stem").eq(column, value).order("created_at").limit(limit);
    if (extra?.commentless) query = query.eq("comment_status", "sem");
    return must<{ id: string; stem: string }[]>(query).then((rows) => rows.map((r) => ({ kind: "banco" as const, id: r.id, label: r.stem.slice(0, 90), reason })));
  };
  const items = (audit: string, reason: string) =>
    must<{ id: string; stem: string | null }[]>(
      db.from("factory_items").select("id, stem").eq("status", "rascunho").eq("audit_status", audit).order("updated_at").limit(limit),
    ).then((rows) => rows.map((r) => ({ kind: "item" as const, id: r.id, label: (r.stem ?? "").slice(0, 90), reason })));

  const groups = await Promise.all([
    bank("comment_status", "divergente", "Conferente discordou"),
    items("alerta", "Gerada, com alerta"),
    items("passou", "Gerada, passou"),
    bank("comment_status", "conferido", "Comentário conferido"),
    bank("comment_status", "rascunho", "Comentário sem conferência"),
    bank("class_status", "duvida", "Classificação em dúvida", { commentless: true }),
    items("bloqueado", "Gerada, bloqueada"),
  ]);
  return groups.flat().slice(0, limit);
}

export const reviewHref = (entry: Pick<QueueEntry, "kind" | "id">) => `/admin/fabrica/revisao?t=${entry.kind}&id=${entry.id}`;

export type Decision = {
  kind: QueueKind;
  id: string;
  decision: "aprovar" | "publicar" | "reprovar";
  note: string;
  medical: boolean;
  acknowledgeAlerts: boolean;
};

export async function decide(db: Db, input: Decision, reviewerId: string | null): Promise<string> {
  if (input.decision === "reprovar" && !input.note.trim()) throw new FactoryError("Escreva o motivo da reprovação.");

  if (input.kind === "item") {
    await reviewItem(db, input.id, {
      approve: input.decision !== "reprovar",
      reviewerId,
      note: input.note.trim(),
      acknowledgeAlerts: input.acknowledgeAlerts,
      medicalReview: input.medical,
    });
    if (input.decision === "reprovar") return "Reprovada.";
    if (input.decision === "aprovar") return "Aprovada.";
    try {
      await publishItem(db, input.id);
    } catch (error) {
      throw new FactoryError(`Aprovada, mas não publicada: ${(error as Error).message}`);
    }
    return "Aprovada e publicada.";
  }

  // Questão de prova: aprovar confirma classificação e comentário. Ela não vai ao ar daqui.
  if (input.decision === "publicar") throw new FactoryError("Questão de prova fica no banco: aqui só aprovar ou reprovar.");
  const row = await must<{ comment_status: string; classification: Record<string, unknown> | null } | null>(
    db.from("factory_bank").select("comment_status, classification").eq("id", input.id).maybeSingle(),
  );
  if (!row) throw new FactoryError("Questão não encontrada.");
  const approve = input.decision === "aprovar";
  const hasComment = row.comment_status !== "sem";
  await must(
    db
      .from("factory_bank")
      .update({
        ...(hasComment ? { comment_status: approve ? "revisado" : "reprovado" } : {}),
        class_status: approve || !hasComment ? "conferida" : undefined,
        classification: { ...(row.classification ?? {}), review: { by: reviewerId, note: input.note.trim(), medical: input.medical, at: new Date().toISOString() } },
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.id),
  );
  // Comentário aceito por você alimenta o conhecimento do assunto.
  if (approve && hasComment) await enqueue(db, "unidade", [input.id]);
  return approve ? "Aprovada." : "Reprovada.";
}
