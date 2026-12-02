"use client";

import { useState, type ReactNode } from "react";
import styles from "../factory.module.css";

const formats = ["Colar texto", "Enviar PDF", "Arquivo de dados"];

export function EntryFormats({ panels }: { panels: ReactNode[] }) {
  const [selected, setSelected] = useState(0);
  return (
    <section className={styles.workPanel}>
      <h2>Importar questões</h2>
      <div role="group" aria-label="Formato de entrada" className={styles.segments}>
        {formats.map((label, index) => (
          <button key={label} type="button" aria-pressed={index === selected}
            aria-controls={`formato-${index}`} onClick={() => setSelected(index)}>{label}</button>
        ))}
      </div>
      {panels.map((panel, index) => <div key={index} id={`formato-${index}`} hidden={index !== selected}>{panel}</div>)}
    </section>
  );
}
