# Downloads every file from every Supabase Storage bucket, keeping its folders.
#
# Needs, in the same PowerShell window:
#   $env:SRC_DB        session pooler connection string of the source project
#   $env:SRC_URL       project URL, e.g. https://abcdefgh.supabase.co
#   $env:SRC_SERVICE   the project's service_role (secret) key
#
# Usage:  powershell -ExecutionPolicy Bypass -File download_storage.ps1 -OutDir D:\bluonx-export\practice\storage

param([Parameter(Mandatory = $true)][string]$OutDir)

$ErrorActionPreference = "Stop"
foreach ($v in "SRC_DB", "SRC_URL", "SRC_SERVICE") {
    if (-not (Get-Item "Env:$v" -ErrorAction SilentlyContinue)) { throw "Set `$env:$v first." }
}
$base = $env:SRC_URL.TrimEnd("/")
$headers = @{ Authorization = "Bearer $($env:SRC_SERVICE)"; apikey = $env:SRC_SERVICE }

$rows = psql -At -d $env:SRC_DB -F "|" -c "select bucket_id, name from storage.objects where name not like '%.emptyFolderPlaceholder' order by 1, 2"
if ($LASTEXITCODE -ne 0) { throw "Could not read the file list from the database." }

$ok = 0; $failed = @(); $bytes = 0
foreach ($row in $rows) {
    if (-not $row) { continue }
    $bucket, $name = $row -split "\|", 2
    $encoded = ($name -split "/" | ForEach-Object { [uri]::EscapeDataString($_) }) -join "/"
    $localName = ($name -split "/" | ForEach-Object { $_ -replace '[:*?"<>|]', "_" }) -join "\"
    $dest = Join-Path (Join-Path $OutDir $bucket) $localName
    New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$base/storage/v1/object/authenticated/$bucket/$encoded" -Headers $headers -OutFile $dest
        $ok++; $bytes += (Get-Item $dest).Length
    } catch {
        $failed += "$bucket/$name : $($_.Exception.Message)"
    }
}

"Downloaded files : $ok"
"Total size bytes : $bytes"
"Failed           : $($failed.Count)"
if ($failed.Count) {
    $failed | Out-File -Encoding utf8 (Join-Path $OutDir "FAILED_FILES.txt")
    "List of failures written to FAILED_FILES.txt"
}
