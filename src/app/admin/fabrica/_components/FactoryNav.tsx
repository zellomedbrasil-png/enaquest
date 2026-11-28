"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const BASE = "/admin/fabrica";
const TABS: [string, string, string[]][] = [
  ["", "Início", []],
  ["/entrada", "Colar e importar", []],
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
    <nav aria-label="Fábrica" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {TABS.map(([href, label, also]) => {
        const active = href === "" ? path === BASE : [href, ...also].some((prefix) => path.startsWith(BASE + prefix));
        return (
          <Link key={href} href={BASE + href} className={`btn btn-sm ${active ? "btn-primary" : "btn-ghost"}`} aria-current={active ? "page" : undefined}>
            {label}
            {href === "/revisao" && pending > 0 ? ` (${pending})` : ""}
          </Link>
        );
      })}
    </nav>
  );
}
