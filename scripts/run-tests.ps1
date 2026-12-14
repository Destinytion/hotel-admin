# Runs the browser test suites, one after another, each against its own
# throwaway database (hotel_admin_test_<suite>) and its own copy of the app.
# Your own database and `npm run dev` are left alone.
#
#   powershell -File scripts/run-tests.ps1                 # every suite
#   powershell -File scripts/run-tests.ps1 formats,items   # some of them
#   powershell -File scripts/run-tests.ps1 -NoBuild        # reuse the last build
#
# Needs: PostgreSQL on this computer (the server in .env.local's DATABASE_URL),
# Microsoft Edge, and `npm install`. Output and screenshots go to test-output/.

param(
  [string[]]$Suites = @("workflow", "access", "items", "formats", "receipts", "reports", "extras", "zoho", "multi-user", "flow", "back", "autosave", "bookings"),
  [switch]$NoBuild
)
$ErrorActionPreference = "Stop"
# With -File, "formats,items" arrives as one string.
$Suites = @($Suites | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
Set-Location (Split-Path $PSScriptRoot -Parent)

$edge = @("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "C:\Program Files\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw "Microsoft Edge was not found." }
$pgBin = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\psql.exe" | Sort-Object FullName -Descending | Select-Object -First 1
$env:PATH = "$($pgBin.DirectoryName);$env:PATH"

$envFile = Get-Content .env.local
$baseUrl = (($envFile | Select-String '^DATABASE_URL=').Line -replace '^DATABASE_URL=', '').Trim()
$secret = (($envFile | Select-String '^BETTER_AUTH_SECRET=').Line -replace '^BETTER_AUTH_SECRET=', '').Trim()
if ($baseUrl -match 'supabase|neon|amazonaws') { throw "Refusing: .env.local points at a hosted database." }
$server = $baseUrl -replace '/[^/?]+(\?.*)?$', ''
$today = [System.TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, "India Standard Time").ToString("yyyy-MM-dd")
$out = Join-Path (Get-Location) "test-output"
New-Item -ItemType Directory -Force $out | Out-Null

# Logins each suite expects, and what else it needs.
$owner = @(, @("Owner", "owner@example.com", "owner-pass-12345"))
$plan = @{
  "workflow"   = @{ users = $owner; inventory = $true; args = { param($b) @($b, "owner@example.com", "owner-pass-12345", $today) } }
  "access"     = @{ users = @(); setup = "access-setup-code-2026"; args = { param($b) @($b, "access-setup-code-2026") } }
  "items"      = @{ users = $owner; inventory = $true; args = { param($b) @($b, $today) } }
  "formats"    = @{ users = $owner; seed = $true; args = { param($b) @($b, $today) } }
  "receipts"   = @{ users = $owner + @(, @("Second", "second@example.com", "second-pass-12345")); args = { param($b) @($b, $today) } }
  "reports"    = @{ users = $owner; hotels = $true; args = { param($b) @($b, $today) } }
  "extras"     = @{ users = $owner; hotels = $true; args = { param($b) @($b, $today) } }
  "zoho"       = @{ users = $owner; zoho = $true; args = { param($b) @($b) } }
  "multi-user" = @{ inventory = $true; users = @("Asha", "Bilal", "Chitra", "Dev" | ForEach-Object { , @($_, "$($_.ToLower())@example.com", "multi-user-pass-123") }); args = { param($b) @($b) } }
  "flow"       = @{ users = $owner; inventory = $true; seed = $true; script = "flow-dry-run"; args = { param($b) @($b, "owner@example.com", "owner-pass-12345") } }
  # On a phone, Back closes a sheet, a list or a panel instead of leaving the screen.
  "back"       = @{ users = $owner; seed = $true; script = "phone-back-test"; args = { param($b) @($b, "owner@example.com", "owner-pass-12345") } }
  # A bill saves itself as a draft while it is typed, and Start fresh clears it.
  "autosave"   = @{ users = $owner; seed = $true; args = { param($b) @($b, "owner@example.com", "owner-pass-12345") } }
  # A booking's money is counted once and stays with the booking (cancelled bills, revisions, proformas, name changes).
  "bookings"   = @{ users = $owner; seed = $true; args = { param($b) @($b, "owner@example.com", "owner-pass-12345") } }
}

if (-not $NoBuild) {
  Write-Host "Building the app into .next-test ..."
  $env:NEXT_DIST_DIR = ".next-test"
  & npx next build 2>&1 | Select-Object -Last 5 | Write-Host
  if ($LASTEXITCODE) { throw "The build failed." }
}

$summary = @()
$port = 3100
foreach ($suite in $Suites) {
  $p = $plan[$suite]
  if (-not $p) { Write-Host "Unknown suite: $suite"; continue }
  $port++
  $dbName = "hotel_admin_test_$($suite -replace '-', '_')"
  $dbUrl = "$server/$dbName"
  Write-Host "`n=== $suite  (database $dbName, port $port)"

  # A fresh database with the tables.
  psql "$server/postgres" -X -q -c "drop database if exists $dbName with (force)" -c "create database $dbName" | Out-Null
  $env:DATABASE_URL = $dbUrl
  & npx drizzle-kit migrate 2>&1 | Out-Null
  if ($p.seed) { & node scripts/seed-company.mjs 2>&1 | Out-Null }
  foreach ($u in $p.users) { & node scripts/users.mjs add $u[0] $u[1] $u[2] 2>&1 | Out-Null }

  # Its own copy of the app.
  $env:NEXT_DIST_DIR = ".next-test"
  $env:BETTER_AUTH_URL = "http://localhost:$port"
  $env:BETTER_AUTH_SECRET = $secret
  $env:SETUP_CODE = if ($p.setup) { $p.setup } else { "" }
  # Bills take typed rooms only, as live does. The suites that test rooms from Inventory switch that back on.
  $env:INVENTORY_IN_BILLS = if ($p.inventory) { "1" } else { "" }
  # Inventory, hotel payments and their reports are hidden on live. Suites that test them show them.
  $env:INVENTORY_SCREEN = if ($p.inventory -or $p.hotels) { "1" } else { "" }
  if ($p.zoho) { $env:ZOHO_CLIENT_ID = "test-client"; $env:ZOHO_CLIENT_SECRET = "test-secret"; $env:ZOHO_ACCOUNTS_URL = "http://localhost:3200" }
  else { $env:ZOHO_CLIENT_ID = ""; $env:ZOHO_CLIENT_SECRET = ""; Remove-Item Env:ZOHO_ACCOUNTS_URL -ErrorAction SilentlyContinue }
  $app = Start-Process node -ArgumentList "node_modules/next/dist/bin/next", "start", "-p", "$port" -PassThru -WindowStyle Hidden -RedirectStandardOutput "$out\$suite-server.log" -RedirectStandardError "$out\$suite-server.err"
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    try { $up = (Invoke-WebRequest "http://localhost:$port/api/health" -TimeoutSec 5 -SkipHttpErrorCheck).StatusCode -eq 200 } catch { Start-Sleep 1 }
  }
  if (-not $up) { Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue; $summary += "$suite : the app did not start"; continue }

  $script = if ($p.script) { $p.script } else { "$suite-test" }
  $shots = Join-Path $out $suite
  New-Item -ItemType Directory -Force $shots | Out-Null
  # @() keeps a one-item list a list; otherwise PowerShell splats the URL letter by letter.
  $suiteArgs = @(& $p.args "http://localhost:$port")
  & node "scripts/$script.mjs" $edge $shots @suiteArgs *> "$out\$suite.log"
  $code = $LASTEXITCODE
  Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
  $log = Get-Content "$out\$suite.log"
  $pass = ($log | Select-String '^PASS').Count
  $fail = ($log | Select-String '^FAIL').Count
  $line = "$suite : $pass passed, $fail failed" + $(if ($code -and -not $fail) { " (exited with an error, see test-output\$suite.log)" } else { "" })
  Write-Host $line
  $log | Select-String '^FAIL' | Select-Object -First 15 | ForEach-Object { Write-Host "   $($_.Line)" }
  $summary += $line
}
Write-Host "`n=== Summary"
$summary | ForEach-Object { Write-Host $_ }
