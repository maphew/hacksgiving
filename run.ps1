$node = (Get-Command node -ErrorAction Stop).Source
& $node (Join-Path $PSScriptRoot "demo/bog/server.mjs") --port 8076 --open
