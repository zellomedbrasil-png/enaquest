"use client";

// Decisão e navegação da fila, por botão ou teclado: A aprova, Shift+A aprova e publica,
// R reprova, J próxima, K anterior, E editar.
import styles from "../factory.module.css";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { decideAction } from "./actions";

export function ReviewBar(props: {
  kind: "item" | "banco";
  id: string;
  prevHref: string | null;
  nextHref: string | null;
  needsAck: boolean;
  canPublish: boolean;
  decidable: boolean;
}) {
  const { kind, id, prevHref, nextHref, needsAck, canPublish, decidable } = props;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [medical, setMedical] = useState(false);
  const [ack, setAck] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const go = useCallback((href: string | null) => href && router.push(href), [router]);

  const send = useCallback(
    (decision: "aprovar" | "publicar" | "reprovar") => {
      if (pending || !decidable) return;
      if (decision !== "reprovar" && needsAck && !ack) {
        return setResult({ ok: false, message: "Leia os alertas da auditoria e marque a confirmação para aprovar." });
      }
      if (decision === "reprovar" && !note.trim()) {
        noteRef.current?.focus();
        return setResult({ ok: false, message: "Escreva o motivo e reprove de novo." });
      }
      start(async () => {
        const outcome = await decideAction({ kind, id, decision, note, medical, acknowledgeAlerts: ack });
        setResult(outcome);
        if (outcome.ok) router.push(nextHref ?? prevHref ?? "/admin/fabrica/revisao");
      });
    },
    [pending, decidable, note, kind, id, medical, ack, needsAck, router, nextHref, prevHref],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (event.ctrlKey || event.metaKey || event.altKey || target.closest("input, textarea, select")) return;
      const key = event.key.toLowerCase();
      if (key === "j") go(nextHref);
      else if (key === "k") go(prevHref);
      else if (key === "a" && event.shiftKey && canPublish) send("publicar");
      else if (key === "a" && !event.shiftKey) send("aprovar");
      else if (key === "r") send("reprovar");
      else if (key === "e") {
        const editor = document.getElementById("editar") as HTMLDetailsElement | null;
        if (editor) {
          editor.open = true;
          editor.scrollIntoView({ behavior: "smooth" });
        }
      } else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, send, nextHref, prevHref, canPublish]);

  return (
    <section className={styles.workPanel} aria-label="Decisão">
      <h2>Decisão editorial</h2>
      {result && (
        <div className={`alert ${result.ok ? "alert-ok" : "alert-error"}`} role={result.ok ? "status" : "alert"}>
          {result.message}
        </div>
      )}
      {decidable && (
        <>
          <label className="label" style={{ display: "grid", gap: 4 }}>
            Observação (obrigatória para reprovar)
            <textarea ref={noteRef} className="textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} />
          </label>
          {needsAck && (
            <label>
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Li os alertas da auditoria (obrigatório para aprovar)
            </label>
          )}
          <label>
            <input type="checkbox" checked={medical} onChange={(e) => setMedical(e.target.checked)} /> Sou médico, li a questão inteira e conferi
          </label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => send("aprovar")}>
              Aprovar
            </button>
            {canPublish && (
              <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => send("publicar")}>
                Aprovar e publicar
              </button>
            )}
            <button className="btn btn-danger btn-sm" disabled={pending} onClick={() => send("reprovar")}>
              Reprovar
            </button>
          </div>
        </>
      )}
      <div style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
        <button className="btn btn-ghost btn-sm" disabled={!prevHref} onClick={() => go(prevHref)}>
          ← Anterior
        </button>
        <button className="btn btn-ghost btn-sm" disabled={!nextHref} onClick={() => go(nextHref)}>
          Próxima →
        </button>
      </div>
      <details className={styles.disclosure}><summary>Atalhos de teclado</summary>
        <p className={styles.caption}>J próxima · K anterior · E editar{decidable && " · A aprovar · R reprovar"}{canPublish && " · Shift+A aprovar e publicar"}</p>
      </details>
    </section>
  );
}
