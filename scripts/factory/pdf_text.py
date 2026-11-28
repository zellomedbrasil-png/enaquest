"""Extrai o texto de um PDF para a ingestão da fábrica (mesma biblioteca de scripts/materiais).

Uso: python scripts/factory/pdf_text.py arquivo.pdf
"""
import sys

import pymupdf  # PyMuPDF

sys.stdout.reconfigure(encoding="utf-8")
with pymupdf.open(sys.argv[1]) as doc:
    for page in doc:
        sys.stdout.write(page.get_text())
        sys.stdout.write("\n")
