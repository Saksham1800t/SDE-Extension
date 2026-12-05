# Builds the extension icons from assets/sde-logo.png (the SDE logo, purple background):
#   1. recolours the background to the panel's Obsidian & Copper palette (the white mark is kept) -> assets/sde-logo-copper.png
#   2. resizes that to public/icons/icon-{16,32,48,128}.png (high-quality bicubic, transparent corners kept)
# Run: npm run store:icons   (Windows PowerShell; uses the built-in System.Drawing, nothing to install)
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$src = [System.Drawing.Image]::FromFile((Join-Path $root 'assets/sde-logo.png'))

# --- 1. recolour ---------------------------------------------------------------------------------------------------------------
$w = $src.Width; $h = $src.Height
$bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g0 = [System.Drawing.Graphics]::FromImage($bmp); $g0.DrawImage($src, 0, 0, $w, $h); $g0.Dispose()
$rect = New-Object System.Drawing.Rectangle 0, 0, $w, $h
$data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadWrite, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bytes = New-Object byte[] ($data.Stride * $h)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)
# Background: the source's dark-to-bright purple maps onto obsidian -> a warm copper glow (colours from panel.css).
$dark = @(18, 15, 13)      # #120F0D
$glow = @(112, 58, 12)     # copper, dimmed so the white mark stays the brightest thing
for ($i = 0; $i -lt $bytes.Length; $i += 4) {
  $b = [int]$bytes[$i]; $gr = [int]$bytes[$i + 1]; $r = [int]$bytes[$i + 2]; $a = $bytes[$i + 3]
  if ($a -eq 0) { continue }
  $max = [Math]::Max($r, [Math]::Max($gr, $b)); $min = [Math]::Min($r, [Math]::Min($gr, $b))
  $white = [Math]::Min(1.0, [Math]::Max(0.0, ($min - 40) / 215.0))      # 0 on the purple, 1 on the white mark
  $v = [Math]::Min(1.0, $max / 130.0)                                   # how bright the purple glow is here
  $nr = $dark[0] + ($glow[0] - $dark[0]) * $v; $ng = $dark[1] + ($glow[1] - $dark[1]) * $v; $nb = $dark[2] + ($glow[2] - $dark[2]) * $v
  $bytes[$i + 2] = [byte][Math]::Round($nr + (255 - $nr) * $white)
  $bytes[$i + 1] = [byte][Math]::Round($ng + (255 - $ng) * $white)
  $bytes[$i]     = [byte][Math]::Round($nb + (255 - $nb) * $white)
}
[System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $data.Scan0, $bytes.Length)
$bmp.UnlockBits($data)
$copper = Join-Path $root 'assets/sde-logo-copper.png'
$bmp.Save($copper, [System.Drawing.Imaging.ImageFormat]::Png)
$src.Dispose()

# --- 2. resize -----------------------------------------------------------------------------------------------------------------
$out = Join-Path $root 'public/icons'
New-Item -ItemType Directory -Force $out | Out-Null
foreach ($size in 16, 32, 48, 128) {
  $icon = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($icon)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($bmp, 0, 0, $size, $size)
  $g.Dispose()
  $icon.Save((Join-Path $out "icon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $icon.Dispose()
}
$bmp.Dispose()
Write-Host 'icons written to public/icons'
