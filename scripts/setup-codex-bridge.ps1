param([switch]$Remove, [switch]$Check)
$ErrorActionPreference = 'Stop'
$startupDir = [Environment]::GetFolderPath('Startup')
$stateDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PCB-Signal-Simulator\codex'
$startupFile = Join-Path $startupDir 'PCB Signal Simulator Codex Launcher.vbs'
if ($Remove) {
    if (Test-Path -LiteralPath $startupFile) { Remove-Item -LiteralPath $startupFile }
    Write-Host '已关闭 Agent 桥接助手的登录时启动。正在运行的助手和桥接将在注销后退出。'
    exit 0
}

$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$version = & $node --version
if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 20) {
    throw '请先安装 Node.js 20 或以上版本。'
}
$siblings = @('codex-launcher.mjs', 'codex-bridge.mjs')
foreach ($file in $siblings) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $file) -PathType Leaf)) {
        throw "启动助手安装包缺少 $file，请解压完整 ZIP。"
    }
}
if ($Check) {
    Write-Host '已找到 Node.js 和两个打包模块。未安装 Agent 桥接助手。'
    exit 0
}

[IO.Directory]::CreateDirectory($stateDir) | Out-Null
[IO.Directory]::CreateDirectory($startupDir) | Out-Null
foreach ($file in $siblings) {
    $from = Join-Path $PSScriptRoot $file
    [IO.File]::Copy($from, (Join-Path $stateDir $file), $true)
}

function VbsString([string]$value) { '"' + $value.Replace('"', '""') + '"' }

$scriptLines = @('Set sh = CreateObject("WScript.Shell")', 'Set settings = sh.Environment("PROCESS")')
foreach ($name in @('PCB_CODEX_BIN', 'PCB_CLAUDE_BIN', 'PCB_DSH_BIN')) {
    $pathOverride = [Environment]::GetEnvironmentVariable($name, 'Process')
    if (-not $pathOverride -and $name -eq 'PCB_DSH_BIN') {
        $programs = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))
        foreach ($folder in $programs) {
            if (-not $folder) { continue }
            $link = Get-ChildItem -LiteralPath $folder -Filter 'DeepSeek Harness.lnk' -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
            if (-not $link) { continue }
            $shell = New-Object -ComObject WScript.Shell
            $target = $shell.CreateShortcut($link.FullName).TargetPath
            if ([IO.Path]::GetFileName($target) -ne 'DeepSeek Harness.exe') { continue }
            $launcher = Join-Path ([IO.Path]::GetDirectoryName($target)) 'resources\runtime\cli\bin\dsh.cmd'
            if (Test-Path -LiteralPath $launcher -PathType Leaf) {
                $pathOverride = $launcher
                break
            }
        }
    }
    if ($pathOverride) { $scriptLines += 'settings("' + $name + '") = ' + (VbsString $pathOverride) }
}
# Reuse an already enabled, explicit loopback Windows proxy for Codex child processes.
$internet = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
if ($internet.ProxyEnable -eq 1) {
    $match = [regex]::Match([string]$internet.ProxyServer, '(?:^|[=;])(?:https?://)?(?:127\.0\.0\.1|localhost):(?<port>\d{2,5})(?:;|$)')
    if ($match.Success -and [int]$match.Groups['port'].Value -le 65535) {
        $proxy = VbsString ('http://127.0.0.1:' + $match.Groups['port'].Value)
        $scriptLines += 'If settings("HTTPS_PROXY") = "" Then settings("HTTPS_PROXY") = ' + $proxy
        $scriptLines += 'If settings("HTTP_PROXY") = "" Then settings("HTTP_PROXY") = ' + $proxy
    }
}
$scriptLines += 'settings("NO_PROXY") = "127.0.0.1,localhost," & settings("NO_PROXY")'
$launchPath = Join-Path $stateDir 'codex-launcher.mjs'
$launchCommand = '"' + $node + '" "' + $launchPath + '"'
$scriptLines += 'sh.Run ' + (VbsString $launchCommand) + ', 0, False'
[IO.File]::WriteAllLines($startupFile, [string[]]$scriptLines, [Text.Encoding]::Unicode)
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
Start-Process -FilePath $wscript -ArgumentList ('"' + $startupFile + '"') -WindowStyle Hidden
Write-Host 'Agent 桥接助手已安装。若旧版仍在运行，请注销并重新登录 Windows。'
