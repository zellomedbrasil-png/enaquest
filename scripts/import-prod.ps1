# Importa um lote de questões como RASCUNHO no Supabase de produção.
# Nada é publicado aqui: a publicação continua dependendo da aprovação no painel editorial (/admin).
# A chave service_role é pedida na hora, não aparece na tela e não é gravada em arquivo.
# Uso: powershell -ExecutionPolicy Bypass -File scripts\import-prod.ps1 [content\lots\piloto-001.json]
param([string]$Lote = "content/lots/piloto-001.json")

$ErrorActionPreference = "Stop"
$secure = Read-Host "Cole a chave service_role do Supabase de producao e aperte Enter (ela nao aparece na tela)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:SUPABASE_SERVICE_ROLE_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if (-not $env:SUPABASE_SERVICE_ROLE_KEY) { throw "Nenhuma chave informada." }

# O import-lot.ts lê o .env.local, mas variáveis já definidas aqui têm prioridade sobre ele.
$env:NEXT_PUBLIC_SUPABASE_URL = "https://zjzgouelgnirjbqxnrqy.supabase.co"
Write-Host "Importando $Lote como rascunho em zjzgouelgnirjbqxnrqy..."
npx tsx scripts/import-lot.ts $Lote
Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY
