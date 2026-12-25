# Copy one value from .env to the Windows clipboard.
#
# The value never appears on screen. The script prints only the name and
# the length, so the secret cannot leak into a transcript, a log, or a
# screen share.
#
#   powershell -NoProfile -File scripts/copy-env-to-clipboard.ps1 STRIPE_SECRET_KEY
#   powershell -NoProfile -File scripts/copy-env-to-clipboard.ps1 STRIPE_WEBHOOK_SECRET
param(
  [Parameter(Mandatory = $true)]
  [string]$Name
)

$envFile = Join-Path $PSScriptRoot "..\.env"
if (-not (Test-Path $envFile)) {
  Write-Output "no .env at $envFile"
  exit 1
}

$line = Get-Content $envFile | Where-Object { $_ -like "$Name=*" } | Select-Object -First 1
if (-not $line) {
  Write-Output "$Name is not in .env"
  exit 1
}

$value = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
if ($value.Length -eq 0) {
  Write-Output "$Name is empty"
  exit 1
}

Set-Clipboard -Value $value
Write-Output "$Name copied to the clipboard ($($value.Length) chars)"
