"""Extrai o texto de um PDF para a ingestão da fábrica (mesma biblioteca de scripts/materiais).

Prova em duas colunas é lida coluna por coluna. As páginas saem separadas por \\f, para o leitor
reconhecer cabeçalho e rodapé repetidos. PDF só com imagem (digitalizado) sai com código 3.

Uso: python scripts/factory/pdf_text.py arquivo.pdf
"""
import sys

import pymupdf  # PyMuPDF

sys.stdout.reconfigure(encoding="utf-8")


def page_text(page):
    blocks = [b for b in page.get_text("blocks") if b[6] == 0 and b[4].strip()]
    middle = page.rect.width / 2
    left = [b for b in blocks if b[2] <= middle + 8]
    right = [b for b in blocks if b[0] >= middle - 8]
    # Só trata como duas colunas quando os dois lados têm texto de verdade (não um número de página à direita).
    total = sum(len(b[4]) for b in blocks) or 1
    sides = [sum(len(b[4]) for b in side) / total for side in (left, right)]
    if min(sides) >= 0.25 and sum(sides) >= 0.7:
        columns_top = min(b[1] for b in left + right)
        wide = [b for b in blocks if b not in left and b not in right]
        ordered = (
            sorted((b for b in wide if b[1] < columns_top), key=lambda b: b[1])
            + sorted(left, key=lambda b: (b[1], b[0]))
            + sorted(right, key=lambda b: (b[1], b[0]))
            + sorted((b for b in wide if b[1] >= columns_top), key=lambda b: b[1])
        )
    else:
        ordered = sorted(blocks, key=lambda b: (round(b[1]), b[0]))
    return "\n".join(b[4].rstrip("\n") for b in ordered)


with pymupdf.open(sys.argv[1]) as doc:
    pages = [page_text(page) for page in doc]

if sum(len(p) for p in pages) < 80 * max(1, len(pages)):
    sys.stderr.write("PDF quase sem texto: parece digitalizado e precisa de OCR.\n")
    sys.exit(3)
sys.stdout.write("\f".join(pages))
