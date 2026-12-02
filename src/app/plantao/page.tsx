import Link from "next/link";
import Image from "next/image";
import { currentUser } from "@/lib/server/session";
import { Atlas } from "./Atlas";
import s from "./plantao.module.css";

export const metadata = { title: "Caderno de plantão", description: "Um plantão de dez questões por dia para ENAMED e ENARE. Abra o caderno e experimente uma questão comentada." };

const method = [
  ["Leia o caso", "Resolva as dez questões do dia junto com sua turma. Registre sua confiança antes de conferir o gabarito."],
  ["Investigue a resposta", "Abra o comentário por camadas. Veja a pista que sustenta o gabarito e o motivo de cada alternativa incorreta."],
  ["Volte ao que errou", "Na assinatura, o caderno de erros e a revisão espaçada trazem os temas de volta ao treino."],
];

export default async function Plantao() {
  const user = await currentUser();
  const start = user ? "/app" : "/cadastrar";
  return <div className={s.page}>
    <header className={s.nav}><Link href="/" className={s.brand}><b aria-hidden="true">✚</b>EnaQuest</Link>
      <nav aria-label="Menu principal"><a href="#metodo">O método</a><Link href="/planos">Planos</Link></nav>
      <Link className={s.login} href={user ? "/app" : "/entrar"}>{user ? "Abrir o app" : "Entrar"} ↗</Link>
    </header>
    <main>
      <section className={s.hero}><div className={s.copy}>
        <p className={s.kicker}>Preparação para ENAMED e ENARE</p>
        <h1>Caderno<br />de <em>plantão.</em></h1>
        <p className={s.lead}>Dez questões por dia para apurar seu raciocínio clínico. Resolva o caso e descubra a pista que muda a resposta.</p>
        <Link className={s.cta} href={start}>{user ? "Acessar meu plantão" : "Começar meu plantão"} <span>↗</span></Link>
        <p className={s.note}>Plantão diário gratuito · Sem cartão</p>
      </div><Atlas /></section>
      <section id="metodo" className={s.method}><div className={s.methodInner}><div><p className={s.kicker}>Método EnaQuest</p><h2>O que fica<br />de cada caso.</h2></div>
        <div>{method.map(([title,body],i)=><details key={title} name="method" open={i===0}><summary>{title}</summary><p>{body}</p></details>)}</div>
      </div></section>
      <section className={s.end}><Image src="/campanha/plantao-v2/residente.webp" width={1536} height={1024} sizes="(max-width:700px) 100vw, 50vw" alt="Estudante revisando suas anotações" />
        <div><p className={s.kicker}>Plantão do Dia</p><h2>Sua turma já tem um caso para resolver.</h2><Link className={s.cta} href={start}>Abrir meu plantão <span>↗</span></Link></div></section>
    </main><footer className={s.footer}><Link href="/" className={s.brand}>EnaQuest</Link><Link href="/metodo">Método</Link><Link href="/termos">Termos</Link><Link href="/privacidade">Privacidade</Link></footer>
  </div>;
}
