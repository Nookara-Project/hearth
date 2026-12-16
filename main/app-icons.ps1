# Prints one JSON line per Start-menu app: {"id": AppID, "png": base64}, using
# the same shell icon Windows shows in the Start menu (works for Store apps too).
# AppIDs to skip (already cached) come in the IKE_ICON_SKIP env var as a JSON array.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System; using System.IO; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class IkeIcons {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
  [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public ushort bmPlanes, bmBitsPixel; public IntPtr bmBits; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int c, ref BITMAP bm);
  public static string Get(string parsing, int size) {
    IShellItemImageFactory f;
    if (SHCreateItemFromParsingName(parsing, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f) != 0 || f == null) return null;
    IntPtr hb; SIZE s; s.cx = size; s.cy = size;
    if (f.GetImage(s, 0x4, out hb) != 0) return null;   // SIIGBF_ICONONLY
    try {
      BITMAP bm = new BITMAP(); GetObject(hb, Marshal.SizeOf(typeof(BITMAP)), ref bm);
      Bitmap b;
      if (bm.bmBitsPixel == 32 && bm.bmBits != IntPtr.Zero) {
        using (var raw = new Bitmap(bm.bmWidth, bm.bmHeight, bm.bmWidthBytes, PixelFormat.Format32bppPArgb, bm.bmBits)) {
          b = new Bitmap(bm.bmWidth, bm.bmHeight, PixelFormat.Format32bppArgb);
          using (var g = Graphics.FromImage(b)) g.DrawImage(raw, 0, 0);
        }
        b.RotateFlip(RotateFlipType.RotateNoneFlipY);   // DIB sections are bottom-up
      } else b = Image.FromHbitmap(hb);
      using (b) using (var ms = new MemoryStream()) { b.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray()); }
    } finally { DeleteObject(hb); }
  }
}
"@
$skip = @{}
if ($env:IKE_ICON_SKIP) { try { foreach ($i in (ConvertFrom-Json $env:IKE_ICON_SKIP)) { $skip[$i] = 1 } } catch {} }
# Store / MSIX apps: their own transparent ("unplated") logo looks right on a
# dark background; the shell would hand back a tile with a coloured plate.
$pkgs = $null
function Get-UnplatedLogo($aumid) {
  $parts = $aumid -split '!', 2
  if ($parts.Count -ne 2) { return $null }
  if ($null -eq $script:pkgs) { $script:pkgs = @{}; foreach ($p in Get-AppxPackage) { $script:pkgs[$p.PackageFamilyName] = $p } }
  $pkg = $script:pkgs[$parts[0]]
  if (-not $pkg -or -not $pkg.InstallLocation) { return $null }
  try { [xml]$m = Get-Content -LiteralPath (Join-Path $pkg.InstallLocation 'AppxManifest.xml') -Raw } catch { return $null }
  $app = @($m.Package.Applications.Application) | Where-Object { $_.Id -eq $parts[1] } | Select-Object -First 1
  if (-not $app) { return $null }
  $logo = $app.VisualElements.Square44x44Logo
  if (-not $logo) { return $null }
  $dir = Join-Path $pkg.InstallLocation (Split-Path $logo)
  $base = [IO.Path]::GetFileNameWithoutExtension($logo)
  $files = Get-ChildItem -LiteralPath $dir -Filter ($base + '*.png') -File
  if (-not $files) { return $null }
  $best = $null; $bestScore = -1
  foreach ($f in $files) {
    $n = $f.Name.ToLower(); $score = 0
    if ($n -match 'altform-unplated') { $score += 1000 } elseif ($n -match 'altform-lightunplated') { $score += 500 }
    if ($n -match 'contrast-') { continue }
    if ($n -match 'targetsize-(\d+)') { $t = [int]$Matches[1]; if ($t -ge 48) { $score += 300 - ($t - 48) } else { $score += $t } }
    elseif ($n -match 'scale-(\d+)') { $score += [int]$Matches[1] / 4 }
    if ($score -gt $bestScore) { $best = $f; $bestScore = $score }
  }
  if (-not $best -or $bestScore -lt 1000) { if ($bestScore -lt 500) { return $null } }
  return [Convert]::ToBase64String([IO.File]::ReadAllBytes($best.FullName))
}

foreach ($a in Get-StartApps) {
  if ($skip.ContainsKey($a.AppID)) { continue }
  $png = $null
  if ($a.AppID -like '*!*') { $png = Get-UnplatedLogo $a.AppID }
  if (-not $png) { $png = [IkeIcons]::Get('shell:AppsFolder\' + $a.AppID, 64) }
  if ($png) { [Console]::Out.WriteLine((@{ id = $a.AppID; png = $png } | ConvertTo-Json -Compress)) }
}
