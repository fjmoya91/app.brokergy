# Que Chrome ELIJA SOLO el certificado personal de quien presenta al identificarse con
# «Certificado Digital» en las sedes que lo piden por TLS (la Comunidad de Madrid:
# gestiona3.madrid.org/auto_login → selector nativo de Chrome, que la extensión no puede pulsar).
#
# Es la política de Chrome «AutoSelectCertificateForUrls» (HKCU, solo este usuario de Windows):
# por cada patrón de sede, el certificado que casa con el EMISOR y el NOMBRE del certificado del
# almacén. En el almacén hay certificados de varias personas (y el de representante de Brokergy):
# por eso se fija el NOMBRE COMPLETO del personal, nunca «el primero». La JCCM no lo necesita
# (se identifica con AutoFirma y certificado.js).
#
# Cambia una configuración del navegador: EN SECO por defecto (dice lo que escribiría);
# con -Aplicar lo escribe, solo con el «sí» del usuario. Hay que reiniciar Chrome (o
# chrome://policy → «Volver a cargar políticas») para que lo tome. -Quitar lo deshace.
# No enseña el NIF (va dentro del nombre del certificado de la FNMT).
#
# Uso: powershell -ExecutionPolicy Bypass -File auto_certificado_chrome.ps1 [-Titular MOYA_LOPEZ] [-Huella <huella>] [-Aplicar | -Quitar]
#   -Huella elige un certificado CONCRETO por su huella (p. ej. el de REPRESENTANTE de Brokergy, que
#   en el IVACE es el gestor que valida y paga). Va como parámetro y no solo en CEE_PRESENTA_HUELLA
#   porque el relanzamiento elevado (UAC) no hereda las variables de entorno: sin él escribía el
#   personal (26RES060_291, 02/12/2026).
param([string]$Titular = 'MOYA_LOPEZ', [string]$Huella = $env:CEE_PRESENTA_HUELLA, [switch]$Aplicar, [switch]$Quitar,
      [string[]]$Sedes = @('https://[*.]madrid.org', 'https://[*.]comunidad.madrid'))
$titular = ($Titular -replace '_', ' ').ToUpper()
$clave = 'HKCU:\Software\Policies\Google\Chrome\AutoSelectCertificateForUrls'
$ocultar = { param($s) $s -replace '[0-9XYZ]\d{7}[A-Z]', '<NIF>' }

# Lo que ya hay (de antes, nuestro o de otro): no se pisa.
$actuales = @{}
if (Test-Path $clave) { $k = Get-Item $clave; foreach ($n in $k.GetValueNames()) { $actuales[$n] = $k.GetValue($n) } }
# «Nuestros»: los de Madrid y los de las sedes pedidas ahora (p. ej. Cl@ve para Valencia:
# `-Sedes 'https://pasarela-ident.clave.gob.es'`, que es donde Cl@ve pide el certificado por TLS).
$patronesNuestros = @('https://[*.]madrid.org', 'https://[*.]comunidad.madrid') + $Sedes
$nuestros = @($actuales.Keys | Where-Object { try { $patronesNuestros -contains ($actuales[$_] | ConvertFrom-Json).pattern } catch { $false } })

if ($Quitar) {
  if (-not $nuestros.Count) { "NADA QUE QUITAR"; exit 0 }
  foreach ($n in $nuestros) { "QUITO  [$n] $(& $ocultar $actuales[$n])"; Remove-ItemProperty -Path $clave -Name $n }
  "`nHECHO: reinicia Chrome para que deje de elegirlo solo"; exit 0
}

$certs = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object {
  $_.HasPrivateKey -and $_.NotBefore -lt (Get-Date) -and $_.NotAfter -gt (Get-Date) -and
  $_.Subject -match "^CN=$([regex]::Escape($titular))\b" -and $_.Subject -notmatch '\(R:' } | Sort-Object NotAfter -Descending)
if ($Huella) { $certs = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Thumbprint -eq $Huella.Trim() -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) }) }
if (-not $certs.Count) { "FALTA  No hay en el almacén de Windows un certificado personal vigente de $titular (con su clave privada)"; exit 1 }
$c = $certs[0]
$cn = $c.GetNameInfo('SimpleName', $false)
$emisor = $c.GetNameInfo('SimpleName', $true)
# Si hay OTRO vigente con el mismo nombre y emisor, Chrome no sabría cuál: se dice y no se escribe.
$gemelos = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) -and
  $_.GetNameInfo('SimpleName', $false) -eq $cn -and $_.GetNameInfo('SimpleName', $true) -eq $emisor })
"Certificado: $(& $ocultar $cn) ($emisor, hasta $($c.NotAfter.ToString('dd/MM/yyyy')))"
if ($gemelos.Count -gt 1) { "AVISO  hay $($gemelos.Count) certificados vigentes con ese nombre y emisor: Chrome volvería a preguntar. Borra el viejo del almacén antes."; exit 1 }

$valores = foreach ($s in $Sedes) {
  [pscustomobject]@{ pattern = $s; filter = [pscustomobject]@{ ISSUER = [pscustomobject]@{ CN = $emisor }; SUBJECT = [pscustomobject]@{ CN = $cn } } } | ConvertTo-Json -Compress -Depth 5
}
$libre = 1; $usados = @($actuales.Keys | Where-Object { $_ -match '^\d+$' } | ForEach-Object { [int]$_ })
$plan = @()
foreach ($v in $valores) {
  $patron = ($v | ConvertFrom-Json).pattern
  $ya = $nuestros | Where-Object { ($actuales[$_] | ConvertFrom-Json).pattern -eq $patron } | Select-Object -First 1
  if ($ya) { $nombre = $ya } else { while ($usados -contains $libre) { $libre++ }; $nombre = "$libre"; $usados += $libre }
  $plan += [pscustomobject]@{ Nombre = $nombre; Valor = $v; Igual = ($ya -and $actuales[$ya] -eq $v) }
}
foreach ($p in $plan) { "$(if ($p.Igual) { 'YA ESTÁ' } else { 'ESCRIBIRÍA' })  [$($p.Nombre)] $(& $ocultar $p.Valor)" }

if (-not $Aplicar) { "`nEN SECO: nada escrito. Con -Aplicar (y el «sí» del usuario) se escribe en $clave"; exit 0 }
try {
  if (-not (Test-Path $clave)) { New-Item -Path $clave -Force -ErrorAction Stop | Out-Null }
  foreach ($p in $plan) { if (-not $p.Igual) { New-ItemProperty -Path $clave -Name $p.Nombre -Value $p.Valor -PropertyType String -Force -ErrorAction Stop | Out-Null } }
} catch [System.UnauthorizedAccessException], [System.Security.SecurityException] {
  # HKCU\Software\Policies solo lo escriben los ADMINISTRADORES (así lo protege Windows). Se relanza
  # este mismo script elevado: sale el aviso de Control de cuentas de usuario y lo acepta el usuario.
  # Con la misma cuenta, el HKCU elevado es el mismo; si el UAC pide la clave de OTRO usuario, se
  # escribiría en el suyo: entonces no sirve (lo dice la comprobación de abajo).
  if ($env:AUTO_CERT_ELEVADO) { "ERROR  ni elevado se puede escribir en $clave"; exit 1 }
  "Sin permiso en $clave (solo administradores): relanzo elevado; acepta el aviso de Windows (UAC)."
  $args = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    "`$env:AUTO_CERT_ELEVADO='1'; & '$PSCommandPath' -Titular '$Titular' -Huella '$Huella' -Aplicar -Sedes @('$($Sedes -join "','")')")
  try { Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList $args -ErrorAction Stop }
  catch { "NO ESCRITO: no se ha aceptado el aviso de Windows (UAC)."; exit 1 }
}
# Se comprueba leyendo, nunca se da por escrito.
$k = if (Test-Path $clave) { Get-Item $clave } else { $null }
$faltan = @($plan | Where-Object { -not $k -or $k.GetValue($_.Nombre) -ne $_.Valor })
if ($faltan.Count) { "NO ESCRITO: faltan $($faltan.Count) de $($plan.Count) entradas en $clave"; exit 1 }
"`nESCRITO y comprobado. Reinicia Chrome (o chrome://policy → «Volver a cargar políticas»): en chrome://policy debe salir AutoSelectCertificateForUrls sin error."
