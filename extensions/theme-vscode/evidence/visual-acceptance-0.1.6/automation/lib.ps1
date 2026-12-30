# Shared helpers for the SKILL Studio Theme 0.1.6 real-host visual acceptance.
# The helpers only capture the real VS Code window and drive native UI through
# the evidence-only driver extension, UIA, mouse, and keyboard input.

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public class VscVisualAcceptanceWin32 {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int x, int y, int width, int height, bool repaint);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
}
'@

[void][VscVisualAcceptanceWin32]::SetProcessDPIAware()

function Get-VisualAcceptanceWindow {
  $window = Get-Process -Name Code -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*ssn-visualaccept-workspace*" } |
    Select-Object -First 1
  if (-not $window) {
    throw "The isolated visual acceptance VS Code window is not running."
  }
  return $window
}

function Wait-VisualAcceptanceWindow {
  param([int]$TimeoutSeconds = 180)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $window = Get-Process -Name Code -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*ssn-visualaccept-workspace*" } |
      Select-Object -First 1
    if ($window) { return $window }
    Start-Sleep -Milliseconds 400
  }
  throw "Timed out waiting for the isolated VS Code window."
}

function Send-VisualAcceptanceRequest {
  param(
    [Parameter(Mandatory = $true)][object[]]$Actions,
    [int]$TimeoutSeconds = 120
  )
  $profileRoot = Join-Path $env:TEMP "ssn-visualaccept-0.1.6"
  $controlDir = Join-Path $profileRoot "control"
  $id = "req-" + [guid]::NewGuid().ToString("N")
  $request = @{ id = $id; actions = $Actions } | ConvertTo-Json -Depth 20
  $temporary = Join-Path $controlDir "request.tmp"
  $target = Join-Path $controlDir "request.json"
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($temporary, $request, $encoding)
  Move-Item -LiteralPath $temporary -Destination $target -Force
  $responsePath = Join-Path $controlDir "response-$id.json"
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while (-not (Test-Path -LiteralPath $responsePath) -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 100
  }
  if (-not (Test-Path -LiteralPath $responsePath)) {
    throw "Timed out waiting for driver response $id."
  }
  $response = Get-Content -LiteralPath $responsePath -Raw | ConvertFrom-Json
  if (-not $response.ok) {
    throw "Driver request failed: $($response.error)"
  }
  return $response
}

function Get-VisualAcceptanceWindowRect {
  $window = Get-VisualAcceptanceWindow
  $rect = New-Object VscVisualAcceptanceWin32+RECT
  [void][VscVisualAcceptanceWin32]::GetWindowRect($window.MainWindowHandle, [ref]$rect)
  return $rect
}

function Capture-VisualAcceptanceWindow {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [switch]$NoActivate
  )
  $window = Get-VisualAcceptanceWindow
  $handle = $window.MainWindowHandle
  if ([VscVisualAcceptanceWin32]::IsIconic($handle)) {
    [void][VscVisualAcceptanceWin32]::ShowWindow($handle, 9)
  }
  if (-not $NoActivate) {
    Activate-VisualAcceptanceWindow
  }
  $rect = New-Object VscVisualAcceptanceWin32+RECT
  [void][VscVisualAcceptanceWin32]::GetWindowRect($handle, [ref]$rect)
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -lt 200 -or $height -lt 200) {
    throw "VS Code window is not visible; cannot capture $Path"
  }
  $bitmap = New-Object System.Drawing.Bitmap($width, $height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $deviceContext = $graphics.GetHdc()
  $captured = [VscVisualAcceptanceWin32]::PrintWindow($handle, $deviceContext, 2)
  $graphics.ReleaseHdc($deviceContext)
  $graphics.Dispose()
  if (-not $captured) {
    throw "PrintWindow failed for $Path"
  }
  $directory = Split-Path -Parent $Path
  if ($directory) { New-Item -ItemType Directory -Force -Path $directory | Out-Null }
  $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
  $item = Get-Item -LiteralPath $Path
  if ($item.Length -lt 2000) {
    throw "Captured screenshot looks empty: $Path ($($item.Length) bytes)"
  }
  return [pscustomobject]@{
    Path = $Path
    Width = $width
    Height = $height
    Bytes = $item.Length
    Sha256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  }
}

function Move-VisualAcceptanceWindow {
  param(
    [int]$Width = 1875,
    [int]$Height = 1125,
    [int]$X = 0,
    [int]$Y = 0
  )
  $window = Get-VisualAcceptanceWindow
  if ([VscVisualAcceptanceWin32]::IsIconic($window.MainWindowHandle)) {
    [void][VscVisualAcceptanceWin32]::ShowWindow($window.MainWindowHandle, 9)
  }
  [void][VscVisualAcceptanceWin32]::SetForegroundWindow($window.MainWindowHandle)
  [void][VscVisualAcceptanceWin32]::MoveWindow($window.MainWindowHandle, $X, $Y, $Width, $Height, $true)
  Start-Sleep -Milliseconds 800
}

function Activate-VisualAcceptanceWindow {
  $window = Get-VisualAcceptanceWindow
  $handle = $window.MainWindowHandle
  $foreground = [VscVisualAcceptanceWin32]::GetForegroundWindow()
  if ($foreground -ne $handle) {
    [uint32]$foregroundProcessId = 0
    [uint32]$targetProcessId = 0
    $foregroundThread = [VscVisualAcceptanceWin32]::GetWindowThreadProcessId($foreground, [ref]$foregroundProcessId)
    $targetThread = [VscVisualAcceptanceWin32]::GetWindowThreadProcessId($handle, [ref]$targetProcessId)
    $currentThread = [VscVisualAcceptanceWin32]::GetCurrentThreadId()
    [void][VscVisualAcceptanceWin32]::AttachThreadInput($currentThread, $foregroundThread, $true)
    [void][VscVisualAcceptanceWin32]::AttachThreadInput($currentThread, $targetThread, $true)
    try {
      [void][VscVisualAcceptanceWin32]::ShowWindow($handle, 9)
      [void][VscVisualAcceptanceWin32]::BringWindowToTop($handle)
      [void][VscVisualAcceptanceWin32]::SetForegroundWindow($handle)
      [void][VscVisualAcceptanceWin32]::SetFocus($handle)
    } finally {
      [void][VscVisualAcceptanceWin32]::AttachThreadInput($currentThread, $targetThread, $false)
      [void][VscVisualAcceptanceWin32]::AttachThreadInput($currentThread, $foregroundThread, $false)
    }
  } else {
    [void][VscVisualAcceptanceWin32]::SetForegroundWindow($handle)
  }
  Start-Sleep -Milliseconds 250
}

function Get-VisualAcceptanceRoot {
  $window = Get-VisualAcceptanceWindow
  return [System.Windows.Automation.AutomationElement]::FromHandle($window.MainWindowHandle)
}

function Find-VisualAcceptanceElement {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [System.Windows.Automation.ControlType]$ControlType,
    [switch]$Exact
  )
  $root = Get-VisualAcceptanceRoot
  $nameCondition = if ($Exact) {
    New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::NameProperty,
      $Name
    )
  } else {
    New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::NameProperty,
      $Name,
      [System.Windows.Automation.PropertyConditionFlags]::None
    )
  }
  if ($ControlType) {
    $typeCondition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      $ControlType
    )
    $condition = New-Object System.Windows.Automation.AndCondition($nameCondition, $typeCondition)
  } else {
    $condition = $nameCondition
  }
  return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}

function Find-VisualAcceptanceByName {
  param([Parameter(Mandatory = $true)][string]$Name)
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty,
    $Name
  )
  return (Get-VisualAcceptanceRoot).FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    $condition
  )
}

function Get-VisualAcceptanceElements {
  return (Get-VisualAcceptanceRoot).FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
  )
}

function Find-VisualAcceptanceLike {
  param(
    [Parameter(Mandatory = $true)][string]$Pattern,
    [string]$ControlTypeName
  )
  $all = Get-VisualAcceptanceElements
  return $all | Where-Object {
    $_.Current.Name -like $Pattern -and
    (-not $ControlTypeName -or $_.Current.ControlType.ProgrammaticName -eq $ControlTypeName)
  }
}

function Scroll-VisualAcceptanceElementIntoView {
  param([Parameter(Mandatory = $true)]$Element)
  $pattern = $null
  if ($Element.TryGetCurrentPattern(
    [System.Windows.Automation.ScrollItemPattern]::Pattern,
    [ref]$pattern
  )) {
    $pattern.ScrollIntoView()
    Start-Sleep -Milliseconds 700
    return $true
  }
  return $false
}

function Move-VisualAcceptanceMouse {
  param([int]$X, [int]$Y)
  [void][VscVisualAcceptanceWin32]::SetCursorPos($X, $Y)
  Start-Sleep -Milliseconds 300
}

function Move-VisualAcceptanceMouseToElement {
  param(
    [Parameter(Mandatory = $true)]$Element,
    [double]$OffsetX = 0.5,
    [double]$OffsetY = 0.5
  )
  $rect = $Element.Current.BoundingRectangle
  $x = [int]($rect.Left + ($rect.Width * $OffsetX))
  $y = [int]($rect.Top + ($rect.Height * $OffsetY))
  Move-VisualAcceptanceMouse -X $x -Y $y
}

function Click-VisualAcceptanceElement {
  param(
    [Parameter(Mandatory = $true)]$Element,
    [switch]$DoubleClick
  )
  Activate-VisualAcceptanceWindow
  Move-VisualAcceptanceMouseToElement -Element $Element
  $clickCount = if ($DoubleClick) { 2 } else { 1 }
  for ($index = 0; $index -lt $clickCount; $index += 1) {
    [VscVisualAcceptanceWin32]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [VscVisualAcceptanceWin32]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 90
  }
  Start-Sleep -Milliseconds 500
}

function Click-VisualAcceptancePoint {
  param([int]$X, [int]$Y)
  Activate-VisualAcceptanceWindow
  Move-VisualAcceptanceMouse -X $X -Y $Y
  [VscVisualAcceptanceWin32]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [VscVisualAcceptanceWin32]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 400
}

function Send-VisualAcceptanceKeys {
  param([Parameter(Mandatory = $true)][string]$Keys)
  Activate-VisualAcceptanceWindow
  [System.Windows.Forms.SendKeys]::SendWait($Keys)
  Start-Sleep -Milliseconds 350
}

function Paste-VisualAcceptanceText {
  param([Parameter(Mandatory = $true)][string]$Text)
  Set-Clipboard -Value $Text
  Send-VisualAcceptanceKeys -Keys "^v"
}

function Get-VisualAcceptanceState {
  $response = Send-VisualAcceptanceRequest -Actions @(@{ type = "state" })
  return $response.results[0]
}

function Add-VisualAcceptanceManifestEntry {
  param(
    [Parameter(Mandatory = $true)]$Manifest,
    [Parameter(Mandatory = $true)][string]$RelativePath,
    [Parameter(Mandatory = $true)][string]$Theme,
    [Parameter(Mandatory = $true)][string]$Scenario,
    [Parameter(Mandatory = $true)][string]$State,
    [Parameter(Mandatory = $true)]$Capture,
    [Parameter(Mandatory = $true)][string]$ExtensionVersion,
    [string]$Notes = ""
  )
  $Manifest.Add([pscustomobject]@{
    file = $RelativePath
    theme = $Theme
    scenario = $Scenario
    state = $State
    extensionVersion = $ExtensionVersion
    capturedAt = (Get-Date).ToString("o")
    width = $Capture.Width
    height = $Capture.Height
    bytes = $Capture.Bytes
    sha256 = $Capture.Sha256
    notes = $Notes
  })
}
