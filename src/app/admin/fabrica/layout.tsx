import { reviewQueue } from "@/lib/factory/review";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import styles from "./factory.module.css";
import { FactoryNav } from "./_components/FactoryNav";

export const metadata = { title: "Fábrica de questões" };

export default async function FactoryLayout({ children }: { children: React.ReactNode }) {
  await requireEditor();
  const db = admin();
  // Em um banco sem as migrações da fábrica, explica em vez de quebrar.
  const { error } = await db.from("factory_jobs").select("id").limit(1);
  const pending = error ? 0 : (await reviewQueue(db)).length;
  return (
    <div className={styles.factory}>
      <h1 className={styles.title}>Fábrica de questões</h1>
      <FactoryNav pending={pending} />
      {error ? (
        <div className="alert alert-error">Este banco ainda não tem as tabelas da fábrica (migrações 20261128 e 20261129). Veja docs/fabrica.md.</div>
      ) : (
        children
      )}
    </div>
  );
}
