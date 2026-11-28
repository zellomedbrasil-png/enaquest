// API da fábrica: filtros, busca e exportação. Só para a equipe editorial (as respostas trazem o gabarito);
// o aluno recebe as questões publicadas pelas telas normais do app.
//
// GET /api/fabrica/questoes?banca=&area=&lote=&status=&auditoria=&q=&limite=&pagina=&formato=json|jsonl|lote
import { z } from "zod";
import { toJsonl, toLot, toRecord } from "@/lib/factory/export";
import { asExportable, exportItems, findItems, type ItemFilter } from "@/lib/factory/store";
import { currentUser, getProfile } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  banca: z.string().max(60).optional(),
  area: z.string().max(30).optional(),
  lote: z.uuid().optional(),
  status: z.string().regex(/^[a-z,]+$/).optional(),
  auditoria: z.enum(["pendente", "passou", "alerta", "bloqueado"]).optional(),
  q: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
  pagina: z.coerce.number().int().min(1).default(1),
  formato: z.enum(["json", "jsonl", "lote"]).default("json"),
});

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Entre na conta." }, { status: 401 });
  const profile = await getProfile(user.id);
  if (profile.role !== "editor" && profile.role !== "admin") return Response.json({ error: "Sem permissão." }, { status: 403 });

  const parsed = QuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return Response.json({ error: "Parâmetros inválidos." }, { status: 400 });
  const p = parsed.data;
  const filter: ItemFilter = { boardId: p.banca, areaId: p.area, batchId: p.lote, status: p.status, audit: p.auditoria, search: p.q };
  const db = admin();

  if (p.formato === "json") {
    const { items, total } = await findItems(db, {
      ...filter,
      status: p.status ?? "aprovado,publicado",
      limit: p.limite,
      offset: (p.pagina - 1) * p.limite,
    });
    return Response.json({ total, page: p.pagina, questions: items.filter((i) => i.content).map((i) => toRecord(asExportable(i))) });
  }

  const items = await exportItems(db, filter);
  if (!items.length) return Response.json({ error: "Nada para exportar com esses filtros." }, { status: 404 });
  const name = `fabrica-${p.lote?.slice(0, 8) ?? "geral"}`;
  const body = p.formato === "jsonl" ? toJsonl(items) : JSON.stringify(toLot(name, items, "Exportado pela fábrica."), null, 2) + "\n";
  return new Response(body, {
    headers: {
      "Content-Type": p.formato === "jsonl" ? "application/x-ndjson; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.${p.formato === "jsonl" ? "jsonl" : "json"}"`,
      "Cache-Control": "no-store",
    },
  });
}
