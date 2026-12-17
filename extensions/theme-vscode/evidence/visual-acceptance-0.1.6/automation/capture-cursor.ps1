# Supplemental targeted capture for the Editor cursor state.
#
# The main capture run records the editor screenshots with the default blinking
# caret. A blinking caret can be off at the instant of a still capture, so this
# script sets editor.cursorBlinking=solid and captures one caret screenshot in
# each host environment. It appends the three manifest entries and updates the
# screenshot count in environment.json. It does not modify the theme.

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "lib.ps1")

$evidenceDir = Split-Path -Parent $PSScriptRoot
$workspaceDir = "C:\ssn-visualaccept-workspace"
$manifestPath = Join-Path $evidenceDir "screenshot-manifest.json"
$environmentPath = Join-Path $evidenceDir "environment.json"
$measurementsPath = Join-Path $evidenceDir "measurements.json"
$extensionVersion = "0.1.6"
$manifest = @(Get-Content -LiteralPath $manifestPath -Encoding UTF8 -Raw | ConvertFrom-Json)
$environment = Get-Content -LiteralPath $environmentPath -Encoding UTF8 -Raw | ConvertFrom-Json
$measurements = @(Get-Content -LiteralPath $measurementsPath -Encoding UTF8 -Raw | ConvertFrom-Json)

$themes = @(
  [pscustomobject]@{ Label = "SKILL Studio Light"; Setting = "SKILL Studio Light"; Kind = 1; Folder = "light" },
  [pscustomobject]@{ Label = "Dark 2026 (built-in host theme)"; Setting = "Dark 2026"; Kind = 2; Folder = "dark" },
  [pscustomobject]@{ Label = "Default High Contrast (built-in host theme)"; Setting = "Default High Contrast"; Kind = 3; Folder = "high-contrast" }
)

Send-VisualAcceptanceRequest -Actions @(
  @{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 150 },
  @{ type = "closeNotifications" },
  @{ type = "execute"; command = "workbench.action.closePanel"; settleMs = 200 },
  @{ type = "execute"; command = "workbench.action.closeAllEditors"; settleMs = 300 },
  @{ type = "setSetting"; key = "editor.cursorBlinking"; value = "solid"; target = "global" },
  @{ type = "sleep"; ms = 600 }
) | Out-Null

foreach ($theme in $themes) {
  Send-VisualAcceptanceRequest -Actions @(
    @{ type = "setSetting"; key = "workbench.colorTheme"; value = $theme.Setting; target = "global" },
    @{ type = "sleep"; ms = 2000 }
  ) | Out-Null
  $state = Get-VisualAcceptanceState
  if ($state.activeColorThemeKind -ne $theme.Kind) {
    throw "Theme '$($theme.Label)' did not become active (kind=$($state.activeColorThemeKind))."
  }
  if ($state.extensionVersion -ne $extensionVersion) {
    throw "Installed extension version is not 0.1.6."
  }
  Send-VisualAcceptanceRequest -Actions @(
    @{ type = "openFile"; path = "acceptance.py" },
    @{ type = "sleep"; ms = 1800 },
    @{ type = "closeNotifications" },
    @{ type = "setCursor"; line = 5; character = 0 },
    @{ type = "sleep"; ms = 600 }
  ) | Out-Null
  $relativePath = "screenshots/$($theme.Folder)/editor-cursor.png"
  $absolutePath = Join-Path $evidenceDir $relativePath
  $capture = Capture-VisualAcceptanceWindow -Path $absolutePath
  $existing = @($manifest | Where-Object { $_.file -eq $relativePath })
  if ($existing.Count -gt 0) {
    $sequence = $existing[0].sequence
    $manifest = @($manifest | Where-Object { $_.file -ne $relativePath })
  } else {
    $sequence = (@($manifest | Measure-Object -Property sequence -Maximum).Maximum) + 1
  }
  $manifest += [pscustomobject]@{
    sequence = [int]$sequence
    file = $relativePath
    theme = $theme.Label
    scenario = "Editor / Cursor"
    state = "solid caret on a blank line; cursor color from the active theme"
    extensionVersion = $extensionVersion
    capturedAt = (Get-Date).ToString("o")
    width = $capture.Width
    height = $capture.Height
    bytes = $capture.Bytes
    sha256 = $capture.Sha256
    notes = "Targeted supplemental capture; editor.cursorBlinking=solid."
  }
  $measurements += [pscustomobject]@{
    name = "editor-cursor-capture"
    theme = $theme.Label
    value = $true
    notes = "Solid caret on acceptance.py line 6 (0-based line 5), column 0."
  }
  Write-Output "captured $relativePath"
}

Send-VisualAcceptanceRequest -Actions @(
  @{ type = "setSetting"; key = "workbench.colorTheme"; value = "SKILL Studio Light"; target = "global" },
  @{ type = "sleep"; ms = 1500 }
) | Out-Null

$manifest = @($manifest | Sort-Object sequence)
[System.IO.File]::WriteAllText(
  $manifestPath,
  ($manifest | ConvertTo-Json -Depth 6),
  (New-Object System.Text.UTF8Encoding($false))
)
$environment.screenshots = $manifest.Count
$environment | Add-Member -NotePropertyName "supplementalCursorCaptures" -NotePropertyValue 3 -Force
[System.IO.File]::WriteAllText(
  $environmentPath,
  ($environment | ConvertTo-Json -Depth 8),
  (New-Object System.Text.UTF8Encoding($false))
)
[System.IO.File]::WriteAllText(
  $measurementsPath,
  ($measurements | ConvertTo-Json -Depth 8),
  (New-Object System.Text.UTF8Encoding($false))
)
Write-Output "Manifest entries: $($manifest.Count)"
