<#
.SYNOPSIS
    Watches the Self-Healing Platform repository for non-ignored file saves,
    debounces edits, commits cleanly, and pushes automatically to GitHub.
#>
param(
    [string]$RepoPath = (Split-Path -Parent $PSScriptRoot),
    [string]$Remote = "origin",
    [string]$Branch = "main",
    [int]$DebounceSeconds = 6
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"
Set-Location $RepoPath

$ignorePattern = '(\\|/)(\.git|node_modules|\.venv|venv|dist|build|__pycache__|\.pytest_cache)(\\|/|$)|(\\|/)\.env$|\.(db|sqlite3|log|pyc|tmp)$'

$sync = [hashtable]::Synchronized(@{
    Pending    = $false
    LastChange = Get-Date
    Ignore     = $ignorePattern
})

$watcher = New-Object System.IO.FileSystemWatcher
$watcher.Path = $RepoPath
$watcher.IncludeSubdirectories = $true
$watcher.NotifyFilter = [System.IO.NotifyFilters]::FileName -bor
                        [System.IO.NotifyFilters]::LastWrite -bor
                        [System.IO.NotifyFilters]::DirectoryName
$watcher.EnableRaisingEvents = $true

$onChange = {
    $state = $Event.MessageData
    $path = $Event.SourceEventArgs.FullPath
    if ($path -and ($path -notmatch $state.Ignore)) {
        $state.Pending = $true
        $state.LastChange = Get-Date
    }
}

$subs = @(
    Register-ObjectEvent $watcher Changed -Action $onChange -MessageData $sync
    Register-ObjectEvent $watcher Created -Action $onChange -MessageData $sync
    Register-ObjectEvent $watcher Deleted -Action $onChange -MessageData $sync
    Register-ObjectEvent $watcher Renamed -Action $onChange -MessageData $sync
)

function Invoke-AutoSync {
    $status = git status --porcelain
    if (-not $status) {
        return
    }

    git add -A | Out-Null
    $staged = @(git diff --cached --name-only)
    if ($staged.Count -eq 0) {
        return
    }

    $preview = ($staged | Select-Object -First 3) -join ", "
    if ($staged.Count -gt 3) {
        $preview = "$preview (+$($staged.Count - 3) more)"
    }
    $msg = "Auto-sync: $preview"

    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Write-Output "[$ts] Committing $($staged.Count) file(s): $msg"

    $env:SELFHEAL_SKIP_POST_COMMIT_PUSH = "1"
    $commitOut = git commit -m $msg 2>&1
    $env:SELFHEAL_SKIP_POST_COMMIT_PUSH = ""
    $commitOut | ForEach-Object { Write-Output $_ }

    if ($LASTEXITCODE -eq 0) {
        Write-Output "[$ts] Pushing to $Remote/$Branch..."
        $pushOut = git push $Remote $Branch 2>&1
        $pushOut | ForEach-Object { Write-Output $_ }
    }
}

Write-Output "[auto-push] Watching $RepoPath -> $Remote/$Branch (debounce ${DebounceSeconds}s)"

# Sync any uncommitted changes present at startup
Invoke-AutoSync

try {
    while ($true) {
        Start-Sleep -Seconds 1
        if ($sync.Pending) {
            $elapsed = ((Get-Date) - $sync.LastChange).TotalSeconds
            if ($elapsed -ge $DebounceSeconds) {
                $sync.Pending = $false
                Invoke-AutoSync
            }
        }
    }
}
finally {
    foreach ($sub in $subs) {
        Unregister-Event -SubscriptionId $sub.SubscriptionId -ErrorAction SilentlyContinue
    }
    $watcher.Dispose()
}
