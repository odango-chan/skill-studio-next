# Captures real VS Code screenshots for the SKILL Studio Light theme.
#
# This is a manual evidence helper, not a CI gate. It:
#   1. packages the theme VSIX and an evidence-only capture-driver VSIX,
#   2. installs both into an isolated user-data/extensions profile,
#   3. starts a normal VS Code window on tests/fixtures/theme-vscode-demo
#      (no Extension Development Host title),
#   4. lets the driver produce native UI states with public commands/settings,
#   5. captures each state with PrintWindow (no key injection, no DOM access),
#   6. saves screenshots plus sampled pixel colors for the theme tokens.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/theme-vscode/capture-evidence.ps1
#   ... -KeepProfile                  # keep the isolated profile for inspection

param(
  [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path,
  [switch]$KeepProfile
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class ThemeEvidenceWin32 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int x, int y, int width, int height, bool repaint);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
'@

function Wait-WindowByTitle([string]$TitleFragment, [int]$TimeoutSeconds = 180) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $process = Get-Process -Name Code -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$TitleFragment*" } |
      Select-Object -First 1
    if ($process) { return $process }
    Start-Sleep -Milliseconds 500
  }
  throw "Timed out waiting for a VS Code window titled like '$TitleFragment'."
}

function Wait-ForFile([string]$Path, [int]$TimeoutSeconds = 180) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $Path) { return }
    Start-Sleep -Milliseconds 150
  }
  throw "Timed out waiting for $Path"
}

function Capture-Window([IntPtr]$Handle, [string]$Path) {
  [ThemeEvidenceWin32+RECT]$rect = New-Object ThemeEvidenceWin32+RECT
  [void][ThemeEvidenceWin32]::GetWindowRect($Handle, [ref]$rect)
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -lt 200 -or $height -lt 200) { throw "VS Code window is not visible; cannot capture $Path" }
  $bitmap = New-Object System.Drawing.Bitmap($width, $height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $deviceContext = $graphics.GetHdc()
  $captured = [ThemeEvidenceWin32]::PrintWindow($Handle, $deviceContext, 2)
  $graphics.ReleaseHdc($deviceContext)
  if (-not $captured) {
    $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, (New-Object System.Drawing.Size($width, $height)))
  }
  $graphics.Dispose()
  $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
  $size = (Get-Item $Path).Length
  if ($size -lt 2000) { throw "Captured screenshot looks empty: $Path ($size bytes)" }
  Write-Output ("captured {0} ({1}x{2}, {3} bytes)" -f (Split-Path $Path -Leaf), $width, $height, $size)
}

function Sample-Pixel([string]$Path, [int]$X, [int]$Y) {
  $bitmap = [System.Drawing.Bitmap]::FromFile($Path)
  try {
    $color = $bitmap.GetPixel($X, $Y)
    return ("#{0:X2}{1:X2}{2:X2}" -f $color.R, $color.G, $color.B)
  } finally {
    $bitmap.Dispose()
  }
}

$rootPath = (Resolve-Path $Root).Path
$screenshotDir = Join-Path $rootPath "extensions\theme-vscode\evidence\screenshots"
New-Item -ItemType Directory -Force $screenshotDir | Out-Null

$command = Get-Command code.cmd -ErrorAction SilentlyContinue
if (-not $command) { throw "VS Code CLI not found; install VS Code or add code.cmd to PATH." }
$codeCmd = $command.Source

Write-Output "Packaging the theme VSIX and the evidence-only capture driver..."
Push-Location $rootPath
try {
  node scripts/theme-vscode/package-theme.mjs --json | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "theme VSIX packaging failed" }
  node scripts/theme-vscode/package-capture-driver.mjs | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "capture driver VSIX packaging failed" }
} finally {
  Pop-Location
}
$themeVsix = Join-Path $rootPath "artifacts\theme-vscode\skill-studio-theme-0.1.0.vsix"
$driverVsix = Join-Path $rootPath "artifacts\theme-vscode\theme-capture-driver-0.0.0.vsix"

$tempRoot = Join-Path $env:TEMP ("ssn-theme-capture-" + [guid]::NewGuid().ToString("N"))
$userData = Join-Path $tempRoot "user-data"
$extensionsDir = Join-Path $tempRoot "extensions"
$controlDir = Join-Path $tempRoot "control"
New-Item -ItemType Directory -Force (Join-Path $userData "User"), $extensionsDir, $controlDir | Out-Null
$settings = [ordered]@{
  "workbench.colorTheme"        = "SKILL Studio Light"
  "workbench.statusBar.visible" = $true
  "workbench.startupEditor"     = "none"
  "window.restoreWindows"       = "none"
  "editor.minimap.enabled"      = $true
  "editor.fontSize"             = 14
  "editor.renderWhitespace"     = "selection"
  "breadcrumbs.enabled"         = $true
  "telemetry.telemetryLevel"    = "off"
  "workbench.enableExperiments" = $false
}
$settingsJson = $settings | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText(
  (Join-Path $userData "User\settings.json"),
  $settingsJson,
  (New-Object System.Text.UTF8Encoding($false))
)

Write-Output "Installing the theme and the capture driver into the isolated profile..."
& $codeCmd --install-extension $themeVsix --extensions-dir $extensionsDir --user-data-dir $userData --force | Out-Null
if ($LASTEXITCODE -ne 0) { throw "theme VSIX install failed" }
& $codeCmd --install-extension $driverVsix --extensions-dir $extensionsDir --user-data-dir $userData --force | Out-Null
if ($LASTEXITCODE -ne 0) { throw "capture driver VSIX install failed" }

$fixture = Join-Path $rootPath "tests\fixtures\theme-vscode-demo"
$env:THEME_CAPTURE_CONTROL_DIR = $controlDir
$env:THEME_CAPTURE_WORKSPACE = $fixture
$windowProcess = $null
$samples = [ordered]@{}
$states = @(
  @{ Name = "01-editor-yaml-selection-light"; Samples = @{ "editor.background" = @(1250, 760); "activityBar.background" = @(24, 500); "sideBar.background" = @(250, 700) } },
  @{ Name = "02-editor-python-syntax-light" },
  @{ Name = "03-markdown-preview-light"; Samples = @{ "markdown.preview.background" = @(1200, 650) } },
  @{ Name = "04-native-theme-picker" },
  @{ Name = "05-problems-error-warning" },
  @{ Name = "06-find-widget-focus" },
  @{ Name = "07-built-in-dark-theme-switch"; Samples = @{ "dark.editor.background" = @(1250, 760) } }
)

try {
  Write-Output "Starting a normal isolated VS Code window..."
  $launcher = Start-Process -FilePath $codeCmd -PassThru -ArgumentList @(
    "--user-data-dir=`"$userData`"",
    "--extensions-dir=`"$extensionsDir`"",
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes",
    "--disable-telemetry",
    "--new-window",
    "`"$fixture`""
  )
  $windowProcess = Wait-WindowByTitle "theme-vscode-demo" 240
  $handle = $windowProcess.MainWindowHandle
  if ([ThemeEvidenceWin32]::IsIconic($handle)) { [void][ThemeEvidenceWin32]::ShowWindow($handle, 9) }
  [void][ThemeEvidenceWin32]::ShowWindow($handle, 9)
  [void][ThemeEvidenceWin32]::SetForegroundWindow($handle)
  [void][ThemeEvidenceWin32]::MoveWindow($handle, 0, 0, 1500, 900, $true)
  Start-Sleep -Milliseconds 2500

  foreach ($state in $states) {
    $ready = Join-Path $controlDir ("{0}.ready" -f $state.Name)
    $done = Join-Path $controlDir ("{0}.done" -f $state.Name)
    Wait-ForFile $ready 240
    Start-Sleep -Milliseconds 900
    [void][ThemeEvidenceWin32]::SetForegroundWindow($handle)
    $screenshot = Join-Path $screenshotDir ("{0}.png" -f $state.Name)
    Capture-Window $handle $screenshot
    if ($state.Samples) {
      foreach ($token in $state.Samples.Keys) {
        $point = $state.Samples[$token]
        $samples[$token] = Sample-Pixel $screenshot $point[0] $point[1]
      }
    }
    Set-Content -Path $done -Value "done" -Encoding ascii
  }

  $driverDone = Join-Path $controlDir "driver.done"
  $driverError = Join-Path $controlDir "driver.error"
  $deadline = (Get-Date).AddSeconds(120)
  while (-not (Test-Path $driverDone) -and -not (Test-Path $driverError) -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 300
  }
  if (Test-Path $driverError) { throw "capture driver failed: $(Get-Content $driverError -Raw)" }
  if (-not (Test-Path $driverDone)) { throw "capture driver did not finish" }

  $environmentFile = Join-Path $controlDir "environment.json"
  if (Test-Path $environmentFile) {
    Copy-Item $environmentFile (Join-Path $screenshotDir "environment.json") -Force
  }

  $samplesFile = Join-Path $screenshotDir "sampled-colors.json"
  [System.IO.File]::WriteAllText(
    $samplesFile,
    ($samples | ConvertTo-Json),
    (New-Object System.Text.UTF8Encoding($false))
  )
  Write-Output "Sampled screenshot colors:"
  $samples.GetEnumerator() | ForEach-Object { Write-Output ("  {0} = {1}" -f $_.Key, $_.Value) }
  Write-Output "Evidence screenshots are in $screenshotDir"
} finally {
  if ($windowProcess -and -not $windowProcess.HasExited) {
    [void][ThemeEvidenceWin32]::PostMessage($windowProcess.MainWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 1500
  }
  Get-Process -Name Code -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowTitle -like "*theme-vscode-demo*" } |
    ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item Env:THEME_CAPTURE_CONTROL_DIR -ErrorAction SilentlyContinue
  Remove-Item Env:THEME_CAPTURE_WORKSPACE -ErrorAction SilentlyContinue
  if (-not $KeepProfile) {
    Remove-Item $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  } else {
    Write-Output "Kept isolated profile: $tempRoot"
  }
}
