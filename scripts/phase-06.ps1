#requires -Version 5.1
param(
  [Parameter(Mandatory = $true)][ValidateSet('06.1','06.2','06.3','06.4')][string]$Checkpoint,
  [Parameter(Mandatory = $true)][string]$ExpectedHead
)
$ErrorActionPreference = 'Stop'
$branch = 'feature/saweria-leaderboard-v1.2.0'
$originalEnvironment = @{}
$isolatedNames = @('DATABASE_URL','DIRECT_URL','BETTER_AUTH_URL','BETTER_AUTH_SECRET','TRACKING_CODE_HMAC_KEY_V1','TRACKING_URL_HMAC_KEY_V1','RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1','DONOR_IDENTITY_SECRET','DONOR_CONSENT_SECRET','SAWERIA_STREAMING_KEY','SAWERIA_WEBHOOK_ENABLED','BAWEAN_DISPOSABLE_DB')
foreach ($name in $isolatedNames) { $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }

function Run([string]$program, [string[]]$arguments) {
  & $program @arguments
  if ($LASTEXITCODE -ne 0) { throw "$program failed with exit code $LASTEXITCODE" }
}
function Pass([string]$label) { Write-Host "PASS $label" -ForegroundColor Green }
function RemoteHead {
  $line = & git ls-remote origin "refs/heads/$branch"
  if ($LASTEXITCODE -ne 0 -or -not $line) { throw 'Cannot verify remote feature branch.' }
  return ($line -split '\s+')[0]
}

try {
  if ((& git branch --show-current).Trim() -ne $branch -or $LASTEXITCODE -ne 0) { throw 'Wrong branch.' }
  if ((& git rev-parse HEAD).Trim() -ne $ExpectedHead -or $LASTEXITCODE -ne 0) { throw 'Unexpected local HEAD.' }
  if ((RemoteHead) -ne $ExpectedHead) { throw 'Remote branch advanced unexpectedly.' }
  $config = Get-Content 'vercel.json' -Raw | ConvertFrom-Json
  if ($config.git.deploymentEnabled.$branch -ne $false) { throw 'Feature branch auto-deploy exclusion is missing.' }
  if (@(& git diff --cached --name-only).Count -ne 0 -or $LASTEXITCODE -ne 0) { throw 'Unexpected staged files.' }

  switch ($Checkpoint) {
    '06.1' {
      $files = @('src/lib/donations/admin-dashboard.ts','src/app/admin/donasi/page.tsx','tests/unit/donation-admin-dashboard.test.ts','scripts/phase-06.ps1')
      $message = 'feat(donations): add private admin donation dashboard'
      Run 'npx.cmd' @('vitest','run','tests/unit/donation-admin-dashboard.test.ts','--maxWorkers=2')
    }
    '06.2' {
      $files = @('src/lib/donations/consent.ts','src/app/api/admin/donations/review/route.ts','src/components/admin/donation-review-form.tsx','prisma/schema.prisma','prisma/migrations/20261222130000_add_donation_visibility_audit/migration.sql','tests/unit/donation-consent.test.ts','tests/integration/donation-security.integration.test.ts','scripts/test/run-postgres-integration.mjs','scripts/phase-06.ps1')
      $message = 'feat(donations): audit visibility moderation and consent recovery'
      Run 'npx.cmd' @('vitest','run','tests/unit/donation-consent.test.ts','--maxWorkers=2')
      Run 'npm.cmd' @('run','test:postgres')
    }
    '06.3' {
      $files = @('src/lib/donations/historical-import.ts','src/lib/donations/admin-dashboard.ts','src/app/api/admin/donations/import/route.ts','src/components/admin/donation-import-form.tsx','src/app/admin/donasi/page.tsx','public/templates/donasi-historis.csv','prisma/schema.prisma','prisma/migrations/20261222140000_add_legacy_public_id/migration.sql','tests/unit/donation-historical-import.test.ts','tests/unit/donation-admin-dashboard.test.ts','tests/integration/donation-import.integration.test.ts','scripts/test/run-postgres-integration.mjs','scripts/phase-06.ps1')
      $message = 'feat(donations): add safe historical CSV import'
      Run 'npx.cmd' @('vitest','run','tests/unit/donation-historical-import.test.ts','--maxWorkers=2')
      Run 'npm.cmd' @('run','test:postgres')
    }
    '06.4' {
      $files = @('prisma/migrations/20261222150000_add_donation_consent_retention/migration.sql','src/app/api/internal/photo-cleanup/route.ts','src/lib/donations/admin-dashboard.ts','scripts/test/run-postgres-integration.mjs','tests/unit/generated-graphic-cleanup-route.test.ts','docs/SAWERIA_LEADERBOARD.md','docs/ADMINISTRATOR_SETUP.md','docs/PRODUCTION_RELEASE_RUNBOOK.md','tests/integration/donation-retention.integration.test.ts','scripts/phase-06.ps1')
      $message = 'docs(donations): finalize retention and Phase 06 QA'
      Run 'npm.cmd' @('run','prisma:validate')
      Run 'npm.cmd' @('run','prisma:generate')
      Run 'npx.cmd' @('vitest','run','--maxWorkers=2')
      Run 'npm.cmd' @('run','test:postgres')
      Run 'npm.cmd' @('run','test:e2e:postgres')
      # Build must never inherit local Production credentials.
      $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
      foreach ($name in @('BETTER_AUTH_SECRET','TRACKING_CODE_HMAC_KEY_V1','TRACKING_URL_HMAC_KEY_V1','RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1','DONOR_IDENTITY_SECRET','DONOR_CONSENT_SECRET','SAWERIA_STREAMING_KEY')) {
        $bytes = New-Object byte[] 32; $random.GetBytes($bytes)
        [Environment]::SetEnvironmentVariable($name, [Convert]::ToBase64String($bytes), 'Process')
      }
      [Environment]::SetEnvironmentVariable('DATABASE_URL','postgresql://bawean_app@127.0.0.1:1/bawean_disposable_test','Process')
      [Environment]::SetEnvironmentVariable('DIRECT_URL','postgresql://postgres@127.0.0.1:1/bawean_disposable_test','Process')
      [Environment]::SetEnvironmentVariable('BETTER_AUTH_URL','https://isolated-build.example.invalid','Process')
      [Environment]::SetEnvironmentVariable('SAWERIA_WEBHOOK_ENABLED','false','Process')
      [Environment]::SetEnvironmentVariable('BAWEAN_DISPOSABLE_DB','1','Process')
      Run 'npm.cmd' @('run','build')
    }
  }
  $current = @(& git status --porcelain=v1 -uall | ForEach-Object { $_.Substring(3).Replace('\','/') })
  if ($LASTEXITCODE -ne 0 -or @(Compare-Object ($files | Sort-Object) ($current | Sort-Object)).Count -ne 0) { throw 'Worktree differs from checkpoint manifest.' }
  Run 'npm.cmd' @('run','lint')
  Run 'npm.cmd' @('run','typecheck')
  Run 'git' @('diff','--check')
  Run 'git' (@('add','--') + $files)
  $staged = @(& git diff --cached --name-only)
  if ($LASTEXITCODE -ne 0 -or @(Compare-Object ($files | Sort-Object) ($staged | Sort-Object)).Count -ne 0) { throw 'Staged manifest mismatch.' }
  if (@($staged | Where-Object { $_ -match '(^|/)(\.env($|\.)|\.vercel/|.*\.(?:pem|key|gpg)$)' }).Count -gt 0) { throw 'Sensitive file in staged manifest.' }
  Run 'git' @('diff','--cached','--check')
  $stagedPatch = (& git diff --cached --unified=0) -join "`n"
  if ($LASTEXITCODE -ne 0 -or $stagedPatch -match '-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|postgres(?:ql)?://[^\s:@]+:[^\s@]+@') { throw 'Potential credential in staged diff.' }
  Run 'git' @('commit','-m',$message)
  $localHead = (& git rev-parse HEAD).Trim()
  if ($LASTEXITCODE -ne 0) { throw 'Could not verify commit.' }
  if ((RemoteHead) -ne $ExpectedHead) { throw 'Remote advanced before push.' }
  $pushed = $false
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    & git push origin "HEAD:refs/heads/$branch"
    if ($LASTEXITCODE -eq 0) { $pushed = $true; break }
    if ((RemoteHead) -ne $ExpectedHead) { throw 'Remote changed after failed push.' }
    if ($attempt -lt 3) { Start-Sleep -Seconds (2 * $attempt) }
  }
  if (-not $pushed -or (RemoteHead) -ne $localHead) { throw 'Push failed or remote SHA mismatch.' }
  Pass "$Checkpoint commit and push $localHead"
} catch {
  Write-Host "FAIL $($_.Exception.Message)" -ForegroundColor Red
  exit 1
} finally {
  foreach ($name in $isolatedNames) { [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], 'Process') }
}
