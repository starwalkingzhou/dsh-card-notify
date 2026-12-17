# dsh-card-notify - draw one always-on-top reminder card in the bottom-right
# corner of the primary screen.
#
# All text arrives through environment variables so the Node caller never has
# to quote or escape anything:
#   CARD_TITLE    line 1 (session name, or a fallback)
#   CARD_BODY     line 2 (what happened)
#   CARD_DURATION how long the card stays, milliseconds; 0 means stay until closed
#   CARD_SOUND    '1' to play the system asterisk sound
#   CARD_INDEX    stack index; 0 sits closest to the corner, 1 above it, ...
#   CARD_BOTTOM_OFFSET_PX gap between the lowest card and the screen bottom (default 120)
#   CARD_BACKGROUND / CARD_ACCENT / CARD_TITLE_COLOR / CARD_BODY_COLOR / CARD_CLOSE_COLOR
#                 '#RRGGBB' colors; invalid values fall back to the built-in defaults
#   CARD_CLICK_FILE, CARD_SESSION_ID
#                 body click writes the session id here so the Web client opens it
#   CARD_ONLY_WHEN_BACKGROUND '1' to skip the card while the DSH window is in front
#
# Keep this script ASCII-only: Windows PowerShell 5.1 reads a BOM-less .ps1
# under the system ANSI code page, so UTF-8 symbols get garbled.
#
# The window is borderless, topmost, and carries WS_EX_NOACTIVATE so it never
# takes focus away from what the user is typing in.

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Locate the DSH desktop window so a click on the card can bring it forward.
# Matched on the window title ENDING with the app name plus the Electron window
# class: a browser tab titled "DeepSeek Harness..." must never match.
# Hidden windows are included so a card click can restore DSH from the tray.
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class DshWindowFinder
{
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint flags, UIntPtr extra);

    public static IntPtr Found = IntPtr.Zero;
    public static uint FoundPid = 0;

    public static IntPtr Find(string suffix)
    {
        Found = IntPtr.Zero;
        FoundPid = 0;
        EnumWindows(delegate(IntPtr h, IntPtr l)
        {
            StringBuilder t = new StringBuilder(512);
            GetWindowText(h, t, 512);
            string title = t.ToString();
            if (title.Length == 0) return true;
            if (!title.EndsWith(suffix, StringComparison.Ordinal)) return true;
            StringBuilder c = new StringBuilder(256);
            GetClassName(h, c, 256);
            if (c.ToString() != "Chrome_WidgetWin_1") return true;
            Found = h;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            FoundPid = pid;
            return false;
        }, IntPtr.Zero);
        return Found;
    }

    public static bool FoundIsForeground()
    {
        if (Found == IntPtr.Zero) return false;
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) return false;
        uint pid;
        GetWindowThreadProcessId(fg, out pid);
        return pid != 0 && pid == FoundPid;
    }

    public static bool Focus(IntPtr h)
    {
        if (h == IntPtr.Zero) return false;
        if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
        else if (!IsWindowVisible(h)) ShowWindow(h, 5); // SW_SHOW

        uint pid;
        uint foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        uint ourThread = GetCurrentThreadId();
        bool attached = false;
        try
        {
            if (foregroundThread != 0 && foregroundThread != ourThread)
                attached = AttachThreadInput(ourThread, foregroundThread, true);
            BringWindowToTop(h);
            bool ok = SetForegroundWindow(h);
            if (!ok)
            {
                // A bare ALT tap marks this process as input-receiving, which is
                // what the foreground lock actually checks.
                keybd_event(0x12, 0, 0, UIntPtr.Zero);
                keybd_event(0x12, 0, 2, UIntPtr.Zero);
                ok = SetForegroundWindow(h);
            }
            return ok;
        }
        finally
        {
            if (attached) AttachThreadInput(ourThread, foregroundThread, false);
        }
    }
}
"@ -ErrorAction SilentlyContinue

$windowSuffix = [string]$env:CARD_WINDOW_SUFFIX
if ([string]::IsNullOrWhiteSpace($windowSuffix)) { $windowSuffix = 'DeepSeek Harness' }

$onlyWhenBackground = ([string]$env:CARD_ONLY_WHEN_BACKGROUND -eq '1')
if ($onlyWhenBackground) {
    try {
        $dshHandle = [DshWindowFinder]::Find($windowSuffix)
        if ($dshHandle -ne [IntPtr]::Zero -and [DshWindowFinder]::FoundIsForeground()) {
            # Exit code 3 tells the caller the card was suppressed.
            exit 3
        }
    } catch {
        # If the window lookup fails, fall back to showing the card.
    }
}

function Focus-Dsh {
    try {
        $handle = [DshWindowFinder]::Find($windowSuffix)
        if ($handle -eq [IntPtr]::Zero) { return $false }
        return [DshWindowFinder]::Focus($handle)
    } catch {
        return $false
    }
}

# Last resort: relaunching the app hits its single-instance lock, which restores
# the existing window instead of starting a second one.
function Start-DshApp {
    try {
        $appPid = [DshWindowFinder]::FoundPid
        if ($appPid -ne 0) {
            $process = Get-Process -Id $appPid -ErrorAction Stop
            if ($process.Path -and (Test-Path $process.Path)) {
                Start-Process -FilePath $process.Path
                return
            }
        }
    } catch {
        # Fall through to the configured path.
    }
    try {
        $fallback = [string]$env:CARD_APP_PATH
        if (-not [string]::IsNullOrWhiteSpace($fallback) -and (Test-Path $fallback)) {
            Start-Process -FilePath $fallback
        }
    } catch {
        # Nothing else to try.
    }
}

Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System;
using System.Windows.Forms;

public class CardWindow : Form
{
    protected override bool ShowWithoutActivation
    {
        get { return true; }
    }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
            return cp;
        }
    }
}
"@ -ErrorAction SilentlyContinue -WarningAction SilentlyContinue

$title = [string]$env:CARD_TITLE
if ([string]::IsNullOrWhiteSpace($title)) { $title = 'DeepSeek Harness' }

$body = [string]$env:CARD_BODY
$multilineBody = $body.Contains("`n")

$duration = 8000
$parsedDuration = 0
if ([int]::TryParse([string]$env:CARD_DURATION, [ref]$parsedDuration)) { $duration = $parsedDuration }
if ($duration -le 0) { $duration = 0 }
elseif ($duration -lt 1200) { $duration = 1200 }
elseif ($duration -gt 60000) { $duration = 60000 }

$index = 0
[void][int]::TryParse([string]$env:CARD_INDEX, [ref]$index)
if ($index -lt 0) { $index = 0 }
if ($index -gt 4) { $index = 4 }

$sound = ([string]$env:CARD_SOUND -eq '1')

function Get-CardColor {
    param([string]$value, [int]$r, [int]$g, [int]$b)
    if ($value -match '^#([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})$') {
        $red = [Convert]::ToInt32($Matches[1], 16)
        $green = [Convert]::ToInt32($Matches[2], 16)
        $blue = [Convert]::ToInt32($Matches[3], 16)
        return [System.Drawing.Color]::FromArgb(255, $red, $green, $blue)
    }
    return [System.Drawing.Color]::FromArgb(255, $r, $g, $b)
}

$cardBackground = Get-CardColor ([string]$env:CARD_BACKGROUND) 30 33 41
$cardAccent = Get-CardColor ([string]$env:CARD_ACCENT) 77 107 254
$cardTitle = Get-CardColor ([string]$env:CARD_TITLE_COLOR) 235 238 245
$cardBody = Get-CardColor ([string]$env:CARD_BODY_COLOR) 160 168 184
$cardClose = Get-CardColor ([string]$env:CARD_CLOSE_COLOR) 130 138 152

$bottomOffset = 120
$parsedBottomOffset = 0
if ([int]::TryParse([string]$env:CARD_BOTTOM_OFFSET_PX, [ref]$parsedBottomOffset)) { $bottomOffset = $parsedBottomOffset }
if ($bottomOffset -lt 0) { $bottomOffset = 0 }
if ($bottomOffset -gt 600) { $bottomOffset = 600 }

$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$width = 480
$height = if ($multilineBody) { 132 } else { 120 }
$bodyHeight = if ($multilineBody) { 68 } else { 56 }
$gap = 12
$x = $wa.Right - $width - 20
$y = $wa.Bottom - $height - $bottomOffset - ($index * ($height + $gap))

$form = New-Object CardWindow
$form.FormBorderStyle = 'None'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point($x, $y)
$form.Size = New-Object System.Drawing.Size($width, $height)
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.BackColor = $cardBackground

$accent = New-Object System.Windows.Forms.Panel
$accent.Location = New-Object System.Drawing.Point(0, 0)
$accent.Size = New-Object System.Drawing.Size(5, $height)
$accent.BackColor = $cardAccent
$form.Controls.Add($accent)

$titleLabel = New-Object System.Windows.Forms.Label
$titleLabel.Text = $title
$titleLabel.UseMnemonic = $false
$titleLabel.ForeColor = $cardTitle
$titleLabel.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 12.5, [System.Drawing.FontStyle]::Bold)
$titleLabel.AutoSize = $false
$titleLabel.AutoEllipsis = $true
$titleLabel.Bounds = New-Object System.Drawing.Rectangle(20, 14, ($width - 70), 28)
$form.Controls.Add($titleLabel)

$bodyLabel = New-Object System.Windows.Forms.Label
$bodyLabel.Text = $body
$bodyLabel.UseMnemonic = $false
$bodyLabel.ForeColor = $cardBody
$bodyLabel.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 11)
$bodyLabel.AutoSize = $false
$bodyLabel.AutoEllipsis = $true
$bodyLabel.Bounds = New-Object System.Drawing.Rectangle(20, 48, ($width - 40), $bodyHeight)
$form.Controls.Add($bodyLabel)

$closeLabel = New-Object System.Windows.Forms.Label
$closeLabel.Text = [string][char]0x00D7
$closeLabel.UseMnemonic = $false
$closeLabel.TextAlign = 'MiddleCenter'
$closeLabel.ForeColor = $cardClose
$closeLabel.Font = New-Object System.Drawing.Font('Segoe UI', 14, [System.Drawing.FontStyle]::Bold)
$closeLabel.BackColor = [System.Drawing.Color]::Transparent
$closeLabel.Bounds = New-Object System.Drawing.Rectangle(($width - 40), 8, 30, 30)
$closeLabel.Cursor = [System.Windows.Forms.Cursors]::Hand
$form.Controls.Add($closeLabel)
$closeLabel.BringToFront()
$closeLabel.Add_Click({
    param($sender, $e)
    try { $form.Close() } catch { }
})

$closeOnClick = {
    param($sender, $e)
    # Bring DSH forward first: once this window closes the process loses the
    # input that allows SetForegroundWindow to succeed.
    if (-not (Focus-Dsh)) { Start-DshApp }
    $clickFile = [string]$env:CARD_CLICK_FILE
    $sessionId = [string]$env:CARD_SESSION_ID
    if (-not [string]::IsNullOrWhiteSpace($clickFile) -and -not [string]::IsNullOrWhiteSpace($sessionId)) {
        try {
            $tempClick = $clickFile + '.tmp'
            [System.IO.File]::WriteAllText($tempClick, $sessionId, [System.Text.Encoding]::UTF8)
            [System.IO.File]::Move($tempClick, $clickFile)
        } catch { }
    }
    try { $form.Close() } catch { }
}
$form.Add_Click($closeOnClick)
$titleLabel.Add_Click($closeOnClick)
$bodyLabel.Add_Click($closeOnClick)
$accent.Add_Click($closeOnClick)

if ($sound) {
    try { [System.Media.SystemSounds]::Asterisk.Play() } catch { }
}

$timer = $null
if ($duration -gt 0) {
    $timer = New-Object System.Windows.Forms.Timer
    $timer.Interval = $duration
    $timer.Add_Tick({
        $timer.Stop()
        try { $form.Close() } catch { }
    })
    $timer.Start()
}

try {
    [System.Windows.Forms.Application]::Run($form)
} finally {
    if ($null -ne $timer) {
        $timer.Stop()
        $timer.Dispose()
    }
    $form.Dispose()
}
