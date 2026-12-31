param(
  [Parameter(Mandatory = $true)][string]$Path,
  [int]$TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

function Emit([object]$value) {
  $value | ConvertTo-Json -Depth 8 -Compress
}

function Get-TopLevelWindows {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
  )
  return @($root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition))
}

function Find-FolderDialog {
  $windows = Get-TopLevelWindows
  $named = @()
  $fallback = @()
  foreach ($window in $windows) {
    try {
      $name = [string]$window.Current.Name
      $class = [string]$window.Current.ClassName
      $processId = [int]$window.Current.ProcessId
      $processName = ''
      try {
        $processName = [string](Get-Process -Id $processId -ErrorAction Stop).ProcessName
      } catch {}
      if ($name -match '(?i)open folder|select folder|choose folder') {
        $named += $window
      } elseif ($class -eq '#32770' -and $processName -match '(?i)^code') {
        $fallback += $window
      }
    } catch {}
  }
  if ($named.Count -gt 0) { return $named[0] }
  if ($fallback.Count -gt 0) { return $fallback[0] }
  return $null
}

function Test-DialogAlive([object]$dialog) {
  try {
    $handle = [IntPtr]$dialog.Current.NativeWindowHandle
    if (
      $handle -ne [IntPtr]::Zero -and
      -not [F10NativeDialog]::IsWindow($handle)
    ) {
      return $false
    }
    [void]$dialog.Current.Name
    return $true
  } catch {
    return $false
  }
}

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$dialog = $null
while ((Get-Date) -lt $deadline) {
  $dialog = Find-FolderDialog
  if ($null -ne $dialog) { break }
  Start-Sleep -Milliseconds 300
}

if ($null -eq $dialog) {
  Emit @{ ok = $false; error = 'dialog-not-found'; timeoutSeconds = $TimeoutSeconds }
  exit 2
}

$dialogName = ''
try { $dialogName = [string]$dialog.Current.Name } catch {}
$dialogClass = ''
try { $dialogClass = [string]$dialog.Current.ClassName } catch {}

# Enumerate controls for diagnostics and choose the folder-name edit.
$editCondition = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Edit
)
$edits = @($dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition))
$editControls = @()
foreach ($edit in $edits) {
  $entry = @{ name = ''; automationId = ''; className = '' }
  try { $entry.name = [string]$edit.Current.Name } catch {}
  try { $entry.automationId = [string]$edit.Current.AutomationId } catch {}
  try { $entry.className = [string]$edit.Current.ClassName } catch {}
  $editControls += $entry
}

$targetEdit = $null
foreach ($edit in $edits) {
  try {
    $name = [string]$edit.Current.Name
    $automationId = [string]$edit.Current.AutomationId
    if ($name -match '(?i)^folder|folder name') {
      $targetEdit = $edit
      break
    }
    if ($automationId -eq '1152' -or $automationId -eq '-1152') {
      $targetEdit = $edit
    }
  } catch {}
}
if ($null -eq $targetEdit -and $edits.Count -gt 0) {
  $targetEdit = $edits[$edits.Count - 1]
}

$buttonCondition = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Button
)
$buttons = @($dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition))
$buttonControls = @()
foreach ($button in $buttons) {
  $entry = @{ name = ''; automationId = '' }
  try { $entry.name = [string]$button.Current.Name } catch {}
  try { $entry.automationId = [string]$button.Current.AutomationId } catch {}
  $buttonControls += $entry
}

$targetButton = $null
foreach ($pattern in @('(?i)^select folder$', '(?i)^select$', '(?i)^open$')) {
  if ($null -ne $targetButton) { break }
  foreach ($button in $buttons) {
    try {
      if ([string]$button.Current.Name -match $pattern) {
        $targetButton = $button
        break
      }
    } catch {}
  }
}

$setMethod = 'none'
$invokeMethod = 'none'
$notes = @()

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class F10NativeDialog {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
}
"@

function Focus-Dialog {
  try {
    $handle = [IntPtr]$dialog.Current.NativeWindowHandle
    [void][F10NativeDialog]::ShowWindow($handle, 9)
    [void][F10NativeDialog]::SetForegroundWindow($handle)
    $dialog.SetFocus()
    Start-Sleep -Milliseconds 250
    return $true
  } catch {
    return $false
  }
}

function Invoke-AcceptButton([object]$dialogElement) {
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
  )
  $allButtons = @($dialogElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition))
  foreach ($pattern in @('(?i)^select folder$', '(?i)^select$', '(?i)^open$')) {
    foreach ($candidate in $allButtons) {
      try {
        if ([string]$candidate.Current.Name -match $pattern) {
          $invokePattern = $candidate.GetCurrentPattern(
            [System.Windows.Automation.InvokePattern]::Pattern
          )
          $invokePattern.Invoke()
          return $true
        }
      } catch {}
    }
  }
  return $false
}

$focused = Focus-Dialog

# Primary attempt: write the absolute folder into the dialog's "Folder:" edit and
# activate the "Select folder" button. This is the direct UIA equivalent of the
# user typing the path into that field.
if ($null -ne $targetEdit) {
  try {
    $valuePattern = $targetEdit.GetCurrentPattern(
      [System.Windows.Automation.ValuePattern]::Pattern
    )
    $valuePattern.SetValue($Path)
    $setMethod = 'value-pattern'
    Start-Sleep -Milliseconds 700
  } catch {
    $notes += "value-pattern-failed: $($_.Exception.Message)"
  }
} else {
  $notes += 'no-edit-control-found'
}

if ((Test-DialogAlive $dialog) -and (Invoke-AcceptButton $dialog)) {
  $invokeMethod = 'button-invoke-after-value'
  Start-Sleep -Milliseconds 700
}

# Second attempt: focus the "Folder:" edit, commit the value with Enter, then
# activate the accept button again if the dialog is still open.
if (Test-DialogAlive $dialog) {
  try {
    if ($null -ne $targetEdit) {
      $targetEdit.SetFocus()
      Start-Sleep -Milliseconds 200
      [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
      Start-Sleep -Milliseconds 1000
      if (-not (Test-DialogAlive $dialog)) {
        $invokeMethod = 'enter-key'
      } elseif (Invoke-AcceptButton $dialog) {
        $invokeMethod = 'button-invoke-after-enter'
        Start-Sleep -Milliseconds 700
      }
    } else {
      $notes += 'no-edit-control-for-enter-fallback'
    }
  } catch {
    $notes += "folder-edit-enter-failed: $($_.Exception.Message)"
  }
}

# Third attempt: Alt+D, type the absolute path into the address bar, Enter to
# navigate, then activate the accept button.
if ((Test-DialogAlive $dialog) -and $focused) {
  try {
    [System.Windows.Forms.SendKeys]::SendWait('%d')
    Start-Sleep -Milliseconds 500
    [System.Windows.Forms.SendKeys]::SendWait('^a')
    [System.Windows.Forms.SendKeys]::SendWait($Path)
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    Start-Sleep -Milliseconds 1800
    if (-not (Test-DialogAlive $dialog)) {
      $invokeMethod = 'enter-key-after-address-bar'
    } else {
      $setMethod = 'address-bar-navigation-fallback'
      if (Invoke-AcceptButton $dialog) {
        $invokeMethod = 'button-invoke-after-address-bar'
        Start-Sleep -Milliseconds 800
      }
    }
  } catch {
    $notes += "address-bar-fallback-failed: $($_.Exception.Message)"
  }
}

$closed = $false
$closeDeadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $closeDeadline) {
  if (-not (Test-DialogAlive $dialog)) {
    $closed = $true
    break
  }
  Start-Sleep -Milliseconds 200
}

$screenshotPath = $null
$topWindows = @()
if (-not $closed) {
  try {
    Add-Type -AssemblyName System.Drawing
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $screenshotPath = Join-Path $env:TEMP 'f10-native-folder-dialog.png'
    $bitmap.Save($screenshotPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bitmap.Dispose()
  } catch {
    $notes += "screenshot-failed: $($_.Exception.Message)"
  }
  foreach ($window in Get-TopLevelWindows) {
    try {
      $topWindows += @{
        name = [string]$window.Current.Name
        class = [string]$window.Current.ClassName
        pid = [int]$window.Current.ProcessId
      }
    } catch {}
  }
}

Emit @{
  ok = $true
  dialogName = $dialogName
  dialogClass = $dialogClass
  editControls = $editControls
  buttonControls = $buttonControls
  setMethod = $setMethod
  invokeMethod = $invokeMethod
  closed = $closed
  notes = $notes
  screenshotPath = $screenshotPath
  topWindows = $topWindows
}

if (-not $closed) { exit 3 }
