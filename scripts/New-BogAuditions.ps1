# Run in Windows PowerShell 5.1. Synthesizes locally; no account or API key.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$output = Join-Path $PSScriptRoot '../demo/bog/audio'
New-Item -ItemType Directory -Force -Path $output | Out-Null
$auditions = @(
    @{ Slug = 'david'; Voice = 'Microsoft David Desktop'; Rate = -2 }
    @{ Slug = 'zira'; Voice = 'Microsoft Zira Desktop'; Rate = -1 }
)
$lines = [ordered]@{
    prompt = 'Compost this repo. Grow something we can breakfast on in the morning.'
    reply = 'The bog remembers.'
}

$speech = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $installed = @($speech.GetInstalledVoices() | Where-Object Enabled | ForEach-Object { $_.VoiceInfo.Name })
    foreach ($audition in $auditions) {
        if ($audition.Voice -notin $installed) {
            throw "Missing $($audition.Voice). Enable the English (United States) speech voices in Windows settings."
        }
    }
    foreach ($audition in $auditions) {
        $speech.SelectVoice($audition.Voice)
        $speech.Rate = $audition.Rate
        foreach ($line in $lines.GetEnumerator()) {
            $path = Join-Path $output "$($audition.Slug)-$($line.Key).wav"
            $speech.SetOutputToWaveFile($path)
            $speech.Speak($line.Value)
            $speech.SetOutputToNull()
            Write-Output $path
        }
    }
} finally {
    $speech.Dispose()
}
