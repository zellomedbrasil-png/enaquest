import { redirect } from "next/navigation";

/** A importação agora fica na tela de entrada. */
export default function ImportPage() {
  redirect("/admin/fabrica/entrada");
}
