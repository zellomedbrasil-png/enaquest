import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { currentUser } from "@/lib/server/session";
import { LEVEL_TEST_SIZE } from "@/lib/study/level-test";
import s from "./missao.module.css";

export const metadata: Metadata = {
  title: "Plantão em quadrinhos",
  description: "Treine para o ENAMED e o ENARE com dez questões por dia. Explore as ferramentas gratuitas e conheça o método EnaQuest.",
};

const tools = [
  ["teste", "teste-de-nivel", "Teste de nível", `Resolva ${LEVEL_TEST_SIZE} questões e confira seus acertos por área.`],
  ["plano", "plano-de-estudo", "Plano de estudo", "Distribua suas horas de estudo até o dia da prova."],
  ["incidencia", "o-que-cai", "O que cai na prova", "Veja quais temas apareceram nas provas oficiais comentadas."],
  ["radar", "radar-do-edital", "Radar do edital", "Consulte datas, mudanças nas regras e fontes oficiais."],
];

function Brand() {
  return <Link href="/" className={s.brand}><b aria-hidden="true">✚</b> EnaQuest</Link>;
}

export default async function MissaoPage() {
  const user = await currentUser();
  const start = user ? "/app/plantao" : "/cadastrar";
  return <div className={s.page}>
    <a className={s.skip} href="#conteudo">Pular para o conteúdo</a>
    <header className={s.header}>
      <Brand />
      <nav aria-label="Navegação principal">
        <a href="#ferramentas">Ferramentas</a><a href="#metodo">Como funciona</a><Link href="/planos">Planos</Link>
      </nav>
      <Link className={s.login} href={user ? "/app" : "/entrar"}>{user ? "Abrir o app" : "Entrar"} <span aria-hidden="true">↗</span></Link>
    </header>
    <main id="conteudo">
      <section className={s.hero}>
        <div className={s.heroCopy}>
          <p className={s.eyebrow}><i aria-hidden="true" /> ENAMED + ENARE</p>
          <h1>Plantão<br /><em>do dia.</em></h1>
          <p className={s.intro}>Dez questões de medicina por dia. Levante sua hipótese, descubra a pista do caso e compare seu resultado com o da turma.</p>
          <div className={s.actions}><Link href={start} className={s.cta}>{user ? "Abrir meu plantão" : "Começar grátis"} <span aria-hidden="true">↗</span></Link><a href="#metodo" className={s.secondary}>Como funciona</a></div>
        </div>
        <div className={s.art}>
          <Image src="/campanha/missao/estudante.webp" fill preload sizes="(max-width: 760px) 100vw, 650px" alt="Estudante de medicina de pijama cirúrgico, com caneta, tablet e caderno, em traços de quadrinhos." />
          <span className={s.sticker} aria-hidden="true">Bora pro<br />plantão!</span>
        </div>
      </section>
      <section id="ferramentas" className={s.tools}>
        <div className={s.sectionHead}><div><h2><span aria-hidden="true">☆</span> Kit de estudo</h2><p>Quatro ferramentas gratuitas para usar antes mesmo de criar sua conta.</p></div></div>
        <div className={s.cards}>{tools.map(([image, slug, title, description]) =>
          <Link href={'/ferramentas/' + slug} className={s.tool} key={slug}>
            <div className={s.thumb}><Image src={'/campanha/missao/' + image + '.webp'} fill alt="" sizes="(max-width: 550px) 90vw, (max-width: 840px) 45vw, 270px" /></div>
            <div className={s.cardBody}><h3>{title} <span aria-hidden="true">↗</span></h3><p>{description}</p></div>
          </Link>)}</div>
      </section>
      <section id="metodo" className={s.method}>
        <h2>Por dentro do <em>plantão</em></h2>
        <div className={s.steps}>
          <article><strong>10 questões</strong><h3>Resolva com a turma</h3><p>Todos recebem os mesmos casos do dia. Marque a alternativa e registre sua confiança na resposta.</p></article>
          <article><strong>Comentário em camadas</strong><h3>Investigue a pista</h3><p>Leia a resposta curta, acompanhe o raciocínio clínico e entenda por que as outras alternativas falham.</p></article>
          <article><strong>Liga das Faculdades</strong><h3>Some XP para sua equipe</h3><p>Ao terminar, compare seu resultado com o da turma e acompanhe sua faculdade na classificação.</p></article>
        </div>
      </section>
      <section className={s.extra}>
        <div className={s.extraArt}><Image src="/mascotes/especialistas/cardiologia-instrumento.webp" fill sizes="220px" alt="" /></div>
        <div><p className={s.eyebrow}>NA ASSINATURA</p><h2>Volte ao que errou.</h2><p>Retome os casos no caderno de erros e na revisão espaçada. Monte treinos por área e teste seu ritmo em simulados completos.</p></div>
        <Link className={s.secondary} href="/planos">Comparar planos</Link>
      </section>
      <section className={s.close}><div><h2>Qual é a sua <em>hipótese?</em></h2><p>O primeiro caso está no Plantão do Dia. Acesso gratuito, sem cartão.</p></div>
        <Link className={s.cta} href={start}>Abrir meu plantão <span aria-hidden="true">↗</span></Link>
      </section>
    </main>
    <footer className={s.footer}><Brand /><nav aria-label="Rodapé"><Link href="/metodo">Método</Link><Link href="/provas">Provas</Link><Link href="/termos">Termos</Link><Link href="/privacidade">Privacidade</Link></nav></footer>
  </div>;
}
