"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";

const selection = z.array(z.object({ id: z.uuid(), acknowledge_alert: z.boolean(), updated_at: z.iso.datetime({ offset: true }) })).min(1).max(100);

export async function approveSelection(form: FormData) {
  const { user } = await requireEditor();
  const kind = z.enum(["item", "banco"]).parse(form.get("kind"));
  const back = `/admin/fabrica/revisao/lote?tipo=${kind}`;
  const rows = selection.safeParse([...new Set(form.getAll("questao"))].map(value => {
    const [id, updated_at, state] = String(value).split("|");
    return { id, updated_at, acknowledge_alert: state === "alerta" && form.get("alertas") === "on" };
  }));
  if (!rows.success) redirect(back + "&erro=Seleção inválida. Selecione novamente.");
  const { data, error } = await admin().rpc("factory_approve_selection", { p_kind: kind, p_rows: rows.data, p_editor: user.id });
  if (error) redirect(back + "&erro=Não foi possível confirmar a aprovação. Confira a fila antes de tentar novamente.");
  const skipped = rows.data.length - data;
  const message = `${data} de ${rows.data.length} aprovadas.${skipped ? ` ${skipped} já decididas ou alteradas desde a seleção.` : ""}`;
  revalidatePath("/admin/fabrica", "layout");
  redirect(back + "&ok=" + encodeURIComponent(message));
}
