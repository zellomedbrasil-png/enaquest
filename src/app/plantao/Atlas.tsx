"use client";

import Image from "next/image";
import { useRef } from "react";
import { Trial } from "./Trial";
import s from "./plantao.module.css";

export function Atlas() {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className={s.sheet} onClick={() => dialog.current?.showModal()} aria-label="Abrir questão demonstrativa sobre a mão">
      <span className={s.sheetTop}>Atlas de questões <span>ANATOMIA</span></span>
      <Image src="/campanha/plantao-v2/atlas-mao.webp" alt="Gravura da palma da mão com tendões expostos" width={1024} height={1536} preload sizes="(max-width:700px) 85vw, 39vw" />
      <span className={s.sheetFoot}>Mão e punho <b>Resolver questão ↗</b></span>
    </button>
    <dialog ref={dialog} className={s.dialog} aria-label="Questão demonstrativa">
      <button className={s.dismiss} onClick={() => dialog.current?.close()} aria-label="Fechar questão">×</button>
      <Trial />
    </dialog>
  </>;
}
