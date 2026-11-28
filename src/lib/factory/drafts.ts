// Texto lido (colado ou de PDF) virando rascunhos de conferência.
import { parseAnswerKey, parseExam } from "./exam-text";
import type { DraftQuestion } from "./store";

export function draftsFromText(text: string, keyText = ""): { drafts: DraftQuestion[]; errors: { at: string; message: string }[] } {
  const { questions, errors } = parseExam(text, keyText ? parseAnswerKey(keyText) : undefined);
  return {
    errors,
    drafts: questions.map((q) => ({
      number: q.number,
      stem: q.stem,
      options: q.options,
      correct_index: q.key ? "ABCDE".indexOf(q.key) : null,
      annulled: q.annulled,
      warnings: q.warnings,
    })),
  };
}
