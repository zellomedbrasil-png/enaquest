"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { enqueue } from "@/lib/factory/jobs";
import { must } from "@/lib/factory/store";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";

export async function bulkAction(form: FormData) {
  await requireEditor();
  const action = z.enum(["classificar", "comentar", "derivar"]).parse(form.get("action"));
  const ids = z.array(z.uuid()).max(200).parse(form.getAll("id"));
  const filters = String(form.get("back") ?? "").replace(/^\?/, "");
  const back = (kind: "ok" | "erro", message: string): never => {
    const params = new URLSearchParams(filters);
    params.set(kind, message);
    redirect(`/admin/fabrica/banco?${params}`);
  };
  if (!ids.length) back("erro", "Marque pelo menos uma questão.");

  const db = admin();
  let queued = 0;
  let skipped = 0;
  if (action === "classificar") queued = await enqueue(db, "classificar", ids);
  if (action === "comentar") {
    // Pedir de novo refaz o comentário que não foi revisado por você.
    await must(db.from("factory_bank").update({ comment_status: "sem", comment: null, comment_check: null }).in("id", ids).in("comment_status", ["reprovado", "divergente"]));
    queued = await enqueue(db, "comentar", ids);
  }
  if (action === "derivar") {
    const ready = await must<{ id: string }[]>(db.from("factory_bank").select("id").in("id", ids).not("unit_id", "is", null));
    skipped = ids.length - ready.length;
    queued = await enqueue(db, "derivar", ready.map((r) => r.id), { derive: 3 });
  }
  revalidatePath("/admin/fabrica", "layout");
  back(
    "ok",
    `${queued} na fila do worker.${skipped ? ` ${skipped} ainda sem unidade de conhecimento: aprove o comentário antes.` : ""}`,
  );
}
