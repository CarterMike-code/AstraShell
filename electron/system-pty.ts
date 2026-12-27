// Use the existing Windows inbox console host. No native addon, helper binary,
// compiler, downloaded shell code or execution-policy override is required.
// PTY signal layout: microsoft/terminal src/host/PtySignalInputThread.hpp.
export const windowsConsole = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$consolePath = [IO.Path]::Combine([Environment]::SystemDirectory,'conhost.exe')
if (-not (Get-Command -Name 'Microsoft.PowerShell.Security\Get-AuthenticodeSignature' -ListImported -ErrorAction SilentlyContinue)) {
  Import-Module -Name (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
}
$signature = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $consolePath
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )O=Microsoft Corporation(,|$)') { exit 71 }
$pipe = [IO.Pipes.AnonymousPipeServerStream]::new([IO.Pipes.PipeDirection]::Out,[IO.HandleInheritability]::Inheritable)
$signal = [IO.BinaryWriter]::new($pipe)
$control = [IO.BinaryReader]::new([Console]::OpenStandardInput())
$process = [Diagnostics.Process]::new()
$info = $process.StartInfo
$info.FileName = $consolePath
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
$info.WorkingDirectory = [Environment]::CurrentDirectory
$quote = [char]34
$info.Arguments = '--headless --width '+[int]$env:ASTRA_PTY_COLS+' --height '+[int]$env:ASTRA_PTY_ROWS+' --signal 0x'+([long]$pipe.GetClientHandleAsString()).ToString('x')+' '+$quote+$env:ASTRA_PTY_COMMAND+$quote+' '+$env:ASTRA_PTY_ARGS
foreach ($name in @('ASTRA_PTY_COLS','ASTRA_PTY_ROWS','ASTRA_PTY_COMMAND','ASTRA_PTY_ARGS')) { $info.EnvironmentVariables.Remove($name) }
try {
  if (!$process.Start()) { exit 72 }
  $pipe.DisposeLocalCopyOfClientHandle()
  $inputStream = $process.StandardInput.BaseStream
  $copy = $process.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
  $errors = $process.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
  $lengthBuffer = [byte[]]::new(4)
  while (!$process.HasExited) {
    $pos=0
    while ($pos -lt 4) {
      $pending = $control.BaseStream.ReadAsync($lengthBuffer,$pos,4-$pos)
      while (!$pending.Wait(100)) { if ($process.HasExited) { $copy.Wait(1000) | Out-Null; exit $process.ExitCode } }
      if ($pending.Result -eq 0) { exit 0 }
      $pos += $pending.Result
    }
    $length = [BitConverter]::ToInt32($lengthBuffer,0)
    if ($length -eq -1) {
      # One complete signal per write. A short payload ends the console session.
      $frame = [byte[]](@(8,0)+$control.ReadBytes(4))
      $signal.Write($frame,0,6)
      $signal.Flush()
    } elseif ($length -gt 0 -and $length -le 4194304) {
      $bytes = $control.ReadBytes($length)
      if ($bytes.Length -ne $length) { break }
      $inputStream.Write($bytes,0,$length)
      $inputStream.Flush()
    } else { break }
  }
  $copy.Wait(1000) | Out-Null
} finally {
  $pipe.Dispose()
  if ($process.Id -and !$process.HasExited) {
    $process.StandardInput.Close()
    if (!$process.WaitForExit(1200)) { $process.Kill() }
  }
  $process.Dispose()
}`

// Python is used only when preinstalled in a system path. -I -S keeps local
// startup hooks, modules in cwd and PYTHONPATH out of the PTY controller.
export const unixConsole = String.raw`
import fcntl, os, pty, select, signal, struct, sys, termios
cols, rows = map(int,sys.argv[1:3])
shell = sys.argv[3]
def resize(fd,c,r):
    fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',r,c,0,0))
def write(fd,b):
    while b:
        b = b[os.write(fd,b):]
pid,fd = pty.fork()
if not pid:
    resize(0,cols,rows)
    os.execv(shell,[shell,'-i'])
buf = bytearray()
try:
    while True:
        ready,_,_ = select.select([0,fd],[],[])
        if fd in ready:
            try: data = os.read(fd,65536)
            except OSError: break
            if not data: break
            write(1,data)
        if 0 in ready:
            data = os.read(0,65536)
            if not data: break
            buf.extend(data)
            while len(buf)>=4:
                n = struct.unpack_from('<i',buf)[0]
                if n == -1:
                    if len(buf)<8: break
                    resize(fd,*struct.unpack_from('<HH',buf,4))
                    del buf[:8]
                elif 0<n<=4194304:
                    if len(buf)<4+n: break
                    write(fd,buf[4:4+n])
                    del buf[:4+n]
                else: sys.exit(2)
finally:
    os.close(fd)
    try: os.killpg(pid,signal.SIGHUP)
    except ProcessLookupError: pass
`
