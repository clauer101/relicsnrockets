<#
.SYNOPSIS
    Deploy the dev environment from a local checkout: commit, push, pull on the server, deploy.

.DESCRIPTION
    Dev only. Prod is never touched. The script stops at the first problem and does not
    try to repair anything (no force push, reset, rebase or stash).

.PARAMETER Message
    Commit message for local changes. Asked interactively if omitted.

.PARAMETER Wait
    Wait for running battles to end instead of aborting (deploy.sh -w).

.PARAMETER CheckOnly
    Run the local and server checks only. Nothing is committed, pushed or deployed.

.PARAMETER Help
    Show the usage and exit (also -h, --help).

.EXAMPLE
    .\scripts\deploy-dev.ps1 -Message "Fix tower aiming"
#>
[CmdletBinding()]
param(
    [string]$Message,
    [switch]$Wait,
    [switch]$CheckOnly,
    [switch]$Help
)

$Usage = @'
deploy-dev: commit, push, pull on the server, deploy. Dev only, never prod.

Usage:
  deploy-dev [-Message "text"] [-Wait] [-CheckOnly]

Options:
  -Message "text"  commit message for local changes (asked if omitted)
  -Wait            wait for running battles to end instead of aborting
  -CheckOnly       run the local and server checks only, change nothing
  -Help, --help    show this help
'@

# PowerShell binds "--help" and other double-dash words to -Message: never deploy on those
if ($Help -or $Message -match '^(--h(e(lp?)?)?|/\?)$') {
    Write-Host $Usage
    exit 0
}
if ($Message -like '-*') {
    Write-Host "[ABORT] Unknown option '$Message'.`n" -ForegroundColor Red
    Write-Host $Usage
    exit 1
}

$SshHost = 'strato'
$ServerRepo = '/home/eem/relicsnrockets.io'
$DevUrl = 'http://dev.relicsnrockets.io'

function Stop-Deploy([string]$Reason) {
    Write-Host "[ABORT] $Reason" -ForegroundColor Red
    exit 1
}

function Write-Step([string]$Text) {
    Write-Host "`n== $Text" -ForegroundColor Yellow
}

# Fails the deploy if the last native command failed
function Assert-Ok([string]$What) {
    if ($LASTEXITCODE -ne 0) { Stop-Deploy "$What failed (exit code $LASTEXITCODE)." }
}

# Run a command in the server repository
function Invoke-Server([string]$Command) {
    ssh $SshHost "cd $ServerRepo && $Command"
}

Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    Write-Step 'Local checks'
    $branch = git branch --show-current
    Assert-Ok 'git branch'
    if (-not $branch) { Stop-Deploy 'Detached HEAD, check out a branch first.' }
    git fetch --quiet origin
    Assert-Ok 'git fetch'
    $behind = git rev-list --count "HEAD..origin/$branch"
    Assert-Ok "Comparing with origin/$branch"
    if ([int]$behind -gt 0) { Stop-Deploy "Local '$branch' is behind or diverged from origin ($behind commit(s))." }
    $changes = git status --porcelain
    Write-Host "Branch: $branch"
    if ($changes) { $changes | Write-Host } else { Write-Host 'No local changes.' }

    Write-Step 'Server checks'
    $serverBranch = Invoke-Server 'git rev-parse --abbrev-ref HEAD'
    Assert-Ok 'SSH to the server'
    if ($serverBranch -ne $branch) { Stop-Deploy "Server is on '$serverBranch', local is on '$branch'." }
    $serverChanges = Invoke-Server 'git status --porcelain --untracked-files=no'
    Assert-Ok 'git status on the server'
    if ($serverChanges) {
        $serverChanges | Write-Host
        Stop-Deploy 'The server has uncommitted changes.'
    }
    Write-Host "Server: $serverBranch, clean."

    if ($CheckOnly) {
        Write-Host "`n[OK] Checks passed, nothing changed." -ForegroundColor Green
        exit 0
    }

    if ($changes) {
        Write-Step 'Commit'
        if (-not $Message) { $Message = Read-Host 'Commit message (empty = abort)' }
        if (-not $Message) { Stop-Deploy 'No commit message.' }
        git add -A
        Assert-Ok 'git add'
        $risky = git diff --cached --name-only |
            Where-Object { $_ -match '(^|/)\.env|\.db($|-)|\.pem$|\.key$|(^|/)\.?admin[-_]token|id_rsa' }
        if ($risky) {
            $risky | Write-Host
            Stop-Deploy 'These staged files look like secrets or databases. Unstage them first.'
        }
        git commit -m $Message
        Assert-Ok 'git commit (pre-commit hooks)'
    }

    Write-Step 'Push'
    git push origin $branch
    Assert-Ok 'git push'
    $head = git rev-parse HEAD

    Write-Step 'Pull on the server'
    Invoke-Server 'git pull --ff-only'
    Assert-Ok 'git pull on the server'
    $serverHead = Invoke-Server 'git rev-parse HEAD'
    if ($serverHead -ne $head) { Stop-Deploy "Server is at $serverHead, expected $head." }

    Write-Step 'Deploy dev (the build can take a few minutes)'
    $flags = if ($Wait) { '-w ' } else { '' }
    Invoke-Server "./deploy.sh ${flags}dev"
    Assert-Ok 'deploy.sh (running battles? retry with -Wait)'

    Write-Step 'Health check'
    Invoke-Server 'curl -sf --retry 10 --retry-delay 3 --retry-all-errors http://localhost:8180/health'
    Assert-Ok 'Health check (see: docker compose -p empire1-dev logs on the server)'

    Write-Host "`n`n[OK] dev deployed: $($head.Substring(0, 7)) -> $DevUrl" -ForegroundColor Green
}
finally {
    Pop-Location
}
