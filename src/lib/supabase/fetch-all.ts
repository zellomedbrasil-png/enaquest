type Result = { data: unknown; error: { message: string } | null };

/**
 * O PostgREST corta em 1000 linhas (`max_rows`): busca em páginas.
 * A consulta precisa de ordem estável (`order("id")`), senão uma página pode repetir ou pular linhas.
 */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
