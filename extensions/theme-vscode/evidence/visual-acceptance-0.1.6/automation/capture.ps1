# Real-host visual evidence collector for SKILL Studio Theme 0.1.6.
#
# This script is evidence tooling only. It does not change the theme manifest,
# theme JSON, token colors, Markdown Preview CSS, or product behavior. It
# packages the current working tree's theme VSIX, launches an isolated real
# VS Code window, drives native UI through an evidence-only extension, and
# captures unmodified window pixels with PrintWindow.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File capture.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File capture.ps1 -ReuseProfile -ReuseWorkspace -ThemeSet Light
#   powershell -NoProfile -ExecutionPolicy Bypass -File capture.ps1 -ThemeSet All -KeepWindowOpen

param(
  [switch]$ReuseProfile,
  [switch]$ReuseWorkspace,
  [ValidateSet("All", "Light", "Dark", "HighContrast")]
  [string]$ThemeSet = "All",
  [switch]$KeepWindowOpen
)

$ErrorActionPreference = "Stop"

. (Join-Path $PSScriptRoot "lib.ps1")

$evidenceDir = Split-Path -Parent $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..\..\..")).Path
$profileRoot = Join-Path $env:TEMP "ssn-visualaccept-0.1.6"
$userDataDir = Join-Path $profileRoot "user-data"
$extensionsDir = Join-Path $profileRoot "extensions"
$controlDir = Join-Path $profileRoot "control"
$workspaceDir = "C:\ssn-visualaccept-workspace"
$fixtureDir = Join-Path $PSScriptRoot "fixtures"
$driverDir = Join-Path $PSScriptRoot "driver"
$screenshotRoot = Join-Path $evidenceDir "screenshots"
$previewRoot = Join-Path $evidenceDir "markdown-preview"
$themeVsix = Join-Path $repoRoot "artifacts\theme-vscode\skill-studio-theme-0.1.6.vsix"
$driverVsix = Join-Path $repoRoot "artifacts\theme-vscode\visual-acceptance-driver-0.0.0.vsix"
$extensionId = "odango-chan.skill-studio-theme"
$extensionVersion = "0.1.6"
$defaultPreviewFont = "-apple-system, BlinkMacSystemFont, 'Segoe WPC', 'Segoe UI', system-ui, 'Ubuntu', 'Droid Sans', sans-serif"
$manifest = New-Object System.Collections.Generic.List[object]
$measurements = New-Object System.Collections.Generic.List[object]
$packageInfo = $null
$vsCodeVersion = $null
$otherThemeExtensions = @()

function Get-CodeCli {
  $command = Get-Command code.cmd -ErrorAction SilentlyContinue
  if (-not $command) { throw "VS Code CLI not found." }
  return $command.Source
}

function Invoke-CodeCli {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)
  $code = Get-CodeCli
  $previousErrorAction = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & $code @Arguments 2>$null
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorAction
  }
  if ($exitCode -ne 0) {
    throw "code $($Arguments -join ' ') failed with exit code $exitCode"
  }
  return $output
}

function Stop-IsolatedCode {
  Get-CimInstance Win32_Process -Filter "Name='Code.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*$profileRoot*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}

function Write-BaseSettings {
  $settings = [ordered]@{
    "workbench.colorTheme" = "SKILL Studio Light"
    "workbench.statusBar.visible" = $true
    "workbench.startupEditor" = "none"
    "window.restoreWindows" = "none"
    "workbench.experimental.modernUI" = $false
    "workbench.secondarySideBar.defaultVisibility" = "hidden"
    "editor.minimap.enabled" = $true
    "editor.fontSize" = 14
    "editor.renderWhitespace" = "selection"
    "breadcrumbs.enabled" = $true
    "editor.guides.indentation" = $true
    "editor.bracketPairColorization.enabled" = $true
    "editor.inlineSuggest.enabled" = $false
    "editor.find.seedSearchStringFromSelection" = "always"
    "editor.cursorBlinking" = "solid"
    "markdown.preview.fontSize" = 14
    "markdown.preview.lineHeight" = 1.6
    "markdown.styles" = @()
    "python.analysis.typeCheckingMode" = "basic"
    "python.analysis.diagnosticMode" = "openFilesOnly"
    "python.terminal.activateEnvironment" = $false
    "telemetry.telemetryLevel" = "off"
    "workbench.enableExperiments" = $false
    "security.workspace.trust.enabled" = $false
    "git.openRepositoryInParentFolders" = "never"
    "extensions.autoUpdate" = $false
    "extensions.autoCheckUpdates" = $false
  }
  $python = Get-Command python -ErrorAction SilentlyContinue
  if ($python) {
    $settings["python.defaultInterpreterPath"] = $python.Source
  }
  $userSettingsDir = Join-Path $userDataDir "User"
  New-Item -ItemType Directory -Force -Path $userSettingsDir | Out-Null
  $json = $settings | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText(
    (Join-Path $userSettingsDir "settings.json"),
    $json,
    (New-Object System.Text.UTF8Encoding($false))
  )
}

function Initialize-Profile {
  if (-not $ReuseProfile) {
    if (Test-Path -LiteralPath $profileRoot) {
      Remove-Item -LiteralPath $profileRoot -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $userDataDir, $extensionsDir, $controlDir | Out-Null
    $globalExtensions = Join-Path $env:USERPROFILE ".vscode\extensions"
    if (Test-Path -LiteralPath $globalExtensions) {
      Copy-Item -Path (Join-Path $globalExtensions "*") -Destination $extensionsDir -Recurse -Force
    }
  } else {
    New-Item -ItemType Directory -Force -Path $userDataDir, $extensionsDir, $controlDir | Out-Null
  }

  # Reset settings and per-workspace UI state so every run starts from the same
  # profile baseline. This never touches user profile data outside the isolated
  # temp directory.
  Write-BaseSettings
  foreach ($name in @("workspaceStorage", "Backups")) {
    $path = Join-Path $userDataDir "User\$name"
    if (Test-Path -LiteralPath $path) {
      Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue
    }
  }

  Get-ChildItem -LiteralPath $controlDir -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue

  Invoke-CodeCli -Arguments @(
    "--install-extension", $themeVsix,
    "--extensions-dir", $extensionsDir,
    "--user-data-dir", $userDataDir,
    "--force"
  ) | Out-Null
  Invoke-CodeCli -Arguments @(
    "--install-extension", $driverVsix,
    "--extensions-dir", $extensionsDir,
    "--user-data-dir", $userDataDir,
    "--force"
  ) | Out-Null

  $installed = Invoke-CodeCli -Arguments @(
    "--list-extensions", "--show-versions", "--extensions-dir", $extensionsDir, "--user-data-dir", $userDataDir
  )
  $script:installedExtensions = @($installed)
  if (-not ($installed -match "ms-python\.vscode-pylance")) {
    Invoke-CodeCli -Arguments @(
      "--install-extension", "ms-python.vscode-pylance",
      "--extensions-dir", $extensionsDir,
      "--user-data-dir", $userDataDir,
      "--force"
    ) | Out-Null
  }
}

function Initialize-Workspace {
  if ($ReuseWorkspace -and (Test-Path -LiteralPath (Join-Path $workspaceDir ".git"))) {
    return
  }
  if (Test-Path -LiteralPath $workspaceDir) {
    Remove-Item -LiteralPath $workspaceDir -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $workspaceDir, (Join-Path $workspaceDir ".vscode"), (Join-Path $workspaceDir "snapshots") | Out-Null
  Copy-Item -Path (Join-Path $fixtureDir "*") -Destination $workspaceDir -Force
  Copy-Item -Path (Join-Path $workspaceDir "acceptance.py") -Destination (Join-Path $workspaceDir "snapshots\acceptance-before.py") -Force
  Copy-Item -Path (Join-Path $workspaceDir "acceptance-settings-warning.json") -Destination (Join-Path $workspaceDir ".vscode\settings.json") -Force
  [System.IO.File]::WriteAllText(
    (Join-Path $workspaceDir "README.md"),
    "# SKILL Studio Theme Visual Acceptance Workspace`n",
    (New-Object System.Text.UTF8Encoding($false))
  )
  [System.IO.File]::WriteAllText(
    (Join-Path $workspaceDir "to-delete.txt"),
    "This file is deleted to exercise the deleted SCM status.`n",
    (New-Object System.Text.UTF8Encoding($false))
  )

  Push-Location $workspaceDir
  try {
    & git init -q
    & git config user.email "visual-acceptance@example.invalid"
    & git config user.name "Visual Acceptance"
    & git add -A
    & git commit -q -m "base visual acceptance workspace"
  } finally {
    Pop-Location
  }

  $pythonPath = Join-Path $workspaceDir "acceptance.py"
  $text = Get-Content -LiteralPath $pythonPath -Raw -Encoding UTF8
  $text = $text.Replace("    ThemeCheck(`"textLink.foreground`", `"#087E72`"),`n", "")
  $text = $text.Replace(
    '"""Return a short verdict for the visual acceptance fixture."""',
    '"""Return a short verdict for the 0.1.6 visual acceptance fixture."""'
  )
  $text += "`n`ndef summarize(checks: list[ThemeCheck]) -> str:`n    `"`"`"Added during visual acceptance to exercise a Git diff insertion.`"`"`"`n    return `", `".join(check.name for check in checks)`n"
  [System.IO.File]::WriteAllText($pythonPath, $text, (New-Object System.Text.UTF8Encoding($false)))
  Remove-Item -LiteralPath (Join-Path $workspaceDir "to-delete.txt") -Force
  [System.IO.File]::WriteAllText(
    (Join-Path $workspaceDir "added-during-acceptance.md"),
    "# Added during visual acceptance`n",
    (New-Object System.Text.UTF8Encoding($false))
  )
  Copy-Item -LiteralPath $pythonPath -Destination (Join-Path $workspaceDir "snapshots\acceptance-after.py") -Force
  Push-Location $workspaceDir
  try {
    & git add -A
  } finally {
    Pop-Location
  }
}

function Start-IsolatedCode {
  Stop-IsolatedCode
  $controlJson = Get-ChildItem -LiteralPath $controlDir -ErrorAction SilentlyContinue
  if ($controlJson) { $controlJson | Remove-Item -Force -ErrorAction SilentlyContinue }
  $env:VISUAL_ACCEPTANCE_CONTROL_DIR = $controlDir
  $env:VISUAL_ACCEPTANCE_WORKSPACE = $workspaceDir
  $code = Get-CodeCli
  Start-Process -FilePath $code -ArgumentList @(
    "--user-data-dir=`"$userDataDir`"",
    "--extensions-dir=`"$extensionsDir`"",
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes",
    "--disable-telemetry",
    "--new-window",
    "`"$workspaceDir`""
  ) | Out-Null
  $window = Wait-VisualAcceptanceWindow -TimeoutSeconds 180
  Start-Sleep -Seconds 4
  Move-VisualAcceptanceWindow -Width 1875 -Height 1125
  $deadline = (Get-Date).AddSeconds(90)
  $ready = $false
  while ((Get-Date) -lt $deadline) {
    try {
      $state = Get-VisualAcceptanceState
      if ($state.extensionVersion -eq $extensionVersion) {
        $ready = $true
        break
      }
    } catch {
      Start-Sleep -Milliseconds 500
    }
  }
  if (-not $ready) { throw "The evidence driver did not become ready." }
  return $state
}

function Invoke-Actions {
  param([Parameter(Mandatory = $true)][object[]]$Actions)
  Send-VisualAcceptanceRequest -Actions $Actions -TimeoutSeconds 180 | Out-Null
}

function Set-Theme {
  param(
    [Parameter(Mandatory = $true)][string]$SettingValue,
    [Parameter(Mandatory = $true)][int]$ExpectedKind,
    [Parameter(Mandatory = $true)][string]$Label
  )
  Invoke-Actions @(
    @{ type = "setSetting"; key = "workbench.colorTheme"; value = $SettingValue; target = "global" },
    @{ type = "sleep"; ms = 2200 }
  )
  $state = Get-VisualAcceptanceState
  if ($state.activeColorThemeKind -ne $ExpectedKind) {
    throw "Theme '$Label' did not become active (kind=$($state.activeColorThemeKind), expected=$ExpectedKind)."
  }
  if ($state.colorThemeSetting -ne $SettingValue) {
    throw "Theme setting '$SettingValue' was not retained (got '$($state.colorThemeSetting)')."
  }
}

function Close-Overlays {
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 200 },
    @{ type = "closeNotifications" },
    @{ type = "sleep"; ms = 150 },
    @{ type = "execute"; command = "workbench.action.closePanel"; settleMs = 300 }
  )
}

function Ensure-AuxiliaryClosed {
  $chatTabs = @(Find-VisualAcceptanceLike -Pattern "Chat*" -ControlTypeName "ControlType.TabItem")
  if ($chatTabs.Count -gt 0) {
    Invoke-Actions @(
      @{ type = "execute"; command = "workbench.action.toggleAuxiliaryBar"; settleMs = 300 },
      @{ type = "sleep"; ms = 700 }
    )
  }
}

function Ensure-ExplorerView {
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.view.explorer"; settleMs = 300 },
    @{ type = "sleep"; ms = 700 }
  )
}

function Save-Shot {
  param(
    [Parameter(Mandatory = $true)][string]$RelativePath,
    [Parameter(Mandatory = $true)][string]$Theme,
    [Parameter(Mandatory = $true)][string]$Scenario,
    [Parameter(Mandatory = $true)][string]$State,
    [string]$Notes = "",
    [switch]$NoActivate
  )
  $path = Join-Path $evidenceDir $RelativePath
  Start-Sleep -Milliseconds 150
  $capture = if ($NoActivate) {
    Capture-VisualAcceptanceWindow -Path $path -NoActivate
  } else {
    Capture-VisualAcceptanceWindow -Path $path
  }
  $manifest.Add([pscustomobject]@{
    sequence = $manifest.Count + 1
    file = $RelativePath.Replace("\", "/")
    theme = $Theme
    scenario = $Scenario
    state = $State
    extensionVersion = $extensionVersion
    capturedAt = (Get-Date).ToString("o")
    width = $capture.Width
    height = $capture.Height
    bytes = $capture.Bytes
    sha256 = $capture.Sha256
    notes = $Notes
  })
  Write-Output ("captured {0} ({1}x{2})" -f $RelativePath, $capture.Width, $capture.Height)
  return $capture
}

function Add-Measurement {
  param(
    [string]$Name,
    [string]$Theme,
    [object]$Value,
    [string]$Notes = ""
  )
  $measurements.Add([pscustomobject]@{
    name = $Name
    theme = $Theme
    value = $Value
    notes = $Notes
  })
}

function Find-EditorLine {
  param([string]$FilePath, [string]$Needle)
  $lines = Get-Content -LiteralPath $FilePath -Encoding UTF8
  for ($index = 0; $index -lt $lines.Count; $index += 1) {
    if ($lines[$index].Contains($Needle)) { return $index }
  }
  throw "Line '$Needle' not found in $FilePath"
}

function Get-TableRects {
  $tables = @(Get-VisualAcceptanceElements | Where-Object {
    $_.Current.ControlType.ProgrammaticName -eq "ControlType.Table" -and
    $_.Current.BoundingRectangle.Top -ge 80 -and
    $_.Current.BoundingRectangle.Top -lt 1125 -and
    $_.Current.BoundingRectangle.Width -lt 10000
  })
  return @($tables | ForEach-Object {
    $rect = $_.Current.BoundingRectangle
    [pscustomobject]@{
      x = [int]$rect.Left
      y = [int]$rect.Top
      width = [int]$rect.Width
      height = [int]$rect.Height
    }
  })
}

function Get-TableAlignment {
  param([Parameter(Mandatory = $true)]$Table)
  $cells = @($Table.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
  ) | Where-Object {
    $_.Current.ControlType.ProgrammaticName -eq "ControlType.DataItem" -and
    $_.Current.Name -ne "" -and
    $_.Current.BoundingRectangle.Width -gt 0 -and
    $_.Current.BoundingRectangle.Width -lt 10000
  })
  $rows = @($cells | Group-Object { [int]$_.Current.BoundingRectangle.Top } | Sort-Object { [int]$_.Name })
  if ($rows.Count -eq 0) { return $null }
  $headerCells = @($rows[0].Group | Sort-Object { $_.Current.BoundingRectangle.Left })
  $headerColumns = @($headerCells | ForEach-Object {
    [pscustomobject]@{
      x = [int]$_.Current.BoundingRectangle.Left
      width = [int]$_.Current.BoundingRectangle.Width
    }
  })
  $mismatchCount = 0
  foreach ($row in $rows) {
    $rowCells = @($row.Group | Sort-Object { $_.Current.BoundingRectangle.Left })
    if ($rowCells.Count -ne $headerCells.Count) {
      $mismatchCount += 1
      continue
    }
    for ($column = 0; $column -lt $rowCells.Count; $column += 1) {
      $header = $headerCells[$column].Current.BoundingRectangle
      $cell = $rowCells[$column].Current.BoundingRectangle
      if ([int]$header.Left -ne [int]$cell.Left -or [int]$header.Width -ne [int]$cell.Width) {
        $mismatchCount += 1
      }
    }
  }
  return [pscustomobject]@{
    rows = $rows.Count
    columns = $headerCells.Count
    header = $headerColumns
    mismatches = $mismatchCount
    aligned = ($mismatchCount -eq 0)
  }
}

function Test-ClipboardContains {
  param([string]$Text)
  for ($attempt = 0; $attempt -lt 10; $attempt += 1) {
    try {
      $clipboard = Get-Clipboard -Raw
      if ($clipboard -and $clipboard.Contains($Text)) { return $true }
    } catch {
      # A transient clipboard lock must not fail the whole evidence run.
    }
    Start-Sleep -Milliseconds 300
  }
  return $false
}

function Clear-VisualAcceptanceClipboard {
  for ($attempt = 0; $attempt -lt 6; $attempt += 1) {
    try {
      Set-Clipboard -Value " "
      return $true
    } catch {
      Start-Sleep -Milliseconds 400
    }
  }
  return $false
}

function Find-ActivityBarElement {
  param([string]$NamePrefix)
  $element = Find-VisualAcceptanceLike -Pattern "$NamePrefix*" -ControlTypeName "ControlType.Group" |
    Where-Object { $_.Current.BoundingRectangle.Left -lt 70 -and $_.Current.BoundingRectangle.Width -gt 0 } |
    Select-Object -First 1
  if (-not $element) { throw "Activity Bar element '$NamePrefix' not found" }
  return $element
}

function Find-TreeItem {
  param([string]$Name)
  $item = Find-VisualAcceptanceLike -Pattern $Name -ControlTypeName "ControlType.TreeItem" |
    Where-Object { $_.Current.BoundingRectangle.Left -lt 450 -and $_.Current.BoundingRectangle.Width -gt 0 } |
    Select-Object -First 1
  if (-not $item) { throw "Tree item '$Name' not found" }
  return $item
}

function Find-VisibleListItem {
  param([string]$Pattern)
  $item = Find-VisualAcceptanceLike -Pattern $Pattern -ControlTypeName "ControlType.ListItem" |
    Where-Object { $_.Current.BoundingRectangle.Top -ge 0 -and $_.Current.BoundingRectangle.Top -lt 1125 -and $_.Current.BoundingRectangle.Width -gt 0 } |
    Select-Object -First 1
  if (-not $item) { throw "Visible list item '$Pattern' not found" }
  return $item
}

function Test-CaptureContainsHoverButton {
  param([string]$ButtonName, [int]$MinimumTop = 0, [int]$MaximumTop = 1125)
  $button = Find-VisualAcceptanceLike -Pattern $ButtonName -ControlTypeName "ControlType.Button" |
    Where-Object {
      $_.Current.BoundingRectangle.Top -ge $MinimumTop -and
      $_.Current.BoundingRectangle.Top -lt $MaximumTop -and
      $_.Current.BoundingRectangle.Width -gt 0
    } |
    Select-Object -First 1
  return $button
}

function Invoke-EditorCaptures {
  param([string]$Theme, [string]$Folder, [switch]$Light)
  $f = "screenshots/$Folder"

  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 150 },
    @{ type = "closeNotifications" },
    @{ type = "sleep"; ms = 200 }
  )

  # YAML editor with current line and selection.
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance.yaml" },
    @{ type = "sleep"; ms = 700 },
    @{ type = "setSelection"; startLine = 0; startCharacter = 0; endLine = 4; endCharacter = 200 },
    @{ type = "sleep"; ms = 400 }
  )
  Save-Shot -RelativePath "$f/editor-yaml-selection.png" -Theme $Theme -Scenario "Editor / YAML" -State "active editor with selection, current line, indent guides and syntax colors"

  # Python editor: wait for Pylance semantic tokens.
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance.py" },
    @{ type = "sleep"; ms = 4500 },
    @{ type = "closeNotifications" },
    @{ type = "sleep"; ms = 400 }
  )
  Save-Shot -RelativePath "$f/editor-python-semantic.png" -Theme $Theme -Scenario "Editor / Python" -State "semantic highlighting active; decorator, class, function, parameter, string and bool visible"
  Invoke-Actions @(
    @{ type = "setCursor"; line = 5; character = 0 },
    @{ type = "sleep"; ms = 500 }
  )
  Save-Shot -RelativePath "$f/editor-cursor.png" -Theme $Theme -Scenario "Editor / Cursor" -State "solid caret on a blank line; cursor color from the active theme"

  Invoke-Actions @(@{ type = "openFile"; path = "acceptance.json" }, @{ type = "sleep"; ms = 700 })
  Save-Shot -RelativePath "$f/editor-json.png" -Theme $Theme -Scenario "Editor / JSON" -State "keys, strings, numbers, booleans and null"

  Invoke-Actions @(@{ type = "openFile"; path = "markdown-preview.md" }, @{ type = "sleep"; ms = 700 })
  Save-Shot -RelativePath "$f/editor-markdown-source.png" -Theme $Theme -Scenario "Editor / Markdown" -State "Markdown source highlighting"

  # Find widget and search matches.
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance.yaml" },
    @{ type = "sleep"; ms = 600 }
  )
  $yamlLines = Get-Content -LiteralPath (Join-Path $workspaceDir "acceptance.yaml") -Encoding UTF8
  $findLine = 0
  for ($lineIndex = 0; $lineIndex -lt $yamlLines.Count; $lineIndex += 1) {
    if ($yamlLines[$lineIndex].Contains("name:")) {
      $findLine = $lineIndex
      break
    }
  }
  $findCharacter = $yamlLines[$findLine].IndexOf("name")
  Invoke-Actions @(
    @{ type = "setSelection"; startLine = $findLine; startCharacter = $findCharacter; endLine = $findLine; endCharacter = $findCharacter + 4 },
    @{ type = "sleep"; ms = 300 },
    @{ type = "execute"; command = "actions.find"; nowait = $true; settleMs = 300 },
    @{ type = "sleep"; ms = 1200 }
  )
  Save-Shot -RelativePath "$f/editor-find-matches.png" -Theme $Theme -Scenario "Editor / Search" -State "Find widget seeded from selection with all 'name' matches highlighted"
  Invoke-Actions @(
    @{ type = "execute"; command = "closeFindWidget"; settleMs = 300 },
    @{ type = "sleep"; ms = 500 }
  )

  # Bracket matching.
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance.json" },
    @{ type = "sleep"; ms = 600 }
  )
  $jsonLines = Get-Content -LiteralPath (Join-Path $workspaceDir "acceptance.json") -Encoding UTF8
  $bracketLine = 0
  for ($index = 0; $index -lt $jsonLines.Count; $index += 1) {
    if ($jsonLines[$index].Contains('"items": [')) {
      $bracketLine = $index
      break
    }
  }
  $bracketCharacter = $jsonLines[$bracketLine].IndexOf("[") + 1
  Invoke-Actions @(
    @{ type = "setCursor"; line = $bracketLine; character = $bracketCharacter },
    @{ type = "sleep"; ms = 700 }
  )
  Save-Shot -RelativePath "$f/editor-bracket-match.png" -Theme $Theme -Scenario "Editor / Brackets" -State "bracket pairing highlighted around the JSON items array"
}

function Invoke-TerminalAndDiffCaptures {
  param([string]$Theme, [string]$Folder)
  $f = "screenshots/$Folder"

  $ansiCommand = "cls; powershell -NoProfile -ExecutionPolicy Bypass -File .\ansi.ps1"
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 150 },
    @{ type = "closeNotifications" },
    @{ type = "terminal"; name = "Visual Acceptance Terminal"; command = $ansiCommand },
    @{ type = "sleep"; ms = 2800 }
  )
  Save-Shot -RelativePath "$f/terminal-ansi-16.png" -Theme $Theme -Scenario "Terminal / ANSI" -State "all 16 ANSI foreground roles and normal terminal text"
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.terminal.selectAll"; settleMs = 300 },
    @{ type = "sleep"; ms = 600 }
  )
  Save-Shot -RelativePath "$f/terminal-selection.png" -Theme $Theme -Scenario "Terminal / Selection" -State "terminal text selected"
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.closePanel"; settleMs = 300 },
    @{ type = "sleep"; ms = 400 },
    @{ type = "execute"; command = "workbench.action.closeAllEditors"; settleMs = 400 },
    @{ type = "sleep"; ms = 500 }
  )

  Invoke-Actions @(
    @{ type = "openDiff"; left = "snapshots/acceptance-before.py"; right = "acceptance.py"; title = "acceptance.py visual acceptance diff"; sideBySide = $false },
    @{ type = "sleep"; ms = 1600 }
  )
  Save-Shot -RelativePath "$f/diff-inline.png" -Theme $Theme -Scenario "Git Diff / Inline" -State "inline diff with added and removed lines"
  Invoke-Actions @(
    @{ type = "openDiff"; left = "snapshots/acceptance-before.py"; right = "acceptance.py"; title = "acceptance.py visual acceptance diff"; sideBySide = $true },
    @{ type = "sleep"; ms = 1600 }
  )
  Save-Shot -RelativePath "$f/diff-side-by-side.png" -Theme $Theme -Scenario "Git Diff / Side by side" -State "side-by-side diff with added and removed line backgrounds"
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.view.scm"; settleMs = 400 },
    @{ type = "sleep"; ms = 1600 }
  )
  Save-Shot -RelativePath "$f/scm-changes.png" -Theme $Theme -Scenario "SCM / Changes" -State "M/A/D staged changes and disabled Pull action"
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.view.explorer"; settleMs = 300 },
    @{ type = "sleep"; ms = 1000 }
  )
  Save-Shot -RelativePath "$f/explorer-git-decorations.png" -Theme $Theme -Scenario "Explorer / Git decorations" -State "modified, added, deleted and deleted-working-tree decorations"
}

function Invoke-WorkbenchCaptures {
  param([string]$Theme, [string]$Folder, [switch]$Light)
  $f = "screenshots/$Folder"
  Ensure-AuxiliaryClosed
  Ensure-ExplorerView
  Invoke-Actions @(
    @{ type = "closeNotifications" },
    @{ type = "sleep"; ms = 200 }
  )

  # Initial multi-tab workbench. Opening in this order leaves YAML active and
  # gives active/inactive tabs, the Explorer selection, breadcrumb and status bar.
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance.py" },
    @{ type = "openFile"; path = "acceptance.json" },
    @{ type = "openFile"; path = "markdown-preview.md" },
    @{ type = "openFile"; path = "acceptance.yaml" },
    @{ type = "sleep"; ms = 900 }
  )
  $treeItem = Find-TreeItem -Name "acceptance.yaml"
  Click-VisualAcceptanceElement -Element $treeItem
  Move-VisualAcceptanceMouse -X 900 -Y 500
  Start-Sleep -Milliseconds 800
  Save-Shot -RelativePath "$f/workbench-explorer-tabs-statusbar.png" -Theme $Theme -Scenario "Workbench / Explorer and Editor" -State "Explorer selected row, active/inactive tabs, breadcrumb, Activity Bar and Status Bar"

  # Activity Bar hover.
  $searchActivity = Find-ActivityBarElement -NamePrefix "Search (Ctrl+Shift+F)"
  Move-VisualAcceptanceMouseToElement -Element $searchActivity
  Start-Sleep -Milliseconds 1100
  Save-Shot -RelativePath "$f/activitybar-hover.png" -Theme $Theme -Scenario "Workbench / Activity Bar" -State "inactive Search icon hovered"
  Move-VisualAcceptanceMouse -X 900 -Y 500
  Start-Sleep -Milliseconds 500

  # Explorer file hover.
  $readmeItem = Find-TreeItem -Name "README.md"
  Move-VisualAcceptanceMouseToElement -Element $readmeItem
  Start-Sleep -Milliseconds 900
  Save-Shot -RelativePath "$f/explorer-file-hover.png" -Theme $Theme -Scenario "Workbench / Explorer" -State "README.md row hovered"
  Move-VisualAcceptanceMouse -X 900 -Y 500
  Start-Sleep -Milliseconds 400

  # Inactive tab hover.
  $inactiveTab = Find-VisualAcceptanceLike -Pattern "acceptance.py" -ControlTypeName "ControlType.TabItem" |
    Where-Object { $_.Current.BoundingRectangle.Top -lt 100 } |
    Select-Object -First 1
  if (-not $inactiveTab) { throw "Inactive tab 'acceptance.py' not found" }
  Move-VisualAcceptanceMouseToElement -Element $inactiveTab
  Start-Sleep -Milliseconds 900
  Save-Shot -RelativePath "$f/tab-inactive-hover.png" -Theme $Theme -Scenario "Workbench / Editor Tabs" -State "inactive acceptance.py tab hovered"
  Move-VisualAcceptanceMouse -X 900 -Y 500
  Start-Sleep -Milliseconds 400

  # Breadcrumb hover.
  $breadcrumb = Find-VisualAcceptanceLike -Pattern "*acceptance.yaml*" -ControlTypeName "ControlType.ListItem" |
    Where-Object { $_.Current.BoundingRectangle.Left -ge 430 -and $_.Current.BoundingRectangle.Top -lt 120 -and $_.Current.BoundingRectangle.Width -gt 0 } |
    Select-Object -First 1
  if ($breadcrumb) {
    Move-VisualAcceptanceMouseToElement -Element $breadcrumb
    Start-Sleep -Milliseconds 900
  }
  Save-Shot -RelativePath "$f/breadcrumb-hover.png" -Theme $Theme -Scenario "Workbench / Breadcrumb" -State "editor breadcrumb path visible; final segment hovered"
  Move-VisualAcceptanceMouse -X 900 -Y 500
  Start-Sleep -Milliseconds 400

  # Status Bar hover.
  $statusItem = Find-VisualAcceptanceLike -Pattern "Ln 1, Col 1" -ControlTypeName "ControlType.Group" |
    Where-Object { $_.Current.BoundingRectangle.Top -gt 1000 } |
    Select-Object -First 1
  if ($statusItem) {
    Move-VisualAcceptanceMouseToElement -Element $statusItem
    Start-Sleep -Milliseconds 1000
  }
  Save-Shot -RelativePath "$f/statusbar-hover.png" -Theme $Theme -Scenario "Workbench / Status Bar" -State "Ln 1, Col 1 status item hovered"
  Move-VisualAcceptanceMouse -X 900 -Y 500
  Start-Sleep -Milliseconds 400

  # Quick Open.
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.quickOpen"; nowait = $true; settleMs = 400 },
    @{ type = "sleep"; ms = 1400 }
  )
  Save-Shot -RelativePath "$f/quick-open.png" -Theme $Theme -Scenario "Workbench / Quick Open" -State "Quick Open with recently opened files"
  Invoke-Actions @(@{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 200 }, @{ type = "sleep"; ms = 500 })

  # Command Palette.
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.showCommands"; nowait = $true; settleMs = 400 },
    @{ type = "sleep"; ms = 1000 }
  )
  Save-Shot -RelativePath "$f/command-palette.png" -Theme $Theme -Scenario "Workbench / Command Palette" -State "all commands list"
  Invoke-Actions @(@{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 200 }, @{ type = "sleep"; ms = 500 })

  # Settings and the native enum dropdown.
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.openSettings"; args = @("workbench.colorTheme"); settleMs = 500 },
    @{ type = "sleep"; ms = 1500 }
  )
  Save-Shot -RelativePath "$f/settings-ui.png" -Theme $Theme -Scenario "Workbench / Settings" -State "Settings UI filtered to Workbench Color Theme"
  $combo = Find-VisualAcceptanceElement -Name "workbench.colorTheme" -ControlType ([System.Windows.Automation.ControlType]::ComboBox)
  if ($combo) {
    Click-VisualAcceptanceElement -Element $combo
    Start-Sleep -Milliseconds 900
    Save-Shot -RelativePath "$f/settings-dropdown.png" -Theme $Theme -Scenario "Workbench / Dropdown" -State "native workbench.colorTheme dropdown opened"
    Click-VisualAcceptancePoint -X 700 -Y 150
    Start-Sleep -Milliseconds 400
  }
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 200 },
    @{ type = "sleep"; ms = 300 },
    @{ type = "execute"; command = "workbench.action.closeActiveEditor"; settleMs = 300 },
    @{ type = "sleep"; ms = 500 }
  )

  # Generic Quick Pick.
  Invoke-Actions @(
    @{ type = "quickPick"; placeholder = "Select a visual acceptance action"; title = "SKILL Studio Theme 0.1.6 Visual Acceptance"; items = @(
        @{ label = "Open visual acceptance matrix"; description = "evidence/visual-acceptance-0.1.6/acceptance-matrix.md"; detail = "Shows the current PASS / PARTIAL / NOT_RUN status"; picked = $true },
        @{ label = "Open Markdown preview fixture"; description = "markdown-preview.md"; detail = "H1-H6, tables, code blocks, alignment" },
        @{ label = "Run contrast checks"; description = "contrast-report.md"; detail = "Foreground/background ratios from real screenshots" }
      ) },
    @{ type = "sleep"; ms = 1000 }
  )
  Save-Shot -RelativePath "$f/quick-pick.png" -Theme $Theme -Scenario "Workbench / Quick Pick" -State "native Quick Pick with title, descriptions and detail"
  Invoke-Actions @(@{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 200 }, @{ type = "sleep"; ms = 500 })

  # Information, warning and error notifications. Capture before clearing them.
  Invoke-Actions @(
    @{ type = "closeNotifications" },
    @{ type = "sleep"; ms = 300 },
    @{ type = "notification"; level = "info"; message = "Information: visual acceptance is recording 0.1.6 state."; buttons = @("Open Settings") },
    @{ type = "notification"; level = "warning"; message = "Warning: review the Markdown Preview contrast before sign-off." },
    @{ type = "notification"; level = "error"; message = "Error: the visual acceptance fixture reports a deliberate JSON error." },
    @{ type = "sleep"; ms = 1200 }
  )
  Save-Shot -RelativePath "$f/notifications-info-warning-error.png" -Theme $Theme -Scenario "Workbench / Notifications" -State "information, warning and error notifications visible together"
  Invoke-Actions @(@{ type = "closeNotifications" }, @{ type = "sleep"; ms = 400 })

  # Installed extension identity with version.
  if ($Light) {
    Invoke-Actions @(
      @{ type = "execute"; command = "workbench.view.extensions"; settleMs = 400 },
      @{ type = "sleep"; ms = 1500 }
    )
    $themeRow = Find-VisualAcceptanceLike -Pattern "SKILL Studio Theme, 0.1.6*" -ControlTypeName "ControlType.ListItem" |
      Select-Object -First 1
    if ($themeRow) {
      Scroll-VisualAcceptanceElementIntoView -Element $themeRow | Out-Null
      Start-Sleep -Milliseconds 700
    }
    Save-Shot -RelativePath "$f/extensions-identity-0.1.6.png" -Theme $Theme -Scenario "Workbench / Extensions" -State "Installed SKILL Studio Theme 0.1.6 entry visible"
    $themeTitle = Find-VisualAcceptanceLike -Pattern "SKILL Studio Theme" -ControlTypeName "ControlType.Text" |
      Where-Object {
        $_.Current.BoundingRectangle.Left -gt 100 -and
        $_.Current.BoundingRectangle.Top -gt 600 -and
        $_.Current.BoundingRectangle.Top -lt 900
      } |
      Select-Object -First 1
    if ($themeTitle) {
      Click-VisualAcceptanceElement -Element $themeTitle
      Start-Sleep -Milliseconds 2600
      $versionLabel = Find-VisualAcceptanceLike -Pattern "Version" -ControlTypeName "ControlType.Text" |
        Where-Object {
          $_.Current.BoundingRectangle.Left -gt 1200 -and
          $_.Current.BoundingRectangle.Top -gt 300 -and
          $_.Current.BoundingRectangle.Top -lt 700
        } |
        Select-Object -First 1
      $detailVersion = $null
      if ($versionLabel) {
        $detailVersion = Find-VisualAcceptanceLike -Pattern "0.1.6" -ControlTypeName "ControlType.Text" |
          Where-Object {
            [Math]::Abs($_.Current.BoundingRectangle.Top - $versionLabel.Current.BoundingRectangle.Top) -lt 30
          } |
          Select-Object -First 1
      }
      Add-Measurement -Name "extension-details-version-0.1.6" -Theme $Theme -Value ($null -ne $detailVersion) -Notes "Extension details page exposes Version 0.1.6"
      Save-Shot -RelativePath "$f/extensions-detail-0.1.6.png" -Theme $Theme -Scenario "Workbench / Extensions" -State "Installed extension details show Version 0.1.6"
      Invoke-Actions @(
        @{ type = "execute"; command = "workbench.action.closeActiveEditor"; settleMs = 300 },
        @{ type = "sleep"; ms = 500 }
      )
      Move-VisualAcceptanceMouse -X 900 -Y 500
    }

    # Native theme picker.
    Invoke-Actions @(
      @{ type = "execute"; command = "workbench.action.selectTheme"; nowait = $true; settleMs = 300 },
      @{ type = "sleep"; ms = 1200 }
    )
    Save-Shot -RelativePath "$f/theme-picker.png" -Theme $Theme -Scenario "Workbench / Theme Picker" -State "native color theme picker lists SKILL Studio Light"
    Invoke-Actions @(@{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 200 }, @{ type = "sleep"; ms = 500 })
  }
  Ensure-ExplorerView

  # Native Chat information notice and the disabled Send action.
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.chat.open"; nowait = $true; settleMs = 500 },
    @{ type = "sleep"; ms = 2500 }
  )
  Save-Shot -RelativePath "$f/chat-info-disabled-send.png" -Theme $Theme -Scenario "Workbench / Chat" -State "Copilot information notice visible and Send action disabled"
  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.toggleAuxiliaryBar"; settleMs = 300 },
    @{ type = "sleep"; ms = 800 }
  )
  Ensure-ExplorerView

  # Hover widget (Pylance).
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance.py" },
    @{ type = "sleep"; ms = 4500 },
    @{ type = "closeNotifications" },
    @{ type = "sleep"; ms = 400 }
  )
  $classLine = Find-EditorLine -FilePath (Join-Path $workspaceDir "acceptance.py") -Needle "class ThemeCheck:"
  Invoke-Actions @(
    @{ type = "setCursor"; line = $classLine; character = 12 },
    @{ type = "execute"; command = "editor.action.showHover"; nowait = $true; settleMs = 200 },
    @{ type = "sleep"; ms = 2200 }
  )
  $tooltip = Find-VisualAcceptanceLike -Pattern "class ThemeCheck*" -ControlTypeName "ControlType.ToolTip" | Select-Object -First 1
  Add-Measurement -Name "python-hover-widget" -Theme $Theme -Value ($null -ne $tooltip) -Notes "Pylance class hover tooltip present"
  Save-Shot -RelativePath "$f/hover-widget-python.png" -Theme $Theme -Scenario "Workbench / Hover Widget" -State "Pylance class hover card"
  Click-VisualAcceptancePoint -X 900 -Y 500

  # Completion widget.
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance.py" },
    @{ type = "sleep"; ms = 1000 }
  )
  $callLine = Find-EditorLine -FilePath (Join-Path $workspaceDir "acceptance.py") -Needle "ThemeCheck(`"editor.background`""
  $callText = (Get-Content -LiteralPath (Join-Path $workspaceDir "acceptance.py") -Encoding UTF8)[$callLine]
  $completionCharacter = $callText.IndexOf("ThemeCheck") + 5
  Invoke-Actions @(
    @{ type = "setCursor"; line = $callLine; character = $completionCharacter },
    @{ type = "execute"; command = "editor.action.triggerSuggest"; nowait = $true; settleMs = 300 },
    @{ type = "sleep"; ms = 2200 }
  )
  $suggestList = Find-VisualAcceptanceLike -Pattern "Suggest" -ControlTypeName "ControlType.List" | Select-Object -First 1
  Add-Measurement -Name "python-completion-widget" -Theme $Theme -Value ($null -ne $suggestList) -Notes "native Suggest list present"
  Save-Shot -RelativePath "$f/completion-widget-python.png" -Theme $Theme -Scenario "Workbench / Completion Widget" -State "Pylance completion suggestion widget"
  Click-VisualAcceptancePoint -X 900 -Y 500

  # Problems panel with JSON error and settings-schema warning.
  Invoke-Actions @(
    @{ type = "openFile"; path = "acceptance-broken.json" },
    @{ type = "openFile"; path = ".vscode/settings.json" },
    @{ type = "sleep"; ms = 1800 },
    @{ type = "closeNotifications" },
    @{ type = "execute"; command = "workbench.actions.view.problems"; settleMs = 400 },
    @{ type = "sleep"; ms = 1400 }
  )
  Save-Shot -RelativePath "$f/problems-error-warning.png" -Theme $Theme -Scenario "Workbench / Problems" -State "JSON error and settings-schema warning, plus error warning indicators"
  Invoke-Actions @(@{ type = "execute"; command = "workbench.action.closePanel"; settleMs = 300 }, @{ type = "sleep"; ms = 400 })

  # Keyboard focus on an Explorer row (focus-visible).
  Ensure-ExplorerView
  $focusRow = Find-TreeItem -Name "acceptance.yaml"
  Click-VisualAcceptanceElement -Element $focusRow
  Send-VisualAcceptanceKeys -Keys "{DOWN}"
  Start-Sleep -Milliseconds 900
  $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
  Add-Measurement -Name "explorer-focus-visible" -Theme $Theme -Value $focused.Current.Name -Notes "Focused element after Click + DOWN in Explorer"
  Move-VisualAcceptanceMouse -X 900 -Y 500
  Start-Sleep -Milliseconds 400
  Save-Shot -RelativePath "$f/focus-explorer-row.png" -Theme $Theme -Scenario "Interaction / Focus-visible" -State "keyboard-focused Explorer row after arrow navigation" -NoActivate
}

function Open-PreviewAndCapture {
  param([string]$Theme, [string]$Folder, [switch]$Light)
  $f = "markdown-preview/$Folder"

  Invoke-Actions @(
    @{ type = "execute"; command = "workbench.action.closeQuickOpen"; settleMs = 150 },
    @{ type = "closeNotifications" },
    @{ type = "execute"; command = "workbench.action.closeAllEditors"; settleMs = 300 },
    @{ type = "sleep"; ms = 500 },
    @{ type = "openPreview"; path = "markdown-preview.md"; toSide = $false },
    @{ type = "sleep"; ms = 2600 }
  )

  # Headings and body.
  $headings = Get-VisualAcceptanceElements
  $h1 = $headings | Where-Object { $_.Current.Name -eq "SKILL Studio Light Markdown Preview Acceptance" } | Select-Object -First 1
  if ($h1) {
    Scroll-VisualAcceptanceElementIntoView -Element $h1 | Out-Null
    Add-Measurement -Name "h1-height-default" -Theme $Theme -Value ([int]$h1.Current.BoundingRectangle.Height) -Notes "H1 bounding height before user font test"
  }
  Save-Shot -RelativePath "$f/headings-body.png" -Theme $Theme -Scenario "Markdown Preview / Headings and body" -State "H1-H6, body, emphasis, links, quote and lists"

  # Table screens: alignment, content-driven widths, wide table, eight columns.
  $tableNames = @("table-alignment.png", "content-driven-columns.png", "wide-table.png", "eight-column-table.png")
  $tableStates = @(
    "GFM left/center/right alignment and escaped pipes",
    "content-driven three-column widths",
    "wide four-column table",
    "eight-column table"
  )
  for ($index = 0; $index -lt 4; $index += 1) {
    $tables = @(Get-VisualAcceptanceElements | Where-Object { $_.Current.ControlType.ProgrammaticName -eq "ControlType.Table" })
    if ($index -lt $tables.Count) {
      Scroll-VisualAcceptanceElementIntoView -Element $tables[$index] | Out-Null
      Add-Measurement -Name "table$index-rects" -Theme $Theme -Value (Get-TableRects) -Notes "Table rectangles at default 1875x1125 viewport"
      $alignment = Get-TableAlignment -Table $tables[$index]
      if ($alignment) {
        Add-Measurement -Name "table$index-alignment" -Theme $Theme -Value $alignment -Notes "Header/body shared column X and width check from the accessibility tree"
      }
      Save-Shot -RelativePath "$f/$($tableNames[$index])" -Theme $Theme -Scenario "Markdown Preview / Tables" -State $tableStates[$index]
    }
  }

  # Code blocks.
  $elements = Get-VisualAcceptanceElements
  $codeBlocks = $elements | Where-Object { $_.Current.Name -eq "Code blocks" } | Select-Object -First 1
  $pythonCode = $elements | Where-Object {
    $_.Current.Name -eq "ThemeCheck" -and
    (-not $codeBlocks -or $_.Current.BoundingRectangle.Top -gt $codeBlocks.Current.BoundingRectangle.Top) -and
    $_.Current.BoundingRectangle.Width -gt 0
  } | Select-Object -First 1
  if ($pythonCode) {
    Scroll-VisualAcceptanceElementIntoView -Element $pythonCode | Out-Null
  }
  Save-Shot -RelativePath "$f/code-python.png" -Theme $Theme -Scenario "Markdown Preview / Code" -State "Python fenced code highlighting"

  # The webview UIA tree does not expose the offscreen YAML text in VS Code
  # 1.151.0. From the Python code block, one real PageDown places the YAML
  # block in the viewport; capture without relying on a UIA text lookup.
  $focusTarget = if ($pythonCode) { $pythonCode } else { $codeBlocks }
  if ($focusTarget) { Click-VisualAcceptanceElement -Element $focusTarget }
  Start-Sleep -Milliseconds 300
  Send-VisualAcceptanceKeys -Keys "{PGDN}"
  Start-Sleep -Milliseconds 1200
  Save-Shot -RelativePath "$f/code-yaml.png" -Theme $Theme -Scenario "Markdown Preview / Code" -State "YAML fenced code highlighting"

  # Long document.
  $elements = Get-VisualAcceptanceElements
  $long = $elements | Where-Object { $_.Current.Name -eq "Final checks" } | Select-Object -First 1
  if ($long) { Scroll-VisualAcceptanceElementIntoView -Element $long | Out-Null }
  Save-Shot -RelativePath "$f/long-document.png" -Theme $Theme -Scenario "Markdown Preview / Long document" -State "bottom of the long acceptance document"

  # User Preview font settings.
  Invoke-Actions @(
    @{ type = "setSetting"; key = "markdown.preview.fontFamily"; value = "Consolas"; target = "global" },
    @{ type = "setSetting"; key = "markdown.preview.fontSize"; value = 20; target = "global" },
    @{ type = "sleep"; ms = 2000 }
  )
  $headings = Get-VisualAcceptanceElements
  $h1 = $headings | Where-Object { $_.Current.Name -eq "SKILL Studio Light Markdown Preview Acceptance" } | Select-Object -First 1
  if ($h1) {
    Scroll-VisualAcceptanceElementIntoView -Element $h1 | Out-Null
    Add-Measurement -Name "h1-height-user-font" -Theme $Theme -Value ([int]$h1.Current.BoundingRectangle.Height) -Notes "H1 bounding height with Consolas 20"
  }
  Save-Shot -RelativePath "$f/user-font-settings.png" -Theme $Theme -Scenario "Markdown Preview / User font" -State "markdown.preview.fontFamily=Consolas and fontSize=20"
  Invoke-Actions @(
    @{ type = "setSetting"; key = "markdown.preview.fontFamily"; value = $defaultPreviewFont; target = "global" },
    @{ type = "setSetting"; key = "markdown.preview.fontSize"; value = 14; target = "global" },
    @{ type = "sleep"; ms = 1800 }
  )

  # User markdown.styles override.
  Invoke-Actions @(
    @{ type = "setSetting"; key = "markdown.styles"; value = @("./acceptance-override.css"); target = "global" },
    @{ type = "sleep"; ms = 2000 }
  )
  $headings = Get-VisualAcceptanceElements
  $h1 = $headings | Where-Object { $_.Current.Name -eq "SKILL Studio Light Markdown Preview Acceptance" } | Select-Object -First 1
  if ($h1) { Scroll-VisualAcceptanceElementIntoView -Element $h1 | Out-Null }
  Save-Shot -RelativePath "$f/markdown-styles-override.png" -Theme $Theme -Scenario "Markdown Preview / User styles" -State "markdown.styles override applied to H1, H2 and blockquote"
  Invoke-Actions @(
    @{ type = "setSetting"; key = "markdown.styles"; value = @(); target = "global" },
    @{ type = "sleep"; ms = 1800 }
  )

  # Narrow viewport: eight-column table should scroll locally.
  Move-VisualAcceptanceWindow -Width 1200 -Height 900
  Start-Sleep -Seconds 1
  $elements = Get-VisualAcceptanceElements
  $tables = @($elements | Where-Object { $_.Current.ControlType.ProgrammaticName -eq "ControlType.Table" })
  if ($tables.Count -ge 4) {
    $narrowTable = $tables[3]
    Scroll-VisualAcceptanceElementIntoView -Element $narrowTable | Out-Null
    $doc = $elements | Where-Object { $_.Current.ControlType.ProgrammaticName -eq "ControlType.Document" -and $_.Current.Name -eq "Preview markdown-preview.md" } | Select-Object -First 1
    $cells = @($elements | Where-Object {
      $_.Current.ControlType.ProgrammaticName -eq "ControlType.DataItem" -and
      $_.Current.BoundingRectangle.Top -ge $narrowTable.Current.BoundingRectangle.Top -and
      $_.Current.BoundingRectangle.Top -lt ($narrowTable.Current.BoundingRectangle.Bottom)
    })
    $cellRight = 0
    foreach ($cell in $cells) {
      $right = $cell.Current.BoundingRectangle.Left + $cell.Current.BoundingRectangle.Width
      if ($right -gt $cellRight) { $cellRight = [int]$right }
    }
    Add-Measurement -Name "narrow-eight-column-table" -Theme $Theme -Value ([pscustomobject]@{
      window = "1200x900"
      document = [pscustomobject]@{ x = [int]$doc.Current.BoundingRectangle.Left; width = [int]$doc.Current.BoundingRectangle.Width }
      table = [pscustomobject]@{ x = [int]$narrowTable.Current.BoundingRectangle.Left; width = [int]$narrowTable.Current.BoundingRectangle.Width; height = [int]$narrowTable.Current.BoundingRectangle.Height }
      maxDataItemRight = $cellRight
    }) -Notes "Narrow Preview table container and widest exposed cell"
  }
  Save-Shot -RelativePath "$f/narrow-eight-column-table.png" -Theme $Theme -Scenario "Markdown Preview / Narrow viewport" -State "1200x900 window with eight-column table constrained to the Preview"
  Move-VisualAcceptanceWindow -Width 1875 -Height 1125
  Start-Sleep -Seconds 1

  # Code copy.
  $elements = Get-VisualAcceptanceElements
  $codeBlocks = $elements | Where-Object { $_.Current.Name -eq "Code blocks" } | Select-Object -First 1
  $pythonCode = $elements | Where-Object {
    $_.Current.Name -eq "ThemeCheck" -and
    (-not $codeBlocks -or $_.Current.BoundingRectangle.Top -gt $codeBlocks.Current.BoundingRectangle.Top) -and
    $_.Current.BoundingRectangle.Width -gt 0
  } | Select-Object -First 1
  if ($pythonCode) { Scroll-VisualAcceptanceElementIntoView -Element $pythonCode | Out-Null }
  Start-Sleep -Milliseconds 400
  Move-VisualAcceptanceMouse -X 1200 -Y 620
  if ($pythonCode) {
    Move-VisualAcceptanceMouseToElement -Element $pythonCode
  }
  Start-Sleep -Milliseconds 900
  $copyButton = Test-CaptureContainsHoverButton -ButtonName "Copy code block" -MinimumTop 100 -MaximumTop 1080
  if ($copyButton) {
    Save-Shot -RelativePath "$f/code-copy.png" -Theme $Theme -Scenario "Markdown Preview / Code copy" -State "native Copy code block button visible on hover"
    $clipboardCleared = Clear-VisualAcceptanceClipboard
    Click-VisualAcceptanceElement -Element $copyButton
    Start-Sleep -Milliseconds 900
    $copied = Test-ClipboardContains -Text "from dataclasses import dataclass"
    Add-Measurement -Name "code-copy-clipboard" -Theme $Theme -Value $copied -Notes "Clipboard contains the Python fenced code after clicking Copy code block; clipboardCleared=$clipboardCleared"
    Save-Shot -RelativePath "$f/code-copy-after-click.png" -Theme $Theme -Scenario "Markdown Preview / Code copy" -State "after clicking Copy code block"
  } else {
    Add-Measurement -Name "code-copy-clipboard" -Theme $Theme -Value $false -Notes "Copy code block button was not found after hover"
    Save-Shot -RelativePath "$f/code-copy.png" -Theme $Theme -Scenario "Markdown Preview / Code copy" -State "copy button not visible after hover"
  }

  # Link hover, navigation and focus-visible.
  $elements = Get-VisualAcceptanceElements
  $h1 = $elements | Where-Object { $_.Current.Name -eq "SKILL Studio Light Markdown Preview Acceptance" } | Select-Object -First 1
  if ($h1) { Scroll-VisualAcceptanceElementIntoView -Element $h1 | Out-Null }
  $internalLink = Find-VisualAcceptanceLike -Pattern "link to the table section" -ControlTypeName "ControlType.Hyperlink" | Select-Object -First 1
  if ($internalLink) {
    Move-VisualAcceptanceMouseToElement -Element $internalLink
    Start-Sleep -Milliseconds 900
    Save-Shot -RelativePath "$f/link-hover.png" -Theme $Theme -Scenario "Markdown Preview / Link hover" -State "internal anchor link hovered"
    Click-VisualAcceptanceElement -Element $internalLink
    Start-Sleep -Milliseconds 1200
    $elements = Get-VisualAcceptanceElements
    $visibleTable = @($elements | Where-Object {
      $_.Current.ControlType.ProgrammaticName -eq "ControlType.Table" -and
      $_.Current.BoundingRectangle.Top -ge 80 -and $_.Current.BoundingRectangle.Top -lt 600
    })
    Add-Measurement -Name "link-navigation" -Theme $Theme -Value ($visibleTable.Count -gt 0) -Notes "A table is visible after clicking the internal anchor link"
    Save-Shot -RelativePath "$f/link-navigation.png" -Theme $Theme -Scenario "Markdown Preview / Link navigation" -State "after clicking the internal anchor link"
  }

  # Focus-visible on a link in the wide table. Click a non-link cell first so
  # keyboard focus enters the Preview webview, then Tab until a visible link is
  # focused.
  $elements = Get-VisualAcceptanceElements
  $tables = @($elements | Where-Object { $_.Current.ControlType.ProgrammaticName -eq "ControlType.Table" })
  if ($tables.Count -ge 3) {
    Scroll-VisualAcceptanceElementIntoView -Element $tables[2] | Out-Null
    Start-Sleep -Milliseconds 500
    $cell = @($elements | Where-Object {
      $_.Current.ControlType.ProgrammaticName -eq "ControlType.DataItem" -and
      $_.Current.BoundingRectangle.Top -gt 100 -and $_.Current.BoundingRectangle.Top -lt 1000
    }) | Select-Object -First 1
    if ($cell) {
      Click-VisualAcceptanceElement -Element $cell
      Start-Sleep -Milliseconds 400
      for ($attempt = 0; $attempt -lt 20; $attempt += 1) {
        Send-VisualAcceptanceKeys -Keys "{TAB}"
        $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
        if ($focused.Current.ControlType.ProgrammaticName -eq "ControlType.Hyperlink") {
          $rect = $focused.Current.BoundingRectangle
          if ($rect.Top -ge 80 -and $rect.Top -lt 1050 -and $rect.Width -gt 0) {
            Add-Measurement -Name "preview-link-focus" -Theme $Theme -Value $focused.Current.Name -Notes "Keyboard-focused visible Preview link"
            Save-Shot -RelativePath "$f/link-focus-visible.png" -Theme $Theme -Scenario "Interaction / Focus-visible" -State "keyboard-focused Preview link with focus ring" -NoActivate
            break
          }
        }
      }
    }
  }

  # Table row hover.
  $elements = Get-VisualAcceptanceElements
  $row = $elements | Where-Object { $_.Current.Name -eq "operationDescription" } | Select-Object -First 1
  if (-not $row) {
    $row = $elements | Where-Object { $_.Current.Name -eq "schemaReference" } | Select-Object -First 1
  }
  if ($row) {
    Scroll-VisualAcceptanceElementIntoView -Element $row | Out-Null
    Start-Sleep -Milliseconds 400
    Move-VisualAcceptanceMouseToElement -Element $row
    Start-Sleep -Milliseconds 900
    Save-Shot -RelativePath "$f/table-row-hover.png" -Theme $Theme -Scenario "Interaction / Hover" -State "Markdown Preview table row hovered"
    Move-VisualAcceptanceMouse -X 900 -Y 500
  }
}

function Invoke-ThemeCapture {
  param(
    [string]$Label,
    [string]$SettingValue,
    [int]$Kind,
    [string]$Folder,
    [switch]$Light
  )
  Write-Output "===== $Label ====="
  Ensure-AuxiliaryClosed
  Invoke-Actions @(
    @{ type = "closeQuickOpen" },
    @{ type = "closeNotifications" },
    @{ type = "sleep"; ms = 500 }
  )
  Set-Theme -SettingValue $SettingValue -ExpectedKind $Kind -Label $Label
  Invoke-Actions @(
    @{ type = "closeNotifications" },
    @{ type = "execute"; command = "workbench.action.closePanel"; settleMs = 250 },
    @{ type = "sleep"; ms = 300 },
    @{ type = "execute"; command = "workbench.action.closeAllEditors"; settleMs = 300 },
    @{ type = "sleep"; ms = 500 }
  )
  Invoke-WorkbenchCaptures -Theme $Label -Folder $Folder -Light:$Light
  Invoke-EditorCaptures -Theme $Label -Folder $Folder -Light:$Light
  Invoke-TerminalAndDiffCaptures -Theme $Label -Folder $Folder
  Open-PreviewAndCapture -Theme $Label -Folder $Folder -Light:$Light
}

# ---------------------------------------------------------------------------
# 1. Package and verify the current candidate.
# ---------------------------------------------------------------------------
Write-Output "Packaging SKILL Studio Theme 0.1.6 and the evidence-only driver..."
$packageJson = & node (Join-Path $repoRoot "scripts\theme-vscode\package-theme.mjs") --json
if ($LASTEXITCODE -ne 0) { throw "Theme VSIX packaging failed." }
$packageInfo = $packageJson | ConvertFrom-Json
if ($packageInfo.bytes -ne 10186) {
  throw "Unexpected theme VSIX size: $($packageInfo.bytes)"
}
$vsce = Join-Path $repoRoot "node_modules\.bin\vsce.cmd"
Push-Location $driverDir
try {
  $previousErrorAction = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $vsce package --out $driverVsix --no-dependencies --allow-missing-repository 2>$null | Out-Null
    $driverPackageExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorAction
  }
  if ($driverPackageExitCode -ne 0) { throw "Driver VSIX packaging failed." }
} finally {
  Pop-Location
}

$proxy = Invoke-CodeCli -Arguments @("--version")
$vsCodeVersion = ($proxy | Select-Object -First 1).Trim()
$vsCodeCommit = if ($proxy.Count -gt 1) { ($proxy[1]).Trim() } else { $null }
$vsCodeArch = if ($proxy.Count -gt 2) { ($proxy[2]).Trim() } else { $null }

# ---------------------------------------------------------------------------
# 2. Isolated profile, workspace and real VS Code window.
# ---------------------------------------------------------------------------
Stop-IsolatedCode
Initialize-Profile
Initialize-Workspace
$initialState = Start-IsolatedCode
$initialState = Get-VisualAcceptanceState
$runningVsCodeVersion = $initialState.vscodeVersion
if ($initialState.extensionVersion -ne $extensionVersion) {
  throw "Unexpected installed extension version: $($initialState.extensionVersion)"
}

# Record the real installed extension identity and check for other themes.
$installedExtensionRoot = Join-Path $extensionsDir "odango-chan.skill-studio-theme-$extensionVersion"
$installedManifest = Get-Content -LiteralPath (Join-Path $installedExtensionRoot "package.json") -Raw | ConvertFrom-Json
$otherThemes = @()
Get-ChildItem -LiteralPath $extensionsDir -Directory |
  Where-Object { $_.Name -notlike "odango-chan.skill-studio-theme-*" -and $_.Name -notlike "odango-chan.skill-studio-next-visual-acceptance-driver-*" } |
  ForEach-Object {
    $manifestPath = Join-Path $_.FullName "package.json"
    if (Test-Path -LiteralPath $manifestPath) {
      try {
        $extensionManifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
        if ($extensionManifest.contributes.themes -or $extensionManifest.contributes.productIconThemes) {
          $otherThemes += ("{0}@{1}" -f $extensionManifest.publisher, $extensionManifest.version)
        }
      } catch {
        # Ignore extension folders without a readable manifest.
      }
    }
  }
$otherThemeExtensions = @($otherThemes | Sort-Object -Unique)

$displayInfo = @()
try {
  Add-Type -AssemblyName System.Windows.Forms
  $displayInfo = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
    [pscustomobject]@{
      device = $_.DeviceName
      bounds = "$($_.Bounds.Width)x$($_.Bounds.Height)"
      workingArea = "$($_.WorkingArea.Width)x$($_.WorkingArea.Height)"
      primary = $_.Primary
    }
  })
  Add-Measurement -Name "display" -Theme "all" -Value $displayInfo -Notes "DPI-aware display bounds"
} catch {
}

# ---------------------------------------------------------------------------
# 3. Capture the three environments.
# ---------------------------------------------------------------------------
if ($ThemeSet -eq "All" -or $ThemeSet -eq "Light") {
  Invoke-ThemeCapture -Label "SKILL Studio Light" -SettingValue "SKILL Studio Light" -Kind 1 -Folder "light" -Light
}
if ($ThemeSet -eq "All" -or $ThemeSet -eq "Dark") {
  Invoke-ThemeCapture -Label "Dark 2026 (built-in host theme)" -SettingValue "Dark 2026" -Kind 2 -Folder "dark"
}
if ($ThemeSet -eq "All" -or $ThemeSet -eq "HighContrast") {
  # The color theme picker displays "Dark High Contrast"; the persisted
  # workbench.colorTheme value is "Default High Contrast".
  Invoke-ThemeCapture -Label "Default High Contrast (built-in host theme)" -SettingValue "Default High Contrast" -Kind 3 -Folder "high-contrast"
}

# Restore the Light theme and leave the isolated profile in a stable state.
Invoke-Actions @(
  @{ type = "closeQuickOpen" },
  @{ type = "closeNotifications" },
  @{ type = "execute"; command = "workbench.action.closePanel"; settleMs = 200 },
  @{ type = "sleep"; ms = 300 }
)
Set-Theme -SettingValue "SKILL Studio Light" -ExpectedKind 1 -Label "SKILL Studio Light"

# ---------------------------------------------------------------------------
# 4. Write machine-readable evidence metadata.
# ---------------------------------------------------------------------------
$vsixHash = (Get-FileHash -LiteralPath $themeVsix -Algorithm SHA256).Hash.ToLowerInvariant()
$driverHash = (Get-FileHash -LiteralPath $driverVsix -Algorithm SHA256).Hash.ToLowerInvariant()
$cssPath = Join-Path $installedExtensionRoot "styles\markdown-preview.css"
$themeJsonPath = Join-Path $installedExtensionRoot "themes\skill-studio-light-color-theme.json"
$finalState = Get-VisualAcceptanceState
$environmentInfo = [ordered]@{
  generatedAt = (Get-Date).ToString("o")
  branch = (git -C $repoRoot rev-parse --abbrev-ref HEAD).Trim()
  headCommit = (git -C $repoRoot rev-parse HEAD).Trim()
  os = (Get-CimInstance Win32_OperatingSystem | ForEach-Object { "$($_.Caption) $($_.Version)" })
  osVersion = [System.Environment]::OSVersion.VersionString
  vsCodeVersion = $runningVsCodeVersion
  cliVsCodeVersion = $vsCodeVersion
  vsCodeVersionConsistent = ($runningVsCodeVersion -eq $vsCodeVersion)
  vsCodeCommit = $vsCodeCommit
  vsCodeArch = $vsCodeArch
  extensionId = $extensionId
  extensionVersion = $extensionVersion
  extensionDisplayName = $installedManifest.displayName
  extensionInstalledPath = $installedExtensionRoot.Replace($env:TEMP, "%TEMP%")
  vsixBytes = $packageInfo.bytes
  vsixEntryCount = $packageInfo.entryCount
  vsixEntries = $packageInfo.entries
  vsixSha256 = $vsixHash
  vsixNote = "Local VSIX is rebuilt from the committed working tree; ZIP timestamps make its SHA-256 differ from the CI artifact SHA-256 even though the entry content is identical."
  installedPreviewCssBytes = (Get-Item -LiteralPath $cssPath).Length
  installedPreviewCssSha256 = (Get-FileHash -LiteralPath $cssPath -Algorithm SHA256).Hash.ToLowerInvariant()
  installedThemeJsonSha256 = (Get-FileHash -LiteralPath $themeJsonPath -Algorithm SHA256).Hash.ToLowerInvariant()
  driverVsixSha256 = $driverHash
  otherThemeExtensions = @($otherThemeExtensions)
  installedExtensions = @($script:installedExtensions)
  activeColorThemeKindAtEnd = $finalState.activeColorThemeKind
  workspacePath = $workspaceDir
  window = [pscustomobject]@{ width = 1875; height = 1125; scale = "125% (physical 1875x1125; logical 1500x900)" }
  display = $displayInfo
  previewFontBaseline = [pscustomobject]@{
    fontFamily = $defaultPreviewFont
    fontSize = 14
    lineHeight = 1.6
    markdownStyles = @()
  }
  screenshots = $manifest.Count
}

$environmentFile = Join-Path $evidenceDir "environment.json"
[System.IO.File]::WriteAllText(
  $environmentFile,
  ($environmentInfo | ConvertTo-Json -Depth 8),
  (New-Object System.Text.UTF8Encoding($false))
)
$manifestFile = Join-Path $evidenceDir "screenshot-manifest.json"
[System.IO.File]::WriteAllText(
  $manifestFile,
  ($manifest | ConvertTo-Json -Depth 6),
  (New-Object System.Text.UTF8Encoding($false))
)
$measurementsFile = Join-Path $evidenceDir "measurements.json"
[System.IO.File]::WriteAllText(
  $measurementsFile,
  ($measurements | ConvertTo-Json -Depth 8),
  (New-Object System.Text.UTF8Encoding($false))
)

Write-Output "Captured $($manifest.Count) screenshots."
Write-Output "Environment: $environmentFile"
Write-Output "Manifest: $manifestFile"
Write-Output "Measurements: $measurementsFile"

if (-not $KeepWindowOpen) {
  Stop-IsolatedCode
}
