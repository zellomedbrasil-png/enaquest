"use client";

import Link from "next/link";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import styles from "../../factory.module.css";
import { approveSelection } from "./actions";

export type Candidate = { id: string; updated_at: string; stem: string | null; alerts?: string[] };
type Kind = "item" | "banco";

function ApproveButton({ count }: { count: number }) {
  const { pending } = useFormStatus();
  return <button className="btn btn-primary btn-sm" disabled={pending || !count}>
    {pending ? "Aprovando…" : `Aprovar selecionadas (${count})`}
  </button>;
}

export function Selection({ rows, kind }: { rows: Candidate[]; kind: Kind }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectable = rows.filter(row => !row.alerts || row.alerts.length);
  const all = selectable.length > 0 && selected.size === selectable.length;
  const needsAck = rows.some(row => selected.has(row.id) && row.alerts?.length);
  const [ack, setAck] = useState(false);
  return (
    <form action={approveSelection} className={styles.bankList}>
      <input type="hidden" name="kind" value={kind} />
      <div className={styles.selectionBar}>
        <label><input type="checkbox" checked={all} disabled={!selectable.length} ref={el => { if (el) el.indeterminate = selected.size > 0 && !all; }}
          onChange={() => { setSelected(all ? new Set() : new Set(selectable.map(row => row.id))); setAck(false); }} /> Selecionar esta página ({selectable.length})</label>
        {needsAck && <label><input type="checkbox" checked={ack} required name="alertas" onChange={e => setAck(e.target.checked)} /> Li os alertas das questões selecionadas</label>}
        <ApproveButton count={selected.size} />
      </div>
      {rows.map(row => (
        <div key={row.id} className={styles.selectionRow}>
          <label>
            <input type="checkbox" name="questao" disabled={row.alerts?.length === 0} value={`${row.id}|${row.updated_at}|${row.alerts ? "alerta" : "ok"}`} checked={selected.has(row.id)}
              onChange={event => {
                setAck(false);
                const next = new Set(selected);
                if (event.target.checked) next.add(row.id);
                else next.delete(row.id);
                setSelected(next);
              }} />
            <span className={styles.selectionContent}><span>{row.stem || "Questão sem enunciado"}</span>
              {row.alerts?.map((alert,i) => <small key={i} className={styles.selectionWarning}>{alert}</small>)}
              {row.alerts?.length === 0 && <small className={styles.selectionWarning}>Abra a revisão individual para conferir este alerta.</small>}
            </span>
          </label>
          <Link href={`/admin/fabrica/revisao?t=${kind}&id=${row.id}`}>Conferir</Link>
        </div>
      ))}
    </form>
  );
}
