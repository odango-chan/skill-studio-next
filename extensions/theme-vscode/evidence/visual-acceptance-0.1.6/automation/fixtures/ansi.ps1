# Terminal ANSI 16-color fixture for the visual acceptance run.
# Prefix labels stay in the terminal's default foreground; each swatch uses the
# corresponding ANSI foreground code so all 16 roles can be identified even when
# a particular role is low contrast on the active terminal background.
$escape = [char]27
$names = @("Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White")
$codes = @(30..37) + @(90..97)

for ($start = 0; $start -lt $codes.Count; $start += 4) {
  for ($offset = 0; $offset -lt 4; $offset += 1) {
    $index = $start + $offset
    $code = $codes[$index]
    $label = if ($index -lt 8) { $names[$index] } else { "Bright " + $names[$index - 8] }
    Write-Host ("ANSI {0} " -f $code) -NoNewline
    Write-Host ("{0}[{1}m{2,-15}{0}[0m" -f $escape, $code, $label) -NoNewline
  }
  Write-Host
}

Write-Host "Normal terminal text: SKILL Studio Theme 0.1.6"
Write-Host "Selection and ANSI checks"
