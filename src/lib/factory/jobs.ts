// Fila de trabalhos do worker (aprofundamento de questões e extração de PDF) e sinal de vida.
import { must, type Db } from "./store";

export const JOB_KINDS = ["extrair_pdf", "classificar", "comentar", "unidade", "derivar"] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export type JobStatus = "pendente" | "rodando" | "aguardando_conferencia" | "concluido" | "erro" | "cancelado";

export type Job = {
  id: string;
  kind: JobKind;
  target_id: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  error: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
};

const OPEN: JobStatus[] = ["pendente", "rodando", "aguardando_conferencia"];

/** Enfileira sem duplicar: se já houver trabalho em aberto para o mesmo alvo, não cria outro. */
export async function enqueue(db: Db, kind: JobKind, targetIds: string[], payload: Record<string, unknown> = {}) {
  if (!targetIds.length) return 0;
  const open = await must<{ target_id: string }[]>(db.from("factory_jobs").select("target_id").eq("kind", kind).in("status", OPEN).in("target_id", targetIds));
  const busy = new Set(open.map((j) => j.target_id));
  const rows = [...new Set(targetIds)].filter((id) => !busy.has(id)).map((target_id) => ({ kind, target_id, payload }));
  if (rows.length) await must(db.from("factory_jobs").insert(rows));
  return rows.length;
}

export async function claimJob(db: Db, targets?: string[]): Promise<Job | null> {
  const rows = await must<Job[]>(db.rpc("factory_claim_job", { p_targets: targets ?? null }));
  return rows[0] ?? null;
}

export async function finishJob(db: Db, id: string, status: JobStatus, extra: { error?: string | null; result?: Record<string, unknown> | null } = {}) {
  await must(
    db
      .from("factory_jobs")
      .update({
        status,
        error: extra.error?.slice(0, 500) ?? null,
        result: extra.result ?? null,
        claimed_at: null,
        finished_at: status === "concluido" || status === "erro" || status === "cancelado" ? new Date().toISOString() : null,
      })
      .eq("id", id),
  );
}

/** Recoloca na fila o que falhou ou esperava a conferência paga. */
export async function retryJobs(db: Db, from: "erro" | "aguardando_conferencia", targets?: string[]) {
  let query = db.from("factory_jobs").update({ status: "pendente", error: null, attempts: 0, finished_at: null }).eq("status", from);
  if (targets) query = query.in("target_id", targets);
  const rows = await must<{ id: string }[]>(query.select("id"));
  return rows.length;
}

export async function jobCounts(db: Db): Promise<Record<JobStatus, number>> {
  const counts: Record<JobStatus, number> = { pendente: 0, rodando: 0, aguardando_conferencia: 0, concluido: 0, erro: 0, cancelado: 0 };
  await Promise.all(
    (Object.keys(counts) as JobStatus[]).map(async (status) => {
      const { count } = await db.from("factory_jobs").select("id", { count: "exact", head: true }).eq("status", status);
      counts[status] = count ?? 0;
    }),
  );
  return counts;
}

export async function heartbeat(db: Db, doing: string | null = null) {
  await must(db.from("factory_worker").upsert({ id: true, last_seen: new Date().toISOString(), doing }));
}

/** O worker é dado como parado depois de 2 minutos sem sinal. */
export async function workerState(db: Db) {
  const row = await must<{ last_seen: string; doing: string | null } | null>(db.from("factory_worker").select("last_seen, doing").maybeSingle());
  const alive = Boolean(row) && Date.now() - Date.parse(row!.last_seen) < 120_000;
  return { alive, lastSeen: row?.last_seen ?? null, doing: alive ? row!.doing : null };
}
