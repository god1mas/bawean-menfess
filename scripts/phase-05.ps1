#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$branch = 'feature/saweria-leaderboard-v1.2.0'
$expectedBase = 'b92fb299dec212c84e0e29095bfa68aaf4de701f'
$originalEnvironment = @{}
$isolatedNames = @('DATABASE_URL','DIRECT_URL','BETTER_AUTH_URL','BETTER_AUTH_SECRET','TRACKING_CODE_HMAC_KEY_V1','TRACKING_URL_HMAC_KEY_V1','RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1','DONOR_IDENTITY_SECRET','DONOR_CONSENT_SECRET','SAWERIA_STREAMING_KEY','SAWERIA_WEBHOOK_ENABLED','BAWEAN_DISPOSABLE_DB')
foreach ($name in $isolatedNames) { $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }

function Run([string]$program, [string[]]$arguments) {
  & $program @arguments
  if ($LASTEXITCODE -ne 0) { throw "$program failed with exit code $LASTEXITCODE" }
}
function Pass([string]$label) { Write-Host "PASS $label" -ForegroundColor Green }
function Checkpoint([string]$label, [string]$message, [string[]]$files) {
  Run 'git' (@('add', '--') + $files)
  $actual = @(git diff --cached --name-only)
  if ($LASTEXITCODE -ne 0 -or @(Compare-Object ($files | Sort-Object) ($actual | Sort-Object)).Count -ne 0) {
    throw "Staged manifest differs from approved $label manifest."
  }
  Run 'git' @('diff', '--cached', '--check')
  Run 'git' @('commit', '-m', $message)
  $parentHead = (git rev-parse HEAD^).Trim()
  $remoteHead = git ls-remote origin "refs/heads/$branch"
  if ($LASTEXITCODE -ne 0 -or -not $remoteHead -or ($remoteHead -split '\s+')[0] -ne $parentHead) { throw "Remote branch conflict before $label push." }
  $pushed = $false
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    & git push origin "HEAD:refs/heads/$branch"
    if ($LASTEXITCODE -eq 0) { $pushed = $true; break }
    $remoteHead = git ls-remote origin "refs/heads/$branch"
    if ($LASTEXITCODE -eq 0 -and $remoteHead -and ($remoteHead -split '\s+')[0] -ne $parentHead) { throw "Remote branch conflict after $label push failure." }
    if ($attempt -lt 3) { Start-Sleep -Seconds (2 * $attempt) }
  }
  if (-not $pushed) { throw "GitHub push failed after three attempts at $label." }
  $localHead = (git rev-parse HEAD).Trim()
  $remoteLine = git ls-remote origin "refs/heads/$branch"
  if ($LASTEXITCODE -ne 0 -or -not $remoteLine -or ($remoteLine -split '\s+')[0] -ne $localHead) { throw "Remote SHA mismatch after $label." }
  Pass "$label commit/push $localHead"
}

try {
  if ((git branch --show-current).Trim() -ne $branch) { throw 'Wrong branch.' }
  if ((git rev-parse HEAD).Trim() -ne $expectedBase) { throw 'Unexpected HEAD; stop before staging.' }
  $remoteBefore = git ls-remote origin "refs/heads/$branch"
  if ($LASTEXITCODE -ne 0) { throw 'Cannot verify remote feature branch.' }
  if ($remoteBefore -and ($remoteBefore -split '\s+')[0] -ne $expectedBase) { throw 'Remote feature branch advanced unexpectedly.' }
  $config = Get-Content 'vercel.json' -Raw | ConvertFrom-Json
  if ($config.git.deploymentEnabled.$branch -ne $false) { throw 'Feature branch must be excluded from automatic Vercel deployments.' }
  $task1 = @('prisma/schema.prisma','prisma/migrations/20261221150000_add_donation_publication_audit/migration.sql','src/lib/donations/leaderboard.ts','src/app/api/public/donations/route.ts','tests/unit/donation-leaderboard.test.ts','tests/integration/donation-leaderboard.integration.test.ts','scripts/test/run-postgres-integration.mjs','vercel.json')
  $task2 = @('src/lib/donations/consent.ts','src/lib/donations/prepare.ts','src/lib/donations/read-small-json.ts','src/lib/donations/request-origin.ts','src/lib/public-api/contracts.ts','src/app/api/public/donations/consent/route.ts','src/app/api/admin/donations/review/route.ts','src/app/admin/donasi/page.tsx','src/components/admin/donation-review-form.tsx','src/app/admin/page.tsx','src/app/privasi/page.tsx','tests/unit/donation-consent.test.ts','tests/unit/donation-origin.test.ts','tests/integration/donation-security.integration.test.ts')
  $task3 = @('src/components/public/donation-consent-form.tsx','src/components/public/donation-leaderboard.tsx','src/components/public/support-link.tsx','src/components/public/submit-form.tsx','src/app/donatur/page.tsx','src/app/donatur/dukung/page.tsx','src/app/page.tsx','tests/e2e/donation-leaderboard.spec.ts','tests/e2e/public-flow.spec.ts','tests/unit/support-link.test.ts')
  $task4 = @('docs/SAWERIA_LEADERBOARD.md','CHANGELOG.md','package.json','package-lock.json','scripts/phase-05.ps1','tests/e2e/admin-graphics.spec.ts')
  $manifest = @($task1 + $task2 + $task3 + $task4)
  $current = @(git status --porcelain=v1 -uall | ForEach-Object { $_.Substring(3).Replace('\','/') })
  if ($LASTEXITCODE -ne 0 -or @(Compare-Object ($manifest | Sort-Object) ($current | Sort-Object)).Count -ne 0) { throw 'Worktree differs from Phase 05 manifest.' }
  if (@(git diff --cached --name-only).Count -ne 0) { throw 'Unexpected staged files.' }
  Run 'git' @('diff', '--check')
  Run 'npm.cmd' @('run','prisma:validate')
  Run 'npm.cmd' @('run','prisma:generate')
  Run 'npx.cmd' @('vitest','run','tests/unit/donation-leaderboard.test.ts','tests/unit/donation-consent.test.ts','--maxWorkers=2')
  Pass '05.1 and 05.2 focused unit checks'
  Run 'npm.cmd' @('run','test:postgres')
  Pass '05.1 and 05.2 disposable PostgreSQL integration'
  Run 'npm.cmd' @('run','test:e2e:postgres')
  Pass '05.3 disposable-browser checks'
  Run 'npx.cmd' @('vitest','run','--maxWorkers=2')
  Run 'npm.cmd' @('run','typecheck')
  Run 'npm.cmd' @('run','lint')
  # Override any developer-local Production variables with synthetic build values.
  $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  foreach ($name in @('BETTER_AUTH_SECRET','TRACKING_CODE_HMAC_KEY_V1','TRACKING_URL_HMAC_KEY_V1','RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1','DONOR_IDENTITY_SECRET','DONOR_CONSENT_SECRET','SAWERIA_STREAMING_KEY')) {
    $bytes = New-Object byte[] 32; $random.GetBytes($bytes)
    [Environment]::SetEnvironmentVariable($name, [Convert]::ToBase64String($bytes), 'Process')
  }
  [Environment]::SetEnvironmentVariable('DATABASE_URL','postgresql://bawean_app@127.0.0.1:1/bawean_playwright_test','Process')
  [Environment]::SetEnvironmentVariable('DIRECT_URL','postgresql://postgres@127.0.0.1:1/bawean_playwright_test','Process')
  [Environment]::SetEnvironmentVariable('BETTER_AUTH_URL','https://isolated-build.example.invalid','Process')
  [Environment]::SetEnvironmentVariable('SAWERIA_WEBHOOK_ENABLED','false','Process')
  [Environment]::SetEnvironmentVariable('BAWEAN_DISPOSABLE_DB','1','Process')
  Run 'npm.cmd' @('run','build')
  Pass '05.4 full local QA'
  Checkpoint '05.1' 'feat(donations): add private ranking engine and public API' $task1
  Checkpoint '05.2' 'feat(donations): add one-time consent and audited admin review' $task2
  Checkpoint '05.3' 'feat(donations): add donor pages and consent choice' $task3
  Checkpoint '05.4' 'docs(donations): finalize Phase 05 QA and release notes' $task4
  if (@(git status --porcelain=v1 -uall).Count -ne 0) { throw 'Final worktree is not clean.' }
  Pass 'Phase 05 complete; remote synchronized'
} catch {
  Write-Host "FAIL $($_.Exception.Message)" -ForegroundColor Red
  exit 1
} finally {
  foreach ($name in $isolatedNames) { [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], 'Process') }
}
