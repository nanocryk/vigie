param([string]$Src, [string]$Out, [int]$Max)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$img = [System.Drawing.Image]::FromFile($Src)
try {
  # System.Drawing ignores the EXIF orientation: apply it to the pixels.
  if ($img.PropertyIdList -contains 0x0112) {
    $flip = @{
      2 = 'RotateNoneFlipX'; 3 = 'Rotate180FlipNone'; 4 = 'Rotate180FlipX'; 5 = 'Rotate90FlipX'
      6 = 'Rotate90FlipNone'; 7 = 'Rotate270FlipX'; 8 = 'Rotate270FlipNone'
    }[[int]$img.GetPropertyItem(0x0112).Value[0]]
    if ($flip) { $img.RotateFlip([System.Drawing.RotateFlipType]$flip) }
  }
  $k = [Math]::Min(1.0, $Max / [Math]::Max($img.Width, $img.Height))
  $w = [int][Math]::Round($img.Width * $k)
  $h = [int][Math]::Round($img.Height * $k)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  try {
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.DrawImage($img, 0, 0, $w, $h)
    $g.Dispose()
    $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
    $params = New-Object System.Drawing.Imaging.EncoderParameters 1
    $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]85)
    $bmp.Save($Out, $jpeg, $params)
  } finally { $bmp.Dispose() }
  "$w x $h"
} finally { $img.Dispose() }
