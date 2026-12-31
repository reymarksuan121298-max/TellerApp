$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function Load-Logo($path) {
  $src = [System.Drawing.Image]::FromFile($path)
  $bmp = New-Object System.Drawing.Bitmap $src.Width, $src.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.DrawImage($src, 0, 0, $src.Width, $src.Height)
  $g.Dispose(); $src.Dispose()
  return $bmp
}

function Render-Logo($bmp, $w, $h, $circle, $luma) {
  $scaled = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($scaled)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::White)
  $g.DrawImage($bmp, 0, 0, $w, $h)
  $g.Dispose()
  $mask = New-Object 'byte[,]' $h, $w
  for ($y = 0; $y -lt $h; $y++) {
    for ($x = 0; $x -lt $w; $x++) {
      $c = $scaled.GetPixel($x, $y)
      if ($circle) {
        $dx = ($x + 0.5) - ($w / 2.0)
        $dy = ($y + 0.5) - ($h / 2.0)
        if ([Math]::Sqrt($dx * $dx + $dy * $dy) -gt ($w * 0.487)) { continue }
      }
      if ($c.A -lt 128) { continue }
      if ($luma) {
        $lum = 0.299 * $c.R + 0.587 * $c.G + 0.114 * $c.B
        if ($lum -lt 108) { $mask[$y, $x] = 1 }
      } else {
        $min = [Math]::Min($c.R, [Math]::Min($c.G, $c.B))
        if ((255 - $min) -gt 78) { $mask[$y, $x] = 1 }
      }
    }
  }
  $scaled.Dispose()
  return ,$mask
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$assets = Join-Path $projectRoot 'src\assets'
$glow = Load-Logo (Join-Path $assets 'GLOWING.png')
$pcso = Load-Logo (Join-Path $assets 'PCSO.png')
$stl  = Load-Logo (Join-Path $assets 'STL.png')

$W = 384
$hGlow = 88; $wGlow = [int][Math]::Round($hGlow * $glow.Width / $glow.Height)
$hPcso = 96; $wPcso = 96
$hStl  = 84; $wStl  = [int][Math]::Round($hStl * $stl.Width / $stl.Height)
$gap = 16
$totalW = $wGlow + $wPcso + $wStl + 2 * $gap
$H = 96
Write-Host "layout w=$totalW (glow $wGlow, pcso $wPcso, stl $wStl) H=$H"

$mGlow = Render-Logo $glow $wGlow $hGlow $false $true
$mPcso = Render-Logo $pcso $wPcso $hPcso $true $false
$mStl  = Render-Logo $stl  $wStl  $hStl  $false $false

$canvas = New-Object 'byte[,]' $H, $W
$x0 = [int](($W - $totalW) / 2)
$yGlow = [int](($H - $hGlow) / 2)
$yPcso = [int](($H - $hPcso) / 2)
$yStl  = [int](($H - $hStl) / 2)
$xP = $x0
$xG = $xP + $wPcso + $gap
$xS = $xG + $wGlow + $gap

for ($y = 0; $y -lt $hPcso; $y++) { for ($x = 0; $x -lt $wPcso; $x++) { if ($mPcso[$y, $x]) { $canvas[($y + $yPcso), ($x + $xP)] = 1 } } }
for ($y = 0; $y -lt $hGlow; $y++) { for ($x = 0; $x -lt $wGlow; $x++) { if ($mGlow[$y, $x]) { $canvas[($y + $yGlow), ($x + $xG)] = 1 } } }
for ($y = 0; $y -lt $hStl; $y++)  { for ($x = 0; $x -lt $wStl; $x++)  { if ($mStl[$y, $x])  { $canvas[($y + $yStl), ($x + $xS)] = 1 } } }

$minY = $H; $maxY = -1; $minX = $W; $maxX = -1
for ($y = 0; $y -lt $H; $y++) { for ($x = 0; $x -lt $W; $x++) { if ($canvas[$y, $x]) { if ($y -lt $minY) { $minY = $y }; if ($y -gt $maxY) { $maxY = $y }; if ($x -lt $minX) { $minX = $x }; if ($x -gt $maxX) { $maxX = $x } } } }
$rows = $maxY - $minY + 1
$cols = $maxX - $minX + 1
Write-Host "ink bounds x=$minX..$maxX y=$minY..$maxY rows=$rows cols=$cols"

$prev = New-Object System.Drawing.Bitmap (($cols) * 2), (($rows) * 2)
for ($y = 0; $y -lt $rows; $y++) {
  for ($x = 0; $x -lt $cols; $x++) {
    $col = if ($canvas[($y + $minY), ($x + $minX)]) { [System.Drawing.Color]::Black } else { [System.Drawing.Color]::White }
    $prev.SetPixel(($x * 2), ($y * 2), $col); $prev.SetPixel(($x * 2 + 1), ($y * 2), $col)
    $prev.SetPixel(($x * 2), ($y * 2 + 1), $col); $prev.SetPixel(($x * 2 + 1), ($y * 2 + 1), $col)
  }
}
$prevPath = Join-Path $env:TEMP 'receipt_header_preview.png'
$prev.Save($prevPath, [System.Drawing.Imaging.ImageFormat]::Png)
$prev.Dispose()
Write-Host "preview: $prevPath"

$bytesPerRow = [int]($W / 8)
$bytes = New-Object 'byte[]' ($bytesPerRow * $rows)
for ($y = 0; $y -lt $rows; $y++) {
  for ($x = 0; $x -lt $W; $x++) {
    if ($canvas[($y + $minY), $x]) {
      $idx = $y * $bytesPerRow + [int][Math]::Floor($x / 8)
      $bytes[$idx] = $bytes[$idx] -bor (0x80 -shr ($x % 8))
    }
  }
}
$b64 = [Convert]::ToBase64String($bytes)
Write-Host "encoded fullWidth=$W rows=$rows bytesPerRow=$bytesPerRow total=$($bytes.Length) b64=$($b64.Length)"
$js = @"
// language: JavaScript, file: src/printer/receipt_header.js, target: React Native (Android / iOS)
// GENERATED from src/assets/PCSO.png + GLOWING.png + STL.png.
// 1-bit ESC/POS raster header: three logos in one row, 384 dots wide (58mm),
// MSB-first, rows padded to 48 bytes. Regenerate with scripts/render_receipt_header.ps1.
export const RECEIPT_HEADER = {
  width: $W,
  height: $rows,
  bytesPerRow: $bytesPerRow,
  base64:
    '$b64',
};
"@
$out = Join-Path $projectRoot 'src\printer\receipt_header.js'
Set-Content -Path $out -Value $js -Encoding UTF8
Write-Host "wrote $out"
$glow.Dispose(); $pcso.Dispose(); $stl.Dispose()



