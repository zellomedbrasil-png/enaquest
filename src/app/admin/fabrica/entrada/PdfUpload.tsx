"use client";

// Envio de PDF direto ao armazenamento privado; o worker faz a leitura.
import styles from "../factory.module.css";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { createPdfUpload, pdfUploaded } from "./actions";

export function PdfUpload({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; error: string }>({ busy: false, error: "" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const file = form.get("pdf");
    if (!(file instanceof File) || !file.size) return setState({ busy: false, error: "Escolha o PDF." });
    setState({ busy: true, error: "" });
    const field = (name: string) => String(form.get(name) ?? "").trim();
    try {
      const prepared = await createPdfUpload({
        filename: file.name,
        size: file.size,
        board: field("board"),
        year: field("year"),
        institution: field("institution"),
        edition: field("edition"),
        booklet: field("booklet"),
        key: field("key"),
      });
      if (!prepared.ok) return setState({ busy: false, error: prepared.message });
      const sent = await fetch(prepared.url, { method: "PUT", headers: { "Content-Type": "application/pdf" }, body: file });
      if (!sent.ok) return setState({ busy: false, error: "O envio falhou. Tente de novo." });
      await pdfUploaded(prepared.importId);
      element.reset();
      setState({ busy: false, error: "" });
      router.push(`/admin/fabrica/entrada/${prepared.importId}`);
    } catch {
      setState({ busy: false, error: "O envio falhou. Tente de novo." });
    }
  }

  return (
    <form onSubmit={submit} className={styles.entryForm}>
      {children}
      {state.error && (
        <div className="alert alert-error" role="alert">
          {state.error}
        </div>
      )}
      <div>
        <button className="btn btn-primary btn-sm" disabled={state.busy}>
          {state.busy ? "Enviando…" : "Enviar PDF"}
        </button>
      </div>
    </form>
  );
}
