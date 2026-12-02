"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { decide } from "@/lib/factory/review";
import * as store from "@/lib/factory/store";
import { AREA_IDS, COMPETENCY_IDS, DIFFICULTIES, FactoryQuestionSchema } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";

const DecisionSchema = z.object({
  kind: z.enum(["item", "banco"]),
  id: z.uuid(),
  decision: z.enum(["aprovar", "publicar", "reprovar"]),
  note: z.string().max(1000),
  medical: z.boolean(),
  acknowledgeAlerts: z.boolean(),
});

/** Chamada pela barra de revisão (botões e atalhos): devolve o resultado em vez de redirecionar. */
export async function decideAction(raw: unknown): Promise<{ ok: boolean; message: string }> {
  const { user } = await requireEditor();
  const input = DecisionSchema.parse(raw);
  try {
    const message = await decide(admin(), input, user.id);
    revalidatePath("/admin/fabrica", "layout");
    if (input.decision === "publicar") revalidatePath("/admin");
    return { ok: true, message };
  } catch (error) {
    if (!(error instanceof store.FactoryError)) throw error;
    return { ok: false, message: error.message };
  }
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

function commentFrom(form: FormData, options: string[], correct: number | null) {
  return {
    quick: text(form, "quick"),
    key_why: text(form, "key_why"),
    reasoning: text(form, "reasoning"),
    tip: text(form, "tip"),
    pearl: text(form, "pearl"),
    competency_note: text(form, "competency_note"),
    distractors: options.map((_, index) => ({ index, why: text(form, `why.${index}`) })).filter((d) => d.why && d.index !== correct),
  };
}

const questionFrom = (form: FormData) => {
  const options = [0, 1, 2, 3, 4].map((i) => text(form, `option.${i}`)).filter(Boolean);
  const correct = text(form, "correct") === "" ? null : Number(text(form, "correct"));
  if (options.length < 4) throw new store.FactoryError("São 4 ou 5 alternativas.");
  if (correct !== null && correct >= options.length) throw new store.FactoryError("O gabarito está fora das alternativas.");
  return { stem: text(form, "stem"), options, correct };
};

/** Edição por campos. Item gerado ganha nova versão; questão de prova é atualizada no banco. */
export async function editAction(form: FormData) {
  const { user } = await requireEditor();
  const kind = z.enum(["item", "banco"]).parse(form.get("kind"));
  const id = z.uuid().parse(form.get("id"));
  const back = `/admin/fabrica/revisao?t=${kind}&id=${id}`;
  let outcome: [string, string];
  try {
    const db = admin();
    const { stem, options, correct } = questionFrom(form);
    if (kind === "item") {
      const item = await store.getItem(db, id);
      if (!item?.content) throw new store.FactoryError("Item sem conteúdo.");
      if (correct === null) throw new store.FactoryError("Escolha o gabarito.");
      const next = FactoryQuestionSchema.safeParse({ ...item.content, stem, options, correct_index: correct, ...commentFrom(form, options, correct) });
      if (!next.success) throw new store.FactoryError(`${next.error.issues[0]?.path.join(".")}: ${next.error.issues[0]?.message}`);
      const { version, status } = await store.editItem(db, id, next.data, user.id);
      outcome = ["ok", `Versão ${version} gravada.${status === "pendente" ? " Mudou o caso: o worker precisa conferir de novo." : ""}`];
    } else {
      const row = await store.must<{ comment: Record<string, unknown> | null; comment_status: string }>(
        db.from("factory_bank").select("comment, comment_status").eq("id", id).single(),
      );
      const node = text(form, "curriculum_id")
        ? await store.must<{ id: string; area_id: string; specialty: string; topic: string; subtopic: string | null } | null>(
            db.from("factory_curriculum").select("id, area_id, specialty, topic, subtopic").eq("id", text(form, "curriculum_id")).maybeSingle(),
          )
        : null;
      const area = node?.area_id ?? z.enum(AREA_IDS).parse(text(form, "area_id"));
      await store.must(
        db
          .from("factory_bank")
          .update({
            stem,
            options,
            correct_index: correct,
            annulled: form.get("annulled") === "on",
            area_id: area,
            curriculum_id: node?.id ?? null,
            specialty: node?.specialty ?? null,
            theme: node ? (node.subtopic ? `${node.topic}: ${node.subtopic}` : node.topic) : null,
            competency_id: text(form, "competency_id") ? z.enum(COMPETENCY_IDS).parse(text(form, "competency_id")) : null,
            difficulty: text(form, "difficulty") ? z.enum(DIFFICULTIES).parse(text(form, "difficulty")) : null,
            class_status: "conferida",
            ...(row.comment ? { comment: { ...row.comment, ...commentFrom(form, options, correct) } } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq("id", id),
      );
      outcome = ["ok", "Gravada. A classificação agora conta como conferida."];
    }
  } catch (error) {
    if (!(error instanceof store.FactoryError || error instanceof z.ZodError)) throw error;
    outcome = ["erro", error instanceof z.ZodError ? "Confira os campos de classificação." : error.message];
  }
  revalidatePath("/admin/fabrica", "layout");
  redirect(`${back}&${outcome[0]}=${encodeURIComponent(outcome[1].slice(0, 300))}`);
}
