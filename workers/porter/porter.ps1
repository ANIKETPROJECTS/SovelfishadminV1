param(
  [string]$Lat = "19.211018",
  [string]$Lng = "72.959795",
  [string]$House = "Flat 101",
  [string]$RName = "Test Customer",
  [string]$RPhone = "9999999999",
  [bool]$UseMyNumber = $true,
  [ValidateSet("Home", "Shop", "Other", "None")]
  [string]$SaveAs = "Home",
  [switch]$List,
  [switch]$WorkerMode,
  [string]$StopsFile = ""
)

# ===================== SETTINGS =====================
$WaitSuggest = 1.5        # seconds for the suggestion list to load
$Timeout = 12             # max seconds to wait for each screen
# FAST MODE: skips screen reads (each one takes ~2.5s on this phone) that only
# double-check things. Set to $false to get the old, slower, fully verified flow.
$FastMode = $true
$AfterTileDelayMs = 1200  # fast mode: pause after tapping 2 Wheeler before tapping the drop field
$QuickFields = $true      # type house/name/phone with no screen read per field; all are checked once before Confirm
$PasteDetails = $true     # paste house/name/phone through scrcpy; $false types them
$CoordCharDelayMs = 100    # pause after each typed coordinate character (raise to type slower)
$CoordRetryDelayMs = 100  # delay used when the coordinates have to be retyped
# Fixed positions on a 1080x2400 screen (used where the screen cannot be read)
$DropX = 528;    $DropY = 545
$AddStopPlusX = 950
$FirstX = 540;   $FirstY = 790
$HouseX = 540;   $HouseY = 1264
$NameX = 400;    $NameY = 1458
$PhoneX = 400;   $PhoneY = 1651
$MyNumX = 80;    $MyNumY = 1791
$HomeX = 166;    $ShopX = 350;   $OtherX = 530;   $ChipY = 2015
$ConfirmX = 538; $ConfirmY = 2221
# ====================================================

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
if (-not ("PorterScrcpyWindow" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PorterScrcpyWindow {
  [DllImport("user32.dll")]
  private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  [DllImport("user32.dll")]
  public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  public static void SendCtrlShortcut(byte key) {
    const byte VK_CONTROL = 0x11;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    try {
      System.Threading.Thread.Sleep(50);
      keybd_event(key, 0, 0, UIntPtr.Zero);
      System.Threading.Thread.Sleep(50);
      keybd_event(key, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
      System.Threading.Thread.Sleep(50);
    } finally {
      keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
  }
}
"@
}
if (-not ("PorterWindowHider" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PorterWindowHider {
  [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr hWnd, int index, int value);
  [DllImport("user32.dll")] private static extern bool SetLayeredWindowAttributes(IntPtr hWnd, uint key, byte alpha, uint flags);

  private const int GWL_EXSTYLE = -20;
  private const int WS_EX_TRANSPARENT = 0x20;
  private const int WS_EX_LAYERED = 0x80000;

  // Returns the old style so that Show can put it back.
  public static int Hide(IntPtr hWnd) {
    int old = GetWindowLong(hWnd, GWL_EXSTYLE);
    SetWindowLong(hWnd, GWL_EXSTYLE, old | WS_EX_LAYERED | WS_EX_TRANSPARENT);
    SetLayeredWindowAttributes(hWnd, 0, 0, 2);
    return old;
  }

  public static void Show(IntPtr hWnd, int oldStyle) {
    SetLayeredWindowAttributes(hWnd, 0, 255, 2);
    SetWindowLong(hWnd, GWL_EXSTYLE, oldStyle);
  }
}
"@
}
$script:PhoneFlowStarted = $false
$script:PasteBlocked = $false
$script:MultiStops = @()

function Protect-DiagnosticText([string]$text) {
  foreach ($value in @($Lat, $Lng, $House, $RName, $RPhone)) {
    $sensitive = [string]$value
    if (-not [string]::IsNullOrEmpty($sensitive)) {
      $text = $text.Replace($sensitive, "[redacted]")
    }
  }
  foreach ($stop in @($script:MultiStops)) {
    foreach ($value in @($stop.Lat, $stop.Lng, $stop.House, $stop.RName, $stop.RPhone)) {
      $sensitive = [string]$value
      if (-not [string]::IsNullOrEmpty($sensitive)) {
        $text = $text.Replace($sensitive, "[redacted]")
      }
    }
  }
  return $text
}

function Write-Diag([string]$message) {
  $safeMessage = Protect-DiagnosticText $message
  Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss.fff"), $safeMessage)
}

trap {
  $line = $_.InvocationInfo.ScriptLineNumber
  $errorType = $_.Exception.GetType().Name
  $errorMessage = Protect-DiagnosticText ([string]$_.Exception.Message)
  Write-Diag ("STOPPED: Unexpected {0} at script line {1}: {2}" -f $errorType, $line, $errorMessage)
  if ($script:PhoneFlowStarted) {
    Write-Diag "RETRY BLOCKED: Porter may be partway through the booking flow; return the app to Home before retrying."
  }
  exit 1
}

Write-Diag ("Porter automation started; PowerShell {0}; recipient-field lookup v3." -f $PSVersionTable.PSVersion)
if ($WorkerMode) {
  $UseMyNumber = $false
  Write-Diag "Worker mode active: Use my mobile number is forcibly disabled."
}
$adb = Join-Path $PSScriptRoot "adb.exe"
if (-not (Test-Path $adb)) { $adb = "adb" }

$dev = (& $adb devices) | Select-String "\sdevice$"
if (-not $dev) { Write-Diag "STOPPED: Phone not connected. Run: adb connect IP:PORT"; exit 1 }
Write-Diag ("ADB reports {0} connected device(s); device identifiers are not logged." -f @($dev).Count)

$wm = (& $adb shell wm size) -join " "
$mm = [regex]::Matches($wm, '(\d+)x(\d+)')
if ($mm.Count -eq 0) { Write-Diag "STOPPED: Cannot read the phone screen size"; exit 1 }
$W = [int]$mm[$mm.Count - 1].Groups[1].Value
$H = [int]$mm[$mm.Count - 1].Groups[2].Value
$sx = $W / 1080.0
$sy = $H / 2400.0
Write-Diag ("Screen size {0}x{1}; touch scale x={2:N4}, y={3:N4}." -f $W, $H, $sx, $sy)

function Fail([string]$msg) {
  Write-Diag "STOPPED: $msg"
  Write-Diag "Nothing further was pressed. Please check the phone."
  if ($script:PhoneFlowStarted) {
    Write-Diag "RETRY BLOCKED: Porter may be partway through the booking flow; return the app to Home before retrying."
  }
  exit 1
}

function Stop-AtReview {
  Write-Host ""
  Write-Host "Done. On the final Review Booking screen. 'Book 2 Wheeler' was NOT pressed."
  Write-Host "Complete booking manually, then return Porter to Home before the next order."
  exit 0
}

if ($StopsFile) {
  if (-not (Test-Path -LiteralPath $StopsFile -PathType Leaf)) {
    Fail "The temporary multi-stop details file is missing."
  }
  try {
    $stopData = [IO.File]::ReadAllText($StopsFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
    $script:MultiStops = @($stopData)
  } catch {
    Fail "The temporary multi-stop details could not be read."
  }
  if ($script:MultiStops.Count -lt 2) { Fail "A merged booking must contain at least two stops." }
  foreach ($stop in $script:MultiStops) {
    if ([string]$stop.Lat -notmatch '^-?\d{1,2}(?:\.\d+)?$' -or [string]$stop.Lng -notmatch '^-?\d{1,3}(?:\.\d+)?$') {
      Fail "A stop contains invalid coordinates."
    }
    if ([double]$stop.Lat -lt -90 -or [double]$stop.Lat -gt 90 -or [double]$stop.Lng -lt -180 -or [double]$stop.Lng -gt 180) {
      Fail "A stop contains coordinates outside the valid geographic range."
    }
    if ([string]::IsNullOrWhiteSpace([string]$stop.House) -or
        ([string]$stop.House).Length -gt 180 -or
        [string]$stop.House -match '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]' -or
        [string]$stop.RName -notmatch '^[A-Za-z0-9 ,./-]{1,80}$' -or
        [string]$stop.RPhone -notmatch '^\d{10}$' -or
        $stop.UseMyNumber -ne $false -or [string]$stop.SaveAs -ne "Home") {
      Fail "A stop has incomplete or unsupported Porter details."
    }
  }
} elseif ($Lat -notmatch '^-?\d{1,2}(?:\.\d+)?$' -or $Lng -notmatch '^-?\d{1,3}(?:\.\d+)?$') {
  Fail "Coordinates must be plain decimal latitude and longitude values"
}

# Reads every labelled element on the phone screen. Returns an empty list if unreadable.
function Read-Screen {
  $screenTimer = [Diagnostics.Stopwatch]::StartNew()
  for ($t = 0; $t -lt 3; $t++) {
    $raw = (& $adb exec-out uiautomator dump /dev/tty 2>$null) -join "`n"
    $s = $raw.IndexOf("<?xml")
    $e = $raw.LastIndexOf("</hierarchy>")
    if ($s -ge 0 -and $e -gt $s) {
      try {
        [xml]$x = $raw.Substring($s, $e - $s + 12)
        $list = @()
        foreach ($n in $x.SelectNodes("//node")) {
          if ($n.GetAttribute("bounds") -match '\[(\d+),(\d+)\]\[(\d+),(\d+)\]') {
            $x1 = [int]$Matches[1]; $y1 = [int]$Matches[2]
            $x2 = [int]$Matches[3]; $y2 = [int]$Matches[4]
            if ($x2 -le $x1 -or $y2 -le $y1) { continue }
            $cx = [int](($x1 + $x2) / 2); $cy = [int](($y1 + $y2) / 2)
            $labels = @()
            foreach ($a in @("text", "content-desc", "hint")) {
              $v = $n.GetAttribute($a)
              if (-not [string]::IsNullOrWhiteSpace($v)) { $labels += $v.Trim() }
            }
            $className = $n.GetAttribute("class")
            $list += [pscustomobject]@{
              Labels = $labels
              Text = $n.GetAttribute("text")
              Hint = $n.GetAttribute("hint")
              ContentDescription = $n.GetAttribute("content-desc")
              Editable = (
                $className -match '(?i)EditText|AutoCompleteTextView|TextInput' -or
                $n.GetAttribute("editable") -eq "true"
              )
              Focused = $n.GetAttribute("focused") -eq "true"
              Clickable = $n.GetAttribute("clickable") -eq "true"
              ClassName = $className
              ResourceId = $n.GetAttribute("resource-id")
              XmlNode = $n
              X1 = $x1; Y1 = $y1; X2 = $x2; Y2 = $y2
              CX = $cx; CY = $cy
              TapX = $cx; TapY = $cy
            }
          }
        }
        if ($list.Count -gt 0) {
          if ($screenTimer.Elapsed.TotalMilliseconds -ge 250) {
            Write-Diag ("UI hierarchy read and parse took {0:N0}ms for {1} nodes." -f $screenTimer.Elapsed.TotalMilliseconds, $list.Count)
          }
          return ,$list
        }
      } catch {
        Write-Diag ("Could not parse the UI hierarchy (attempt {0}/3, error {1})." -f ($t + 1), $_.Exception.GetType().Name)
      }
    }
    if ($t -lt 2) { Start-Sleep -Milliseconds 50 }
  }
  Write-Diag ("UI hierarchy was empty or unreadable after {0:N0}ms." -f $screenTimer.Elapsed.TotalMilliseconds)
  return ,@()
}

function Is-Match($node, [string]$text, [string]$mode) {
  foreach ($l in $node.Labels) {
    $first = ($l -split "`n")[0].Trim()
    if ($mode -eq "exact") {
      if ($l -eq $text -or $first -eq $text) { return $true }
    } elseif ($mode -eq "starts") {
      if ($l.StartsWith($text)) { return $true }
    } else {
      if ($l.Contains($text)) { return $true }
    }
  }
  return $false
}

# Finds the smallest element whose label matches
function Find-Node($scr, [string]$text, [string]$mode) {
  $best = $null
  $bestA = [int64]::MaxValue
  foreach ($n in $scr) {
    if (Is-Match $n $text $mode) {
      $a = [int64]($n.X2 - $n.X1) * [int64]($n.Y2 - $n.Y1)
      if ($a -lt $bestA) { $best = $n; $bestA = $a }
    }
  }
  return $best
}

function Get-NodeTapPoint($node) {
  $tapX = $node.CX
  $tapY = $node.CY
  $maxClickableHeight = [int](500 * $sy)
  $ancestor = $node.XmlNode.ParentNode
  while ($ancestor -and $ancestor.LocalName -eq "node") {
    if ($ancestor.GetAttribute("clickable") -eq "true") {
      $bounds = [regex]::Match($ancestor.GetAttribute("bounds"), '\[(\d+),(\d+)\]\[(\d+),(\d+)\]')
      if ($bounds.Success) {
        $x1 = [int]$bounds.Groups[1].Value
        $y1 = [int]$bounds.Groups[2].Value
        $x2 = [int]$bounds.Groups[3].Value
        $y2 = [int]$bounds.Groups[4].Value
        if (($y2 - $y1) -le $maxClickableHeight) {
          $tapX = [int](($x1 + $x2) / 2)
          $tapY = [int](($y1 + $y2) / 2)
          break
        }
      }
    }
    $ancestor = $ancestor.ParentNode
  }
  return [pscustomobject]@{ X = $tapX; Y = $tapY }
}

# Waits up to $timeout seconds for a label. Returns the node, or $null if not found.
function Wait-Find([string]$text, [string]$mode, [double]$timeout) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  Write-Diag ("UI wait: label='{0}', match={1}, timeout={2}s." -f $text, $mode, $timeout)
  do {
    $scr = Read-Screen
    if ($scr.Count -gt 0) {
      $n = Find-Node $scr $text $mode
      if ($n) {
        Write-Diag ("UI match: label='{0}' at ({1},{2}) after {3:N2}s." -f $text, $n.CX, $n.CY, $sw.Elapsed.TotalSeconds)
        return $n
      }
    }
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  Write-Diag ("UI timeout: label='{0}' was not found after {1:N2}s." -f $text, $sw.Elapsed.TotalSeconds)
  return $null
}

function Tap-Node($n) {
  if ($n.XmlNode) {
    $tapPoint = Get-NodeTapPoint $n
    $x = $tapPoint.X
    $y = $tapPoint.Y
  } else {
    $x = if ($null -ne $n.PSObject.Properties["TapX"]) { $n.TapX } else { $n.CX }
    $y = if ($null -ne $n.PSObject.Properties["TapY"]) { $n.TapY } else { $n.CY }
  }
  Write-Diag ("Tap UI target at screen ({0},{1})." -f $x, $y)
  $tapTimer = [Diagnostics.Stopwatch]::StartNew()
  & $adb shell input tap $x $y | Out-Null
  if ($tapTimer.Elapsed.TotalMilliseconds -ge 250) {
    Write-Diag ("ADB UI tap completed in {0:N0}ms." -f $tapTimer.Elapsed.TotalMilliseconds)
  }
}
function Tap-DropSuggestion($n) {
  $x = [int]$n.TapX
  $y = [int]$n.TapY
  Write-Diag ("Tap UI-selected suggestion component ({0}) at ({1},{2}); component bounds ({3},{4})-({5},{6}), text bounds ({7},{8})-({9},{10})." -f $n.TargetClass, $x, $y, $n.TargetX1, $n.TargetY1, $n.TargetX2, $n.TargetY2, $n.X1, $n.Y1, $n.X2, $n.Y2)
  $tapTimer = [Diagnostics.Stopwatch]::StartNew()
  & $adb shell input tap $x $y | Out-Null
  if ($tapTimer.Elapsed.TotalMilliseconds -ge 250) {
    Write-Diag ("ADB suggestion tap completed in {0:N0}ms." -f $tapTimer.Elapsed.TotalMilliseconds)
  }
}
function Tap-XY($x, $y) {
  $screenX = [int]($x * $sx)
  $screenY = [int]($y * $sy)
  Write-Diag ("Tap fixed screen position ({0},{1})." -f $screenX, $screenY)
  $tapTimer = [Diagnostics.Stopwatch]::StartNew()
  & $adb shell input tap $screenX $screenY | Out-Null
  if ($tapTimer.Elapsed.TotalMilliseconds -ge 250) {
    Write-Diag ("ADB fixed-position tap completed in {0:N0}ms." -f $tapTimer.Elapsed.TotalMilliseconds)
  }
}

function Wait-For-Keyboard([double]$timeout) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    $state = ((& $adb shell "dumpsys input_method | grep -c mInputShown=true" 2>$null) -join "").Trim()
    if ($state -match '^[1-9]\d*$') {
      Write-Diag ("Keyboard became visible after {0:N2}s." -f $sw.Elapsed.TotalSeconds)
      return $true
    }
    Start-Sleep -Milliseconds 50
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  Write-Diag ("Keyboard did not become visible within {0}s." -f $timeout)
  return $false
}

function Screen-HasExactText($scr, [string]$expected) {
  $expectedNormalized = [regex]::Replace($expected, '\s', "")
  foreach ($node in $scr) {
    foreach ($label in $node.Labels) {
      $candidate = [regex]::Replace([string]$label, '\s', "")
      if ($candidate -eq $expectedNormalized -or $candidate.Contains($expectedNormalized)) { return $true }
    }
  }
  return $false
}

function Clear-PorterHostClipboard {
  try {
    Set-Clipboard -Value "" -ErrorAction Stop
  } catch {
    Write-Diag "Could not clear the Windows clipboard after Porter text entry."
  }
}

# Minimizes the window again (only if it started minimized) and gives focus back.
function Restore-PorterPhoneWindow($state) {
  if (-not $state -or -not $state.WasMinimized) { return }
  [PorterScrcpyWindow]::ShowWindowAsync($state.Handle, 6) | Out-Null
  Start-Sleep -Milliseconds 150
  [PorterWindowHider]::Show($state.Handle, $state.OldStyle)
  [PorterScrcpyWindow]::SetForegroundWindow($state.Previous) | Out-Null
}

function Focus-PorterPhoneWindow([switch]$Optional) {
  $process = Get-Process -Name "scrcpy" -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } |
    Select-Object -First 1
  if (-not $process) { Fail "The visible scrcpy phone window could not be found; no text was pasted." }
  $process.Refresh()
  $windowHandle = [IntPtr]$process.MainWindowHandle
  $wasMinimized = [PorterScrcpyWindow]::IsIconic($windowHandle)
  $previousWindow = [PorterScrcpyWindow]::GetForegroundWindow()
  $oldStyle = if ($wasMinimized) { [PorterWindowHider]::Hide($windowHandle) } else { 0 }
  $state = [pscustomobject]@{ Handle = $windowHandle; WasMinimized = $wasMinimized; OldStyle = $oldStyle; Previous = $previousWindow }
  [PorterScrcpyWindow]::ShowWindowAsync($windowHandle, 9) | Out-Null
  for ($attempt = 0; $attempt -lt 6; $attempt++) {
    [PorterScrcpyWindow]::BringWindowToTop($windowHandle) | Out-Null
    [PorterScrcpyWindow]::SetForegroundWindow($windowHandle) | Out-Null
    Start-Sleep -Milliseconds (100 + ($attempt * 50))
    if ([PorterScrcpyWindow]::GetForegroundWindow() -eq $windowHandle) {
      return $state
    }
  }
  Restore-PorterPhoneWindow $state
  if ($Optional) { return $null }
  Fail "Could not focus the scrcpy phone window; no text was pasted."
}

function Send-ScrcpyCtrlShortcut([ValidateSet("A", "V")][string]$key) {
  $virtualKey = if ($key -eq "A") { 0x41 } else { 0x56 }
  [PorterScrcpyWindow]::SendCtrlShortcut([byte]$virtualKey)
  Start-Sleep -Milliseconds 50
}

function Wait-For-FocusedFieldText(
  [string]$expected,
  [string]$resourceId,
  [string]$className,
  [double]$timeout
) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    $scr = Read-Screen
    $field = Find-FocusedEditableField $scr $resourceId $className
    if ($field -and [string]$field.Text -ceq $expected) {
      $script:LastVerifiedScreen = $scr
      Write-Diag ("Expected text verified in the focused field after {0:N2}s; contents are not logged." -f $sw.Elapsed.TotalSeconds)
      return $true
    }
    Start-Sleep -Milliseconds 75
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  Write-Diag ("Expected text could not be verified in the focused field after {0}s; contents are not logged." -f $timeout)
  return $false
}

function Clear-FocusedFieldWithAdb(
  [string]$existingText,
  [string]$resourceId,
  [string]$className
) {
  if ([string]::IsNullOrEmpty($existingText)) { return $true }
  if ($existingText.Length -gt 510) { return $false }

  $arguments = @("shell", "input", "keyevent", "KEYCODE_MOVE_END")
  for ($i = 0; $i -lt ($existingText.Length + 2); $i++) {
    $arguments += "KEYCODE_DEL"
  }
  $null = & $adb @arguments 2>$null
  if ($LASTEXITCODE -ne 0) { return $false }
  # Fast mode: the deletes are trusted, so skip the screen read that checks for empty.
  if ($FastMode) { return $true }
  return Wait-For-FocusedFieldText "" $resourceId $className 1.5
}

function Send-AndroidTextWithAdb([string]$text) {
  # Android's input command treats "%s" as a space. Split literal "%s"
  # sequences across separate commands so every character remains unchanged.
  $segments = @()
  $buffer = New-Object System.Text.StringBuilder
  for ($i = 0; $i -lt $text.Length; $i++) {
    if ($text[$i] -eq "%" -and ($i + 1) -lt $text.Length -and $text[$i + 1] -eq "s") {
      if ($buffer.Length -gt 0) {
        $segments += $buffer.ToString()
        $null = $buffer.Clear()
      }
      $segments += "%"
      $segments += "s"
      $i++
      continue
    }
    if ($text[$i] -eq " ") {
      $null = $buffer.Append("%s")
    } else {
      $null = $buffer.Append($text[$i])
    }
  }
  if ($buffer.Length -gt 0) { $segments += $buffer.ToString() }

  foreach ($segment in $segments) {
    $escapedText = $segment.Replace("'", "'\''")
    $remoteCommand = "input text '$escapedText'"
    $null = & $adb shell $remoteCommand 2>$null
    if ($LASTEXITCODE -ne 0) { return $false }
  }
  return ($segments.Count -gt 0)
}

function Paste-FocusedFieldText(
  [string]$fieldLabel,
  [string]$text,
  [string]$resourceId = "",
  [string]$className = "",
  $KnownScreen = $null
) {
  if ($KnownScreen -and $KnownScreen.Count -gt 0) { $scr = $KnownScreen } else { $scr = Read-Screen }
  $field = Find-FocusedEditableField $scr $resourceId $className
  if (-not $field) {
    Fail ("Could not identify the focused text field for '{0}'; no text was pasted." -f $fieldLabel)
  }
  $script:LastPastedField = $field
  $resourceId = [string]$field.ResourceId
  $className = [string]$field.ClassName
  $existingText = [string]$field.Text
  if ($script:ForcedFocusBounds -and -not [string]::IsNullOrEmpty($existingText)) {
    $probe = [pscustomobject]@{ Hint = ""; ContentDescription = ""; ResourceId = ""; Text = $existingText }
    if (Get-EditableFieldPurposeKey $probe) { $existingText = "" }
  }
  if (-not [string]::IsNullOrEmpty($existingText)) {
    Write-Diag ("Replacing existing text in field '{0}' ({1} characters); contents are not logged." -f $fieldLabel, $existingText.Length)
  } else {
    Write-Diag ("Field '{0}' is empty; entering the order value. Text is not logged." -f $fieldLabel)
  }

  $pasteVerified = $false
  if ($script:ForcedFocusBounds -and [string]::IsNullOrEmpty($existingText)) {
    # The widget may not expose its current text, so clear blindly (names and phone
    # numbers are short). On a truly empty field this does nothing.
    $blind = @("shell", "input", "keyevent", "KEYCODE_MOVE_END")
    for ($i = 0; $i -lt 60; $i++) { $blind += "KEYCODE_DEL" }
    $null = & $adb @blind 2>$null
    Write-Diag ("Blind-cleared '{0}' in case it held text the UI dump does not expose." -f $fieldLabel)
  }
  $adbFieldReady = Clear-FocusedFieldWithAdb $existingText $resourceId $className
  if ($adbFieldReady -and (Send-AndroidTextWithAdb $text)) {
    if ($FastMode -and $text -cmatch '^[\x20-\x7E]+$') {
      # Plain ASCII is typed reliably by ADB; skip the extra ~2.5s screen read.
      Write-Diag ("Fast mode: typed '{0}' with ADB; skipping the verification screen read (plain ASCII text)." -f $fieldLabel)
      Start-Sleep -Milliseconds 100
      $pasteVerified = $true
    } else {
      $pasteVerified = Wait-For-FocusedFieldText $text $resourceId $className 4
    }
  }
  if ($pasteVerified) {
    Write-Diag ("Text entry for '{0}' succeeded through ADB without focusing scrcpy; the host clipboard was unchanged." -f $fieldLabel)
    return
  }
  Write-Diag ("ADB text entry for '{0}' was not verified; using the exact-text clipboard fallback." -f $fieldLabel)

  $pasteVerified = $false
  $windowState = $null
  try {
    Set-Clipboard -Value $text -ErrorAction Stop
    Start-Sleep -Milliseconds 75
    $windowState = Focus-PorterPhoneWindow
    Send-ScrcpyCtrlShortcut "A"
    Send-ScrcpyCtrlShortcut "V"
    $pasteVerified = Wait-For-FocusedFieldText $text $resourceId $className 4
  } catch {
    Clear-PorterHostClipboard
    Fail ("Could not paste into '{0}' using the Windows clipboard." -f $fieldLabel)
  } finally {
    Clear-PorterHostClipboard
    Restore-PorterPhoneWindow $windowState
  }
  if (-not $pasteVerified) {
    Fail ("Pasted text could not be verified in '{0}'." -f $fieldLabel)
  }
}

# Types coordinates through ADB one character at a time (no clipboard), then checks
# that the field holds exactly what was sent. Retypes more slowly if it does not.
function Type-CoordinatesSlowly([string]$fieldLabel, [string]$text) {
  if ($text -notmatch '^[0-9.,-]+$') { Fail "Coordinates contain unexpected characters; nothing was typed." }
  # Always typed key by key, never pasted.
  $delays = @($CoordCharDelayMs, $CoordRetryDelayMs, $CoordRetryDelayMs)
  for ($attempt = 0; $attempt -lt $delays.Count; $attempt++) {
    # The search field starts empty, so only clear before a retype.
    if ($attempt -gt 0) {
      $clear = @("shell", "input", "keyevent", "KEYCODE_MOVE_END")
      for ($i = 0; $i -lt 60; $i++) { $clear += "KEYCODE_DEL" }
      $null = & $adb @clear 2>$null
      Start-Sleep -Milliseconds 50
    }

    Write-Diag ("Entering '{0}' (attempt {1}, {2}ms between characters); the value is not logged." -f $fieldLabel, ($attempt + 1), $delays[$attempt])
    $sent = $true
    foreach ($char in $text.ToCharArray()) {
      $null = & $adb shell input text "$char" 2>$null
      if ($LASTEXITCODE -ne 0) { $sent = $false; break }
      Start-Sleep -Milliseconds $delays[$attempt]
    }
    Start-Sleep -Milliseconds 300   # give the suggestion list a moment before the shared screen read
    if ($sent -and (Wait-For-FocusedFieldText $text "" "" 4)) { return }
    Write-Diag "The typed coordinates did not match; clearing and typing again."
  }
  Fail ("Coordinates could not be typed correctly into '{0}'." -f $fieldLabel)
}

# Pastes text with the Windows clipboard and scrcpy (Ctrl+A, Ctrl+V). Returns $true if
# the keys were sent, $false if it could not be done (the caller then types instead).
function Paste-TextViaClipboard([string]$fieldLabel, [string]$text) {
  if ($script:PasteBlocked) { return $false }
  $scrcpy = Get-Process -Name "scrcpy" -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
  if (-not $scrcpy) {
    Write-Diag ("The scrcpy window was not found; '{0}' will be typed instead of pasted." -f $fieldLabel)
    return $false
  }
  $windowState = $null
  try {
    Set-Clipboard -Value $text -ErrorAction Stop
    Start-Sleep -Milliseconds 75
    $windowState = Focus-PorterPhoneWindow -Optional
    if (-not $windowState) {
      $script:PasteBlocked = $true   # do not retry the focus for every field in this run
      Write-Diag "Windows did not allow focusing scrcpy; entering text directly through ADB for the rest of this run."
      return $false
    }
    Send-ScrcpyCtrlShortcut "A"
    Send-ScrcpyCtrlShortcut "V"
    Start-Sleep -Milliseconds 250
    Write-Diag ("Pasted '{0}' from the clipboard; contents are not logged." -f $fieldLabel)
    return $true
  } catch {
    Write-Diag ("Clipboard paste for '{0}' failed ({1}); it will be typed instead." -f $fieldLabel, $_.Exception.GetType().Name)
    return $false
  } finally {
    Clear-PorterHostClipboard
    Restore-PorterPhoneWindow $windowState
  }
}

function Get-ClickableAncestors($node) {
  $clickableAncestors = @()
  $ancestor = $node.XmlNode.ParentNode
  while ($ancestor -and $ancestor.LocalName -eq "node") {
    if ($ancestor.GetAttribute("clickable") -eq "true") {
      $bounds = [regex]::Match($ancestor.GetAttribute("bounds"), '\[(\d+),(\d+)\]\[(\d+),(\d+)\]')
      if ($bounds.Success) {
        $x1 = [int]$bounds.Groups[1].Value
        $y1 = [int]$bounds.Groups[2].Value
        $x2 = [int]$bounds.Groups[3].Value
        $y2 = [int]$bounds.Groups[4].Value
        $clickableAncestors += [pscustomobject]@{
          X1 = $x1; Y1 = $y1; X2 = $x2; Y2 = $y2
          CX = [int](($x1 + $x2) / 2)
          CY = [int](($y1 + $y2) / 2)
          ClassName = $ancestor.GetAttribute("class")
          ResourceId = $ancestor.GetAttribute("resource-id")
        }
      }
    }
    $ancestor = $ancestor.ParentNode
  }
  return ,$clickableAncestors
}

function Find-FirstDropSuggestion($scr, [string]$targetLat, [string]$targetLng) {
  $coordinateText = [regex]::Replace("$targetLat,$targetLng", '\s', "")
  $searchField = $null
  $searchFieldArea = [int64]::MaxValue
  foreach ($node in $scr) {
    $normalizedLabel = [regex]::Replace(($node.Labels -join " "), '\s', "")
    if (-not $normalizedLabel.Contains($coordinateText)) { continue }
    $area = [int64]($node.X2 - $node.X1) * [int64]($node.Y2 - $node.Y1)
    if ($area -lt $searchFieldArea) {
      $searchField = $node
      $searchFieldArea = $area
    }
  }
  if (-not $searchField) { return $null }

  $searchBottom = $searchField.Y2
  $best = $null
  $bestY = [int]::MaxValue
  $bestScore = [int]::MinValue
  foreach ($node in $scr) {
    if ($node.Labels.Count -eq 0 -or $node.Y1 -lt $searchBottom) { continue }
    $label = ($node.Labels -join " ").Trim()
    if ([string]::IsNullOrWhiteSpace($label)) { continue }
    if ($label.Length -lt 4 -or $label -match '(?i)no results|no locations|searching|where is your drop') { continue }
    if ($label.Contains($targetLat) -or $label.Contains($targetLng)) { continue }
    if ($node.ClassName -match '(?i)ImageView|ImageButton|EditText|Keyboard|Keyboard\$Key') { continue }

    $target = $null
    $targetSource = ""
    $nodeHeight = $node.Y2 - $node.Y1
    if ($node.Clickable -and $node.Y1 -ge $searchBottom -and
        $node.Y2 -le $H -and $nodeHeight -le [int](500 * $sy)) {
      $target = $node
      $targetSource = "clickable-node"
    } else {
      foreach ($parent in (Get-ClickableAncestors $node)) {
        $containsNode = $parent.X1 -le $node.X1 -and $parent.Y1 -le $node.Y1 -and
          $parent.X2 -ge $node.X2 -and $parent.Y2 -ge $node.Y2
        $parentHeight = $parent.Y2 - $parent.Y1
        if ($containsNode -and $parent.Y1 -ge $searchBottom -and
            $parent.Y2 -le $H -and $parentHeight -le [int](500 * $sy)) {
          $target = $parent
          $targetSource = "clickable-ancestor"
          break
        }
      }
    }

    $isTextComponent = $node.ClassName -match '(?i)TextView|Text|Compose'
    $score = $label.Length
    if ($isTextComponent) { $score += 1000 }
    if ($target) { $score += 2000 }
    $canTap = [bool]$target
    $preferCandidate = -not $best
    if (-not $preferCandidate -and $canTap -and -not $best.CanTap) {
      $preferCandidate = $true
    } elseif (-not $preferCandidate) {
      $bestCanTap = [bool]$best.CanTap
      if ($canTap -eq $bestCanTap) {
        $preferCandidate = $node.Y1 -lt $bestY -or ($node.Y1 -eq $bestY -and $score -gt $bestScore)
      }
    }
    if ($preferCandidate) {
      $tapX = $null; $tapY = $null
      $targetSourceValue = "no-clickable-component"
      $targetClassValue = ""; $targetResourceIdValue = ""
      $targetX1 = $null; $targetY1 = $null; $targetX2 = $null; $targetY2 = $null
      if ($target) {
        $tapX = $target.CX; $tapY = $target.CY
        $targetSourceValue = $targetSource
        $targetClassValue = $target.ClassName
        $targetResourceIdValue = $target.ResourceId
        $targetX1 = $target.X1; $targetY1 = $target.Y1
        $targetX2 = $target.X2; $targetY2 = $target.Y2
      }
      $best = [pscustomobject]@{
        Labels = $node.Labels
        ClassName = $node.ClassName
        ResourceId = $node.ResourceId
        X1 = $node.X1; Y1 = $node.Y1; X2 = $node.X2; Y2 = $node.Y2
        CX = $node.CX; CY = $node.CY
        CanTap = $canTap
        TapX = $tapX; TapY = $tapY
        TargetSource = $targetSourceValue
        TargetClass = $targetClassValue
        TargetResourceId = $targetResourceIdValue
        TargetX1 = $targetX1; TargetY1 = $targetY1
        TargetX2 = $targetX2; TargetY2 = $targetY2
      }
      $bestY = $node.Y1
      $bestScore = $score
    }
  }
  return $best
}

function Wait-For-FirstDropSuggestion([double]$timeout, [string]$targetLat, [string]$targetLng, $KnownScreen = $null) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $sawVisibleUnclickableResult = $false
  Write-Diag ("Waiting up to {0}s for a selectable drop-location result." -f $timeout)
  do {
    if ($KnownScreen) { $scr = $KnownScreen; $KnownScreen = $null } else { $scr = Read-Screen }
    if ($scr.Count -gt 0) {
      $suggestion = Find-FirstDropSuggestion $scr $targetLat $targetLng
      if ($suggestion) {
        if ($suggestion.CanTap) {
          Write-Diag ("Suggestion component selected from UI hierarchy after {0:N2}s; source={1}, nodeClass={2}, nodeResourceId={3}, targetClass={4}, targetResourceId={5}, nodeBounds=({6},{7})-({8},{9}), targetBounds=({10},{11})-({12},{13}), labelLength={14}. Text is not logged." -f $sw.Elapsed.TotalSeconds, $suggestion.TargetSource, $suggestion.ClassName, $suggestion.ResourceId, $suggestion.TargetClass, $suggestion.TargetResourceId, $suggestion.X1, $suggestion.Y1, $suggestion.X2, $suggestion.Y2, $suggestion.TargetX1, $suggestion.TargetY1, $suggestion.TargetX2, $suggestion.TargetY2, (($suggestion.Labels -join " ").Length))
          return $suggestion
        }
        $sawVisibleUnclickableResult = $true
      }
    }
    Start-Sleep -Milliseconds 50
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  if ($sawVisibleUnclickableResult) {
    Write-Diag "A suggestion-like component was visible, but the UI hierarchy exposed no clickable row; no tap was sent."
  } else {
    Write-Diag ("No selectable drop-location result appeared after {0:N2}s." -f $sw.Elapsed.TotalSeconds)
  }
  return $null
}

function Wait-For-DropDetails([double]$timeout, [string]$targetLat, [string]$targetLng) {
  $markers = @("Receiver", "Save as", "Use my mobile number", "Enter Contact Details", "Confirm and Proceed", "Apartment")
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $searchVisible = $false
  $searchVisibleSince = $null
  do {
    $scr = Read-Screen
    if ($scr.Count -gt 0) {
      foreach ($marker in $markers) {
        if (Find-Node $scr $marker "contains") { return "details" }
      }
      if (Screen-HasExactText $scr "$targetLat,$targetLng") {
        $visibleSuggestion = Find-FirstDropSuggestion $scr $targetLat $targetLng
        if ($visibleSuggestion -and $visibleSuggestion.CanTap) {
          $searchVisible = $true
          if ($null -eq $searchVisibleSince) {
            $searchVisibleSince = $sw.Elapsed.TotalSeconds
          } elseif (($sw.Elapsed.TotalSeconds - $searchVisibleSince) -ge 0.5) {
            Write-Diag ("The drop search and selectable result remained visible for {0:N2}s; continuing without waiting for the full timeout." -f $sw.Elapsed.TotalSeconds)
            return "search"
          }
        } else {
          $searchVisibleSince = $null
          $searchVisible = $false
        }
      } else {
        $searchVisibleSince = $null
        $searchVisible = $false
      }
    }
    Start-Sleep -Milliseconds 50
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  if ($searchVisible) { return "search" }
  return "unknown"
}

function Wait-For-GoodsOrReview([double]$timeout) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    $scr = Read-Screen
    if ($scr.Count -gt 0) {
      $reviewButton = Find-Node $scr "Book 2 Wheeler" "contains"
      if ($reviewButton) {
        return [pscustomobject]@{ State = "review"; Node = $reviewButton; Screen = $scr }
      }

      $goodsButton = Find-Node $scr "Choose Goods Type" "contains"
      if ($goodsButton) {
        return [pscustomobject]@{ State = "goods-type"; Node = $goodsButton; Screen = $scr }
      }

      $goodsItem = Find-Node $scr "FMCG Products" "starts"
      if ($goodsItem) {
        return [pscustomobject]@{ State = "goods-list"; Node = $goodsItem; Screen = $scr }
      }
    }
    Start-Sleep -Milliseconds 50
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  return $null
}

function Hide-Kb {
  $c = [string]((& $adb shell "dumpsys input_method | grep -c mInputShown=true" 2>$null) -join "")
  $c = $c.Trim()
  if ($c -eq "0") { return $true }
  if ($c -notmatch '^[1-9]\d*$') { return $false }
  & $adb shell input keyevent 4 | Out-Null
  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    $c = [string]((& $adb shell "dumpsys input_method | grep -c mInputShown=true" 2>$null) -join "")
    $c = $c.Trim()
    if ($c -eq "0") { return $true }
    Start-Sleep -Milliseconds 50
  } while ($sw.Elapsed.TotalSeconds -lt 1.5)
  Write-Diag "The keyboard did not close before the next field lookup."
  return $false
}

$script:ForcedFocusBounds = $null
$script:LastPastedField = $null

function Find-EditableFieldAt($scr, [int]$screenX, [int]$screenY) {
  $best = $null
  $bestArea = [int64]::MaxValue
  foreach ($node in $scr) {
    if (-not $node.Editable) { continue }
    if ($screenX -lt $node.X1 -or $screenX -gt $node.X2 -or
        $screenY -lt $node.Y1 -or $screenY -gt $node.Y2) { continue }
    $area = [int64]($node.X2 - $node.X1) * [int64]($node.Y2 - $node.Y1)
    if ($area -lt $bestArea) {
      $best = $node
      $bestArea = $area
    }
  }
  return $best
}

function Normalize-FieldLabel([string]$value) {
  return ([regex]::Replace($value.ToLowerInvariant(), '[^a-z0-9]+', ' ')).Trim()
}

function Get-EditableFieldPurposeKey($node) {
  $descriptor = "{0} {1} {2}" -f [string]$node.Hint, [string]$node.ContentDescription, [string]$node.ResourceId
  $descriptor = $descriptor -replace '([a-z0-9])([A-Z])', '$1 $2'
  $descriptor = Normalize-FieldLabel $descriptor
  if ($descriptor -match '\b(phone|mobile|contact)\b') { return "recipient-mobile" }
  if ($descriptor -match '\bname\b') { return "recipient-name" }
  if ($descriptor -match '\b(house|address|street|building)\b') { return "house-address" }

  # Some Porter builds expose the empty-field placeholder in the text attribute
  # instead of hint/content-desc. Match only known placeholder-shaped text so
  # customer-entered values are never logged or used as broad label matches.
  $textLabel = Normalize-FieldLabel ([string]$node.Text)
  if ($textLabel -match '^(?:(?:receiver|recipient)(?: s)? |your |full )?name$') {
    return "recipient-name"
  }
  if ($textLabel -match '^(?:(?:receiver|recipient)(?: s)? )?(?:mobile|phone|contact)(?: number)?$') {
    return "recipient-mobile"
  }
  if ($textLabel -match '^(?:house|address|house apartment shop)(?: optional)?$') {
    return "house-address"
  }
  return ""
}

function Get-EditableFields($scr) {
  $unique = @()
  foreach ($node in $scr) {
    if (-not $node.Editable) { continue }
    $area = [int64]($node.X2 - $node.X1) * [int64]($node.Y2 - $node.Y1)
    $nodePurpose = Get-EditableFieldPurposeKey $node
    $duplicateIndex = -1
    for ($i = 0; $i -lt $unique.Count; $i++) {
      $existing = $unique[$i]
      $existingPurpose = Get-EditableFieldPurposeKey $existing
      if ($nodePurpose -and $existingPurpose -and $nodePurpose -ne $existingPurpose) { continue }
      $left = [int][Math]::Max([int]$node.X1, [int]$existing.X1)
      $top = [int][Math]::Max([int]$node.Y1, [int]$existing.Y1)
      $right = [int][Math]::Min([int]$node.X2, [int]$existing.X2)
      $bottom = [int][Math]::Min([int]$node.Y2, [int]$existing.Y2)
      $intersectionArea = [int64][Math]::Max(0, $right - $left) * [int64][Math]::Max(0, $bottom - $top)
      $existingArea = [int64]($existing.X2 - $existing.X1) * [int64]($existing.Y2 - $existing.Y1)
      $smallerArea = [Math]::Min([double]$area, [double]$existingArea)
      if ($smallerArea -gt 0 -and ([double]$intersectionArea / $smallerArea) -ge 0.90) {
        $duplicateIndex = $i
        if ($nodePurpose -and -not $existingPurpose) {
          $unique[$i] = $node
        } elseif (-not $existingPurpose -or -not $nodePurpose) {
          if ($area -lt $existingArea) { $unique[$i] = $node }
        } elseif ($area -lt $existingArea) {
          $unique[$i] = $node
        }
        break
      }
    }
    if ($duplicateIndex -lt 0) { $unique += $node }
  }
  return ,@($unique | Sort-Object Y1, X1)
}

function Find-EditableFieldByPurpose($fields, [string]$fieldLabel) {
  $purposeKey = switch ($fieldLabel) {
    "Recipient name" { "recipient-name"; break }
    "Recipient mobile number" { "recipient-mobile"; break }
    "House/address" { "house-address"; break }
    default { return [pscustomobject]@{ Field = $null; Ambiguous = $false; MatchCount = 0 } }
  }

  $matches = @()
  foreach ($field in $fields) {
    if ((Get-EditableFieldPurposeKey $field) -eq $purposeKey) { $matches += $field }
  }
  if ($matches.Count -eq 1) {
    return [pscustomobject]@{ Field = $matches[0]; Ambiguous = $false; MatchCount = 1 }
  }
  return [pscustomobject]@{
    Field = $null
    Ambiguous = $matches.Count -gt 1
    MatchCount = $matches.Count
  }
}

function Find-EditableFieldForStep(
  $scr,
  [string]$fieldLabel,
  $previousField,
  [string]$previousText,
  [int]$fieldOrdinal
) {
  $fields = @(Get-EditableFields $scr)
  if ($fields.Count -eq 0) { return $null }

  $semanticMatch = Find-EditableFieldByPurpose $fields $fieldLabel
  if ($semanticMatch.Ambiguous) {
    Write-Diag ("More than one visible editable field matched '{0}'." -f $fieldLabel)
    return $null
  }
  if ($semanticMatch.Field) {
    Write-Diag ("Matched the editable field for '{0}' from its hint or resource ID." -f $fieldLabel)
    return $semanticMatch.Field
  }

  Write-Diag ("Live accessibility screen has {0} distinct editable fields for '{1}'." -f $fields.Count, $fieldLabel)
  # The Porter recipient form has address, name, and phone inputs in that order.
  # Use this fallback only when the live hierarchy contains exactly those three fields.
  if ($fields.Count -eq 3 -and $fieldOrdinal -ge 1 -and $fieldOrdinal -le 3) {
    Write-Diag ("Selected editable field {0} of 3 for '{1}' by form order." -f $fieldOrdinal, $fieldLabel)
    return $fields[$fieldOrdinal - 1]
  }

  if ($previousField -and $fields.Count -gt 1) {
    $previousMatches = @()
    if (-not [string]::IsNullOrWhiteSpace([string]$previousField.ResourceId)) {
      $previousMatches = @($fields | Where-Object {
        $_.ResourceId -eq $previousField.ResourceId -and
        ([string]::IsNullOrWhiteSpace([string]$previousField.ClassName) -or $_.ClassName -eq $previousField.ClassName)
      })
    }
    if ($previousMatches.Count -ne 1 -and -not [string]::IsNullOrEmpty($previousText)) {
      $previousMatches = @($fields | Where-Object { [string]$_.Text -ceq $previousText })
    }
    if ($previousMatches.Count -ne 1) {
      $previousMatches = @($fields | Where-Object {
        $_.ClassName -eq $previousField.ClassName -and
        [Math]::Abs([int]$_.X1 - [int]$previousField.X1) -le 80 -and
        [Math]::Abs([int]$_.Y1 - [int]$previousField.Y1) -le 100
      })
    }
    if ($previousMatches.Count -eq 1) {
      for ($i = 0; $i -lt ($fields.Count - 1); $i++) {
        if ([object]::ReferenceEquals($fields[$i], $previousMatches[0])) {
          Write-Diag ("Selected the editable field immediately after the previous field for '{0}'." -f $fieldLabel)
          return $fields[$i + 1]
        }
      }
    }
  }

  Write-Diag ("Could not uniquely match a visible editable field for '{0}'." -f $fieldLabel)
  return $null
}

function Find-FocusedEditableField($scr, [string]$resourceId, [string]$className) {
  if ($script:ForcedFocusBounds) {
    $b = $script:ForcedFocusBounds
    $forced = @($scr | Where-Object { $_.Focused -and $_.ClassName -eq $b.ClassName -and $_.ResourceId -eq $b.ResourceId })
    if ($forced.Count -gt 1) {
      $exact = @($forced | Where-Object { $_.X1 -eq $b.X1 -and $_.Y1 -eq $b.Y1 -and $_.X2 -eq $b.X2 -and $_.Y2 -eq $b.Y2 })
      if ($exact.Count -gt 0) { $forced = $exact }
    }
    if ($forced.Count -gt 0) { return ($forced | Sort-Object { [int64]($_.X2 - $_.X1) * [int64]($_.Y2 - $_.Y1) } | Select-Object -First 1) }
  }
  $focusedMatches = @($scr | Where-Object { $_.Editable -and $_.Focused })
  $candidateFields = @()
  if (-not [string]::IsNullOrWhiteSpace($resourceId)) {
    $candidateFields = @($focusedMatches | Where-Object { $_.ResourceId -eq $resourceId })
  }
  if ($candidateFields.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace($className)) {
    $candidateFields = @($focusedMatches | Where-Object { $_.ClassName -eq $className })
  }
  if ($candidateFields.Count -eq 0 -and $focusedMatches.Count -eq 1) { $candidateFields = $focusedMatches }
  if ($candidateFields.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace($resourceId)) {
    $candidateFields = @($scr | Where-Object {
      $_.Editable -and $_.ResourceId -eq $resourceId -and
      ([string]::IsNullOrWhiteSpace($className) -or $_.ClassName -eq $className)
    })
  }
  if ($candidateFields.Count -eq 0) { return $null }
  return ($candidateFields | Sort-Object { [int64]($_.X2 - $_.X1) * [int64]($_.Y2 - $_.Y1) } | Select-Object -First 1)
}

function Tap-EditableField($field, [string]$fieldLabel) {
  $screenX = [int]$field.CX
  $screenY = [int]$field.CY
  Write-Diag ("Tap the live editable field for '{0}' at screen ({1},{2})." -f $fieldLabel, $screenX, $screenY)
  $tapTimer = [Diagnostics.Stopwatch]::StartNew()
  & $adb shell input tap $screenX $screenY | Out-Null
  if ($tapTimer.Elapsed.TotalMilliseconds -ge 250) {
    Write-Diag ("ADB editable-field tap completed in {0:N0}ms." -f $tapTimer.Elapsed.TotalMilliseconds)
  }
}

function Type-Field(
  $x,
  $y,
  [string]$fieldLabel,
  [string]$txt,
  $previousField = $null,
  [string]$previousText = "",
  [int]$fieldOrdinal = 0
) {
  if ($FastMode -and $QuickFields -and $txt -cmatch '^[\x20-\x7E]+$') {
    Tap-XY $x $y
    if (-not (Wait-For-Keyboard 3)) { Fail ("The keyboard did not open for '{0}'; no text was entered." -f $fieldLabel) }
    # The empty house field is typed straight away through ADB: no window focusing or clearing.
    # Name and phone are pasted; paste replaces the whole field, so nothing needs clearing.
    if ($fieldLabel -eq "House/address") {
      if (-not (Send-AndroidTextWithAdb $txt)) { Fail ("ADB could not type '{0}'." -f $fieldLabel) }
    } elseif (-not ($PasteDetails -and (Paste-TextViaClipboard $fieldLabel $txt))) {
      $clear = @("shell", "input", "keyevent", "KEYCODE_MOVE_END")
      for ($i = 0; $i -lt [Math]::Max(30, $txt.Length + 10); $i++) { $clear += "KEYCODE_DEL" }
      $null = & $adb @clear 2>$null
      if (-not (Send-AndroidTextWithAdb $txt)) { Fail ("ADB could not type '{0}'." -f $fieldLabel) }
    }
    if (-not (Hide-Kb)) { Fail ("The keyboard did not close after '{0}'; the next field was not entered." -f $fieldLabel) }
    Start-Sleep -Milliseconds 250   # let the form settle before the next fixed-position tap
    return [pscustomobject]@{ ResourceId = ""; ClassName = ""; Text = $txt; X1 = 0; Y1 = 0; X2 = 0; Y2 = 0 }
  }
  $field = $null
  $fastDirect = $false
  $afterTap = $null
  if ($FastMode) {
    # No screen read before the tap: go straight to the fixed position.
    if ($fieldOrdinal -lt 2) { $fastDirect = $true }
  } else {
    $scr = Read-Screen
    if ($fieldOrdinal -ge 2) {
      $field = Find-EditableFieldForStep $scr $fieldLabel $previousField $previousText $fieldOrdinal
    } else {
      $screenX = [int]($x * $sx)
      $screenY = [int]($y * $sy)
      $field = Find-EditableFieldAt $scr $screenX $screenY
    }
  }
  $usedFixedTap = $false
  if (-not $field -and $fieldOrdinal -ge 2) {
    # Porter's Receiver Name / Mobile inputs are not exposed as editable nodes in the
    # UI dump until focused, so fall back to the fixed position. The focus checks
    # below make sure nothing is typed unless a different field really got focus.
    Write-Diag ("No editable node exposed for '{0}'; falling back to its fixed position." -f $fieldLabel)
    $usedFixedTap = $true
  } elseif (-not $field -and -not $fastDirect) {
    Fail ("Could not uniquely identify the editable component for '{0}'; no text was entered." -f $fieldLabel)
  }
  if ($usedFixedTap -or $fastDirect) {
    $fieldResourceId = ""
    $fieldClassName = ""
    Tap-XY $x $y
  } else {
    $fieldResourceId = [string]$field.ResourceId
    $fieldClassName = [string]$field.ClassName
    if ($fieldOrdinal -ge 2) {
      Tap-EditableField $field $fieldLabel
    } else {
      Tap-XY $x $y
    }
  }
  if (-not (Wait-For-Keyboard 3)) { Fail ("The keyboard did not open for '{0}'; no text was entered." -f $fieldLabel) }
  if ($usedFixedTap) {
    Start-Sleep -Milliseconds 150
    $afterTap = Read-Screen
    # The keyboard resizes the window and scrolls the form, so the field is no longer
    # under the tap point. Look for the focused field anywhere on the screen instead.
    $screenArea = [double]$W * [double]$H
    $notPrevious = {
      param($n)
      if ((Get-EditableFieldPurposeKey $n) -eq "house-address") { return $false }
      if (-not [string]::IsNullOrEmpty($previousText) -and [string]$n.Text -ceq $previousText) { return $false }
      return $true
    }
    $focusedAll = @($afterTap | Where-Object { $_.Focused })
    $focused = @($focusedAll | Where-Object { $_.Editable -and (& $notPrevious $_) })
    if ($focused.Count -eq 0) {
      $focused = @($focusedAll | Where-Object {
        (& $notPrevious $_) -and
        (([double]($_.X2 - $_.X1) * [double]($_.Y2 - $_.Y1)) -lt ($screenArea * 0.25)) })
    }
    if ($focused.Count -eq 0) {
      foreach ($n in $afterTap) {
        $isReceiver = $false
        foreach ($l in $n.Labels) { if ($l -match '(?i)receiver|recipient|mobile number') { $isReceiver = $true } }
        if ($n.Editable -or $n.Focused -or $isReceiver) {
          Write-Diag ("  node: class={0} id={1} editable={2} focused={3} focusable={4} bounds=({5},{6})-({7},{8}) textLen={9} hint={10} desc={11}" -f `
            $n.ClassName, $n.ResourceId, $n.Editable, $n.Focused, $n.XmlNode.GetAttribute("focusable"), $n.X1, $n.Y1, $n.X2, $n.Y2, ([string]$n.Text).Length, $n.Hint, $n.ContentDescription)
        }
      }
      Fail ("After tapping '{0}', no focused input field was found on screen; no text was entered." -f $fieldLabel)
    }
    $focusedField = $focused | Sort-Object { [int64]($_.X2 - $_.X1) * [int64]($_.Y2 - $_.Y1) } | Select-Object -First 1
    Write-Diag ("  focused node: class={0} id={1} editable={2} bounds=({3},{4})-({5},{6}) textLen={7}" -f `
      $focusedField.ClassName, $focusedField.ResourceId, $focusedField.Editable, $focusedField.X1, $focusedField.Y1, $focusedField.X2, $focusedField.Y2, ([string]$focusedField.Text).Length)
    $script:ForcedFocusBounds = [pscustomobject]@{ ClassName = $focusedField.ClassName; ResourceId = $focusedField.ResourceId; X1 = $focusedField.X1; Y1 = $focusedField.Y1; X2 = $focusedField.X2; Y2 = $focusedField.Y2 }
    $fieldResourceId = [string]$focusedField.ResourceId
    $fieldClassName = [string]$focusedField.ClassName
    $field = $focusedField
    Write-Diag ("Fixed-position tap focused a new editable field for '{0}'." -f $fieldLabel)
  }
  # Paste-FocusedFieldText re-reads and validates the actual focused field.
  Paste-FocusedFieldText $fieldLabel $txt $fieldResourceId $fieldClassName $afterTap
  if (-not $field) {
    $field = $script:LastPastedField
    $fieldResourceId = [string]$field.ResourceId
    $fieldClassName = [string]$field.ClassName
  }
  $script:ForcedFocusBounds = $null
  if (-not (Hide-Kb)) { Fail ("The keyboard did not close after '{0}'; the next field was not entered." -f $fieldLabel) }
  return [pscustomobject]@{
    ResourceId = $fieldResourceId
    ClassName = $fieldClassName
    Text = $txt
    X1 = $field.X1; Y1 = $field.Y1; X2 = $field.X2; Y2 = $field.Y2
  }
}

# One screen read that checks all typed details before Confirm is pressed.
# Each value must be the exact text of an element (spaces ignored).
function Assert-DetailsTyped([string]$house, [string]$name, [string]$phone) {
  if (-not ($FastMode -and $QuickFields)) { return }
  $scr = Read-Screen
  $shown = @(foreach ($node in $scr) { foreach ($label in $node.Labels) { [regex]::Replace([string]$label, '\s', "") } })
  foreach ($item in @(@("House/address", $house), @("Recipient name", $name), @("Recipient mobile number", $phone))) {
    if (-not $item[1]) { continue }
    if ($shown -cnotcontains [regex]::Replace($item[1], '\s', "")) {
      Fail ("'{0}' could not be verified on the details screen; Confirm was not pressed." -f $item[0])
    }
  }
  Write-Diag "House, name and mobile number verified on the details screen."
}

# ---------- screenshot colour checks ----------
function Get-Shot {
  $tmp = Join-Path $env:TEMP "porter_shot.png"
  try {
    if (Test-Path $tmp) { Remove-Item $tmp -Force }
    & $adb shell screencap -p /sdcard/porter_shot.png 2>$null | Out-Null
    & $adb pull /sdcard/porter_shot.png $tmp 2>$null | Out-Null
    if (-not (Test-Path $tmp)) { return $null }
    $bytes = [IO.File]::ReadAllBytes($tmp)
    $ms = New-Object IO.MemoryStream(, $bytes)
    return (New-Object System.Drawing.Bitmap($ms))
  } catch { return $null }
}

# $true = row has the blue selected background, $false = white, $null = could not check
function Row-Selected($cy) {
  $bmp = Get-Shot
  if (-not $bmp) { return $null }
  try {
    $py = [int]($cy * $bmp.Height / $H)
    if ($py -lt 0 -or $py -ge $bmp.Height) { return $null }
    $hits = 0
    foreach ($xf in @(0.58, 0.64, 0.70)) {
      $c = $bmp.GetPixel([int]($xf * $bmp.Width), $py)
      if (($c.B - $c.R) -ge 10 -and $c.B -ge 230) { $hits++ }
    }
    return ($hits -ge 2)
  } catch {
    Write-Diag ("Screenshot color read failed ({0})." -f $_.Exception.GetType().Name)
    return $null
  } finally { $bmp.Dispose() }
}

# $true = the bottom button is solid blue (enabled), $false = pale (disabled), $null = could not check
function Button-Enabled($cy) {
  $bmp = Get-Shot
  if (-not $bmp) { return $null }
  try {
    $py = [int]($cy * $bmp.Height / $H)
    if ($py -lt 0 -or $py -ge $bmp.Height) { return $null }
    $c = $bmp.GetPixel([int](0.22 * $bmp.Width), $py)
    return ($c.R -lt 120 -and $c.B -gt 180)
  } catch { return $null } finally { $bmp.Dispose() }
}

function Wait-For-AddStopsScreen([double]$timeout) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    $scr = Read-Screen
    if ($scr.Count -gt 0 -and (
      (Find-Node $scr "Add Stops" "contains") -or
      (Find-Node $scr "Where is your Stop 1" "starts")
    )) {
      return $scr
    }
    Start-Sleep -Milliseconds 50
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  return @()
}

function Wait-VisibleAddStopsNode([string]$label, [string]$mode, [double]$timeout, $KnownScreen = $null) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    if ($KnownScreen) { $scr = $KnownScreen; $KnownScreen = $null } else { $scr = Read-Screen }
    if ($scr.Count -gt 0) {
      $node = Find-Node $scr $label $mode
      if ($node -and $node.CX -ge 0 -and $node.CX -le $W -and $node.CY -ge 0 -and $node.CY -lt $H) {
        return $node
      }
      if ($sw.Elapsed.TotalSeconds -lt ($timeout - 0.4)) {
        $scrollX = [int]($W * 0.88)
        & $adb shell input swipe $scrollX ([int]($H * 0.42)) $scrollX ([int]($H * 0.22)) 250 | Out-Null
        Start-Sleep -Milliseconds 80
      }
    }
  } while ($sw.Elapsed.TotalSeconds -lt $timeout)
  return $null
}

function Fill-MergedStop([int]$index, $stop, $KnownScreen = $null) {
  $targetLat = [string]$stop.Lat
  $targetLng = [string]$stop.Lng
  $fieldLabel = "Where is your Stop $index"
  Write-Host ("    entering Porter stop {0} of {1}..." -f $index, $script:MultiStops.Count)
  $field = Wait-VisibleAddStopsNode $fieldLabel "starts" 6 $KnownScreen
  if (-not $field) { Fail ("Could not find the entry field for stop {0}." -f $index) }
  Tap-Node $field
  if (-not (Wait-For-Keyboard 4)) { Fail ("The keyboard did not open for stop {0}." -f $index) }

  $dropText = "$targetLat,$targetLng"
  Type-CoordinatesSlowly $fieldLabel $dropText

  $suggestion = Wait-For-FirstDropSuggestion 10 $targetLat $targetLng $script:LastVerifiedScreen
  if (-not $suggestion) { Fail ("No selectable address suggestion appeared for stop {0}." -f $index) }
  Tap-DropSuggestion $suggestion

  $selectionState = Wait-For-DropDetails 6 $targetLat $targetLng
  if ($selectionState -eq "search") {
    $retrySuggestion = Wait-For-FirstDropSuggestion 3 $targetLat $targetLng
    if ($retrySuggestion) {
      Write-Diag ("The search stayed open for stop {0}; re-scanning the UI hierarchy and re-tapping the current clickable component once." -f $index)
      Tap-DropSuggestion $retrySuggestion
      $selectionState = Wait-For-DropDetails 5 $targetLat $targetLng
    }
  }
  if ($selectionState -ne "details") {
    Fail ("Could not verify the recipient details page for stop {0}." -f $index)
  }

  $houseField = Type-Field $HouseX $HouseY "House/address" ([string]$stop.House)
  $nameField = Type-Field $NameX $NameY "Recipient name" ([string]$stop.RName) $houseField ([string]$stop.House) 2
  $null = Type-Field $PhoneX $PhoneY "Recipient mobile number" ([string]$stop.RPhone) $nameField ([string]$stop.RName) 3
  Tap-XY $HomeX $ChipY
  Assert-DetailsTyped ([string]$stop.House) ([string]$stop.RName) ([string]$stop.RPhone)
  Tap-XY $ConfirmX $ConfirmY

  $returnScreen = Wait-For-AddStopsScreen 12
  if ($returnScreen.Count -eq 0) {
    Fail ("Porter did not return to Add Stops after saving stop {0}." -f $index)
  }
  Write-Diag ("Stop {0} details were saved and the Add Stops screen returned." -f $index)
  return ,$returnScreen
}

function Run-MergedStops {
  Write-Host ("[2] Adding {0} Porter delivery stops..." -f $script:MultiStops.Count)
  $initialScreen = Read-Screen
  $dropField = Find-Node $initialScreen "Where is your Drop" "contains"
  if (-not $dropField) { $dropField = Wait-Find "Where is your Drop" "contains" 5 }
  if (-not $dropField) { Fail "Could not find the initial drop field before adding multiple stops." }
  $addButton = Find-Node $initialScreen "Add Stop" "contains"
  if (-not $addButton) { $addButton = Find-Node $initialScreen "+" "exact" }
  if ($addButton) {
    Tap-Node $addButton
  } else {
    Write-Diag "The initial plus button has no accessibility label; using the detected drop-field row for its vertical position."
    Tap-XY $AddStopPlusX $dropField.CY
  }

  $stopScreen = Wait-For-AddStopsScreen 8
  if ($stopScreen.Count -eq 0) { Fail "Porter did not open the Add Stops page." }

  for ($index = 1; $index -le $script:MultiStops.Count; $index++) {
    $fieldLabel = "Where is your Stop $index"
    $field = Find-Node $stopScreen $fieldLabel "starts"
    if (-not $field) {
      $addButton = Wait-VisibleAddStopsNode "Add Stop" "contains" 5 $stopScreen
      if (-not $addButton) { Fail ("Porter did not provide a field for stop {0}." -f $index) }
      Tap-Node $addButton
      $stopScreen = $null   # changed by the tap; Fill-MergedStop waits for the new field
    }
    $stopScreen = Fill-MergedStop $index $script:MultiStops[$index - 1] $stopScreen
    if ($stopScreen.Count -eq 0) { Fail "Could not verify the Porter stops after saving a recipient." }
  }

  $selectVehicle = Wait-VisibleAddStopsNode "Select Vehicle" "contains" 8 $stopScreen
  if (-not $selectVehicle) { Fail "Porter did not show Select Vehicle after all stops were added." }
  Tap-Node $selectVehicle
  Write-Diag "All requested stops were entered; moving to the existing vehicle selection flow."
}

# ---------- list mode (diagnostic) ----------
if ($List) {
  $scr = Read-Screen
  if ($scr.Count -eq 0) { Write-Diag "STOPPED: Could not read the screen."; exit 1 }
  foreach ($n in $scr) {
    if ($n.Labels.Count -gt 0) {
      $lab = Protect-DiagnosticText (($n.Labels -join " | ") -replace "`n", " / ")
      Write-Host ("[{0},{1}]-[{2},{3}]  {4}" -f $n.X1, $n.Y1, $n.X2, $n.Y2, $lab)
    }
  }
  exit 0
}

# ---------- 1. Home: 2 Wheeler ----------
Write-Host "[1] Home: selecting 2 Wheeler..."
Write-Diag "Starting from Porter Home; looking for the 2 Wheeler tile."
$tile = Wait-Find "2 Wheeler" "exact" $Timeout
if (-not $tile) { Fail "Could not find the '2 Wheeler' tile. Is Porter on the Home screen?" }
$script:PhoneFlowStarted = $true
Tap-Node $tile

if ($script:MultiStops.Count -gt 1) {
  Run-MergedStops
} else {
# ---------- 2. Drop location ----------
Write-Host "[2] Entering saved drop coordinates (values are not logged)..."
if ($FastMode) {
  Start-Sleep -Milliseconds $AfterTileDelayMs
  $kbOpen = $false
  for ($try = 1; $try -le 4 -and -not $kbOpen; $try++) {
    Tap-XY $DropX $DropY
    $kbOpen = Wait-For-Keyboard 1.5
  }
  if (-not $kbOpen) { Fail "The drop search field did not open its keyboard; no booking details were entered" }
} else {
  $drop = Wait-Find "Where is your Drop" "contains" 5
  if ($drop) { Tap-Node $drop } else { Tap-XY $DropX $DropY }
  if (-not (Wait-For-Keyboard 4)) { Fail "The drop search field did not open its keyboard; no booking details were entered" }
}

$dropText = "$Lat,$Lng"
Type-CoordinatesSlowly "Where is your Drop" $dropText

$suggestion = Wait-For-FirstDropSuggestion 10 $Lat $Lng $script:LastVerifiedScreen
if (-not $suggestion) {
  Fail "No drop-location suggestion appeared; customer details were not entered"
}
Write-Diag "Selecting the first visible drop-location result."
Tap-Node $suggestion

Write-Host "    waiting for the details screen..."
$selectionState = Wait-For-DropDetails 2 $Lat $Lng
if ($selectionState -eq "search") {
  Write-Diag "The search is still open after tapping its accessibility target; tapping the center of the first result once."
  Tap-XY $FirstX $FirstY
  $selectionState = Wait-For-DropDetails 5 $Lat $Lng
}
if ($selectionState -eq "details") {
  Write-Host "    details screen detected"
} elseif ($selectionState -eq "search") {
  Fail "The drop search is still showing, so the first suggestion was not selected"
} else {
  Fail "Could not verify the recipient-details screen after selecting a drop location; customer details were not entered"
}

# ---------- 3. Details ----------
Write-Host "[3] Filling details..."
$houseField = Type-Field $HouseX $HouseY "House/address" $House
$nameField = Type-Field $NameX $NameY "Recipient name" $RName $houseField $House 2
$null = Type-Field $PhoneX $PhoneY "Recipient mobile number" $RPhone $nameField $RName 3

if ($UseMyNumber) {
  Write-Host "    ticking Use my mobile number..."
  Tap-XY $MyNumX $MyNumY
}

if ($SaveAs -eq "Home")  { Write-Host "    selecting Home...";  Tap-XY $HomeX  $ChipY }
if ($SaveAs -eq "Shop")  { Write-Host "    selecting Shop...";  Tap-XY $ShopX  $ChipY }
if ($SaveAs -eq "Other") { Write-Host "    selecting Other..."; Tap-XY $OtherX $ChipY }

# Checked after the chip taps so they are not held up. With Use my mobile number the
# phone field has been replaced by your number, so only house and name are checked.
Assert-DetailsTyped $House $RName $(if ($UseMyNumber) { "" } else { $RPhone })

Write-Host "[4] Pressing the bottom button (Confirm and Proceed)..."
Tap-XY $ConfirmX $ConfirmY
}

# ---------- 5. Vehicle ----------
Write-Host "[5] Select Vehicle: Proceed with 2 Wheeler..."
$btn = Wait-Find "Proceed with" "contains" 6
if (-not $btn) {
  $review = Wait-Find "Book 2 Wheeler" "contains" 1
  if ($review) { Stop-AtReview }
  Fail "Could not verify the Proceed with 2 Wheeler button; no bottom-button fallback was tapped"
}
if (-not (Is-Match $btn "Proceed with 2 Wheeler" "contains")) {
  $scr = Read-Screen
  $row = Find-Node $scr "2 Wheeler" "starts"
  if (-not $row) { Fail "The button says something other than 2 Wheeler and the 2 Wheeler row was not found" }
  Tap-Node $row
  $btn = Wait-Find "Proceed with 2 Wheeler" "contains" 6
  if (-not $btn) { Fail "Could not verify Proceed with 2 Wheeler after selecting it" }
}
Tap-Node $btn

# ---------- 6. Choose goods type ----------
Write-Host "[6] Review Booking: Choose Goods Type..."
$nextPage = Wait-For-GoodsOrReview 8
if (-not $nextPage) {
  Fail "Could not verify the goods-selection or final-review screen; no bottom button was tapped"
}
if ($nextPage.State -eq "review") {
  Stop-AtReview
} elseif ($nextPage.State -eq "goods-type") {
  Tap-Node $nextPage.Node
} else {
  Write-Host "    goods list is already open; continuing with the verified FMCG selection"
  $scr = $nextPage.Screen
}

# ---------- 7. FMCG ----------
Write-Host "[7] Selecting FMCG Products..."
$item = "FMCG Products"

function Find-Goods($scr) {
  if (Find-Node $scr "Book 2 Wheeler" "contains") { Stop-AtReview }
  $best = $null
  foreach ($n in $scr) {
    if (-not (Is-Match $n $item "starts")) { continue }
    if ($n.CY -lt ($H * 0.20) -or $n.CY -gt ($H * 0.76)) { continue }
    if ($best -eq $null -or $n.CY -lt $best.CY) { $best = $n }
  }
  return $best
}

function Swipe([string]$dir) {
  $x = [int]($W / 2); $a = [int]($H * 0.62); $b = [int]($H * 0.34)
  if ($dir -eq "down") { & $adb shell input swipe $x $a $x $b 300 | Out-Null }
  else { & $adb shell input swipe $x $b $x $a 300 | Out-Null }
}

# give the list a few seconds to appear
$sw = [Diagnostics.Stopwatch]::StartNew()
$scr = @()
$hit = $null
do {
  $scr = Read-Screen
  if ($scr.Count -gt 0) { $hit = Find-Goods $scr }
} while (-not $hit -and $sw.Elapsed.TotalSeconds -lt 4)

$i = 0
while (-not $hit -and $i -lt 8) { Swipe "down"; $scr = Read-Screen; $hit = Find-Goods $scr; $i++ }
$i = 0
while (-not $hit -and $i -lt 16) { Swipe "up"; $scr = Read-Screen; $hit = Find-Goods $scr; $i++ }
if (-not $hit) { Fail "Could not find '$item' in the goods list. Confirm was not pressed" }

$sel = Row-Selected $hit.CY
if ($sel -eq $null) { Fail "Could not take a screenshot to check the selection. Confirm was not pressed" }
Write-Diag ("FMCG selected-row color check returned {0}." -f $sel)

if ($sel) {
  Write-Host "    $item row is already highlighted"
} else {
  Write-Host "    tapping $item ..."
  Tap-Node $hit
  $scr = Read-Screen
  $again = Find-Goods $scr
  if (-not $again) { Fail "After tapping, the '$item' row can no longer be found. Confirm was not pressed" }
  $hit = $again
  $sel = Row-Selected $hit.CY
  if (-not $sel) { Fail "Tapped '$item' but the row is not highlighted. Confirm was not pressed" }
  Write-Host "    verified: $item row is highlighted"
}

# ---------- 8. Confirm ----------
Write-Host "[8] Pressing Confirm..."
$scr = Read-Screen
if ($scr.Count -eq 0) { Fail "Could not read the goods screen before Confirm; no button was pressed" }
$review = Find-Node $scr "Book 2 Wheeler" "contains"
if ($review) { Stop-AtReview }
$visibleGoods = Find-Goods $scr
if (-not $visibleGoods) { Fail "The goods-selection screen is no longer visible; Confirm was not pressed" }
$conf = $null
foreach ($n in $scr) {
  if (Is-Match $n "Confirm" "exact") {
    if ($conf -eq $null -or $n.CY -gt $conf.CY) { $conf = $n }
  }
}
if (-not $conf) { Fail "Could not verify the goods screen Confirm button; no bottom-button fallback was tapped" }
$confirmTapPoint = Get-NodeTapPoint $conf
$cy = $confirmTapPoint.Y

$enabled = $null
for ($k = 0; $k -lt 4; $k++) {
  $enabled = Button-Enabled $cy
  if ($enabled) { break }
}
if ($enabled -ne $true) { Fail "The Confirm button still looks disabled, so it was not pressed" }
Write-Diag ("Goods Confirm enabled-color check passed at screen y={0}." -f $cy)

$beforeConfirmTap = Read-Screen
if ($beforeConfirmTap.Count -eq 0) { Fail "Could not recheck the screen before Confirm; no button was pressed" }
if (Find-Node $beforeConfirmTap "Book 2 Wheeler" "contains") { Stop-AtReview }
$confirmButton = Find-Node $beforeConfirmTap "Confirm" "exact"
if (-not $confirmButton) { Fail "The Confirm button is no longer visible; no button was pressed" }
if (-not (Find-Goods $beforeConfirmTap)) { Fail "The goods-selection screen changed before Confirm; no button was pressed" }
Tap-Node $confirmButton
Write-Diag "Goods Confirm tapped. Waiting for the final review marker; final booking button will not be tapped."

$final = Wait-Find "Book 2 Wheeler" "contains" 8
if ($final) {
  Write-Host ""
  Write-Host "Done. On the final Review Booking screen. 'Book 2 Wheeler' was NOT pressed."
} else {
  Write-Host ""
  Write-Host "STOPPED: Could not confirm the final review screen after pressing Confirm. Check the phone."
  Write-Host "RETRY BLOCKED: Confirm was already pressed; check the phone before retrying."
  exit 1
}
