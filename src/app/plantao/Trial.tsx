"use client";

import { useState } from "react";
import s from "./plantao.module.css";

const alternatives = [
  ["Extensor comum dos dedos", "O extensor comum estende os dedos e percorre o dorso da mão."],
  ["Flexor profundo dos dedos", "O tendão do flexor profundo se insere na falange distal e permite a flexão da articulação interfalângica distal."],
  ["Flexor superficial dos dedos", "O flexor superficial se insere na falange média e flexiona a articulação interfalângica proximal."],
] as const;

export function Trial() {
  const [choice, setChoice] = useState<number | null>(null);
  return <div className={s.trial}>
    <div className={s.trialHeader}>
      <h2>Experimente o Plantão</h2>
      <p>Questão demonstrativa · Anatomia</p>
    </div>
    <h3>Qual músculo permite dobrar a articulação interfalângica distal do indicador?</h3>
    <div className={s.answers} role="group" aria-label="Escolha uma alternativa">
      {alternatives.map(([label], i) => <button type="button" key={label} aria-pressed={choice === i} onClick={() => setChoice(i)}>
        <b>{String.fromCharCode(65+i)}</b>{label}<span aria-hidden="true">{choice === i ? "●" : "○"}</span>
      </button>)}
    </div>
    <div className={s.feedback} aria-live="polite">{choice === null ? "Escolha uma alternativa para ler o comentário." :
      <><strong>{choice === 1 ? "Resposta correta." : "Observe o ponto de inserção."}</strong> {alternatives[choice][1]} {choice !== 1 && "Tente outra alternativa."}</>}</div>
    {choice === 1 && <details className={s.rationale}>
      <summary>Ver o raciocínio</summary>
      <p>Siga o tendão até a falange onde termina. Para dobrar a articulação mais próxima da ponta do indicador, ele precisa atravessá-la e alcançar a falange distal.</p>
    </details>}
  </div>;
}
