# The narration: each scene's words from story.mjs, read by an offline Windows voice.
# Nothing is sent anywhere: System.Speech runs on this computer.
# Output: out/voice/<scene>.wav (44.1 kHz, 16-bit, mono). Run from this folder: npm run voice

$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

# story.mjs is the one place the words live: ask Node for them as JSON.
$json = node -e "import('./story.mjs').then(m => console.log(JSON.stringify(m.SCENES.map(s => ({ id: s.id, text: s.narration })))))"
$scenes = $json | ConvertFrom-Json

$out = Join-Path $PSScriptRoot 'out\voice'
New-Item -ItemType Directory -Force -Path $out | Out-Null

Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
# Zira (US English) is the clearest of the voices Windows ships with; another can be named here.
$wanted = if ($env:WALKTHROUGH_VOICE) { $env:WALKTHROUGH_VOICE } else { 'Microsoft Zira Desktop' }
$voice.SelectVoice($wanted)
$voice.Rate = 0
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(44100, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)

foreach ($scene in $scenes) {
  $file = Join-Path $out ($scene.id + '.wav')
  $voice.SetOutputToWaveFile($file, $format)
  # A time is spoken the way people say it: "9:04" as "nine oh four", "6:12" as "six twelve".
  $spoken = [regex]::Replace($scene.text, '\b(\d{1,2}):0(\d)\b', '$1 oh $2')
  $spoken = [regex]::Replace($spoken, '\b(\d{1,2}):(\d{2})\b', '$1 $2')
  $voice.Speak($spoken)
  $voice.SetOutputToNull()
  Write-Output ("  voice: " + $scene.id)
}
$voice.Dispose()
Write-Output ("Narration for " + $scenes.Count + " scenes in out\voice")
