"use client";

import { useState } from "react";
import { ExamTables, OptionsList, QuestionHeader, Stem } from "@/components/QuestionView";
import { optionComments } from "@/lib/ui/comments";
import { StudyPanel } from "@/components/StudyPanel";
import type { PublicQuestion, Reveal } from "@/lib/server/questions";

export function StudentPreview({ question, reveal }: { question: PublicQuestion; reveal: Reveal }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  return (
    <>
      <header>
        <h2>Testar como aluno</h2>
        <p className="muted">Prévia editorial. Sua resposta vale apenas para este teste.</p>
      </header>
      <article className="card">
        <QuestionHeader question={question} />
        <Stem text={question.stem} />
        <ExamTables exams={question.exams} images={question.images} />
        <OptionsList question={question} picked={picked} onPick={setPicked} locked={answered}
          correctIndex={answered ? reveal.correctIndex : null} comments={answered ? optionComments(reveal) : undefined} />
        {answered ? (
          <p role="status"><strong>{picked === reveal.correctIndex ? "Você acertou." : "Você errou."}</strong> {reveal.quick}</p>
        ) : (
          <button className="btn btn-primary" disabled={picked === null} onClick={() => setAnswered(true)}>Confirmar resposta</button>
        )}
      </article>
      {answered && (
        <>
          <StudyPanel reveal={reveal} wrong={picked !== reveal.correctIndex} />
          <div><button className="btn btn-ghost" onClick={() => { setPicked(null); setAnswered(false); }}>Tentar novamente</button></div>
        </>
      )}
    </>
  );
}
