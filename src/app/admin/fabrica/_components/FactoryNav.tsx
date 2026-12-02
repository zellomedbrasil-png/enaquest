"use client";

import styles from "../factory.module.css";
import Link from "next/link";
import { usePathname } from "next/navigation";

const BASE = "/admin/fabrica";
const TABS: [string, string, string[]][] = [
  ["", "Início", []],
  ["/entrada", "Colar e importar", ["/importar"]],
  ["/revisao", "Revisão", ["/item"]],
  ["/banco", "Banco de questões", []],
  ["/producao", "Produção", ["/novo", "/lote"]],
  ["/conhecimento", "Conhecimento", []],
  ["/bancas", "Bancas", []],
  ["/custos", "Custos e worker", []],
];

export function FactoryNav({ pending }: { pending: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Fábrica" className={styles.tabs}>
      {TABS.map(([href, label, also]) => {
        const active = href === "" ? path === BASE : [href, ...also].some((prefix) => path.startsWith(BASE + prefix));
        return (
          <Link key={href} href={BASE + href} aria-current={active ? "page" : undefined}>
            {label}
            {href === "/revisao" && pending > 0 ? <span>{pending}</span> : ""}
          </Link>
        );
      })}
    </nav>
  );
}
